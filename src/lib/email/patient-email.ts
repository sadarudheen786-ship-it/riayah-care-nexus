/** An email to a patient. The subject says nothing about health, hospital or price. */

import { SOCIAL_PROVIDERS } from "@/lib/social/channels";
import { escapeHtml, type BuiltEmail } from "./hospital-email";

/**
 * The source of these emails in "communications". Not "resend": that one means an email
 * to a hospital, and the lists and stage rules leave it out of the patient's chat.
 */
export const PATIENT_EMAIL_PROVIDER = "resend_patient";
/** A PostgREST filter: WhatsApp, Instagram and Facebook, voice notes, and our emails to the patient. */
export const WITH_PATIENT = `channel.in.(whatsapp,voice_note),provider.in.(${[PATIENT_EMAIL_PROVIDER, ...SOCIAL_PROVIDERS].join(",")})`;

export const PATIENT_EMAIL_SUBJECT = "رسالة من رعاية | A message from Riayahcare";

/** The patient's address when it can be written to, else null. */
export function patientEmail(value: unknown): string | null {
  const email = typeof value === "string" ? value.trim() : "";
  return /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;".]{2,}$/.test(email) ? email : null;
}

export function buildPatientEmail(message: string): BuiltEmail {
  const text = message.trim();
  // Each paragraph finds its own direction, so Arabic reads from the right.
  const isArabic = /[\u0600-\u06ff]/.test(text);
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => `<p dir="auto">${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
  const html = `<!DOCTYPE html><html lang="${isArabic ? "ar" : "en"}" dir="${isArabic ? "rtl" : "ltr"}"><head><meta charset="utf-8"></head><body style="font-family:Tahoma,Arial,sans-serif;color:#111827;font-size:16px;line-height:1.7;">
${paragraphs}
</body></html>`;
  return { subject: PATIENT_EMAIL_SUBJECT, html, text };
}
