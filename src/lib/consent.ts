/**
 * The patient's consent to share the reports with hospitals (migration 0024). Pure code:
 * which words are a yes, and what the pages say. The question itself is a fixed text that
 * an admin approved in Settings, Agents; the AI has no part in this.
 */

import { readChoiceText } from "./calls";

export const NEEDS_QUALITY_MIGRATION =
  "This starts once migration 0024 (0024_quality_and_consent.sql) is applied in Supabase.";

/* ---------- the patient's answer ---------- */

export const CONSENT_BUTTON = "consent:yes";
const YES =
  /^(?:(?:نعم|اي نعم|ايه|ايوه|ايوا|yes) ?)?(?:موافق|موافقه|موافقين|اوافق|نوافق|انا موافق|انا موافقه|i agree|we agree|agree|agreed)?$/;

/** Only a clear yes and nothing else: "yes, but not to all" is for a person to read. */
export function saysYes(text: string | null, buttonId: string | null): boolean {
  if (buttonId) return buttonId === CONSENT_BUTTON;
  const said = readChoiceText(text)
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f]/gu, "")
    .replace(/(?: (?:please|thanks|thank you|شكرا|لو سمحتوا|ان شاء الله))+\s*$/, "")
    .trim();
  return said !== "" && YES.test(said);
}

/* ---------- for the pages ---------- */

export type ConsentStatus = {
  state: "given" | "asked" | "missing";
  /** With a hospital since before the rule: only a warning, nothing is blocked. */
  isWarningOnly: boolean;
  askedAt: string | null;
  givenAt: string | null;
  method: "whatsapp" | "phone" | "form" | null;
  /** The patient's words, or the note about the call. */
  proof: string | null;
  recordedBy: string | null;
  /** An admin approved the question, so it can be sent. */
  canAsk: boolean;
};

export const mayShareReports = (c: Pick<ConsentStatus, "state" | "isWarningOnly">) =>
  c.state === "given" || c.isWarningOnly;

export const CONSENT_LABEL: Record<ConsentStatus["state"], string> = {
  given: "Consent given",
  asked: "Consent asked, no answer yet",
  missing: "Consent missing",
};

export const CONSENT_METHOD: Record<NonNullable<ConsentStatus["method"]>, string> = {
  whatsapp: "on WhatsApp",
  phone: "by phone",
  form: "in the form",
};

/* ---------- the timeline ---------- */

export const CONSENT_ACTION = "consent_event";

export function consentEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const title =
    change.event === "asked"
      ? "Asked the patient for consent to share the reports"
      : change.event === "removed"
        ? "Consent to share the reports removed"
        : change.method === "phone"
          ? "Consent to share the reports: agreed by phone"
          : change.method === "form"
            ? "Consent to share the reports: the box in the form was ticked"
            : "Consent to share the reports: the patient answered yes";
  return { title, detail: text(change.words) ?? text(change.note), byAi: false };
}
