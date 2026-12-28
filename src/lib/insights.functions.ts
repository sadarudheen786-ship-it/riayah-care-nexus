/** Patient insights and the playbook. Only for admins. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isMissingSchemaError } from "./hospital-profile";
import { WORRIES, approvalProblem, type Worry } from "./insights";
import type { InsightRun, StepOutcome } from "./insights.server";
import { NEEDS_GROWTH_MIGRATION } from "./lead-origin";
import { leadDisplayId } from "./phone-country";
import { requireAdmin } from "./require-admin";

type Row = Record<string, unknown>;
type Done = { message: string };

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  throw new Error(
    isMissingSchemaError(error) ? NEEDS_GROWTH_MIGRATION : "That did not work. Try again.",
  );
}

export type PlaybookItem = {
  id: string;
  leadId: string | null;
  worry: string;
  situation: string;
  textAr: string;
  textEn: string;
  isApproved: boolean;
};

export type InsightsPage = {
  /** False until migration 0022 is applied. */
  isReady: boolean;
  isOn: boolean;
  /** The run that is still reading, and the newest finished one. */
  current: InsightRun | null;
  latest: InsightRun | null;
  playbook: PlaybookItem[];
  /** Draft answers from the insights that wait in Settings, Agents. */
  draftAnswers: number;
};

export const getInsights = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<InsightsPage> => {
    await requireAdmin(context);
    const db = await admin();
    const { insightsAreOn, readRun } = await import("./insights.server");
    const run = (status: string) =>
      db
        .from("insight_runs")
        .select("*")
        .eq("status", status)
        .order("created_at", { ascending: false })
        .limit(1);
    const [current, latest, items, drafts] = await Promise.all([
      run("reading"),
      run("ready"),
      db
        .from("playbook_items")
        .select("id, worry, situation, text_ar, text_en, status, case_id, cases ( case_number )")
        .in("status", ["waiting", "approved"])
        .order("created_at", { ascending: false })
        .limit(100),
      db.from("faq_answers").select("id").eq("from_insights", true).eq("is_checked", false),
    ]);
    const error = current.error ?? latest.error ?? items.error ?? drafts.error;
    if (error) {
      if (!isMissingSchemaError(error)) fail(error);
      return {
        isReady: false,
        isOn: false,
        current: null,
        latest: null,
        playbook: [],
        draftAnswers: 0,
      };
    }
    return {
      isReady: true,
      isOn: await insightsAreOn(db),
      current: readRun(((current.data ?? []) as Row[])[0]),
      latest: readRun(((latest.data ?? []) as Row[])[0]),
      playbook: ((items.data ?? []) as Row[]).map((r) => {
        const lead = (Array.isArray(r.cases) ? r.cases[0] : r.cases) as Row | null;
        const caseId = r.case_id as string | null;
        return {
          id: r.id as string,
          leadId: caseId ? leadDisplayId(lead?.case_number as string | null, caseId) : null,
          worry: WORRIES[r.worry as Worry] ?? "Another worry",
          situation: r.situation as string,
          textAr: r.text_ar as string,
          textEn: r.text_en as string,
          isApproved: r.status === "approved",
        };
      }),
      draftAnswers: drafts.data?.length ?? 0,
    };
  });

export const startInsightsNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ days: z.number().int().min(1).max(365) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { startInsights } = await import("./insights.server");
    const outcome = await startInsights(await admin(), { days: data.days, staffId }).catch(fail);
    return {
      message:
        outcome === "busy" ? "It is reading already." : "Started. You can leave this page open.",
    };
  });

/** The page asks for the next piece while it is open. */
export const continueInsightsNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ outcome: StepOutcome }> => {
    await requireAdmin(context);
    const { continueInsights } = await import("./insights.server");
    return { outcome: await continueInsights(await admin()).catch(fail) };
  });

export const setInsightsOn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ isOn: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { error } = await (await admin()).from("app_settings").upsert(
      {
        key: "insights",
        value: { isOn: data.isOn },
        updated_by: staffId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );
    if (error) fail(error);
    return { message: data.isOn ? "It runs every Monday at 07:00." : "The Monday run is off." };
  });

/** Approved: the Reply coach and the Follow-up agent may learn from it. */
export const decidePlaybookItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        decision: z.enum(["approved", "dismissed"]),
        situation: z.string().trim().min(3, "Say when this reply fits.").max(300),
        textAr: z.string().trim().max(1200),
        textEn: z.string().trim().max(1200),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const isApproved = data.decision === "approved";
    const problem = isApproved ? approvalProblem(data.textAr, data.textEn) : null;
    if (problem) throw new Error(`This reply cannot be approved, because ${problem}.`);
    const { data: saved, error } = await (
      await admin()
    )
      .from("playbook_items")
      .update({
        status: data.decision,
        ...(isApproved
          ? { situation: data.situation, text_ar: data.textAr, text_en: data.textEn }
          : {}),
        decided_by: staffId,
        decided_at: new Date().toISOString(),
      })
      .eq("id", data.id)
      .select("id");
    if (error) fail(error);
    if (!saved?.length) throw new Error("This reply is not there any more.");
    return { message: isApproved ? "Approved. The agents can use it." : "Removed." };
  });
