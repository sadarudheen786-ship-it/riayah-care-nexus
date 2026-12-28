/**
 * What staff do with the agents' drafts, and the admin's switches and answers (FAQ).
 * Row-level security says the same: staff see drafts; only admins see the rest.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { AgentName } from "./agent-timeline";
import {
  DEFAULT_FOLLOW_UP_DAYS,
  NEEDS_AGENTS_MIGRATION,
  cleanFollowUpDays,
  textProblem,
  type FaqAnswer,
} from "./agents";
import type { AgentItem } from "./agents.server";
import { hasAdminRole } from "./auth-access";
import { isMissingSchemaError } from "./hospital-profile";

type Done = { message: string };
type Context = { supabase: unknown; userId: string };
type Row = Record<string, unknown>;
const uuid = z.string().uuid();
const own = (context: Context) => context.supabase as SupabaseClient;

function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_AGENTS_MIGRATION);
  throw new Error("That did not work. Try again.");
}

/** The admin's staff id; anyone else is refused. */
async function requireAdmin(context: Context): Promise<string | null> {
  const [roles, staff] = await Promise.all([
    own(context).from("user_roles").select("role").eq("user_id", context.userId),
    own(context).from("users").select("id").eq("auth_user_id", context.userId).maybeSingle(),
  ]);
  if (!hasAdminRole(((roles.data ?? []) as Row[]).map((r) => r.role as string))) {
    throw new Error("Only the admin can see and change the agents' settings.");
  }
  return ((staff.data as Row | null)?.id as string | undefined) ?? null;
}

/* ---------- drafts ---------- */

/** Everything that waits for staff, for all leads or one; null before migration 0020. */
export const listAgentItems = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid.nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<AgentItem[] | null> => {
    const { loadAgentItems } = await import("./agents.server");
    return loadAgentItems(own(context), data.caseId);
  });

const messageText = z.string().trim().min(1, "The message is empty.").max(4000);

/** Send, skip, done, keep waiting. "lost" only closes the item, after the lead was marked lost. */
export const decideAgentDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: uuid,
        decision: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("send"), text: messageText }),
          z.object({ kind: z.literal("email"), text: messageText }),
          z.object({ kind: z.literal("sent_by_phone"), text: messageText }),
          z.object({ kind: z.literal("skip") }),
          z.object({ kind: z.literal("done") }),
          z.object({ kind: z.literal("wait") }),
          z.object({ kind: z.literal("lost") }),
        ]),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { data: item, error } = await own(context)
      .from("agent_drafts")
      .select(
        "id, agent, kind, case_id, step_day, text_ar, text_en, round_at, cases ( status, workflow_stage )",
      )
      .eq("id", data.id)
      .maybeSingle();
    if (error) fail(error);
    if (!item) throw new Error("This draft is not there any more.");
    // Checks the role as well: a viewer cannot approve anything.
    const { leadForStaff } = await import("./case-journey.server");
    const staff = await leadForStaff(context, (item as Row).case_id as string);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { decideAgentItem } = await import("./agents.server");
    const message = await decideAgentItem(
      supabaseAdmin as unknown as SupabaseClient,
      item as Row,
      data.decision,
      staff,
    );
    return { message };
  });

/* ---------- settings (admin) ---------- */

export type AgentSettings = {
  /** False until migration 0020 is applied. */
  isReady: boolean;
  isOn: Record<AgentName, boolean>;
  followUpDays: number[];
  faq: FaqAnswer[];
};

export const getAgentSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AgentSettings> => {
    await requireAdmin(context);
    const db = own(context);
    const [settings, faq] = await Promise.all([
      db.from("agent_settings").select("agent, is_on, follow_up_days"),
      db.from("faq_answers").select("*").order("created_at").order("question_en"),
    ]);
    const error = settings.error ?? faq.error;
    if (error && !isMissingSchemaError(error)) fail(error);
    const rows = error ? [] : ((settings.data ?? []) as Row[]);
    const row = (agent: AgentName) => rows.find((r) => r.agent === agent);
    const { readFaq } = await import("./agents.server");
    return {
      isReady: !error,
      isOn: {
        hospital_chaser: row("hospital_chaser")?.is_on === true,
        follow_up: row("follow_up")?.is_on === true,
      },
      followUpDays:
        (row("follow_up")?.follow_up_days as number[] | undefined) ?? DEFAULT_FOLLOW_UP_DAYS,
      faq: error ? [] : ((faq.data ?? []) as Row[]).map(readFaq),
    };
  });

export const saveAgentSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        agent: z.enum(["hospital_chaser", "follow_up"]),
        isOn: z.boolean().optional(),
        followUpDays: z.array(z.number()).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const change: Row = { updated_by: staffId, updated_at: new Date().toISOString() };
    if (data.isOn !== undefined) change.is_on = data.isOn;
    if (data.followUpDays) {
      const days = cleanFollowUpDays(data.followUpDays);
      if (!days) throw new Error("Use one to five whole days from 1 to 60, e.g. 1, 3, 7.");
      change.follow_up_days = days;
    }
    const { data: saved, error } = await own(context)
      .from("agent_settings")
      .update(change)
      .eq("agent", data.agent)
      .select("agent");
    if (error) fail(error);
    if (!saved?.length) throw new Error("That did not work. Try again.");
    return { message: "Saved." };
  });

const faqText = (max: number) => z.string().trim().min(2, "Fill in all four texts.").max(max);

export const saveFaqAnswer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: uuid.nullable(),
        questionEn: faqText(200),
        questionAr: faqText(200),
        answerEn: faqText(800),
        answerAr: faqText(800),
        isChecked: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const problem = data.isChecked ? textProblem(`${data.answerEn}\n${data.answerAr}`) : null;
    if (problem) {
      throw new Error(`An agent may not send this answer, because ${problem}. Change the text.`);
    }
    const row = {
      question_en: data.questionEn,
      question_ar: data.questionAr,
      answer_en: data.answerEn,
      answer_ar: data.answerAr,
      is_checked: data.isChecked,
      updated_by: staffId,
      updated_at: new Date().toISOString(),
    };
    const table = own(context).from("faq_answers");
    const { data: saved, error } = data.id
      ? await table.update(row).eq("id", data.id).select("id")
      : await table.insert(row).select("id");
    if (error) fail(error);
    if (!saved?.length) throw new Error("This answer is not there any more.");
    return { message: data.isChecked ? "Saved. The agent may use it." : "Saved as a draft." };
  });

export const deleteFaqAnswer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    await requireAdmin(context);
    const { error } = await own(context).from("faq_answers").delete().eq("id", data.id);
    if (error) fail(error);
    return { message: "Answer deleted." };
  });
