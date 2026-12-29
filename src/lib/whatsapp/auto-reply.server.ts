/**
 * Automatic WhatsApp replies (welcome, report received): only the fixed texts. The switch
 * and the texts are in Settings, Agents; until an admin saved them there, replies are off
 * unless WHATSAPP_AUTO_REPLY=on. Each reply is claimed in `lead_conversation_state`
 * with a version check before sending, so concurrent webhook deliveries can
 * never send the same reply twice. Every sent reply is logged to
 * `lead_messages` as an outbound message.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { loadCallSettings } from "@/lib/calls.server";
import { needsConsentQuestion, noteConsentAsked } from "@/lib/consent.server";
import { composeReply, readFirstReply, type FirstReplySettings } from "@/lib/first-reply";
import { isMissingSchemaError } from "@/lib/hospital-profile";
import { autoReplyEnabled } from "@/lib/whatsapp-replies";
import { untypedDb } from "./attachments.server";
import type { ParsedWhatsAppMessage } from "./payload";
import {
  QUIET_DAYS_BEFORE_NEW_CONVERSATION,
  decideAutoReplies,
  type ConversationState,
} from "./reply-state";
import { sendWhatsAppText, whatsappSenderConfigured } from "./send.server";

type Admin = SupabaseClient<Database>;

const STATE_COLUMNS = "state, language, welcomed_at, report_ack_at, last_inbound_at, version";

export const isOnByDefault = () => autoReplyEnabled(process.env["WHATSAPP_AUTO_REPLY"]);

/** What an admin approved, or null when nothing was saved yet (or before migration 0022). */
export async function loadFirstReply(
  db: ReturnType<typeof untypedDb>,
): Promise<FirstReplySettings | null> {
  const { data, error } = await db
    .from("app_settings")
    .select("value")
    .eq("key", "first_reply")
    .maybeSingle();
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  return readFirstReply((data as { value: unknown } | null)?.value);
}

/** Whether a person of ours wrote to this patient lately, from here or from the phone. */
async function isKnownPatient(db: ReturnType<typeof untypedDb>, caseId: string): Promise<boolean> {
  const since = new Date(Date.now() - QUIET_DAYS_BEFORE_NEW_CONVERSATION * 24 * 3_600_000);
  const { data, error } = await db
    .from("communications")
    .select("id")
    .eq("case_id", caseId)
    .eq("channel", "whatsapp")
    .eq("direction", "outgoing")
    .is("deleted_at", null)
    .gte("occurred_at", since.toISOString())
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Tried again only when WhatsApp said it was busy, so a patient never gets it twice. */
const WAIT_MS = [3_000, 12_000];
async function sendWithRetry(...message: Parameters<typeof sendWhatsAppText>) {
  let sent = await sendWhatsAppText(...message);
  for (const wait of WAIT_MS) {
    if (sent.ok || !sent.isBusy) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    sent = await sendWhatsAppText(...message);
  }
  return sent;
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
  if (!whatsappSenderConfigured()) return;
  const db = untypedDb(admin);
  const settings = await loadFirstReply(db);
  if (!(settings ? settings.isOn : isOnByDefault())) return;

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
      isKnown: await isKnownPatient(db, params.caseId),
    },
    new Date(),
  );
  if (!decision.next) return;
  if (!(await claimState(admin, params.caseId, previous, decision.next))) return;

  for (const kind of decision.replies) {
    const needsConsent =
      kind === "report_received" && Boolean(settings?.consent)
        ? await needsConsentQuestion(db, params.caseId).catch(() => false)
        : false;
    const {
      text: body,
      buttons,
      consentText,
    } = composeReply({
      needsConsent,
      kind,
      language: decision.language,
      settings,
      // Without the hours the reply still goes out, only without the line about a call.
      calls: settings ? await loadCallSettings(db).catch(() => null) : null,
      isFirst: decision.isFirst,
      phone: params.message.from,
      now: new Date(),
    });
    const sent = await sendWithRetry(params.message.from, body, buttons);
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
    if (consentText) {
      await noteConsentAsked(db, {
        caseId: params.caseId,
        text: consentText,
        staffId: null,
      }).catch(() => console.error("[whatsapp] the question for consent was not noted."));
    }
  }
}
