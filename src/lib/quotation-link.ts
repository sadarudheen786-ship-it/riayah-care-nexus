/**
 * A patient's private link to a quotation: /q/<token>. Pure code, shared by the
 * staff form, the patient page and the server.
 */

import type { QuotationDraft } from "./quotation-draft";
import { missingItems } from "./quotation-draft";
import { whatsappLink, type QuotationLanguage } from "./quotation";

/** What the database makes (migration 0017). Anything else is not looked up. */
export const LINK_TOKEN = /^[0-9a-f]{64}$/;

export function patientLinkUrl(origin: string, token: string): string {
  return `${origin}/q/${token}`;
}

/**
 * True after the "valid until" date. Counted in UTC, so the link lasts until the
 * early morning after that date in the Gulf and never stops too early in Europe.
 */
export function isExpired(validUntil: string, now = new Date()): boolean {
  return validUntil < now.toISOString().slice(0, 10);
}

/** Whether a patient may see the quotation as it is saved now. */
export function patientAccess(
  draft: QuotationDraft,
  now = new Date(),
): "ok" | "expired" | "updating" {
  if (isExpired(draft.validUntil, now)) return "expired";
  return missingItems(draft).length ? "updating" : "ok";
}

/** The message staff send with the link. It names no condition or hospital. */
export function linkMessage(
  { patient, primaryLanguage }: Pick<QuotationDraft, "patient" | "primaryLanguage">,
  url: string,
): string {
  const messages: Record<QuotationLanguage, string> = {
    ar: `مرحبًا ${patient.name.ar}، عرض السعر الخاص بك من «رعاية» جاهز:`,
    en: `Hello ${patient.name.en}, your quotation from Riayahcare is ready:`,
  };
  return `${messages[primaryLanguage]}\n${url}`;
}

/** The message that goes with the PDF. */
export function pdfMessage({
  patient,
  primaryLanguage,
}: Pick<QuotationDraft, "patient" | "primaryLanguage">): string {
  return primaryLanguage === "ar"
    ? `مرحبًا ${patient.name.ar}، مرفق عرض السعر الخاص بك من «رعاية».`
    : `Hello ${patient.name.en}, here is your quotation from Riayahcare.`;
}

/** Opens the patient's chat; without a full number WhatsApp asks whom to send it to. */
export function sendLink(phone: string | null, message: string): string {
  return whatsappLink(phone ?? "", message);
}

/** A number WhatsApp can open: with its country code, or null. */
export function whatsappNumber(whatsapp: string | null, phone: string | null): string | null {
  const international = (value: string | null) =>
    value && /^\s*(\+|00)/.test(value) ? value.replace(/\D/g, "").replace(/^00/, "") : null;
  // WhatsApp's own numbers always carry the country code, often without the "+".
  const own = whatsapp?.replace(/\D/g, "").replace(/^00/, "") ?? "";
  const found = own.length >= 11 && !own.startsWith("0") ? own : international(whatsapp);
  return found || international(phone);
}
