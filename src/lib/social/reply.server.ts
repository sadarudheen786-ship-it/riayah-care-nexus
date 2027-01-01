/** Sends what a person wrote or approved to the patient's Instagram or Facebook chat. */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CHANNEL_LABELS,
  SOCIAL_PROVIDER,
  SOCIAL_PROVIDERS,
  messageParts,
  replyWindow,
  socialChannel,
  type ReplyWindow,
  type SocialChannel,
} from "./channels";
import { sendSocial } from "./graph.server";
import { hasHumanAgent } from "./inbound.server";

type Row = Record<string, unknown>;
export type SocialChat = { channel: SocialChannel; account: string; lastAt: string };

/** The patient's last message there, in one chat or in any of them. */
export async function lastSocialChat(
  admin: SupabaseClient,
  caseId: string,
  channel?: SocialChannel,
): Promise<SocialChat | null> {
  const { data, error } = await admin
    .from("communications")
    .select("provider, from_identifier, occurred_at")
    .eq("case_id", caseId)
    .in("provider", channel ? [SOCIAL_PROVIDER[channel]] : SOCIAL_PROVIDERS)
    .eq("direction", "incoming")
    .is("deleted_at", null)
    .not("from_identifier", "is", null)
    .order("occurred_at", { ascending: false })
    .limit(1);
  if (error) throw new Error("The messages could not be read. Try again.");
  const last = (data as Row[])[0];
  const found = socialChannel(last?.provider);
  return last && found
    ? {
        channel: found,
        account: last.from_identifier as string,
        lastAt: last.occurred_at as string,
      }
    : null;
}

export async function sendPatientSocial(
  admin: SupabaseClient,
  chat: SocialChat,
  message: {
    caseId: string;
    personId: string;
    staffId: string;
    text: string;
    images?: readonly { url: string | null; label: string }[];
    /** A person wrote it just now: only that may go out after the 24 hours. */
    isWrittenByHand: boolean;
  },
): Promise<string> {
  const label = CHANNEL_LABELS[chat.channel];
  const mayUseTag = message.isWrittenByHand && (await hasHumanAgent(admin));
  const window: ReplyWindow = replyWindow(chat.channel, chat.lastAt, mayUseTag);
  if (!window.until) {
    throw new Error(
      `The patient's last message is over ${mayUseTag ? "7 days" : "24 hours"} old, so Meta does not allow a reply on ${label} any more.`,
    );
  }
  let isSaved = true;
  const save = async (body: string, messageId: string | null) => {
    const { error } = await admin.from("communications").insert({
      case_id: message.caseId,
      person_id: message.personId,
      channel: "note",
      direction: "outgoing",
      body,
      provider: SOCIAL_PROVIDER[chat.channel],
      external_message_id: messageId,
      to_identifier: chat.account,
      created_by: message.staffId,
      occurred_at: new Date().toISOString(),
    });
    if (error) {
      isSaved = false;
      console.error("[social] a sent reply could not be saved.");
    }
  };

  const parts = messageParts(message.text, chat.channel);
  for (const [i, text] of parts.entries()) {
    const sent = await sendSocial(chat.account, { text }, window.isHumanAgent);
    if (!sent.ok) {
      if (!i) throw new Error(`Not sent: ${sent.message}`);
      return `Only the first ${i} of ${parts.length} parts went out: ${sent.message} Look in the conversation and send the rest.`;
    }
    await save(text, sent.messageId);
  }
  const images = message.images ?? [];
  let arrived = 0;
  for (const image of images) {
    const sent = image.url
      ? await sendSocial(chat.account, { imageUrl: image.url }, window.isHumanAgent)
      : null;
    if (!sent?.ok) continue;
    arrived += 1;
    await save(`Photo: ${image.label}`, sent.messageId);
  }
  if (!isSaved) {
    return "Sent, but it could not be saved in the conversation. Do not send it again.";
  }
  if (arrived < images.length) {
    return `Sent on ${label}, but only ${arrived} of ${images.length} photos went out.`;
  }
  return `Sent on ${label}.`;
}
