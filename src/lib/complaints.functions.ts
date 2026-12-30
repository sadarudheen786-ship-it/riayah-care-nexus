/** The warnings before a bad review: shown on the case, closed with a note. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { OpenComplaint } from "./complaints.server";

const uuid = z.string().uuid();

export const getComplaint = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<OpenComplaint | null> => {
    const { loadComplaints } = await import("./complaints.server");
    const [open] = await loadComplaints(context.supabase as unknown as SupabaseClient, data.caseId);
    return open ?? null;
  });

export const closeComplaint = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        caseId: uuid,
        /** A message that came in after the page was drawn stays open. */
        until: z.string().datetime({ offset: true }),
        note: z.string().trim().min(1, "Write what was done.").max(500),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<{ message: string }> => {
    const { leadForStaff } = await import("./case-journey.server");
    const { staffId } = await leadForStaff(context, data.caseId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: closed, error } = await (supabaseAdmin as unknown as SupabaseClient).rpc(
      "close_complaints",
      { p_case_id: data.caseId, p_until: data.until, p_note: data.note, p_by: staffId },
    );
    if (error) throw new Error("That did not work. Try again.");
    if (!closed) throw new Error("This was closed already.");
    return { message: "Closed. Thank you for calling." };
  });
