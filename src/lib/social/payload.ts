/**
 * Reads Meta's webhook for Facebook Messenger and Instagram Direct into what RiayahOS uses.
 * No network, no secrets: tested with made-up messages.
 */

import { extensionForMime, type ParsedWhatsAppMedia } from "@/lib/whatsapp/payload";
import { CHANNEL_LABELS, type SocialChannel } from "./channels";

export type SocialMessage = {
  channel: SocialChannel;
  id: string;
  /** The patient's account, as Meta numbers it for our page. */
  from: string;
  receivedAt: string;
  text: string | null;
  /** `id` is Meta's short-lived link to the file. */
  media: ParsedWhatsAppMedia[];
  /** The ad that opened the chat. */
  ad: { id: string; title: string | null } | null;
  raw: unknown;
};

/** What we wrote ourselves, here or in the Instagram or Meta Business app. */
export type SocialEcho = {
  channel: SocialChannel;
  id: string;
  to: string;
  sentAt: string;
  text: string | null;
  appId: string | null;
};

export type ParsedSocialWebhook = {
  messages: SocialMessage[];
  echoes: SocialEcho[];
  /** The patient took the message back. */
  unsent: Array<{ channel: SocialChannel; id: string }>;
};

type RawAttachment = {
  type?: string;
  payload?: { url?: string; title?: string; sticker_id?: number };
};
type RawReferral = { ad_id?: string; ads_context_data?: { ad_title?: string } };
type RawEvent = {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    attachments?: RawAttachment[];
    is_echo?: boolean;
    is_deleted?: boolean;
    is_unsupported?: boolean;
    app_id?: number | string;
    referral?: RawReferral;
  };
  postback?: { mid?: string; title?: string; referral?: RawReferral };
};

const clean = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

const MIME: Record<string, string> = {
  image: "image/jpeg",
  video: "video/mp4",
  audio: "audio/mp4",
  file: "application/pdf",
};
const MIME_BY_ENDING: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
};

/** Meta's own file servers only: nothing else is ever downloaded. */
export function isMetaFileUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    /(^|\.)(fbcdn\.net|fbsbx\.com|cdninstagram\.com|facebook\.com|instagram\.com)$/.test(
      url.hostname,
    )
  );
}

function readFile(attachment: RawAttachment): ParsedWhatsAppMedia | null {
  const type = attachment.type ?? "";
  const url = clean(attachment.payload?.url);
  if (!(type in MIME) || !url || !isMetaFileUrl(url) || attachment.payload?.sticker_id) return null;
  const name = decodeURIComponentSafe(new URL(url).pathname.split("/").pop() ?? "");
  const ending = name.match(/\.([a-z0-9]{2,5})$/i)?.[1].toLowerCase() ?? "";
  const mimeType = (type === "file" ? MIME_BY_ENDING[ending] : undefined) ?? MIME[type];
  return {
    id: url,
    kind: type === "file" ? "document" : (type as "image" | "video" | "audio"),
    mimeType,
    fileName: type === "file" && ending ? name : null,
    voice: type === "audio",
  };
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** What staff read for something that is not a file of the patient. */
function readOther(attachment: RawAttachment): string | null {
  const type = attachment.type ?? "";
  if (attachment.payload?.sticker_id) return "(Sticker)";
  if (type === "share" || type === "fallback" || type === "template") return "(Shared a post)";
  if (type === "reel" || type === "ig_reel") return "(Shared a reel)";
  if (type in MIME) return "(A file that could not be read. Open the chat in the app to see it.)";
  return null;
}

export function parseSocialWebhook(payload: unknown, now = new Date()): ParsedSocialWebhook {
  const result: ParsedSocialWebhook = { messages: [], echoes: [], unsent: [] };
  const body = payload as {
    object?: string;
    entry?: Array<{ id?: string; messaging?: RawEvent[] }>;
  } | null;
  const channel: SocialChannel | null =
    body?.object === "instagram" ? "instagram" : body?.object === "page" ? "facebook" : null;
  if (!channel || !Array.isArray(body?.entry)) return result;

  for (const entry of body.entry) {
    for (const event of Array.isArray(entry?.messaging) ? entry.messaging : []) {
      const message = event?.message;
      const id = clean(message?.mid) ?? clean(event?.postback?.mid);
      if (!id) continue;
      if (message?.is_deleted) {
        result.unsent.push({ channel, id });
        continue;
      }
      const at = event.timestamp ? new Date(event.timestamp) : now;
      const time = (Number.isNaN(at.getTime()) ? now : at).toISOString();
      const from = clean(event.sender?.id);
      const attachments = Array.isArray(message?.attachments) ? message.attachments : [];
      const media = attachments.map(readFile).filter((m) => m !== null);
      const others = attachments.flatMap((a) => (readFile(a) ? [] : (readOther(a) ?? [])));
      const words = [clean(message?.text) ?? clean(event.postback?.title), ...new Set(others)];
      if (message?.is_unsupported) {
        words.push(
          `(Something that ${CHANNEL_LABELS[channel]} does not pass on. Open the chat in the app to see it.)`,
        );
      }
      const text = words.filter(Boolean).join("\n") || null;

      if (message?.is_echo) {
        const to = clean(event.recipient?.id);
        const appId = message.app_id == null ? null : String(message.app_id);
        if (to) {
          result.echoes.push({
            channel,
            id,
            to,
            sentAt: time,
            text: text ?? (media.length ? "(Sent a file)" : null),
            appId,
          });
        }
        continue;
      }
      // Nothing to read, for example a mention of us in a story.
      if (!from || from === entry.id || (!text && !media.length)) continue;
      const referral = message?.referral ?? event.postback?.referral;
      const adId = clean(referral?.ad_id);
      result.messages.push({
        channel,
        id,
        from,
        receivedAt: time,
        text,
        media,
        ad: adId ? { id: adId, title: clean(referral?.ads_context_data?.ad_title) } : null,
        raw: event,
      });
    }
  }
  return result;
}

/** The private place of a file. Meta's message numbers are too long for a file name. */
export async function socialStoragePath(
  caseId: string,
  channel: SocialChannel,
  externalId: string,
  mimeType: string,
): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(externalId));
  const name = [...new Uint8Array(hash)]
    .slice(0, 20)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `cases/${caseId}/${channel}/${name}.${extensionForMime(mimeType)}`;
}
