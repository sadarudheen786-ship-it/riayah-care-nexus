/** The Ask box for staff, and who may ask on WhatsApp for the admin. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { askersSchema, readAskers, type Asker } from "./assistant";
import type { Answer, AskedQuestion } from "./assistant.server";
import { canManageLeads, hasAdminRole } from "./auth-access";
import { isMissingSchemaError } from "./hospital-profile";
import { requireAdmin } from "./require-admin";
import { NEEDS_INTELLIGENCE_MIGRATION } from "./weekly-review";

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export const askCrm = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ question: z.string().trim().min(1).max(300) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Answer> => {
    const db = context.supabase as unknown as SupabaseClient;
    const [roles, staff] = await Promise.all([
      db.from("user_roles").select("role").eq("user_id", context.userId),
      db.from("users").select("full_name").eq("auth_user_id", context.userId).maybeSingle(),
    ]);
    const own = ((roles.data ?? []) as { role: string }[]).map((r) => r.role);
    if (!canManageLeads(own)) throw new Error("Only staff can ask.");
    const withMoney = hasAdminRole(own);
    const admin = await adminDb();
    const { NOT_NOW, answerQuestion, withLink } = await import("./assistant.server");
    const answer = await answerQuestion(data.question, {
      db,
      admin,
      withMoney,
      now: new Date(),
    }).catch(() => null);
    const { error } = await admin.from("assistant_log").insert({
      channel: "app",
      asked_by: (staff.data as { full_name?: string } | null)?.full_name?.slice(0, 120) || "Staff",
      with_money: withMoney,
      question: data.question,
      answer: (answer ? withLink(answer) : NOT_NOW).slice(0, 4000),
      status: answer ? "answered" : "failed",
    });
    // The log starts with migration 0030.
    if (error && !isMissingSchemaError(error)) {
      console.error("[assistant] a question could not be logged.");
    }
    if (!answer) throw new Error(NOT_NOW);
    return answer;
  });

export type AssistantPage = {
  numbers: Asker[];
  /** Null before migration 0030. */
  log: AskedQuestion[] | null;
};

export const getAssistantPage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AssistantPage> => {
    await requireAdmin(context);
    const admin = await adminDb();
    const { loadAskers, loadAssistantLog } = await import("./assistant.server");
    const [numbers, log] = await Promise.all([loadAskers(admin), loadAssistantLog(admin)]);
    return { numbers, log };
  });

export const saveAskers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    const read = askersSchema.safeParse(input);
    if (!read.success) throw new Error(read.error.issues[0].message);
    return read.data;
  })
  .handler(async ({ data, context }): Promise<{ message: string }> => {
    const staffId = await requireAdmin(context);
    const { error } = await (await adminDb()).from("app_settings").upsert(
      {
        key: "assistant",
        value: { numbers: data },
        updated_by: staffId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );
    // 23514: the settings know the assistant only from migration 0030 on.
    if (error) {
      throw new Error(
        isMissingSchemaError(error) || error.code === "23514"
          ? NEEDS_INTELLIGENCE_MIGRATION
          : "That did not work. Try again.",
      );
    }
    const saved = readAskers({ numbers: data }).length;
    return {
      message: saved
        ? `Saved. ${saved} can ask on WhatsApp.`
        : "Saved. Nobody can ask on WhatsApp.",
    };
  });
