/**
 * The part of a patient quotation that staff fill in and that is stored
 * (patient_quotations.document), with its starting values and what is still
 * missing before it may go to a patient. Pure code, shared by form and server.
 *
 * There is deliberately no field for Riayahcare's own fees.
 */

import { z } from "zod";
import { COMPANY_CONTACT, QUOTATION_PREPARED_BY } from "./company-links";
import {
  hasText,
  type Bilingual,
  type Quotation,
  type QuotationCurrency,
  type QuotationPrice,
} from "./quotation";

const line = z.string().max(300);
const paragraph = z.string().max(1500);
const bilingual = z.object({ en: line, ar: line });
const bilingualLong = z.object({ en: paragraph, ar: paragraph });
/** For fields added later: quotations saved before them read as not filled in. */
const addedLater = bilingual.default({ en: "", ar: "" });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Whole numbers only, because the document shows no decimals. 0 means not filled in. */
const amount = z.number().int().min(0).max(100_000_000);
const days = z.object({
  low: z.number().int().min(0).max(365),
  high: z.number().int().min(0).max(365).optional(),
});
const givenPrice = [
  z.object({ kind: z.literal("fixed"), amount }),
  z.object({ kind: z.literal("range"), low: amount, high: amount }),
] as const;
const price = z.discriminatedUnion("kind", [
  ...givenPrice,
  z.object({ kind: z.literal("after_evaluation") }),
]);

/** Hospital wording kept on the hospital's profile (hospitals.quotation_details). */
export const hospitalWordingSchema = z.object({
  nameAr: line.default(""),
  cityAr: line.default(""),
  about: bilingualLong.default({ en: "", ar: "" }),
  centres: z.array(bilingual).max(12).default([]),
  /** Said to patients only when somebody marked it on the hospital's page. */
  halal_food: z.boolean().default(false),
  prayer_room: z.boolean().default(false),
  pageUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => !v || /^https:\/\/\S+$/.test(v), "Use a full address starting with https://")
    .default(""),
});
export type HospitalWording = z.infer<typeof hospitalWordingSchema>;

export function parseHospitalWording(value: unknown): HospitalWording {
  const parsed = hospitalWordingSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : hospitalWordingSchema.parse({});
}

/** "<hospital id>/doctor-<random id>.jpg" */
export const DOCTOR_PHOTO_PATH = /^[0-9a-f-]{36}\/doctor-[0-9a-f-]{36}\.(jpg|png|webp)$/;
export type DoctorPhoto = { name: string; path: string };

const draftHospital = z.object({
  id: z.string().uuid(),
  name: bilingual,
  city: bilingual,
  accreditations: z.array(z.string().max(80)).max(20),
  about: bilingualLong,
  centresOfExcellence: z.array(bilingual).max(12),
  halalFood: z.boolean().optional(),
  prayerRoom: z.boolean().optional(),
  pageUrl: z.string().max(500).optional(),
  doctor: z.object({
    /** In the private hospital-photos bucket. Only a doctor's photo can be named here. */
    photoPath: z.string().max(200).regex(DOCTOR_PHOTO_PATH).optional(),
    name: bilingual,
    specialty: bilingual,
    yearsOfExperience: z.number().int().min(0).max(80),
    languages: bilingual,
    bio: bilingualLong,
  }),
  treatmentPlan: bilingual,
  stayInHospital: days,
  stayInIndia: days,
  evaluationCost: price,
  treatmentCost: price,
  inclusions: z.array(bilingual).max(20),
  exclusions: z.array(bilingual).max(20),
  extraStay: addedLater,
  paymentPolicy: addedLater,
  notes: z.array(bilingual).max(10),
});

/** What a hospital asked for, in its own currency. */
const quotedAmount = z.object({
  low: z.number().positive(),
  high: z.number().positive(),
  currency: z.string().length(3),
});
export type QuotedAmount = z.infer<typeof quotedAmount>;
const quotedHospital = z.object({
  hospitalId: z.string().uuid(),
  evaluation: quotedAmount.nullable(),
  treatment: quotedAmount.nullable(),
  doctor: z.string().max(300).nullable(),
  readAt: z.string().max(40),
});

export const quotationDraftSchema = z.object({
  /** Quotations saved before this choice existed were English first. */
  primaryLanguage: z.enum(["ar", "en"]).default("en"),
  preparedBy: addedLater,
  issuedOn: isoDate,
  validUntil: isoDate,
  patient: z.object({ name: bilingual, country: bilingual, condition: bilingual }),
  currency: z.enum(["OMR", "AED", "SAR", "KWD"]),
  exchangeRate: z.object({ usdPerUnit: z.number().min(0).max(1000), asOf: isoDate }),
  hospitals: z.array(draftHospital).max(3),
  /**
   * For staff only, never part of the document (see toQuotation). "needed" stays
   * true until somebody has checked what was read from a hospital's reply.
   */
  review: z
    .object({ needed: z.boolean(), notes: z.array(z.string().max(500)).max(40) })
    .default({ needed: false, notes: [] }),
  /** For staff only: what was read from each hospital's reply, for the quotation checker. */
  quoted: z.array(quotedHospital).max(10).default([]),
});
export type QuotationDraft = z.infer<typeof quotationDraftSchema>;
export type DraftHospital = QuotationDraft["hospitals"][number];

/** Official fixed rates to the US dollar. The Kuwaiti dinar has none: staff enter it. */
export const USD_PER_UNIT: Record<QuotationCurrency, number> = {
  OMR: 2.6008,
  AED: 0.2723,
  SAR: 0.2667,
  KWD: 0,
};

const COUNTRIES: Record<string, { ar: string; currency?: QuotationCurrency }> = {
  Oman: { ar: "سلطنة عُمان", currency: "OMR" },
  "United Arab Emirates": { ar: "الإمارات العربية المتحدة", currency: "AED" },
  UAE: { ar: "الإمارات العربية المتحدة", currency: "AED" },
  "Saudi Arabia": { ar: "المملكة العربية السعودية", currency: "SAR" },
  Kuwait: { ar: "الكويت", currency: "KWD" },
  Qatar: { ar: "قطر" },
  Bahrain: { ar: "البحرين" },
};

const DEFAULT_EXCLUSIONS: Bilingual[] = [
  { en: "Flights and visa fees", ar: "تذاكر الطيران ورسوم التأشيرة" },
  { en: "Hotel stay outside the hospital", ar: "الإقامة الفندقية خارج المستشفى" },
  { en: "Treatment of unrelated conditions", ar: "علاج أي حالات أخرى غير مرتبطة" },
  { en: "Extra days beyond the planned stay", ar: "الأيام الإضافية بعد المدة المقررة" },
];
const DEFAULT_NOTES: Bilingual[] = [
  {
    en: "This plan is tentative and may vary after clinical evaluation.",
    ar: "هذه الخطة مبدئية وقد تتغير بعد التقييم السريري.",
  },
];

/** Today in India, where the team works, as YYYY-MM-DD. */
export function indiaToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

export function addDays(iso: string, count: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** A lead's own text in its own box: Arabic names go to the Arabic side. */
function inItsLanguage(value: string | null): Bilingual {
  const text = (value ?? "").slice(0, 300);
  return /[\u0600-\u06FF]/.test(text) && !/[A-Za-z]/.test(text)
    ? { en: "", ar: text }
    : { en: text, ar: "" };
}

export function newDraft(
  patient: { name: string | null; country: string | null; condition: string | null },
  today = indiaToday(),
): QuotationDraft {
  const country = patient.country ?? "";
  const known = COUNTRIES[country];
  const currency = known?.currency ?? "OMR";
  return {
    // Every country in the list speaks Arabic.
    primaryLanguage: known ? "ar" : "en",
    preparedBy: { ...QUOTATION_PREPARED_BY },
    issuedOn: today,
    validUntil: addDays(today, 30),
    patient: {
      name: inItsLanguage(patient.name),
      country: { en: country.slice(0, 300), ar: known?.ar ?? "" },
      condition: inItsLanguage(patient.condition),
    },
    currency,
    exchangeRate: { usdPerUnit: USD_PER_UNIT[currency], asOf: today },
    hospitals: [],
    review: { needed: false, notes: [] },
    quoted: [],
  };
}

export type HospitalProfileForDraft = {
  id: string;
  name: string;
  city: string | null;
  country: string;
  accreditations: string[];
  wording: HospitalWording;
};

/**
 * A hospital as it is added to a quotation: its profile, plus the doctor, the
 * payment policy and the included and excluded items of an earlier quotation
 * from that hospital. Prices (also of extra days), stays, the plan and notes belong to one patient and are never copied.
 */
export function newDraftHospital(
  profile: HospitalProfileForDraft,
  earlier: DraftHospital | null = null,
): DraftHospital {
  const { wording } = profile;
  const blank = () => ({ en: "", ar: "" });
  return {
    id: profile.id,
    name: { en: profile.name, ar: wording.nameAr },
    city: { en: profile.city ?? profile.country, ar: wording.cityAr },
    accreditations: profile.accreditations.map((a) => a.slice(0, 80)).slice(0, 20),
    about: wording.about,
    centresOfExcellence: wording.centres,
    ...(wording.halal_food ? { halalFood: true } : {}),
    ...(wording.prayer_room ? { prayerRoom: true } : {}),
    ...(wording.pageUrl ? { pageUrl: wording.pageUrl } : {}),
    doctor: earlier?.doctor ?? {
      name: blank(),
      specialty: blank(),
      yearsOfExperience: 0,
      languages: blank(),
      bio: blank(),
    },
    treatmentPlan: blank(),
    stayInHospital: { low: 0 },
    stayInIndia: { low: 0 },
    evaluationCost: { kind: "fixed", amount: 0 },
    treatmentCost: { kind: "range", low: 0, high: 0 },
    inclusions: earlier?.inclusions ?? [],
    exclusions: earlier?.exclusions ?? DEFAULT_EXCLUSIONS,
    extraStay: blank(),
    paymentPolicy: earlier?.paymentPolicy ?? blank(),
    notes: DEFAULT_NOTES,
  };
}

function textGaps(label: string, text: Bilingual, optional = false): string[] {
  const en = text.en.trim();
  const ar = text.ar.trim();
  if (optional && !en && !ar) return [];
  return [...(en ? [] : [`${label} (English)`]), ...(ar ? [] : [`${label} (Arabic)`])];
}

function priceGaps(label: string, value: QuotationPrice): string[] {
  if (value.kind === "after_evaluation") return [];
  if (value.kind === "fixed") return value.amount > 0 ? [] : [label];
  if (value.low <= 0 || value.high <= 0) return [label];
  return value.low > value.high ? [`${label}: "from" is higher than "to"`] : [];
}

function dayGaps(label: string, { low, high }: { low: number; high?: number }): string[] {
  if (low <= 0) return [label];
  return high !== undefined && high < low ? [`${label}: "from" is higher than "to"`] : [];
}

/** In missingItems while the details read from a hospital's reply are unchecked. */
export const REVIEW_GAP = "Check the details read from the hospital's reply";

/** What still has to be filled in before the quotation may go to a patient. */
export function missingItems(draft: QuotationDraft): string[] {
  const gaps = [
    ...textGaps("Prepared by", draft.preparedBy, true),
    ...textGaps("Patient name", draft.patient.name),
    ...textGaps("Country", draft.patient.country),
    ...textGaps("Condition", draft.patient.condition),
  ];
  if (draft.validUntil < draft.issuedOn) gaps.push("Valid until is before the quotation date");
  if (draft.exchangeRate.usdPerUnit <= 0) gaps.push("Exchange rate");
  if (!draft.hospitals.length) gaps.push("At least one hospital");
  draft.hospitals.forEach((h, index) => {
    const own = [
      ...textGaps("name", h.name),
      ...textGaps("city", h.city),
      ...textGaps("about", h.about, true),
      ...textGaps("doctor", h.doctor.name),
      ...textGaps("doctor's specialty", h.doctor.specialty),
      ...(h.doctor.yearsOfExperience > 0 ? [] : ["doctor's years of experience"]),
      ...textGaps("doctor's languages", h.doctor.languages),
      ...textGaps("about the doctor", h.doctor.bio, true),
      ...textGaps("treatment plan", h.treatmentPlan),
      ...dayGaps("stay in hospital", h.stayInHospital),
      ...dayGaps("stay in India", h.stayInIndia),
      ...priceGaps("evaluation cost", h.evaluationCost),
      ...priceGaps("treatment cost", h.treatmentCost),
      ...textGaps("extra stay", h.extraStay, true),
      ...textGaps("deposit and payment", h.paymentPolicy, true),
      ...(h.inclusions.length ? [] : ["at least one included item"]),
      ...(
        [
          ["centre of excellence", h.centresOfExcellence],
          ["included item", h.inclusions],
          ["not included item", h.exclusions],
          ["note", h.notes],
        ] as const
      ).flatMap(([label, items]) =>
        items.flatMap((item, i) => textGaps(`${label} ${i + 1}`, item)),
      ),
    ];
    gaps.push(...own.map((gap) => `Hospital ${index + 1}: ${gap}`));
  });
  if (draft.review.needed) gaps.push(REVIEW_GAP);
  return gaps;
}

/** Hospitals' photos by hospital id, and doctors' photos by their path. */
export type HospitalPhotos = Record<string, { url: string; credit: string | null }>;

/** The doctors' photos a draft uses, for loadPhotos. */
export function doctorPhotoPaths(draft: QuotationDraft): string[] {
  return draft.hospitals.flatMap((h) => (h.doctor.photoPath ? [h.doctor.photoPath] : []));
}

/** The stored draft with everything QuotationDocument needs. */
export function toQuotation(
  draft: QuotationDraft,
  number: string,
  photos: HospitalPhotos,
): Quotation {
  const { review: _review, quoted: _quoted, ...document } = draft;
  return {
    ...document,
    number,
    preparedBy: hasText(draft.preparedBy) ? { name: draft.preparedBy } : undefined,
    contact: COMPANY_CONTACT,
    hospitals: draft.hospitals.map((hospital) => {
      const photo = photos[hospital.id];
      const { photoPath, ...doctor } = hospital.doctor;
      const doctorPhoto = photoPath ? photos[photoPath] : undefined;
      return {
        ...hospital,
        doctor: doctorPhoto ? { ...doctor, photoUrl: doctorPhoto.url } : doctor,
        ...(photo ? { photoUrl: photo.url, photoCredit: photo.credit ?? undefined } : {}),
      };
    }),
  };
}
