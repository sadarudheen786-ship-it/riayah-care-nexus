/**
 * Automatic WhatsApp replies (welcome, report received). Off unless
 * WHATSAPP_AUTO_REPLY=on. Each reply is claimed in `lead_conversation_state`
 * with a version check before sending, so concurrent webhook deliveries can
 * never send the same reply twice. Every sent reply is logged to
 * `lead_messages` as an outbound message.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { autoReplyEnabled, replyText } from "@/lib/whatsapp-replies";
import { untypedDb } from "./attachments.server";
import type { ParsedWhatsAppMessage } from "./payload";
import { decideAutoReplies, type ConversationState } from "./reply-state";
import { sendWhatsAppText, whatsappSenderConfigured } from "./send.server";

type Admin = SupabaseClient<Database>;

const STATE_COLUMNS = "state, language, welcomed_at, report_ack_at, last_inbound_at, version";

export function autoRepliesOn(): boolean {
  return autoReplyEnabled(process.env["WHATSAPP_AUTO_REPLY"]) && whatsappSenderConfigured();
}

/** Claims the next state. Returns false when another delivery changed it first. */
async function claimState(
  admin: Admin,
  caseId: string,
  previous: ConversationState | null,
  next: Omit<ConversationState, "version">,
): Promise<boolean> {
  const db = untypedDb(admin);
  const now = new Date().toISOString();
  if (!previous) {
    const { error } = await db
      .from("lead_conversation_state")
      .insert({ lead_id: caseId, ...next, version: 1, updated_at: now });
    return !error;
  }
  const { data, error } = await db
    .from("lead_conversation_state")
    .update({ ...next, version: previous.version + 1, updated_at: now })
    .eq("lead_id", caseId)
    .eq("version", previous.version)
    .select("lead_id");
  return !error && Array.isArray(data) && data.length === 1;
}

export async function runAutoReplies(
  admin: Admin,
  params: { caseId: string; message: ParsedWhatsAppMessage },
): Promise<void> {
  if (!autoRepliesOn()) return;
  const db = untypedDb(admin);

  const { data: stateRow, error: stateError } = await db
    .from("lead_conversation_state")
    .select(STATE_COLUMNS)
    .eq("lead_id", params.caseId)
    .maybeSingle();
  if (stateError) {
    // Most likely migration 0009 is not applied yet: never reply without state.
    console.error("[whatsapp] conversation state unavailable; no automatic reply sent.");
    return;
  }
  const previous = (stateRow as ConversationState | null) ?? null;

  const decision = decideAutoReplies(
    previous,
    {
      type: params.message.type,
      text: params.message.text,
      hasReport:
        params.message.media?.kind === "document" || params.message.media?.kind === "image",
      receivedAt: params.message.receivedAt,
    },
    new Date(),
  );
  if (!decision.next) return;
  if (!(await claimState(admin, params.caseId, previous, decision.next))) return;

  for (const kind of decision.replies) {
    const body = replyText(kind, decision.language);
    const sent = await sendWhatsAppText(params.message.from, body);
    if (!sent.ok) {
      console.error(`[whatsapp] automatic ${kind} reply was not sent.`);
      // Give the reply back so a later message can try again.
      const patch =
        kind === "welcome"
          ? { welcomed_at: previous?.welcomed_at ?? null, state: previous?.state ?? "new" }
          : { report_ack_at: previous?.report_ack_at ?? null, state: previous?.state ?? "new" };
      await db.from("lead_conversation_state").update(patch).eq("lead_id", params.caseId);
      continue;
    }

    const sentAt = new Date().toISOString();
    const { error: logError } = await db.from("lead_messages").insert({
      lead_id: params.caseId,
      source: "whatsapp",
      external_id: params.message.from,
      normalized_phone: `+${params.message.from.replace(/\D/g, "")}`,
      direction: "outbound",
      text: body,
      attachments: [],
      raw_payload: {
        auto_reply: kind,
        language: decision.language,
        whatsapp_message_id: sent.messageId,
        in_reply_to: params.message.id,
      },
      received_at: sentAt,
    });
    if (logError) console.error("[whatsapp] an automatic reply was sent but not logged.");
  }
}
