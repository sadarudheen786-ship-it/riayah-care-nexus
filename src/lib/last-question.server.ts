/** Whether a short answer ("yes", "4") can only belong to one certain question of ours. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { WITH_PATIENT } from "./email/patient-email";

type Row = Record<string, unknown>;

/** True when nothing else was written to the patient between the question and the answer. */
export async function isLastQuestion(
  admin: SupabaseClient,
  question: { caseId: string; askedAt: string; text: string | null; answeredAt: string },
): Promise<boolean> {
  const { caseId, askedAt, answeredAt } = question;
  // WhatsApp gives whole seconds, so an answer within the same second is fine.
  if (Date.parse(answeredAt) < Date.parse(askedAt) - 1000) return false;
  const [written, automatic] = await Promise.all([
    admin
      .from("communications")
      .select("body")
      .eq("case_id", caseId)
      .eq("direction", "outgoing")
      .or(WITH_PATIENT)
      .is("deleted_at", null)
      .gt("occurred_at", askedAt)
      .lt("occurred_at", answeredAt)
      .limit(20),
    admin
      .from("lead_messages")
      .select("text")
      .eq("lead_id", caseId)
      .eq("direction", "outbound")
      .gt("received_at", askedAt)
      .lt("received_at", answeredAt)
      .limit(20),
  ]);
  if (written.error) throw written.error;
  if (automatic.error) throw automatic.error;
  // The question itself, when it went out from the phone, is saved a little later.
  const own = question.text?.trim() ?? "";
  const texts = [
    ...(written.data as Row[]).map((m) => m.body),
    ...(automatic.data as Row[]).map((m) => m.text),
  ];
  return texts.every((body) => typeof body === "string" && own !== "" && body.trim() === own);
}
