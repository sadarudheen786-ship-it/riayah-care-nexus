/** The daily handover: staff read their own, admins everyone's (row-level security). */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NEEDS_CARE_MIGRATION } from "./arrival";
import type { HandoverPage } from "./handover.server";
import { isMissingSchemaError } from "./hospital-profile";
import { requireAdmin } from "./require-admin";

export const getHandover = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<HandoverPage | null> => {
    const { loadHandover } = await import("./handover.server");
    return loadHandover(context.supabase as unknown as SupabaseClient, data.date);
  });

export const makeHandoverNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ message: string }> => {
    await requireAdmin(context, "Only the admin can make the handover now.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { runHandoverJob } = await import("./handover.server");
    try {
      const done = await runHandoverJob(supabaseAdmin as unknown as SupabaseClient, {
        force: true,
      });
      return {
        message: `The handover is ready. ${done?.emailed ?? 0} ${done?.emailed === 1 ? "email" : "emails"} sent.`,
      };
    } catch (error) {
      if (isMissingSchemaError(error)) throw new Error(NEEDS_CARE_MIGRATION);
      throw new Error("The handover could not be made. Try again.");
    }
  });
