/**
 * Pure helpers for hospital replies that reach the CRM by email:
 * webhook signature checks (Svix, as used by Resend), Lead ID lookup in the
 * subject, address parsing and trimming of quoted earlier messages.
 */

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type SignatureHeaders = {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
};

/** Reads Svix headers ("svix-*" or the standard "webhook-*" names). */
export function signatureHeaders(headers: Headers): SignatureHeaders {
  return {
    id: headers.get("svix-id") ?? headers.get("webhook-id"),
    timestamp: headers.get("svix-timestamp") ?? headers.get("webhook-timestamp"),
    signature: headers.get("svix-signature") ?? headers.get("webhook-signature"),
  };
}

/**
 * Checks a Svix webhook signature: HMAC-SHA256 over "id.timestamp.body" with
 * the base64 secret after "whsec_". Rejects timestamps more than 5 minutes off.
 */
export async function verifySvixSignature(params: {
  secret: string;
  headers: SignatureHeaders;
  body: string;
  nowSeconds?: number;
}): Promise<boolean> {
  const { id, timestamp, signature } = params.headers;
  if (!id || !timestamp || !signature) return false;
  const seconds = Number(timestamp);
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(seconds) || Math.abs(now - seconds) > 300) return false;

  const secret = params.secret.startsWith("whsec_") ? params.secret.slice(6) : params.secret;
  let keyBytes: Uint8Array<ArrayBuffer>;
  try {
    keyBytes = base64ToBytes(secret);
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${id}.${timestamp}.${params.body}`),
  );
  const expected = bytesToBase64(new Uint8Array(mac));
  return signature
    .split(" ")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("v1,"))
    .some((part) => timingSafeEqual(part.slice(3), expected));
}

/** Finds a RiayahCare Lead ID such as RC-24122608 (or the RC-1a2b3c4d fallback) in text. */
export function findLeadId(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = text.match(/\bRC-(\d{8,}|[0-9a-f]{8})\b/i);
  return match ? `RC-${match[1]}` : null;
}

/** "Desk <desk@hospital.com>" → "desk@hospital.com" (lower case). */
export function emailAddressOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const inside = value.match(/<([^>]+)>/)?.[1] ?? value;
  const address = inside.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) ? address : null;
}

export function emailDomainOf(address: string | null): string | null {
  return address?.split("@")[1] ?? null;
}

/* ------------------------------------------------------------------ */
/*  Which hospital request a reply answers                             */
/* ------------------------------------------------------------------ */

/**
 * The reference each hospital request email carries in its References header,
 * e.g. <hospital-request-UUID@riayahcare.com>. Email apps copy References into
 * replies, so a reply names the request it answers.
 */
export function requestThreadToken(requestId: string): string {
  return `<hospital-request-${requestId.toLowerCase()}@riayahcare.com>`;
}

/** Request ids named in a reply's In-Reply-To / References text. */
export function referencedRequestIds(threadHeaders: string | null | undefined): string[] {
  if (!threadHeaders) return [];
  const ids = new Set<string>();
  const pattern =
    /hospital-request-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})@/gi;
  for (const match of threadHeaders.matchAll(pattern)) ids.add(match[1].toLowerCase());
  return [...ids];
}

export type HospitalRequestCandidate = {
  id: string;
  to_email: string;
  status: string;
  sent_at: string;
  provider_message_id: string | null;
};

/**
 * Picks the request a reply answers. First by its In-Reply-To / References
 * headers (our request reference, or Resend's id for the sent email). Otherwise
 * the most recent request to exactly the sender's address that is still
 * waiting ("sent"); a request already marked replied is never picked this way.
 */
export function pickRepliedRequest<T extends HospitalRequestCandidate>(params: {
  threadHeaders: string | null;
  senders: string[];
  requests: T[];
}): T | null {
  const thread = (params.threadHeaders ?? "").toLowerCase();
  if (thread) {
    const ids = new Set(referencedRequestIds(thread));
    const byHeader = params.requests.find(
      (r) =>
        ids.has(r.id.toLowerCase()) ||
        (!!r.provider_message_id &&
          r.provider_message_id.length >= 16 &&
          thread.includes(r.provider_message_id.toLowerCase())),
    );
    if (byHeader) return byHeader;
  }
  const senders = params.senders.map((s) => s.trim().toLowerCase());
  const waiting = params.requests.filter(
    (r) => r.status === "sent" && senders.includes(r.to_email.trim().toLowerCase()),
  );
  waiting.sort((a, b) => Date.parse(b.sent_at) - Date.parse(a.sent_at));
  return waiting[0] ?? null;
}

/* ------------------------------------------------------------------ */
/*  Reply text                                                         */
/* ------------------------------------------------------------------ */

const WEEKDAY = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/i;
const YEAR = /\b(19|20)\d{2}\b/;
const TIME = /\b\d{1,2}[:.]\d{2}\b/;

/**
 * The "On <date>, <name> <address> wrote:" line above a quoted message, also
 * when an email app wraps it over several lines or it is cut off before "wrote:".
 */
function isReplyAttribution(lines: string[], index: number): boolean {
  const line = lines[index].trim();
  if (!/^on\s/i.test(line)) return false;
  const dated = YEAR.test(line) || TIME.test(line);
  if (!dated && !WEEKDAY.test(line)) return false;
  const window = lines.slice(index, index + 3).map((l) => l.trim());
  if (window.some((l) => /wrote:?\s*$/i.test(l))) return true;
  if (dated && /<|@/.test(window.join(" "))) return true;
  // Cut off at the very end of the text, e.g. "On Thu, 25 Dec 2026 at 16:49 Sadarudheen".
  const nothingAfter = lines
    .slice(index + 1)
    .join("")
    .trim();
  return nothingAfter === "" && dated && WEEKDAY.test(line);
}

/** Keeps the new part of a reply: cuts at "On … wrote:", "-----Original Message-----" or quoted lines. */
export function stripQuotedReply(text: string | null | undefined, maxLength = 8000): string {
  if (!text) return "";
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const kept: string[] = [];
  for (const [index, line] of lines.entries()) {
    const trimmed = line.trim();
    if (
      isReplyAttribution(lines, index) ||
      /^-{2,}\s*original message\s*-{2,}$/i.test(trimmed) ||
      (/^from:\s.+/i.test(trimmed) && kept.length > 0) ||
      /^_{5,}$/.test(trimmed)
    ) {
      break;
    }
    if (trimmed.startsWith(">")) continue;
    kept.push(line);
  }
  const result = kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return result.length > maxLength ? `${result.slice(0, maxLength - 1)}…` : result;
}
