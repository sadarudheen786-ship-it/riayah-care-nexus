/** Short-lived keys that are signed and not stored: "<id>.<expiry>.<signature>". */

import { createHmac, timingSafeEqual } from "node:crypto";

export function hmacHex(text: string, secret: string): string {
  return createHmac("sha256", secret).update(text).digest("hex");
}

/** `purpose` keeps a key for one thing from opening another. */
export function makeSignedKey(
  purpose: string,
  id: string,
  options: { secret: string; lifetimeMs: number; now?: number },
): string {
  const payload = `${id}.${(options.now ?? Date.now()) + options.lifetimeMs}`;
  return `${payload}.${hmacHex(`${purpose}:${payload}`, options.secret)}`;
}

/** The id, or null for a wrong or expired key. */
export function readSignedKey(
  purpose: string,
  key: string,
  secret: string,
  now = Date.now(),
): string | null {
  const [id, expiry, signature, ...rest] = key.split(".");
  if (!secret || !id || !expiry || !signature || rest.length) return null;
  const given = Buffer.from(signature);
  const expected = Buffer.from(hmacHex(`${purpose}:${id}.${expiry}`, secret));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return Number(expiry) >= now ? id : null;
}
