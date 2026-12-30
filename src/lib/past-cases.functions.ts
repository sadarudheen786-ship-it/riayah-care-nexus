/** The past patients like this one, for the case page. Staff only, never for a patient. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { MIN_PAST_CASES, type PastCase } from "./past-cases";

export const getPastCases = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<PastCase[]> => {
    const { leadForStaff } = await import("./case-journey.server");
    await leadForStaff(context, data.caseId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadPastCases } = await import("./past-cases.server");
    const found = await loadPastCases(supabaseAdmin as unknown as SupabaseClient, data.caseId);
    return found.length < MIN_PAST_CASES ? [] : found;
  });
