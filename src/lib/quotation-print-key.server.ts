/** The short-lived key with which the PDF maker's browser may read one quotation. */

import { makeSignedKey, readSignedKey } from "./signed-key.server";

const PURPOSE = "quotation-print:v1";
const LIFETIME_MS = 2 * 60_000;

export function makePrintKey(quotationId: string, secret: string, now = Date.now()): string {
  return makeSignedKey(PURPOSE, quotationId, { secret, lifetimeMs: LIFETIME_MS, now });
}

/** The quotation's id, or null for a wrong or expired key. */
export function readPrintKey(key: string, secret: string, now = Date.now()): string | null {
  return readSignedKey(PURPOSE, key, secret, now);
}
