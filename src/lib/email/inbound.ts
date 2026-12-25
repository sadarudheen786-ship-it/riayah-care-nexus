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

/** Keeps the new part of a reply: cuts at "On … wrote:", "-----Original Message-----" or quoted lines. */
export function stripQuotedReply(text: string | null | undefined, maxLength = 8000): string {
  if (!text) return "";
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (
      /^on\s.+wrote:$/i.test(trimmed) ||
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
