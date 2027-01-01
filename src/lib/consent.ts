/**
 * The consent step is gone (migration 0032). What was asked and answered before stays in the
 * timeline of those leads: these are its words.
 */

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
