/**
 * Instagram and Facebook messages: which chat a message belongs to, until when Meta allows a
 * reply, and how a long text is divided. Pure code, used on the page and on the server.
 */

export const PATIENT_CHANNELS = ["whatsapp", "instagram", "facebook"] as const;
export type PatientChannel = (typeof PATIENT_CHANNELS)[number];
export type SocialChannel = Exclude<PatientChannel, "whatsapp">;

export const CHANNEL_LABELS: Record<PatientChannel, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  facebook: "Facebook",
};

/** The source of these messages in "communications" and "lead_intake_events". */
export const SOCIAL_PROVIDER: Record<SocialChannel, string> = {
  instagram: "meta_instagram",
  facebook: "meta_page",
};
export const SOCIAL_PROVIDERS: readonly string[] = Object.values(SOCIAL_PROVIDER);

export function socialChannel(provider: unknown): SocialChannel | null {
  return provider === SOCIAL_PROVIDER.instagram
    ? "instagram"
    : provider === SOCIAL_PROVIDER.facebook
      ? "facebook"
      : null;
}

/** The same for the source of a file. */
export function socialChannelOf(source: unknown): SocialChannel | null {
  return source === "instagram" || source === "facebook" ? source : null;
}

/** The patient's chat a saved message belongs to; null for emails, notes and hospitals. */
export function chatChannel(channel: unknown, provider: unknown): PatientChannel | null {
  return (
    socialChannel(provider) ??
    (channel === "whatsapp" || channel === "voice_note" ? "whatsapp" : null)
  );
}

/** The icon of a lead: a lead from a form or an ad there counts as well. */
export function sourceChannel(source: string | null | undefined): PatientChannel | null {
  if (!source) return null;
  if (source === "whatsapp") return "whatsapp";
  if (source.startsWith("instagram")) return "instagram";
  return source.startsWith("facebook") || source === "messenger" ? "facebook" : null;
}

/* ---------- until when a reply is allowed ---------- */

const HOUR_MS = 3_600_000;
export const WINDOW_MS = 24 * HOUR_MS;
/** With Meta's Human Agent approval, for what a person writes by hand. */
export const HUMAN_AGENT_MS = 7 * 24 * HOUR_MS;

export type ReplyWindow = {
  channel: PatientChannel;
  /** Null when Meta takes no reply from here any more. */
  until: string | null;
  /** The 24 hours are over: only a person may answer, for 7 days. */
  isHumanAgent: boolean;
};

export function replyWindow(
  channel: PatientChannel,
  lastAt: string,
  hasHumanAgent: boolean,
  now = new Date(),
): ReplyWindow {
  const last = Date.parse(lastAt);
  const isOpen = (ms: number) => last + ms > now.getTime();
  const isHumanAgent =
    channel !== "whatsapp" && hasHumanAgent && !isOpen(WINDOW_MS) && isOpen(HUMAN_AGENT_MS);
  const ms = isHumanAgent ? HUMAN_AGENT_MS : WINDOW_MS;
  return {
    channel,
    until: isOpen(ms) ? new Date(last + ms).toISOString() : null,
    isHumanAgent,
  };
}

/** One window for each chat the patient wrote in, the newest first. */
export function replyWindows(
  messages: ReadonlyArray<{
    channel: PatientChannel | null;
    direction: string;
    occurredAt: string;
  }>,
  hasHumanAgent: boolean,
  now = new Date(),
): ReplyWindow[] {
  const last = new Map<PatientChannel, string>();
  for (const m of messages) {
    if (!m.channel || m.direction === "outgoing" || m.direction === "outbound") continue;
    const known = last.get(m.channel);
    if (!known || Date.parse(m.occurredAt) > Date.parse(known)) last.set(m.channel, m.occurredAt);
  }
  return [...last]
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1]))
    .map(([channel, at]) => replyWindow(channel, at, hasHumanAgent, now));
}

/** "6 d 3 h", "23 h 5 min" or "4 min"; null when the time is over. */
export function timeLeft(until: string, now = new Date()): string | null {
  const ms = Date.parse(until) - now.getTime();
  if (!(ms > 0)) return null;
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)} d ${hours % 24} h`;
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

/* ---------- long texts ---------- */

/** Instagram takes 1,000 bytes in a message (about 500 Arabic letters), Messenger 2,000 letters. */
const fits: Record<SocialChannel, (text: string) => boolean> = {
  instagram: (text) => new TextEncoder().encode(text).byteLength <= 1000,
  facebook: (text) => text.length <= 2000,
};

/** The text as the messages it goes out in, cut between paragraphs, lines or words. */
export function messageParts(text: string, channel: SocialChannel): string[] {
  const isShort = fits[channel];
  const parts: string[] = [];
  let rest = text.trim();
  while (rest && !isShort(rest)) {
    // The longest beginning that still fits, never in the middle of a letter.
    let [low, high] = [1, rest.length];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (isShort(rest.slice(0, middle))) low = middle;
      else high = middle - 1;
    }
    if (/[\uD800-\uDBFF]/.test(rest[low - 1])) low -= 1;
    const start = rest.slice(0, low + 1);
    const cut =
      [/\n\s*\n/g, /\n/g, /\s/g]
        .map((mark) => Math.max(0, ...[...start.matchAll(mark)].map((m) => m.index)))
        .find((at) => at > low / 3) ?? low;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}
