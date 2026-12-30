/**
 * The protocol for a serious complication of a patient in India: what has to be done, who did
 * it and when. The hospital decides about the treatment; nothing here does. Pure code.
 */

import { z } from "zod";
import { countryOf } from "./retention";

// Its own text: finance.ts imports the timeline, which imports this file.
export const NEEDS_PROTOCOL_MIGRATION =
  "This starts once migration 0029 (0029_finance_and_risk.sql) is applied in Supabase.";
export const COMPLICATION_ACTION = "complication";
export const UPDATE_HOURS = 6;
const UPDATE_MS = UPDATE_HOURS * 3_600_000;

export const PROTOCOL_STEPS = {
  owner_called: "Owner called",
  doctor_contacted: "Treating doctor or international desk contacted",
  family_informed: "Family informed",
  embassy_contacted: "Embassy contacted",
  documents_saved: "All documents saved",
} as const;
export type ProtocolStep = keyof typeof PROTOCOL_STEPS;
export const STEP_KEYS = Object.keys(PROTOCOL_STEPS) as [ProtocolStep, ...ProtocolStep[]];
const isStep = (value: unknown): value is ProtocolStep => STEP_KEYS.includes(value as ProtocolStep);

/** When the next news from the hospital has to be written down. */
export function nextUpdateAt(startedAt: string, updates: readonly string[]): string {
  const last = Math.max(Date.parse(startedAt), ...updates.map((u) => Date.parse(u)));
  return new Date(last + UPDATE_MS).toISOString();
}

/** The owner gets an email, and again every 6 hours as long as nothing is written down. */
export function isReminderDue(
  p: { startedAt: string; updates: readonly string[]; remindedAt: string | null },
  now: Date,
): boolean {
  const due = Date.parse(nextUpdateAt(p.startedAt, p.updates));
  const last = p.remindedAt ? Date.parse(p.remindedAt) + UPDATE_MS : 0;
  return now.getTime() >= Math.max(due, last);
}

/** "2 h 5 min" */
export function duration(minutes: number): string {
  const [h, m] = [Math.floor(minutes / 60), Math.round(minutes) % 60];
  return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
}

/** The first message to the family: no diagnosis, no promise, and who explains the condition. */
export function familyText(name: string | null): { ar: string; en: string } {
  return {
    ar: `السلام عليكم، معكم فريق رعاية. نبلغكم إن الفريق الطبي في المستشفى يتابع حالة ${name ?? "المريض"} الحين، واحنا على تواصل معهم. الطبيب المعالج هو اللي يشرح لكم الحالة والعلاج، وبنساعدكم تتواصلون معه. أي جديد يوصلنا من المستشفى بنبلغكم فيه، وإذا عندكم أي سؤال كلمونا.`,
    en: `Hello, this is the Riayahcare team. We want to let you know that the hospital's medical team is attending to ${name ?? "the patient"} now, and we are in contact with them. The treating doctor is the one who explains the condition and the treatment, and we will help you to reach the doctor. We will pass on any news we get from the hospital. If you have any question, write to us.`,
  };
}

/* ---------- the embassies ---------- */

const line = (max: number) => z.string().trim().max(max);
export const embassySchema = z.object({
  country: line(60).min(2, "Enter the country."),
  name: line(160).min(2, "Enter the name of the embassy or consulate."),
  phone: line(60),
  email: line(160),
  note: line(300),
});
export type Embassy = z.infer<typeof embassySchema>;
export const embassiesSchema = z.array(embassySchema).max(60);

export function readEmbassies(value: unknown): Embassy[] {
  const read = embassiesSchema.safeParse((value as { list?: unknown } | null)?.list);
  return read.success ? read.data : [];
}

/** The contacts for the patient's own country, and the name of that country. */
export function embassiesFor(
  list: readonly Embassy[],
  person: { nationality: string | null; residence: string | null; phone: string | null },
): { country: string | null; contacts: Embassy[] } {
  const known = countryOf(person);
  const country = known ?? person.nationality ?? person.residence;
  const same = (entered: string) =>
    known
      ? countryOf({ nationality: entered, residence: null, phone: null }) === known
      : entered.toLowerCase() === country?.trim().toLowerCase();
  return { country, contacts: list.filter((e) => same(e.country)) };
}

/* ---------- the timeline ---------- */

export function complicationEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const detail = typeof change.detail === "string" ? change.detail : null;
  const event = (title: string) => ({ title, detail, byAi: false });
  switch (change.event) {
    case "started":
      return event(
        `Serious complication: protocol started${change.from === "alert" ? " from an alert" : ""}`,
      );
    case "update":
      return event("Serious complication: news from the hospital");
    case "closed":
      return event("Serious complication: protocol closed");
    default: {
      const step = isStep(change.step) ? PROTOCOL_STEPS[change.step] : "Step";
      const how =
        change.state === "open"
          ? " (taken back)"
          : change.state === "not_needed"
            ? " (not needed)"
            : "";
      return event(`Serious complication: ${step.toLowerCase()}${how}`);
    }
  }
}
