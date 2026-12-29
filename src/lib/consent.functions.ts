/** Consent to share the reports with hospitals: for staff, in the case and when sending. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NEEDS_QUALITY_MIGRATION, type ConsentStatus } from "./consent";
import { isMissingSchemaError } from "./hospital-profile";

type Done = { message: string };
const caseId = z.string().uuid();

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

/** The database's own messages are written for staff, so they are shown as they are. */
async function call(context: { supabase: unknown }, name: string, params: object): Promise<void> {
  const { error } = await (context.supabase as SupabaseClient).rpc(name, params);
  if (!error) return;
  throw new Error(isMissingSchemaError(error) ? NEEDS_QUALITY_MIGRATION : error.message);
}

export const getConsent = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId }).parse(input))
  .handler(async ({ data, context }): Promise<ConsentStatus | null> => {
    const { loadConsent } = await import("./consent.server");
    return loadConsent(context.supabase as unknown as SupabaseClient, await adminDb(), data.caseId);
  });

export const askForConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { leadForStaff } = await import("./case-journey.server");
    const staff = await leadForStaff(context, data.caseId);
    const { askConsent } = await import("./consent.server");
    return { message: await askConsent(await adminDb(), { caseId: data.caseId, staff }) };
  });

export const recordPhoneConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({ caseId, note: z.string().trim().min(1, "Write a short note.").max(500) })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    await call(context, "record_phone_consent", { p_case_id: data.caseId, p_note: data.note });
    return { message: "Consent saved. The reports can go to a hospital." };
  });

export const removeConsent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ caseId, reason: z.string().trim().min(1, "Type a reason.").max(500) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    await call(context, "remove_report_consent", {
      p_case_id: data.caseId,
      p_reason: data.reason,
    });
    return { message: "Consent removed. Reports cannot go to a hospital now." };
  });
