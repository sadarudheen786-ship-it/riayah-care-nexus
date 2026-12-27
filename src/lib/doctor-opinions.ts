/**
 * What doctors answered on earlier leads: the numbers on the Doctors pages and the
 * similar past cases on a lead. Pure code. For staff only: a past answer is a
 * guide for planning, never a treatment plan for another patient.
 */

import type { DraftHospital, QuotationDraft } from "./quotation-draft";
import { currencyCode, FIXED_USD_RATES, type HospitalReply } from "./quotation-reply";

export type Span = { low: number; high: number };

export type OpinionDetails = {
  plan: string | null;
  cost: (Span & { currency: string }) | null;
  hospitalDays: Span | null;
  indiaDays: Span | null;
};

export type PastOpinion = OpinionDetails & {
  id: string;
  leadId: string;
  /** The lead's own condition. */
  condition: string;
  doctor: { id: string; name: string } | null;
  hospital: string;
  questions: string[];
  /** Staff compared it with what the hospital wrote. */
  isChecked: boolean;
  answeredAt: string;
};

function span(low: number | null | undefined, high: number | null | undefined): Span | null {
  const values = [low, high].filter((v): v is number => typeof v === "number" && v > 0);
  return values.length ? { low: Math.min(...values), high: Math.max(...values) } : null;
}
const wholeDays = (days: Span | null) =>
  days && { low: Math.min(365, Math.ceil(days.low)), high: Math.min(365, Math.ceil(days.high)) };

export function detailsFromReply(reply: HospitalReply): OpinionDetails {
  const cost = span(reply.treatment_cost.low, reply.treatment_cost.high);
  const currency = currencyCode(reply.treatment_cost.currency);
  return {
    plan: reply.treatment_plan?.en ?? null,
    cost: cost && currency ? { ...cost, currency } : null,
    hospitalDays: wholeDays(span(reply.hospital_stay_days.low, reply.hospital_stay_days.high)),
    indiaDays: wholeDays(span(reply.india_stay_days.low, reply.india_stay_days.high)),
  };
}

export function detailsFromDraft(
  hospital: DraftHospital,
  currency: QuotationDraft["currency"],
): OpinionDetails {
  const price = hospital.treatmentCost;
  const cost =
    price.kind === "fixed"
      ? span(price.amount, price.amount)
      : price.kind === "range"
        ? span(price.low, price.high)
        : null;
  return {
    plan: hospital.treatmentPlan.en.trim() || null,
    cost: cost && { ...cost, currency },
    hospitalDays: span(hospital.stayInHospital.low, hospital.stayInHospital.high),
    indiaDays: span(hospital.stayInIndia.low, hospital.stayInIndia.high),
  };
}

/** "OMR 250–300", "5 days" */
export function spanText({ low, high }: Span): string {
  const amount = (value: number) => value.toLocaleString("en-US");
  return low === high ? amount(low) : `${amount(low)}–${amount(high)}`;
}
export const daysText = (days: Span) => `${spanText(days)} ${days.high === 1 ? "day" : "days"}`;

/* ---------- similar cases ---------- */

/** Words that say nothing about which illness it is. */
const GENERAL = new Set(
  `the and with for from has had his her not known patient history case type due both
  severe mild moderate acute chronic advanced early late recurrent suspected possible left right
  bilateral upper lower grade stage pain disease disorder syndrome condition problem treatment
  surgery operation replacement management evaluation opinion report total old new years year
  benign test`.split(/\s+/),
);
/** Everyday and medical words for the same thing. */
const SAME: Record<string, string> = {
  carcinoma: "cancer",
  malignant: "cancer",
  malignancy: "cancer",
  renal: "kidney",
  nephro: "kidney",
  cardiac: "heart",
  coronary: "heart",
  cad: "heart",
  hepatic: "liver",
  cirrhosis: "liver",
  gastric: "stomach",
  pulmonary: "lung",
  mammary: "breast",
  disc: "spine",
  disk: "spine",
  lumbar: "spine",
  spinal: "spine",
  cervix: "cervical",
  colorectal: "colon",
  osteoarthritis: "arthritis",
};

function keyWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2 && !GENERAL.has(word))
      .map((word) => (SAME[word] ?? word).replace(/s$/, "")),
  );
}

/** 0 to 1: how much of the shorter condition is also in the other one. */
export function similarity(a: string, b: string): number {
  const [one, two] = [keyWords(a), keyWords(b)];
  if (!one.size || !two.size) return 0;
  const shared = [...one].filter((word) => two.has(word)).length;
  return shared / Math.min(one.size, two.size);
}

/** The most alike first; checked and newer answers go before others. */
export function similarOpinions(condition: string, past: PastOpinion[], max = 6): PastOpinion[] {
  return (
    past
      .filter((o) => o.plan || o.cost)
      .map((opinion) => ({ opinion, score: similarity(condition, opinion.condition) }))
      // Half is not enough: "knee arthritis" and "knee ligament tear" share only the knee.
      .filter(({ score }) => score > 0.5)
      .sort(
        (a, b) =>
          b.score - a.score ||
          Number(b.opinion.isChecked) - Number(a.opinion.isChecked) ||
          b.opinion.answeredAt.localeCompare(a.opinion.answeredAt),
      )
      .slice(0, max)
      .map(({ opinion }) => opinion)
  );
}

const widest = (spans: Array<Span | null>): Span | null => {
  const known = spans.filter((s): s is Span => s !== null);
  return known.length
    ? { low: Math.min(...known.map((s) => s.low)), high: Math.max(...known.map((s) => s.high)) }
    : null;
};

/** What to expect, from the checked answers only; costs in US dollars. */
export function expectation(opinions: PastOpinion[]) {
  const checked = opinions.filter((o) => o.isChecked);
  const inDollars = checked.map(({ cost }) => {
    const rate = cost ? FIXED_USD_RATES[cost.currency] : undefined;
    return cost && rate
      ? { low: Math.round(cost.low * rate), high: Math.round(cost.high * rate) }
      : null;
  });
  return {
    count: checked.length,
    plans: [...new Set(checked.flatMap((o) => (o.plan ? [o.plan] : [])))].slice(0, 3),
    costUsd: widest(inDollars),
    hospitalDays: widest(checked.map((o) => o.hospitalDays)),
    indiaDays: widest(checked.map((o) => o.indiaDays)),
  };
}
