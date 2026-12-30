/** The emergency alert at night: the banner for staff, "I'm on it" and Settings for the admin. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NEEDS_CARE_MIGRATION } from "./arrival";
import { isMissingSchemaError } from "./hospital-profile";
import { emergencyTextProblem, readEmergencyText } from "./night-alert";
import type { NightAlert } from "./night-alert.server";
import { requireAdmin } from "./require-admin";

type Done = { message: string };

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export const listNightAlerts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ caseId: z.string().uuid().nullable() }).parse(input),
  )
  .handler(async ({ data, context }): Promise<NightAlert[]> => {
    const { loadNightAlerts } = await import("./night-alert.server");
    // What the reader may see is decided by row-level security.
    const db = context.supabase as unknown as SupabaseClient;
    return loadNightAlerts(db, await adminDb(), data.caseId);
  });

export const pressOnIt = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context, "Only the admin can stop the night alert.");
    const { takeNightAlert } = await import("./night-alert.server");
    return { message: await takeNightAlert(await adminDb(), data.id, staffId) };
  });

export type NightAlertSettings = {
  /** Null until it is approved. */
  text: string | null;
  hasPhone: boolean;
  hasProvider: boolean;
};

export const getNightAlertSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<NightAlertSettings> => {
    await requireAdmin(context);
    const { callStatus } = await import("./phone-call.server");
    const { data, error } = await (
      await adminDb()
    )
      .from("app_settings")
      .select("value")
      .eq("key", "emergency")
      .maybeSingle();
    if (error && !isMissingSchemaError(error)) throw new Error("The settings could not be read.");
    return { text: readEmergencyText(data?.value), ...callStatus() };
  });

export const saveEmergencyText = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ text: z.string().trim().max(2000) }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const problem = emergencyTextProblem(data.text);
    if (problem) throw new Error(problem);
    const { error } = await (await adminDb()).from("app_settings").upsert(
      {
        key: "emergency",
        value: { text: data.text },
        updated_by: staffId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" },
    );
    // 23514: the settings know the key "emergency" only from migration 0027 on.
    if (error && (isMissingSchemaError(error) || error.code === "23514")) {
      throw new Error(NEEDS_CARE_MIGRATION);
    }
    if (error) throw new Error("That did not work. Try again.");
    return { message: "Approved. Patients get this text with a night alert." };
  });

export const sendTestAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Done> => {
    await requireAdmin(context);
    const { testNightAlert } = await import("./night-alert.server");
    return { message: await testNightAlert() };
  });
