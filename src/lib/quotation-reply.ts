/**
 * Fills a quotation from what a hospital wrote in its reply. Pure code: the AI
 * reading itself is in quotation-reply.server.ts. The AI only proposes; here its
 * numbers are compared with the hospital's own words, prices are converted, and
 * everything uncertain becomes a note for staff. Boxes that already have text
 * are never overwritten.
 */

import { z } from "zod";
import type { Bilingual, QuotationCurrency, QuotationPrice } from "./quotation";
import {
  newDraftHospital,
  USD_PER_UNIT,
  type DoctorPhoto,
  type DraftHospital,
  type HospitalPhotos,
  type HospitalProfileForDraft,
  type QuotationDraft,
  type QuotedAmount,
} from "./quotation-draft";

/** Said until a hospital's quotation has been read another way. */
export const NO_EMAIL_REPLY = "No hospital has replied to this lead by email yet.";

/** The largest quotation file staff can upload. */
export const MAX_HOSPITAL_FILE_BYTES = 6_000_000;

/* ---------- what the AI returns ---------- */

/** Never on a patient's document: how the hospital pays or reaches RiayahCare. */
const INTERNAL = /commission|referral (fee|share)|facilitat|revenue shar|service charge for agent/i;

/** Links, addresses and phone numbers do not belong in the quotation's text. */
function cleaned(value: string, max: number): string {
  return value
    .replace(/https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+|\+\d[\d\s-]{7,}\d/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** "MEDICAL MANAGEMENT" as "medical management"; a short word like "CABG" stays. */
function withoutCapitals(text: string): string {
  return /[a-z]/.test(text) || !/[A-Z]{6}/.test(text) ? text : text.toLowerCase();
}

const both = (max: number) =>
  z
    .object({ en: z.string().nullable(), ar: z.string().nullable() })
    .nullable()
    .transform((value): Bilingual | null => {
      const text = withoutCapitals(cleaned(value?.en ?? "", max));
      if (!text || INTERNAL.test(text)) return null;
      const en = text.charAt(0).toUpperCase() + text.slice(1);
      return { en, ar: cleaned(value?.ar ?? "", max) };
    });
/** "Surgery, implant, medicines" as three items, when the Arabic has as many parts. */
function separated(item: Bilingual): Bilingual[] {
  // Only at a comma followed by a space, so "1,000" stays whole; not inside brackets.
  const parts = (text: string) =>
    text
      .split(/[,،;؛]\s+(?![^(]*\))/)
      .map((part) => part.trim())
      .filter(Boolean);
  const [en, ar] = [parts(item.en), parts(item.ar)];
  if (en.length < 2 || en.length !== ar.length) return [item];
  return en.map((text, i) => ({ en: text.charAt(0).toUpperCase() + text.slice(1), ar: ar[i] }));
}
const list = (max: number) =>
  z
    .array(both(300))
    .transform((items) => items.flatMap((item) => (item ? separated(item) : [])).slice(0, max));
const number = z
  .number()
  .nullable()
  .transform((value) => (value !== null && Number.isFinite(value) && value > 0 ? value : null));
const span = z.object({ low: number, high: number });
const cost = z.object({ low: number, high: number, currency: z.string().nullable() });

const staffTexts = z
  .array(z.string())
  .nullish()
  .transform((texts) =>
    (texts ?? [])
      .map((text) => text.trim().slice(0, 300))
      .filter(Boolean)
      .slice(0, 6),
  );

const shortText = z
  .string()
  .nullish()
  .transform((value) => value?.trim().slice(0, 120) || null);

export const hospitalReplySchema = z.object({
  has_quotation: z.boolean(),
  patient_name: shortText,
  patient_uhid: shortText,
  ip_number: shortText,
  treatment_plan: both(300),
  doctor_name: both(300),
  doctor_specialty: both(300),
  doctor_experience_years: number,
  doctor_languages: both(300),
  doctor_bio: both(1500),
  hospital_stay_days: span,
  india_stay_days: span,
  evaluation_cost: cost,
  treatment_cost: cost,
  cost_only_after_evaluation: z.boolean(),
  included: list(20),
  not_included: list(20),
  extra_stay: both(300),
  deposit_and_payment: both(300),
  notes_for_patient: list(8),
  notes_for_staff: staffTexts,
  hospital_questions: staffTexts,
});
export type HospitalReply = z.infer<typeof hospitalReplySchema>;

const object = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const orNull = (schema: unknown) => ({ anyOf: [schema, { type: "null" }] });
const numberJson = orNull({ type: "number" });
const pairJson = object({
  en: orNull({ type: "string" }),
  ar: orNull({ type: "string" }),
});
const pairOrNull = orNull(pairJson);
const pairsJson = { type: "array", items: pairJson };
const spanJson = object({ low: numberJson, high: numberJson });
const costJson = object({
  low: numberJson,
  high: numberJson,
  currency: orNull({ type: "string" }),
});

const replyJsonProperties: Record<keyof HospitalReply, unknown> = {
  has_quotation: { type: "boolean" },
  patient_name: orNull({ type: "string" }),
  patient_uhid: orNull({ type: "string" }),
  ip_number: orNull({ type: "string" }),
  treatment_plan: pairOrNull,
  doctor_name: pairOrNull,
  doctor_specialty: pairOrNull,
  doctor_experience_years: numberJson,
  doctor_languages: pairOrNull,
  doctor_bio: pairOrNull,
  hospital_stay_days: spanJson,
  india_stay_days: spanJson,
  evaluation_cost: costJson,
  treatment_cost: costJson,
  cost_only_after_evaluation: { type: "boolean" },
  included: pairsJson,
  not_included: pairsJson,
  extra_stay: pairOrNull,
  deposit_and_payment: pairOrNull,
  notes_for_patient: pairsJson,
  notes_for_staff: { type: "array", items: { type: "string" } },
  hospital_questions: { type: "array", items: { type: "string" } },
};

/**
 * The reply is read in three parts at the same time: one long answer in two
 * languages takes the AI more than a minute.
 */
const REPLY_PARTS = {
  basics: {
    has_quotation: true,
    patient_name: true,
    patient_uhid: true,
    ip_number: true,
    treatment_plan: true,
    hospital_stay_days: true,
    india_stay_days: true,
    evaluation_cost: true,
    treatment_cost: true,
    cost_only_after_evaluation: true,
    extra_stay: true,
    deposit_and_payment: true,
    notes_for_staff: true,
    hospital_questions: true,
  },
  doctor: {
    doctor_name: true,
    doctor_specialty: true,
    doctor_experience_years: true,
    doctor_languages: true,
    doctor_bio: true,
  },
  lists: { included: true, not_included: true, notes_for_patient: true },
} as const;

const partJson = (part: object) =>
  object(
    Object.fromEntries(
      Object.entries(replyJsonProperties).filter(([property]) => property in part),
    ),
  );
export const replyParts = {
  basics: {
    schema: hospitalReplySchema.pick(REPLY_PARTS.basics),
    jsonSchema: partJson(REPLY_PARTS.basics),
  },
  doctor: {
    schema: hospitalReplySchema.pick(REPLY_PARTS.doctor),
    jsonSchema: partJson(REPLY_PARTS.doctor),
  },
  lists: {
    schema: hospitalReplySchema.pick(REPLY_PARTS.lists),
    jsonSchema: partJson(REPLY_PARTS.lists),
  },
};

export const NO_DOCTOR: Pick<HospitalReply, keyof typeof REPLY_PARTS.doctor> = {
  doctor_name: null,
  doctor_specialty: null,
  doctor_experience_years: null,
  doctor_languages: null,
  doctor_bio: null,
};
export const NO_LISTS: Pick<HospitalReply, keyof typeof REPLY_PARTS.lists> = {
  included: [],
  not_included: [],
  notes_for_patient: [],
};

export const textListSchema = z.object({ texts: z.array(z.string()) });
export const textListJsonSchema = object({
  texts: { type: "array", items: { type: "string" } },
});

/* ---------- numbers ---------- */

/** Every number in the hospital's text: 2,50,000, 2.5 lakh and 250k are all 250000. */
export function mentionedNumbers(source: string): number[] {
  const text = source.toLowerCase().replace(/(\d)[,'\u00a0](?=\d)/g, "$1");
  return [...text.matchAll(/(\d+(?:\.\d+)?)\s*(lakhs?|lacs?|k\b|thousand)?/g)].map((match) => {
    const unit = match[2] ?? "";
    return Number(match[1]) * (/^la/.test(unit) ? 100_000 : unit ? 1000 : 1);
  });
}
export const mentionsNumber = (source: string, value: number): boolean =>
  mentionedNumbers(source).some((said) => Math.abs(said - value) < 0.5);

/** How many US dollars one unit is worth; other currencies are looked up when needed. */
export type UsdRates = Record<string, number>;

/** "US$", "Rs." and "dirhams" as USD, INR and AED. Null when it is not clear. */
export function currencyCode(value: string | null): string | null {
  const text = value?.trim().toUpperCase().replace(/\./g, "") ?? "";
  if (/^(USD|US\$|\$|US DOLLARS?|DOLLARS?)$/.test(text)) return "USD";
  if (/^(INR|RS|₹|RUPEES?|INDIAN RUPEES?)$/.test(text)) return "INR";
  if (/^(AED|DHS?|DIRHAMS?)$/.test(text)) return "AED";
  if (/^(OMR|SAR|KWD|EUR|GBP|QAR|BHD)$/.test(text)) return text;
  return null;
}

type Cost = HospitalReply["treatment_cost"];

function readPrice(
  label: string,
  given: Cost,
  context: { currency: QuotationCurrency; usdPerUnit: number; rates: UsdRates } & Source,
): { price: QuotationPrice | null; notes: string[] } {
  const values = [given.low ?? given.high, given.high ?? given.low].filter(
    (v): v is number => v !== null,
  );
  if (!values.length) return { price: null, notes: [] };
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const code = currencyCode(given.currency);
  const amount = (value: number) => value.toLocaleString("en-US");
  const said = `${code ?? "?"} ${low === high ? amount(low) : `${amount(low)}–${amount(high)}`}`;

  const isFound = [low, high].every((value) => mentionsNumber(context.source, value));
  if (!isFound && !context.hasFiles) {
    return {
      price: null,
      notes: [`${label}: not clear in the hospital's email. Type it yourself.`],
    };
  }
  const usd = code === context.currency ? context.usdPerUnit : code ? context.rates[code] : 0;
  if (!code || !usd || !context.usdPerUnit) {
    return {
      price: null,
      notes: [`${label}: the hospital wrote ${said}. Type the amount in ${context.currency}.`],
    };
  }
  // Rounded up to whole units, so the patient is never told less than the hospital asks.
  const convert = (value: number) =>
    code === context.currency
      ? Math.ceil(value)
      : Math.ceil(Number(((value * usd) / context.usdPerUnit).toFixed(4)));
  const price: QuotationPrice =
    low === high
      ? { kind: "fixed", amount: convert(low) }
      : { kind: "range", low: convert(low), high: convert(high) };
  const shown =
    low === high ? amount(convert(low)) : `${amount(convert(low))}–${amount(convert(high))}`;
  return {
    price,
    notes: [
      `${label}: the hospital wrote ${said}${code === context.currency ? "" : ` = ${shown} ${context.currency}`}.` +
        (isFound ? "" : " It was read from the attached file: compare it."),
    ],
  };
}

/* ---------- filling the form ---------- */

type Source = {
  /** The hospital's own email text. */
  source: string;
  /** Whether attached files were read as well; their text is not in "source". */
  hasFiles: boolean;
};

/** One hospital's reply, as the server returns it. */
export type ReadReply = Source & {
  profile: HospitalProfileForDraft;
  /** This hospital's part of its last quotation. */
  earlier: DraftHospital | null;
  /** Photos of this hospital's doctors in earlier quotations. */
  doctorPhotos: DoctorPhoto[];
  /** A doctor's photo from the hospital's files, as base64. Not stored yet. */
  foundPhoto: string | null;
  reply: HospitalReply;
  rates: UsdRates;
  /** When the reply was fetched for reading. */
  readAt: string;
  notes: string[];
};
export type ReadReplies = {
  replies: ReadReply[];
  /** Arabic for English names and conditions that had none. */
  arabic: Record<string, string>;
  photos: HospitalPhotos;
  /** Dollars for one unit of the quotation's currency, when the draft had no rate yet. */
  exchangeRate: { usdPerUnit: number; asOf: string } | null;
  /** Said when something could not be read. */
  problems: string[];
};

const isBlank = (text: Bilingual) => !text.en.trim() && !text.ar.trim();
/** The reply's text for an empty box; a box with text in either language stays as it is. */
const fill = (now: Bilingual, read: Bilingual | null) => (read && isBlank(now) ? read : now);
const whole = (value: number | null) => (value === null ? null : Math.min(365, Math.ceil(value)));

function readDays(
  now: { low: number; high?: number },
  read: { low: number | null; high: number | null },
) {
  const low = whole(read.low ?? read.high);
  const high = whole(read.high ?? read.low);
  if (now.low > 0 || !low || !high) return now;
  return low === high ? { low } : { low: Math.min(low, high), high: Math.max(low, high) };
}

/** False when no part of the two names is alike: perhaps another patient's file. */
function maySharePatient(written: string, patient: Bilingual): boolean {
  const parts = (name: string) =>
    name
      .toLowerCase()
      .split(/[^\p{L}]+/u)
      .filter((part) => part.length > 2 && !/^(mrs|miss|bin|ibn|bint|test)$/.test(part));
  // Without vowels, because "Hussien" and "Hussain" are the same name.
  const bones = (part: string) =>
    part[0] +
    part
      .slice(1)
      .replace(/[aeiouy]/g, "")
      .replace(/(.)\1/g, "$1");
  const known = [...parts(patient.en), ...parts(patient.ar)].map(bones);
  const given = parts(written).map(bones);
  // Nothing to compare, e.g. the patient's name is not filled in yet.
  return !known.length || !given.length || given.some((part) => known.includes(part));
}

/** True when the doctor's photo is not known yet, but the hospital sent one. */
export function hasNewPhoto(read: ReadReply): boolean {
  const name = read.reply.doctor_name?.en ?? "";
  return Boolean(
    read.foundPhoto && name && !read.doctorPhotos.some((photo) => isSameName(photo.name, name)),
  );
}

/** "Dr. Arun Nair" and "dr arun nair" are the same doctor; an empty name is nobody. */
export function isSameName(a: string, b: string): boolean {
  const plain = (name: string) =>
    name
      .toLowerCase()
      .replace(/^\s*(dr|prof)\b\.?/, "")
      .replace(/[^\p{L}]/gu, "");
  return plain(a) !== "" && plain(a) === plain(b);
}

const isEmptyPrice = (price: QuotationPrice) =>
  (price.kind === "fixed" && price.amount === 0) ||
  (price.kind === "range" && price.low === 0 && price.high === 0);

function fillHospital(
  current: DraftHospital | null,
  read: ReadReply,
  draft: QuotationDraft,
): { hospital: DraftHospital; notes: string[] } {
  const { reply, earlier } = read;
  const notes = [...read.notes];
  if (reply.patient_name && !maySharePatient(reply.patient_name, draft.patient.name)) {
    notes.unshift(`The patient's name there is "${reply.patient_name}". Is it the same person?`);
  }
  let hospital = current;
  if (!hospital) {
    hospital = newDraftHospital(read.profile, earlier);
    // What the hospital says now goes before what an earlier quotation said.
    const blank = { en: "", ar: "" };
    const isSameDoctor =
      reply.doctor_name && isSameName(reply.doctor_name.en, hospital.doctor.name.en);
    if (reply.doctor_name && !isSameDoctor) {
      hospital.doctor = {
        name: blank,
        specialty: blank,
        yearsOfExperience: 0,
        languages: blank,
        bio: blank,
      };
    } else if (!reply.doctor_name && earlier) {
      notes.push("Doctor: not in the reply, so taken from this hospital's last quotation.");
    }
    if (reply.included.length) hospital.inclusions = [];
    else if (earlier) notes.push("Included items: taken from this hospital's last quotation.");
    if (reply.not_included.length) hospital.exclusions = [];
    if (reply.deposit_and_payment) hospital.paymentPolicy = blank;
  }

  const context = {
    currency: draft.currency,
    usdPerUnit: draft.exchangeRate.usdPerUnit,
    rates: read.rates,
    source: read.source,
    hasFiles: read.hasFiles,
  };
  const { doctor } = hospital;
  const doctorName = fill(doctor.name, reply.doctor_name);
  const photoPath =
    doctor.photoPath ??
    read.doctorPhotos.find((photo) => isSameName(photo.name, doctorName.en))?.path;
  const next: DraftHospital = {
    ...hospital,
    doctor: {
      ...(photoPath ? { photoPath } : {}),
      name: doctorName,
      specialty: fill(doctor.specialty, reply.doctor_specialty),
      yearsOfExperience:
        doctor.yearsOfExperience || Math.min(80, Math.floor(reply.doctor_experience_years ?? 0)),
      languages: fill(doctor.languages, reply.doctor_languages),
      bio: fill(doctor.bio, reply.doctor_bio),
    },
    treatmentPlan: fill(hospital.treatmentPlan, reply.treatment_plan),
    stayInHospital: readDays(hospital.stayInHospital, reply.hospital_stay_days),
    stayInIndia: readDays(hospital.stayInIndia, reply.india_stay_days),
    inclusions: hospital.inclusions.length ? hospital.inclusions : reply.included,
    exclusions: hospital.exclusions.length ? hospital.exclusions : reply.not_included,
    extraStay: fill(hospital.extraStay, reply.extra_stay),
    paymentPolicy: fill(hospital.paymentPolicy, reply.deposit_and_payment),
    notes: current ? hospital.notes : [...hospital.notes, ...reply.notes_for_patient].slice(0, 10),
  };
  if (isEmptyPrice(hospital.evaluationCost)) {
    const { price, notes: said } = readPrice("Evaluation cost", reply.evaluation_cost, context);
    notes.push(...said);
    if (price) next.evaluationCost = price;
  }
  if (isEmptyPrice(hospital.treatmentCost)) {
    const { price, notes: said } = readPrice("Treatment cost", reply.treatment_cost, context);
    notes.push(...said);
    if (price) next.treatmentCost = price;
    else if (reply.cost_only_after_evaluation && !said.length) {
      next.treatmentCost = { kind: "after_evaluation" };
      notes.push("Treatment cost: the hospital gives it only after the evaluation.");
    }
  }
  notes.push(
    ...reply.hospital_questions.map((question) => `The hospital asks: ${question}`),
    ...reply.notes_for_staff,
  );
  return { hospital: next, notes };
}

const MAX_HOSPITALS = 3;

/** What the hospital said, kept as it said it, so that a later change is noticed. */
function quotedBy(read: ReadReply): QuotationDraft["quoted"][number] {
  const amount = ({ low, high, currency }: Cost): QuotedAmount | null => {
    const values = [low ?? high, high ?? low].filter((v): v is number => v !== null);
    const code = currencyCode(currency);
    const isFound = read.hasFiles || values.every((v) => mentionsNumber(read.source, v));
    if (!values.length || !code || !isFound) return null;
    return { low: Math.min(...values), high: Math.max(...values), currency: code };
  };
  return {
    hospitalId: read.profile.id,
    evaluation: amount(read.reply.evaluation_cost),
    treatment: amount(read.reply.treatment_cost),
    doctor: read.reply.doctor_name?.en ?? null,
    readAt: read.readAt,
  };
}

/** The draft with everything read from the hospitals, waiting to be checked by staff. */
export function applyReplies(current: QuotationDraft, read: ReadReplies): QuotationDraft {
  const draft =
    current.exchangeRate.usdPerUnit > 0 || !read.exchangeRate
      ? current
      : { ...current, exchangeRate: read.exchangeRate };
  const arabic = (text: Bilingual): Bilingual =>
    text.en.trim() && !text.ar.trim() && read.arabic[text.en.trim()]
      ? { ...text, ar: read.arabic[text.en.trim()].slice(0, 300) }
      : text;
  const hospitals = [...draft.hospitals];
  const notes: string[] = [];
  for (const reply of read.replies) {
    const index = hospitals.findIndex((h) => h.id === reply.profile.id);
    if (index < 0 && hospitals.length >= MAX_HOSPITALS) {
      notes.push(`${reply.profile.name}: not added, because three hospitals are the most.`);
      continue;
    }
    const filled = fillHospital(hospitals[index] ?? null, reply, draft);
    if (index < 0) hospitals.push(filled.hospital);
    else hospitals[index] = filled.hospital;
    notes.push(...filled.notes.map((note) => `${reply.profile.name}: ${note}`));
  }
  return {
    ...draft,
    patient: {
      name: arabic(draft.patient.name),
      country: arabic(draft.patient.country),
      condition: arabic(draft.patient.condition),
    },
    hospitals: hospitals.map((h) => ({ ...h, name: arabic(h.name), city: arabic(h.city) })),
    review: {
      needed: true,
      // What is still unchecked from an earlier reading stays.
      notes: [...new Set([...notes, ...read.problems, ...draft.review.notes])]
        .filter((note) => note !== NO_EMAIL_REPLY || !read.replies.length)
        .map((note) => note.slice(0, 500))
        .slice(0, 40),
    },
    quoted: [
      ...read.replies.map(quotedBy),
      ...draft.quoted.filter((q) => !read.replies.some((r) => r.profile.id === q.hospitalId)),
    ].slice(0, 10),
  };
}

/** English texts of the draft and the new hospitals that still need Arabic. */
export function textsNeedingArabic(
  draft: QuotationDraft,
  profiles: HospitalProfileForDraft[],
): string[] {
  const pairs: Bilingual[] = [
    draft.patient.name,
    draft.patient.country,
    draft.patient.condition,
    ...draft.hospitals.flatMap((h) => [h.name, h.city]),
    ...profiles.flatMap((p) => [
      { en: p.name, ar: p.wording.nameAr },
      { en: p.city ?? p.country, ar: p.wording.cityAr },
    ]),
  ];
  return [...new Set(pairs.filter((p) => p.en.trim() && !p.ar.trim()).map((p) => p.en.trim()))];
}

/** Rates known without looking them up. */
export const FIXED_USD_RATES: UsdRates = {
  USD: 1,
  ...Object.fromEntries(Object.entries(USD_PER_UNIT).filter(([, rate]) => rate > 0)),
};
