import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchemaError } from "./hospital-profile";

/** Puts a received hospital email on the list of the timed job (prepareNextReply). */
export async function queueReply(
  admin: SupabaseClient,
  communicationId: string,
  caseId: string,
  /** False for an email that only answers about a doctor call. */
  prepareQuotation = true,
): Promise<void> {
  const { error } = await admin.from("hospital_reply_jobs").insert({
    communication_id: communicationId,
    case_id: caseId,
    prepare_quotation: prepareQuotation,
  });
  // The reply is saved on the lead already; staff can still press "Fill from the hospital's reply".
  if (error && !isMissingSchemaError(error)) {
    console.error("[hospital-reply] a reply could not be put on the list.");
  }
}
