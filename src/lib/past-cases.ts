/**
 * Earlier patients who are like the one staff look at. For staff only: nothing of it goes
 * to a patient or to the AI, because one patient's price and outcome say nothing certain
 * about another's. Pure code; the rows are read in past-cases.server.ts.
 */

import { similarity } from "./doctor-opinions";

export const MAX_PAST_CASES = 5;
export const MIN_PAST_CASES = 2;
export const NOT_ENOUGH = "Not enough past cases yet";

export type CaseLikeness = {
  condition: string;
  specialty: string | null;
  /** The treatment plan of the quotation. */
  treatment: string;
};

const same = (a: string | null, b: string | null) =>
  Boolean(a?.trim()) && a!.trim().toLowerCase() === b?.trim().toLowerCase();

/**
 * 0 when the two are not alike. A condition with most of its words the same is enough by
 * itself; one that shares fewer words also needs the same specialty or treatment.
 */
export function likeness(one: CaseLikeness, two: CaseLikeness): number {
  const condition = similarity(one.condition, two.condition);
  const isSameField =
    same(one.specialty, two.specialty) || similarity(one.treatment, two.treatment) > 0.5;
  if (condition > 0.5) return condition + (isSameField ? 1 : 0);
  return condition >= 0.33 && isSameField ? condition : 0;
}

/** The most alike first, then the newest. */
export function mostAlike<T extends CaseLikeness & { endedOn: string }>(
  wanted: CaseLikeness,
  past: readonly T[],
): T[] {
  return past
    .map((item) => ({ item, score: likeness(wanted, item) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || b.item.endedOn.localeCompare(a.item.endedOn))
    .slice(0, MAX_PAST_CASES)
    .map(({ item }) => item);
}

/** Never the exact age: "50 to 59". */
export function ageBand(age: number | null): string | null {
  if (age === null || !Number.isFinite(age) || age < 0 || age > 120) return null;
  if (age < 18) return "Under 18";
  if (age < 30) return "18 to 29";
  if (age >= 80) return "80 or older";
  const from = Math.floor(age / 10) * 10;
  return `${from} to ${from + 9}`;
}

/** Days between two dates in India, or null when one is missing or they cannot be right. */
export function stayDays(admittedOn: string | null, dischargedOn: string | null): number | null {
  if (!admittedOn || !dischargedOn) return null;
  const days = Math.round((Date.parse(dischargedOn) - Date.parse(admittedOn)) / 86_400_000);
  return days >= 0 && days <= 365 ? days : null;
}

export const stayText = (days: number | null) =>
  days === null ? null : days === 0 ? "Same day" : `${days} ${days === 1 ? "day" : "days"}`;

export type PastCase = {
  leadId: string;
  condition: string;
  country: string | null;
  ageBand: string | null;
  hospital: string | null;
  /** What the hospital quoted for the treatment. Never RiayahCare's own fee. */
  price: string | null;
  stay: string | null;
  hadComplication: boolean;
  /** 1 to 5, what the patient gave last. */
  score: number | null;
};
