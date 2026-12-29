/**
 * The promise tracker: the 11 services that every quotation promises, and which of them
 * the patient got (migration 0024). Pure code; the texts come from the quotation itself.
 */

import { SERVICES } from "@/components/quotation/quotation-text";
import { stageIndex } from "./lead-stages";

export const SERVICE_KEYS = [
  "translator",
  "support",
  "opinion",
  "appointments",
  "visa",
  "documents",
  "airport",
  "accommodation",
  "family",
  "followUp",
  "halalFood",
] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];

const SHORT: Record<ServiceKey, string> = {
  translator: "Arabic translator",
  support: "Arabic support 24/7",
  opinion: "Medical opinion and cost estimate",
  appointments: "Hospital and doctor appointments",
  visa: "Visa invitation letters",
  documents: "Documentation support",
  airport: "Airport pickup and drop",
  accommodation: "Help with accommodation",
  family: "Updates to the family in Arabic",
  followUp: "Follow-up at home",
  halalFood: "Halal food and a nearby masjid",
};
export const serviceLabel = (key: string): string => SHORT[key as ServiceKey] ?? key;
/** Word for word what the patient read in the quotation. */
export const servicePromise = (key: ServiceKey): string =>
  SERVICES.find((s) => s.icons.includes(key))?.text.en ?? SHORT[key];

/** What ticks a service by itself. The others are for staff, with a note. */
export const SERVICE_PROOF: Partial<Record<ServiceKey, string>> = {
  opinion: "the hospital's reply or opinion",
  appointments: "the consultation note or the patient's hospital number",
  visa: "the visa invitation letter in the documents",
  airport: "“Pickup confirmed” in the travel checklist",
  accommodation: "“Accommodation booked” in the travel checklist",
  followUp: "a message to the patient after the discharge",
};

export type ServiceTick = { service: string; note: string; by: string | null; at: string };
export type ServiceItem = {
  key: ServiceKey;
  isDone: boolean;
  /** Ticked by proof; otherwise by staff, with their note. */
  isProven: boolean;
  tick: ServiceTick | null;
};

export function serviceItems(
  proven: readonly string[],
  ticks: readonly ServiceTick[],
): ServiceItem[] {
  return SERVICE_KEYS.map((key) => {
    const isProven = proven.includes(key);
    const tick = ticks.find((t) => t.service === key) ?? null;
    return { key, isProven, tick, isDone: isProven || tick !== null };
  });
}

export const isPromised = (stage: string): boolean => stageIndex(stage) >= stageIndex("confirmed");

export type ServiceScore = {
  caseId: string;
  leadId: string;
  name: string;
  stageLabel: string;
  delivered: number;
  missing: ServiceKey[];
  /** When "Journey completed" was reached. */
  completedAt: string | null;
};
export const percentOf = (delivered: number): number =>
  Math.round((100 * delivered) / SERVICE_KEYS.length);

/** The average of the journeys completed in each month (India time), newest first. */
export function monthlyScores(
  scores: readonly ServiceScore[],
): Array<{ month: string; patients: number; percent: number }> {
  const months = new Map<string, number[]>();
  for (const s of scores) {
    if (!s.completedAt) continue;
    const month = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
    }).format(new Date(s.completedAt));
    months.set(month, [...(months.get(month) ?? []), s.delivered]);
  }
  return [...months]
    .map(([month, delivered]) => ({
      month,
      patients: delivered.length,
      percent: percentOf(delivered.reduce((sum, d) => sum + d, 0) / delivered.length),
    }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

/* ---------- the timeline ---------- */

export const SERVICE_ACTION = "service_event";

export function serviceEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  return {
    title: `${serviceLabel(String(change.service))}: ${change.done === true ? "delivered" : "tick removed"}`,
    detail: typeof change.note === "string" ? change.note : null,
    byAi: false,
  };
}
