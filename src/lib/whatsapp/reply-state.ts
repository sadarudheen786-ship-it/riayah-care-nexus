/**
 * Pure decision logic for automatic WhatsApp replies. Per lead the conversation
 * moves new -> welcomed -> report_received; each reply is sent at most once per
 * conversation, and a contact silent for 30+ days starts a new conversation.
 */

import type { AutoReplyKind, ReplyLanguage } from "@/lib/whatsapp-replies";

export type ConversationStage = "new" | "welcomed" | "report_received";

export type ConversationState = {
  state: ConversationStage;
  language: ReplyLanguage | null;
  welcomed_at: string | null;
  report_ack_at: string | null;
  last_inbound_at: string;
  version: number;
};

export type InboundForReply = {
  type: string;
  text: string | null;
  /** A PDF, photo or other document arrived (treated as a report). */
  hasReport: boolean;
  receivedAt: string;
  /** A person of ours wrote to this patient in the last weeks: no welcome is needed. */
  isKnown?: boolean;
};

export type ReplyDecision = {
  replies: AutoReplyKind[];
  language: ReplyLanguage;
  /** The first automatic message of this conversation. */
  isFirst: boolean;
  /** The state to store, or null when this message does not touch the conversation. */
  next: Omit<ConversationState, "version"> | null;
};

export const QUIET_DAYS_BEFORE_NEW_CONVERSATION = 30;
/** Meta allows free-form replies for 24 hours after the patient's last message; keep a margin. */
export const REPLY_WINDOW_HOURS = 23;

/** Two automatic messages right after each other read like a machine. */
export const MINUTES_BETWEEN_REPLIES = 2;

/** Patient message types that count as a real message in the conversation. */
const CONVERSATION_TYPES = new Set([
  "text",
  "image",
  "document",
  "audio",
  "video",
  "sticker",
  "location",
  "contacts",
  "interactive",
  "button",
]);

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

export function detectLanguage(text: string | null | undefined): ReplyLanguage | null {
  if (!text?.trim()) return null;
  if (ARABIC_SCRIPT.test(text)) return "ar";
  // "👍" or "1" says nothing about the language.
  return /\p{L}/u.test(text) ? "en" : null;
}

const HOUR = 3_600_000;

export function decideAutoReplies(
  previous: ConversationState | null,
  inbound: InboundForReply,
  now: Date,
): ReplyDecision {
  const language = detectLanguage(inbound.text) ?? previous?.language ?? "ar";
  if (!CONVERSATION_TYPES.has(inbound.type)) {
    return { replies: [], language, isFirst: false, next: null };
  }

  const receivedMs = new Date(inbound.receivedAt).getTime();
  const ageMs = now.getTime() - receivedMs;
  const insideWindow =
    Number.isFinite(receivedMs) && ageMs < REPLY_WINDOW_HOURS * HOUR && ageMs > -5 * 60_000;

  const lastInboundMs = previous ? new Date(previous.last_inbound_at).getTime() : NaN;
  const startsNewConversation =
    !previous ||
    !Number.isFinite(lastInboundMs) ||
    receivedMs - lastInboundMs >= QUIET_DAYS_BEFORE_NEW_CONVERSATION * 24 * HOUR;

  const current = startsNewConversation
    ? { state: "new" as ConversationStage, welcomed_at: null, report_ack_at: null }
    : {
        state: previous.state,
        welcomed_at: previous.welcomed_at,
        report_ack_at: previous.report_ack_at,
      };

  const replies: AutoReplyKind[] = [];
  if (insideWindow) {
    if (inbound.hasReport && !current.report_ack_at) {
      // A report as the very first message gets the acknowledgement only:
      // asking for the report they just sent would read oddly. When the welcome went out a
      // moment ago, nothing more is sent; staff see the report.
      const welcomedMs = current.welcomed_at ? new Date(current.welcomed_at).getTime() : NaN;
      if (!(now.getTime() - welcomedMs < MINUTES_BETWEEN_REPLIES * 60_000)) {
        replies.push("report_received");
      }
    } else if (current.state === "new" && !current.welcomed_at && !inbound.isKnown) {
      replies.push("welcome");
    }
  }

  const sentAt = now.toISOString();
  const lastInbound =
    previous && !startsNewConversation && lastInboundMs > receivedMs
      ? previous.last_inbound_at
      : inbound.receivedAt;

  return {
    replies,
    language,
    isFirst: !current.welcomed_at && !current.report_ack_at && !inbound.isKnown,
    next: {
      state: replies.includes("report_received")
        ? "report_received"
        : replies.includes("welcome")
          ? "welcomed"
          : current.state,
      language,
      welcomed_at: replies.includes("welcome") ? sentAt : current.welcomed_at,
      report_ack_at: replies.includes("report_received") ? sentAt : current.report_ack_at,
      last_inbound_at: lastInbound,
    },
  };
}
