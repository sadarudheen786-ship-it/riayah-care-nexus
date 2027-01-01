/** The promise tracker: the checklist of one patient (staff), and the scores (admin). */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NEEDS_QUALITY_MIGRATION } from "./quality-migration";
import { isMissingSchemaError } from "./hospital-profile";
import { requireAdmin } from "./require-admin";
import { SERVICE_KEYS, type ServiceItem, type ServiceScore } from "./services";

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export const getCaseServices = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<ServiceItem[] | null> => {
    const { loadCaseServices } = await import("./services.server");
    return loadCaseServices(
      context.supabase as unknown as SupabaseClient,
      await adminDb(),
      data.caseId,
    );
  });

export const setCaseService = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        caseId: z.string().uuid(),
        service: z.enum(SERVICE_KEYS),
        done: z.boolean(),
        note: z.string().trim().max(500),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<{ message: string }> => {
    const { error } = await (context.supabase as unknown as SupabaseClient).rpc(
      "set_case_service",
      {
        p_case_id: data.caseId,
        p_service: data.service,
        p_done: data.done,
        p_note: data.note || null,
      },
    );
    // The database's own messages are written for staff, so they are shown as they are.
    if (error) {
      throw new Error(isMissingSchemaError(error) ? NEEDS_QUALITY_MIGRATION : error.message);
    }
    return { message: data.done ? "Ticked." : "Tick removed." };
  });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const getServiceScores = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ from: day, to: day }).parse(input))
  .handler(async ({ data, context }): Promise<ServiceScore[] | null> => {
    await requireAdmin(context);
    const { loadServiceScores } = await import("./services.server");
    return loadServiceScores(await adminDb(), data);
  });
