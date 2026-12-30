/**
 * A message that the database drafted and a person decides: sent once, from here or from
 * the phone, or skipped. For the questions for a rating, the review requests, the driver
 * details before the arrival, the discharge summary in Arabic, and the reminders and offers
 * of the health calendar and the family health circle, and the message to the family after a
 * serious complication.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { sendPatientWhatsApp } from "./case-journey.server";
import { claim, release } from "./doctor-calls.server";

type Row = Record<string, unknown>;
export type DraftDecision = { kind: "send" | "phone"; text: string } | { kind: "skip" };
export type DraftStaff = { personId: string; person: Row | null | undefined; staffId: string };

/** What staff read after it, and what the timeline says about it. */
export async function decideDraft(
  admin: SupabaseClient,
  table:
    | "satisfaction_pulses"
    | "review_requests"
    | "arrival_plans"
    | "discharge_translations"
    | "retention_messages"
    | "protocol_messages",
  input: {
    id: string;
    caseId: string;
    decision: DraftDecision;
    staff: DraftStaff;
    template?: Parameters<typeof sendPatientWhatsApp>[1]["template"];
  },
): Promise<{ message: string; event: { event: "sent" | "skipped"; method?: string } }> {
  const { id, caseId, decision, staff } = input;
  await claim(admin, table, id, ["draft"]);
  let message = decision.kind === "skip" ? "Skipped." : "Written down as sent.";
  if (decision.kind !== "skip") {
    // Before it is sent: the database must know this message by its words.
    const { error } = await admin.from(table).update({ text_ar: decision.text }).eq("id", id);
    if (error) {
      await release(admin, table, id);
      throw error;
    }
  }
  if (decision.kind === "send") {
    try {
      message = await sendPatientWhatsApp(admin, {
        caseId,
        ...staff,
        text: decision.text,
        template: input.template,
      });
    } catch (error) {
      await release(admin, table, id);
      throw error;
    }
  }
  const method = decision.kind === "send" ? "whatsapp" : "phone";
  const isSent = decision.kind !== "skip";
  const { error } = await admin
    .from(table)
    .update({
      status: isSent ? "sent" : "skipped",
      busy_since: null,
      decided_by: staff.staffId,
      decided_at: new Date().toISOString(),
      ...(isSent ? { method } : {}),
    })
    .eq("id", id);
  if (error) console.error("[drafts] a decided message could not be marked.");
  return { message, event: isSent ? { event: "sent", method } : { event: "skipped" } };
}
