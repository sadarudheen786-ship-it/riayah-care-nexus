/** What staff do with the Reply coach in the Case Workspace. Nothing here sends a message. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { REPLY_STYLES } from "./reply-coach";
import type { CoachCard } from "./reply-coach.server";

type Done = { message: string };
const uuid = z.string().uuid();
const lead = z.object({ caseId: uuid });

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

/** The signed-in staff member, after checking that they see this lead and may work on it. */
async function staffFor(context: { supabase: unknown; userId: string }, caseId: string) {
  const { leadForStaff } = await import("./case-journey.server");
  return leadForStaff(context, caseId);
}

export const getReplyCoach = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => lead.parse(input))
  .handler(async ({ data, context }): Promise<CoachCard | null> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { loadCoachCard } = await import("./reply-coach.server");
    const db = context.supabase as unknown as SupabaseClient;
    return loadCoachCard(db, await admin(), data.caseId, staffId);
  });

/** Asks the AI about the patient's latest message; "Refresh" asks again. */
export const prepareReplyCoach = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => lead.extend({ isRefresh: z.boolean() }).parse(input))
  .handler(async ({ data, context }): Promise<{ state: string }> => {
    await staffFor(context, data.caseId);
    const { runReplyCoach } = await import("./reply-coach.server");
    return { state: await runReplyCoach(await admin(), data.caseId, { force: data.isRefresh }) };
  });

export const rateReplyCoach = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    lead.extend({ id: uuid, feedback: z.enum(["up", "down"]).nullable() }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { data: saved, error } = await (
      await admin()
    )
      .from("reply_suggestions")
      .update({
        feedback: data.feedback,
        feedback_by: data.feedback ? staffId : null,
        feedback_at: data.feedback ? new Date().toISOString() : null,
      })
      .eq("id", data.id)
      .eq("case_id", data.caseId)
      .select("id");
    if (error || !saved?.length) throw new Error("That did not work. Try again.");
    return { message: data.feedback ? "Thank you. Saved." : "Removed." };
  });

/** Written down when a reply was copied, because it is then sent outside RiayahOS. */
export const noteCopiedReply = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => lead.extend({ style: z.enum(REPLY_STYLES) }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { logCoachEvent } = await import("./reply-coach.server");
    await logCoachEvent(
      await admin(),
      data.caseId,
      { event: "copied", style: data.style },
      staffId,
    );
    return { message: "Copied. Paste it in WhatsApp." };
  });

/** Closes the red banner and the Command Center item of a lead. */
export const handleUrgentAlerts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    lead.extend({ until: z.string().datetime({ offset: true }) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const db = await admin();
    const { data: closed, error } = await db
      .from("urgent_alerts")
      .update({ handled_at: new Date().toISOString(), handled_by: staffId })
      .eq("case_id", data.caseId)
      .is("handled_at", null)
      // A message that came in after the page was drawn stays open.
      .lte("message_at", data.until)
      .select("words");
    if (error) throw new Error("That did not work. Try again.");
    const words = [...new Set((closed ?? []).flatMap((a) => (a as { words: string[] }).words))];
    if (words.length) {
      const { logCoachEvent } = await import("./reply-coach.server");
      await logCoachEvent(db, data.caseId, { event: "urgent_handled", words }, staffId);
    }
    return { message: "Marked as handled." };
  });
