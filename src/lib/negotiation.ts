/**
 * The negotiation pack: what we did with one hospital in a period, in numbers, and three
 * points to talk about. Admin only, because it shows money. Pure code.
 */

import { daysSince, formatMoney, round2, type MoneyCurrency } from "./finance";

export const NEEDS_MARKET_MIGRATION =
  "This number can be saved once migration 0031 (0031_brand_team_partners.sql) is applied in Supabase.";

export type Sum = { amount: number; currency: MoneyCurrency };

export type PackInput = {
  hospital: string;
  from: string;
  to: string;
  /** Each request for a plan or a price that we sent in the period. */
  requests: { caseId: string; sentAt: string; repliedAt: string | null }[];
  /** Patients with an admission or treatment at this hospital in the period. */
  treated: string[];
  /** The bills of the period, with the commission that belongs to them. */
  bills: {
    bill: Sum;
    expected: Sum;
    received: number;
    /** What is overdue now. */
    overdue: number;
    invoicedOn: string | null;
    /** The day of the last payment, once everything is paid. */
    paidOn: string | null;
  }[];
  complaints: number;
  ratings: number[];
  /** Patients from abroad in a year, as the admin knows it. */
  market: { patientsPerYear: number; source: string | null } | null;
};

export type Pack = {
  hospital: string;
  from: string;
  to: string;
  sent: number;
  treated: number;
  bills: Sum[];
  expected: Sum[];
  received: Sum[];
  overdue: Sum[];
  /** On average, from our invoice to the last payment. */
  daysToPay: { days: number; count: number } | null;
  /** On average, from our email to their answer. */
  replyHours: number | null;
  asked: number;
  answered: number;
  complaints: number;
  rating: { average: number; count: number } | null;
  share: { percent: number; patientsPerYear: number; source: string | null } | null;
  points: string[];
};

function sums(items: Sum[]): Sum[] {
  const byCurrency = new Map<MoneyCurrency, number>();
  for (const { amount, currency } of items) {
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + amount);
  }
  return [...byCurrency]
    .map(([currency, amount]) => ({ currency, amount: round2(amount) }))
    .filter((s) => s.amount > 0);
}
export const sumText = (list: readonly Sum[]) =>
  list.length ? list.map((s) => formatMoney(s.amount, s.currency)).join(" + ") : "None";
const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "5 hours", "3.5 days" */
export function hoursText(hours: number): string {
  if (hours < 1) return "less than 1 hour";
  if (hours < 48) return count(Math.round(hours), "hour");
  return `${Math.round((hours / 24) * 10) / 10} days`;
}

/** What we would like: an answer within a day, a payment within 30 days. */
const GOOD_REPLY_HOURS = 24;
const GOOD_DAYS_TO_PAY = 30;

export function buildPack(input: PackInput): Pack {
  const paid = input.bills.filter((b) => b.invoicedOn && b.paidOn);
  const answered = input.requests.filter((r) => r.repliedAt);
  const days = daysSince(input.from, input.to) + 1;
  const treated = new Set(input.treated).size;
  const pack: Omit<Pack, "points"> = {
    hospital: input.hospital,
    from: input.from,
    to: input.to,
    sent: new Set(input.requests.map((r) => r.caseId)).size,
    treated,
    bills: sums(input.bills.map((b) => b.bill)),
    expected: sums(input.bills.map((b) => b.expected)),
    received: sums(input.bills.map((b) => ({ amount: b.received, currency: b.expected.currency }))),
    overdue: sums(input.bills.map((b) => ({ amount: b.overdue, currency: b.expected.currency }))),
    daysToPay: paid.length
      ? {
          days: Math.round(average(paid.map((b) => daysSince(b.invoicedOn!, b.paidOn!)))),
          count: paid.length,
        }
      : null,
    replyHours: answered.length
      ? average(
          answered.map((r) =>
            Math.max(0, (Date.parse(r.repliedAt!) - Date.parse(r.sentAt)) / 3_600_000),
          ),
        )
      : null,
    asked: input.requests.length,
    answered: answered.length,
    complaints: input.complaints,
    rating: input.ratings.length
      ? {
          average: Math.round(average(input.ratings) * 10) / 10,
          count: input.ratings.length,
        }
      : null,
    share: input.market
      ? {
          percent:
            Math.round((treated / ((input.market.patientsPerYear * days) / 365)) * 1000) / 10,
          patientsPerYear: input.market.patientsPerYear,
          source: input.market.source,
        }
      : null,
  };
  return { ...pack, points: talkingPoints(pack) };
}

/** The three that matter most, each with its number. Fewer when there is nothing to say. */
export function talkingPoints(p: Omit<Pack, "points">): string[] {
  const points: [boolean, () => string][] = [
    [
      p.overdue.length > 0,
      () =>
        `${sumText(p.overdue)} of our commission is overdue. Ask for a payment date for each invoice.`,
    ],
    [
      (p.daysToPay?.days ?? 0) > GOOD_DAYS_TO_PAY,
      () =>
        `They pay after ${p.daysToPay!.days} days on average. Ask for ${GOOD_DAYS_TO_PAY} days in the agreement.`,
    ],
    [
      p.complaints > 0,
      () =>
        `${count(p.complaints, "patient complaint")} in this period. Ask for one named person who solves problems of our patients the same day.`,
    ],
    [
      (p.replyHours ?? 0) > GOOD_REPLY_HOURS,
      () =>
        `They answer our reports after ${hoursText(p.replyHours!)} on average. Ask for a plan and a price within ${GOOD_REPLY_HOURS} hours.`,
    ],
    [
      p.asked - p.answered > 0,
      () =>
        `${p.asked - p.answered} of our ${count(p.asked, "request")} got no answer. Ask who follows them up.`,
    ],
    [
      p.rating !== null && p.rating.average < 4,
      () =>
        `Our patients rate them ${p.rating!.average} of 5. Agree on what they will improve before you send more patients.`,
    ],
    [
      p.treated > 0 && p.bills.length > 0,
      () =>
        `${count(p.treated, "patient")} of ours brought them ${sumText(p.bills)} in bills. Ask for a better package price or commission for this volume.`,
    ],
    [
      (p.share?.percent ?? 0) >= 1,
      () =>
        `About ${p.share!.percent}% of their patients from abroad came through us. Ask to be a preferred partner.`,
    ],
    [
      p.sent > 0,
      () =>
        `We sent ${count(p.sent, "patient")} and ${p.treated} came for treatment. Ask what would help more patients to decide for them, for example a fixed package price.`,
    ],
    [
      (p.rating?.average ?? 0) >= 4,
      () =>
        `Our patients rate them ${p.rating!.average} of 5. Offer to tell more patients about it, in return for better terms.`,
    ],
    [
      p.replyHours !== null && p.replyHours <= GOOD_REPLY_HOURS,
      () =>
        `They answer after ${hoursText(p.replyHours!)} on average. Thank them, and ask to keep it in writing.`,
    ],
    [
      p.daysToPay !== null && p.daysToPay.days <= GOOD_DAYS_TO_PAY,
      () =>
        `They pay after ${count(p.daysToPay!.days, "day")} on average. Thank them, and ask to keep it in the agreement.`,
    ],
  ];
  return points
    .filter(([applies]) => applies)
    .slice(0, 3)
    .map(([, text]) => text());
}
