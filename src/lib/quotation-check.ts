/**
 * The quotation checker: what must be right before a quotation goes to a patient. Pure
 * code, no AI. The server runs it on the saved version (quotation-check.server.ts).
 */

import type { Bilingual, QuotationPrice } from "./quotation";
import type { DraftHospital, QuotationDraft, QuotedAmount } from "./quotation-draft";
import { isExpired } from "./quotation-link";
import { currencyCode, isSameName, mentionedNumbers, type UsdRates } from "./quotation-reply";

export type QuotationFix =
  | { kind: "rate"; usdPerUnit: number; asOf: string }
  /** Goes to a part of the form; see fixAnchor. */
  | { kind: "field"; anchor: string }
  /** Reads the hospital's reply again. */
  | { kind: "reply" };
export type QuotationProblem = {
  /** Stays the same for the same problem, so an admin's exception covers just that one. */
  key: string;
  text: string;
  fix: QuotationFix;
  /** An admin cannot let this one pass: the patient's page would not open. */
  isFinal?: boolean;
};

export type CheckFacts = {
  today: string;
  /** Today's dollars per unit; a currency that could not be looked up is not in it. */
  rates: UsdRates;
  hospitals: Array<{
    id: string;
    /** Null: not in the list of hospitals any more. */
    name: Bilingual | null;
    /** Newest first; empty when the hospital did not answer by email. */
    emails: string[];
    newestEmailAt: string | null;
    /** This hospital's doctors, oldest first. */
    doctors: string[];
  }>;
};

export type PartOfForm = "costs" | "doctor" | "covers" | "details" | "plan";
export const fixAnchor = {
  patient: "quotation-patient",
  greeting: "quotation-greeting",
  dates: "quotation-dates",
  hospital: (index: number, part: PartOfForm) => `quotation-hospital-${index}-${part}`,
};

/* ---------- numbers in both languages ---------- */

/** The numbers in a text, whatever the digits: "٢٬٥٠٠" and "2,500" are both 2500. */
export function numbersIn(text: string): string[] {
  const plain = text
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/٫/g, ".")
    .replace(/(\d)[,٬،'\u00a0](?=\d)/g, "$1")
    .replace(/24\s*\/\s*7/g, "")
    // "L4-L5", "3D" and "2nd" are names, not amounts.
    .replace(/[A-Za-z]-?\d+(?:\.\d+)?|\d+(?:d|st|nd|rd|th)\b/gi, " ");
  return [...plain.matchAll(/\d+(?:\.\d+)?/g)].map((m) => String(Number(m[0]))).sort();
}

/** Numbers that only one language has. Arabic has words for one and two ("يومين"). */
export function differentNumbers({ en, ar }: Bilingual): string[] {
  const [left, right] = [numbersIn(en), numbersIn(ar)];
  const only = (a: string[], b: string[]) => {
    const rest = [...b];
    return a.filter((n) => {
      const at = rest.indexOf(n);
      if (at >= 0) rest.splice(at, 1);
      return at < 0;
    });
  };
  return [...only(left, right), ...only(right, left)].filter((n) => n !== "1" && n !== "2");
}

/* ---------- our own fees ---------- */

const OWN_FEE = [
  /\bservice fees?\b|\bcommissions?\b|\bfacilitat(?:ion|or'?s?) (?:fee|charge)|\b(?:coordination|agency|agent|handling|referral) (?:fee|charge)/i,
  /\bria?ya?h ?care\b[^.]{0,30}\b(?:fees?|charges?)\b/i,
  /عمول[ةه]|رسوم (?:ال)?(?:خدمة|خدمات|تنسيق|وساطة|وكالة)|(?:رسوم|أتعاب) (?:شركة )?رعاية/,
];
const namesOwnFee = ({ en, ar }: Bilingual) =>
  OWN_FEE.some((pattern) => pattern.test(en) || pattern.test(ar));

/* ---------- amounts ---------- */

/** Exchange rates move a little between the reply and today. */
const TOLERANCE = 0.02;
const amountsOf = (price: QuotationPrice): number[] =>
  price.kind === "fixed" ? [price.amount] : price.kind === "range" ? [price.low, price.high] : [];
const money = (amounts: number[]) =>
  [...new Set(amounts)].map((a) => a.toLocaleString("en-US")).join("–");

function isSameAmount(
  shown: number,
  said: number,
  code: string,
  draft: QuotationDraft,
  rates: UsdRates,
): boolean {
  if (code === draft.currency) return Math.abs(shown - Math.ceil(said)) < 1;
  const unit = rates[draft.currency] ?? draft.exchangeRate.usdPerUnit;
  if (!rates[code] || !unit) return false;
  const converted = (said * rates[code]) / unit;
  return Math.abs(shown - converted) <= Math.max(1, converted * TOLERANCE);
}

function currenciesIn(text: string): string[] {
  const found = [
    ...text.matchAll(
      /US\$|\$|₹|\b(?:USD|INR|Rs|rupees?|AED|Dhs?|dirhams?|OMR|SAR|KWD|EUR|GBP|QAR|BHD|dollars?)(?![a-z])/gi,
    ),
  ].flatMap((m) => currencyCode(m[0]) ?? []);
  if (/\bla(?:kh|c)s?\b/i.test(text)) found.push("INR");
  return found.length ? [...new Set(found)] : ["INR", "USD"];
}

/** Whether every amount can be traced to a number in the hospital's own emails. */
function isInEmails(
  amounts: number[],
  emails: string[],
  draft: QuotationDraft,
  rates: UsdRates,
): boolean {
  const text = emails.join("\n");
  const codes = currenciesIn(text);
  const said = mentionedNumbers(text);
  return amounts.every((shown) =>
    said.some((value) => codes.some((code) => isSameAmount(shown, value, code, draft, rates))),
  );
}

/* ---------- names ---------- */

const plainName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/[^\p{L}\p{N}]/gu, "");
const isSameText = (a: string, b: string) => plainName(a) === plainName(b);

/** One or two letters apart, like "Nair" and "Nayr". */
function isNearlySame(a: string, b: string): boolean {
  const [x, y] = [a, b].map((name) => plainName(name.replace(/^\s*(dr|prof)\b\.?/i, "")));
  if (x === y || Math.min(x.length, y.length) < 6 || Math.abs(x.length - y.length) > 2) {
    return false;
  }
  let row = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= y.length; j += 1) {
      next.push(
        Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1)),
      );
    }
    row = next;
  }
  return row[y.length] <= 2;
}

/* ---------- the check ---------- */

/** Every text of a hospital that the patient reads, with where it stands in the form. */
function textsOf(h: DraftHospital): Array<[PartOfForm, string, Bilingual]> {
  const lines = (part: PartOfForm, label: string, items: Bilingual[]) =>
    items.map((item, i): [PartOfForm, string, Bilingual] => [part, `${label} ${i + 1}`, item]);
  return [
    ["plan", "treatment plan", h.treatmentPlan],
    ["costs", "extra stay", h.extraStay],
    ["costs", "deposit and payment", h.paymentPolicy],
    ["doctor", "doctor's specialty", h.doctor.specialty],
    ["doctor", "about the doctor", h.doctor.bio],
    ...lines("covers", "included item", h.inclusions),
    ...lines("covers", "not included item", h.exclusions),
    ...lines("covers", "note", h.notes),
    ["details", "about the hospital", h.about],
    ...lines("details", "centre of excellence", h.centresOfExcellence),
  ];
}

export function checkQuotation(draft: QuotationDraft, facts: CheckFacts): QuotationProblem[] {
  const problems: QuotationProblem[] = [];
  const field = (anchor: string): QuotationFix => ({ kind: "field", anchor });
  const add = (key: string, text: string, fix: QuotationFix, isFinal = false) =>
    problems.push({ key, text, fix, ...(isFinal ? { isFinal } : {}) });

  if (isExpired(draft.validUntil, new Date(`${facts.today}T12:00:00Z`))) {
    add("expired", 'The "valid until" date has passed.', field(fixAnchor.dates), true);
  }

  const { currency, exchangeRate, patient } = draft;
  const rate = Number((facts.rates[currency] ?? 0).toFixed(4));
  const rateFix: QuotationFix = rate
    ? { kind: "rate", usdPerUnit: rate, asOf: facts.today }
    : field(fixAnchor.dates);
  if (rate && Math.abs(exchangeRate.usdPerUnit - rate) > rate * 0.005) {
    add(
      "rate",
      `The exchange rate is not today's: 1 ${currency} is ${rate} US dollars, not ${exchangeRate.usdPerUnit}.`,
      rateFix,
    );
  } else if (exchangeRate.asOf !== facts.today) {
    add("rate", `The exchange rate was last checked on ${exchangeRate.asOf}, not today.`, rateFix);
  }

  const compare = (key: string, label: string, text: Bilingual, anchor: string) => {
    const numbers = differentNumbers(text);
    if (numbers.length) {
      add(
        `numbers:${key}`,
        `${label}: the Arabic and the English do not show the same numbers (${numbers.join(", ")}).`,
        field(anchor),
      );
    }
    if (namesOwnFee(text)) {
      add(`fee:${key}`, `${label}: it names a service fee or a commission.`, field(anchor));
    }
  };
  compare("condition", "Condition", patient.condition, fixAnchor.patient);
  compare("prepared", "Prepared by", draft.preparedBy, fixAnchor.greeting);

  draft.hospitals.forEach((hospital, index) => {
    const { id, name } = hospital;
    const at = (part: PartOfForm) => field(fixAnchor.hospital(index, part));
    const known = facts.hospitals.find((h) => h.id === id);
    const quoted = draft.quoted.find((q) => q.hospitalId === id);
    const emails = known?.emails ?? [];
    const label = name.en || `Hospital ${index + 1}`;

    if (!known?.name) {
      add(`hospital:${id}`, `${label} is not in your list of hospitals any more.`, at("details"));
    } else {
      if (!isSameText(name.en, known.name.en)) {
        add(
          `hospital:${id}`,
          `The hospital is called "${known.name.en}" in its profile, not "${name.en}".`,
          at("details"),
        );
      }
      if (known.name.ar.trim() && !isSameText(name.ar, known.name.ar)) {
        add(
          `hospital-ar:${id}`,
          `${label}: the Arabic name in its profile is "${known.name.ar}", not "${name.ar}".`,
          at("details"),
        );
      }
    }

    const doctor = hospital.doctor.name.en;
    const doctors = known?.doctors ?? [];
    if (quoted?.doctor && !isSameName(quoted.doctor, doctor)) {
      add(
        `doctor:${id}`,
        `${label}: the hospital's reply names ${quoted.doctor}, not ${doctor || "nobody"}.`,
        at("doctor"),
      );
    } else if (!quoted?.doctor && doctor) {
      const place = doctors.findIndex((d) => isSameName(d, doctor));
      // A wrong spelling joins the list when the quotation is saved: the older one counts.
      const older = doctors.slice(0, place < 0 ? undefined : place);
      const similar = older.find((d) => isNearlySame(d, doctor));
      if (similar) {
        add(
          `doctor:${id}`,
          `${label}: this hospital's doctor is ${similar}. Is ${doctor} the same person?`,
          at("doctor"),
        );
      } else if (place < 0) {
        add(`doctor:${id}`, `${label}: ${doctor} is not in this hospital's profile.`, at("doctor"));
      }
    }

    if (
      quoted &&
      known?.newestEmailAt &&
      Date.parse(known.newestEmailAt) > Date.parse(quoted.readAt)
    ) {
      add(
        `newer:${id}:${known.newestEmailAt}`,
        `${label} wrote again after the amounts were read. Read the reply again.`,
        { kind: "reply" },
      );
    }
    const costs: Array<[string, string, QuotationPrice, QuotedAmount | null | undefined]> = [
      ["evaluation", "evaluation cost", hospital.evaluationCost, quoted?.evaluation],
      ["treatment", "treatment cost", hospital.treatmentCost, quoted?.treatment],
    ];
    for (const [key, what, price, said] of costs) {
      const shown = amountsOf(price);
      const text = `${currency} ${money(shown)}`;
      if (said) {
        const same =
          shown.length > 0 &&
          isSameAmount(shown[0], said.low, said.currency, draft, facts.rates) &&
          isSameAmount(shown[shown.length - 1], said.high, said.currency, draft, facts.rates);
        if (!same) {
          add(
            `amount:${key}:${id}`,
            `${label}, ${what}: the hospital wrote ${said.currency} ${money([said.low, said.high])}. The quotation says ${
              shown.length ? text : "that it comes after the evaluation"
            }.`,
            at("costs"),
          );
        }
      } else if (shown.length && !isInEmails(shown, emails, draft, facts.rates)) {
        add(
          `amount:${key}:${id}`,
          emails.length || quoted
            ? `${label}, ${what}: ${text} is not in the hospital's reply.`
            : `${label}, ${what}: there is no reply from the hospital to compare ${text} with.`,
          // Reading it again would change nothing when the reply has no such cost.
          quoted ? at("costs") : { kind: "reply" },
        );
      }
    }

    for (const [part, what, value] of textsOf(hospital)) {
      compare(`${id}:${what}`, `${label}, ${what}`, value, fixAnchor.hospital(index, part));
    }
  });
  return problems;
}

/* ---------- the timeline ---------- */

export const EXCEPTION_ACTION = "quotation_exception";

export function exceptionEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const list = Array.isArray(change.problems) ? change.problems.map(String) : [];
  return {
    title: `Admin allowed quotation ${String(change.number ?? "")} with open problems`,
    detail: [`Reason: ${String(change.reason ?? "")}`, ...list].join(" · "),
    byAi: false,
  };
}
