/** The quotation checker for the quotation's page. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NEEDS_QUALITY_MIGRATION } from "./quality-migration";
import { isMissingSchemaError } from "./hospital-profile";
import type { QuotationCheck } from "./quotation-check.server";
import { requireAdmin } from "./require-admin";

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export const getQuotationCheck = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<QuotationCheck> => {
    const { loadQuotationCheck } = await import("./quotation-check.server");
    const db = context.supabase as unknown as SupabaseClient;
    const { version, problems, exception, isEnforced } = await loadQuotationCheck(
      db,
      await adminDb(),
      data.id,
    );
    return { version, problems, exception, isEnforced };
  });

export const allowQuotationAnyway = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        version: z.string().max(40),
        reason: z.string().trim().min(3, "Type a reason.").max(500),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<{ message: string }> => {
    const staffId = await requireAdmin(context, "Only an admin can allow this.");
    const { allowQuotation } = await import("./quotation-check.server");
    try {
      const message = await allowQuotation(
        context.supabase as unknown as SupabaseClient,
        await adminDb(),
        { quotationId: data.id, version: data.version, reason: data.reason, staffId },
      );
      return { message };
    } catch (e) {
      if (isMissingSchemaError(e)) throw new Error(NEEDS_QUALITY_MIGRATION);
      throw e instanceof Error ? e : new Error("That did not work. Try again.");
    }
  });
