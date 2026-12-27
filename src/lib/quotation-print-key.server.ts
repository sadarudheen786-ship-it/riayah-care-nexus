/**
 * The short-lived key with which the PDF maker's browser may read one quotation.
 * Signed and not stored: "<quotation id>.<expiry>.<signature>".
 */

import { createHmac, timingSafeEqual } from "node:crypto";

const LIFETIME_MS = 2 * 60_000;

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`quotation-print:v1:${payload}`).digest("hex");
}

export function makePrintKey(quotationId: string, secret: string, now = Date.now()): string {
  const payload = `${quotationId}.${now + LIFETIME_MS}`;
  return `${payload}.${sign(payload, secret)}`;
}

/** The quotation's id, or null for a wrong or expired key. */
export function readPrintKey(key: string, secret: string, now = Date.now()): string | null {
  const [id, expiry, signature, ...rest] = key.split(".");
  if (!secret || !id || !expiry || !signature || rest.length) return null;
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(`${id}.${expiry}`, secret));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return Number(expiry) >= now ? id : null;
}
