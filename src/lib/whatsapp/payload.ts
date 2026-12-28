/**
 * Pure parsing of Meta WhatsApp Cloud API webhook payloads into the few fields
 * RiayahOS uses. No network, no secrets: unit-tested with fake fixtures.
 */

export type WhatsAppMediaKind = "image" | "document" | "audio" | "video";

export type ParsedWhatsAppMedia = {
  id: string;
  kind: WhatsAppMediaKind;
  mimeType: string;
  fileName: string | null;
  /** True for push-to-talk voice notes (as opposed to forwarded audio files). */
  voice: boolean;
};

export type ParsedWhatsAppMessage = {
  id: string;
  from: string;
  receivedAt: string;
  type: string;
  profileName: string | null;
  /** Text body, or the caption of a photo, video or document. */
  text: string | null;
  media: ParsedWhatsAppMedia | null;
  /** The ad or post the patient came from; only on the message they sent from it. */
  referral: ParsedReferral | null;
  /** Which of our reply buttons was pressed. */
  buttonId: string | null;
  raw: unknown;
};

/** What Meta says about a click-to-WhatsApp ad or post. */
export type ParsedReferral = {
  /** "ad" or "post". */
  sourceType: string | null;
  sourceId: string | null;
  sourceUrl: string | null;
  headline: string | null;
  clickId: string | null;
};

export type ParsedWhatsAppStatus = {
  id: string;
  status: string;
  timestamp: string;
  raw: unknown;
};

/**
 * A message the business sent from the WhatsApp Business app on the phone
 * (coexistence "message echo"). Recorded as an outgoing reply, never as a lead.
 */
export type ParsedWhatsAppEcho = {
  id: string;
  /** The patient's WhatsApp number the reply went to. */
  to: string;
  sentAt: string;
  type: string;
  /** Text body, or the caption of a photo, video or document. */
  text: string | null;
  raw: unknown;
};

export type ParsedWhatsAppWebhook = {
  messages: ParsedWhatsAppMessage[];
  statuses: ParsedWhatsAppStatus[];
  /** Replies sent from the WhatsApp Business app on the phone. */
  echoes: ParsedWhatsAppEcho[];
  /** Messages skipped on purpose (our own number, reactions, system notices). */
  ignored: number;
};

/** Message types that are not patient enquiries and never create or update a lead. */
const IGNORED_TYPES = new Set(["reaction", "system", "unsupported", "ephemeral", "errors"]);

const DEFAULT_MIME: Record<WhatsAppMediaKind, string> = {
  image: "image/jpeg",
  document: "application/pdf",
  audio: "audio/ogg",
  video: "video/mp4",
};

type RawMedia = {
  id?: string;
  mime_type?: string;
  caption?: string;
  filename?: string;
  voice?: boolean;
};

type RawMessage = {
  id?: string;
  from?: string;
  to?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  image?: RawMedia;
  video?: RawMedia;
  document?: RawMedia;
  audio?: RawMedia;
  button?: { text?: string; payload?: string };
  interactive?: { button_reply?: RawChoice; list_reply?: RawChoice };
  referral?: {
    source_url?: string;
    source_id?: string;
    source_type?: string;
    headline?: string;
    body?: string;
    ctwa_clid?: string;
  };
};

type RawChoice = { id?: string; title?: string };

type RawValue = {
  metadata?: { phone_number_id?: string; display_phone_number?: string };
  contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
  messages?: RawMessage[];
  /** Coexistence: messages sent from the WhatsApp Business app (field "smb_message_echoes"). */
  message_echoes?: RawMessage[];
  statuses?: Array<{ id?: string; status?: string; timestamp?: string }>;
};

type RawPayload = { entry?: Array<{ changes?: Array<{ field?: string; value?: RawValue }> }> };

function digitsOnly(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

export function timestampToIso(timestamp: string | undefined, now = new Date()): string {
  const seconds = Number(timestamp);
  if (!timestamp || !Number.isFinite(seconds)) return now.toISOString();
  return new Date(seconds * 1000).toISOString();
}

function nonEmpty(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function parseMedia(message: RawMessage): ParsedWhatsAppMedia | null {
  const kind = message.type as WhatsAppMediaKind;
  if (!(kind in DEFAULT_MIME)) return null;
  const media = message[kind];
  if (!media?.id) return null;
  return {
    id: media.id,
    kind,
    mimeType: nonEmpty(media.mime_type) ?? DEFAULT_MIME[kind],
    fileName: nonEmpty(media.filename),
    voice: kind === "audio" && media.voice === true,
  };
}

function parseText(message: RawMessage): string | null {
  if (message.type === "text") return nonEmpty(message.text?.body);
  if (message.type === "image") return nonEmpty(message.image?.caption);
  if (message.type === "video") return nonEmpty(message.video?.caption);
  if (message.type === "document") return nonEmpty(message.document?.caption);
  if (message.type === "button") return nonEmpty(message.button?.text);
  if (message.type === "interactive") return nonEmpty(pressedChoice(message)?.title);
  return null;
}

function pressedChoice(message: RawMessage): RawChoice | undefined {
  return message.interactive?.button_reply ?? message.interactive?.list_reply;
}

function parseReferral(message: RawMessage): ParsedReferral | null {
  const from = message.referral;
  if (!from || typeof from !== "object") return null;
  const field = (value: unknown, max: number) =>
    typeof value === "string" ? (nonEmpty(value)?.slice(0, max) ?? null) : null;
  return {
    sourceType: field(from.source_type, 20)?.toLowerCase() ?? null,
    sourceId: field(from.source_id, 100),
    sourceUrl: field(from.source_url, 1000),
    headline: field(from.headline, 300) ?? field(from.body, 300),
    clickId: field(from.ctwa_clid, 500),
  };
}

/**
 * Extracts patient messages, delivery statuses and phone-app replies (echoes)
 * for one business number. Changes for other numbers are skipped, as are
 * messages from our own number.
 */
export function parseWhatsAppWebhook(
  payload: unknown,
  options: { phoneNumberId: string; now?: Date },
): ParsedWhatsAppWebhook {
  const result: ParsedWhatsAppWebhook = { messages: [], statuses: [], echoes: [], ignored: 0 };
  const entries = (payload as RawPayload | null)?.entry;
  if (!Array.isArray(entries)) return result;

  for (const entry of entries) {
    for (const change of entry?.changes ?? []) {
      if (change?.field && change.field !== "messages" && change.field !== "smb_message_echoes") {
        continue;
      }
      const value = change?.value;
      if (!value || value.metadata?.phone_number_id !== options.phoneNumberId) continue;
      const ownNumber = digitsOnly(value.metadata?.display_phone_number);

      for (const echo of value.message_echoes ?? []) {
        if (!echo?.id || !echo.to) continue;
        if (IGNORED_TYPES.has(echo.type ?? "")) {
          result.ignored += 1;
          continue;
        }
        result.echoes.push({
          id: echo.id,
          to: echo.to,
          sentAt: timestampToIso(echo.timestamp, options.now),
          type: echo.type ?? "unknown",
          text: parseText(echo),
          raw: echo,
        });
      }

      for (const message of value.messages ?? []) {
        if (!message?.id || !message.from) continue;
        if (
          IGNORED_TYPES.has(message.type ?? "") ||
          (ownNumber && digitsOnly(message.from) === ownNumber)
        ) {
          result.ignored += 1;
          continue;
        }
        const profileName =
          value.contacts?.find((contact) => contact?.wa_id === message.from)?.profile?.name ?? null;
        result.messages.push({
          id: message.id,
          from: message.from,
          receivedAt: timestampToIso(message.timestamp, options.now),
          type: message.type ?? "unknown",
          profileName: nonEmpty(profileName),
          text: parseText(message),
          media: parseMedia(message),
          referral: parseReferral(message),
          buttonId: nonEmpty(pressedChoice(message)?.id ?? message.button?.payload),
          raw: message,
        });
      }

      for (const status of value.statuses ?? []) {
        if (!status?.id || !status.status) continue;
        result.statuses.push({
          id: status.id,
          status: status.status,
          timestamp: timestampToIso(status.timestamp, options.now),
          raw: status,
        });
      }
    }
  }
  return result;
}

/* ------------------------------------------------------------------ */
/*  Attachment naming                                                  */
/* ------------------------------------------------------------------ */

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/heic": "heic",
  "image/tiff": "tif",
  "audio/ogg": "ogg",
  "audio/opus": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "video/mp4": "mp4",
  "video/3gpp": "3gp",
  "text/plain": "txt",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

export function extensionForMime(mimeType: string): string {
  const base = mimeType.split(";")[0].trim().toLowerCase();
  return (
    EXTENSIONS[base] ??
    base
      .split("/")[1]
      ?.replace(/[^a-z0-9]/g, "")
      .slice(0, 8) ??
    "bin"
  );
}

function safeSegment(value: string, maxLength: number): string {
  return value
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength);
}

/** Private storage path for a WhatsApp file: `cases/{case_id}/whatsapp/{message}.{ext}`. */
export function whatsappStoragePath(caseId: string, messageId: string, mimeType: string): string {
  const name = safeSegment(messageId, 120) || "message";
  return `cases/${caseId}/whatsapp/${name}.${extensionForMime(mimeType)}`;
}

/** File name shown to staff. Keeps the patient's document name when there is one. */
export function whatsappFileName(media: ParsedWhatsAppMedia, receivedAt: string): string {
  const ext = extensionForMime(media.mimeType);
  if (media.fileName) {
    const stem = safeSegment(media.fileName.replace(/\.[^.]*$/, ""), 80);
    if (stem) return `${stem}.${ext}`;
  }
  const label = media.kind === "audio" ? (media.voice ? "voice-note" : "audio") : media.kind;
  const stamp = receivedAt.slice(0, 19).replace(/[-:T]/g, "");
  return `${label}-${stamp}.${ext}`;
}

/** The attachment type label stored with the file. */
export function attachmentTypeFor(media: ParsedWhatsAppMedia): string {
  if (media.kind === "audio") return media.voice ? "voice_note" : "audio";
  if (media.kind === "video") return "video";
  return "report";
}

/** Whether AI can read this kind of file (PDF, common photos, or a voice note to transcribe). */
export function isAiReadable(kind: WhatsAppMediaKind, mimeType: string): boolean {
  if (kind === "audio") return true;
  const base = mimeType.split(";")[0].trim().toLowerCase();
  return [
    "application/pdf",
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/gif",
    "image/webp",
  ].includes(base);
}
