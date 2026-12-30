/**
 * The trust pack: a short message about the hospital and the doctor after a quotation.
 * Pure code, no AI: only what is saved in RiayahOS is said, and what is missing is listed
 * for staff instead of made up. Staff approve it before it is sent.
 */

import type { CaseDoctor } from "./case-doctor.server";
import { similarity } from "./doctor-opinions";

export type TrustPhoto = { path: string; label: string };
export type TrustHospital = {
  name: { ar: string | null; en: string };
  city: { ar: string | null; en: string | null };
  accreditations: string[];
  /** In Arabic where the hospital's page has it, else in English. */
  specialties: { ar: string[]; en: string[] };
  doctor: CaseDoctor | null;
  photoPaths: string[];
};
export type PatientReview = { treatment: string; countryAr: string; textAr: string };
export type TrustPack = { text: string; photos: TrustPhoto[]; missing: string[] };

export const MAX_PHOTOS = 3;
const MAX_SPECIALTIES = 5;
const MAX_REVIEWS = 2;
/** A longer one does not fit in a WhatsApp message with everything else. */
export const MAX_REVIEW_LENGTH = 400;

/** Reviews of the same treatment; more than half of the words have to be the same. */
export function reviewsFor<T extends PatientReview>(condition: string, reviews: readonly T[]): T[] {
  return reviews
    .map((review) => ({ review, score: similarity(condition, review.treatment) }))
    .filter(({ score }) => score > 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_REVIEWS)
    .map(({ review }) => review);
}

function hospitalLines(hospital: TrustHospital, missing: string[]): string {
  const { name, doctor } = hospital;
  const lack = (what: string) => missing.push(`${name.en}: ${what}`);
  if (!name.ar) lack("the Arabic name (the English one is used)");
  const city = hospital.city.ar ?? hospital.city.en;
  const lines = [`المستشفى: ${name.ar ?? name.en}${city ? `، ${city}` : ""}`];
  if (hospital.accreditations.length) {
    lines.push(`الاعتمادات: ${hospital.accreditations.join("، ")}`);
  } else lack("accreditations");
  const { ar, en } = hospital.specialties;
  const specialties = (ar.length ? ar : en).slice(0, MAX_SPECIALTIES);
  if (specialties.length) lines.push(`أبرز التخصصات: ${specialties.join("، ")}`);
  if (!specialties.length) lack("specialties");
  else if (!ar.length) lack("specialties in Arabic (the English ones are used)");

  if (!doctor) {
    lack("the doctor's name and profile");
    return lines.join("\n");
  }
  lines.push(`الطبيب: ${doctor.name.ar ?? doctor.name.en}`);
  if (!doctor.name.ar) lack("the doctor's name in Arabic (the English one is used)");
  const specialty = doctor.specialty.ar ?? doctor.specialty.en;
  if (specialty) lines.push(`التخصص: ${specialty}`);
  if (!specialty) lack("the doctor's specialty");
  else if (!doctor.specialty.ar) lack("the doctor's specialty in Arabic (the English is used)");
  if (doctor.years) lines.push(`سنوات الخبرة: ${doctor.years}`);
  else lack("the doctor's years of experience");
  const languages = doctor.languages.ar ?? doctor.languages.en;
  if (languages) lines.push(`اللغات: ${languages}`);
  else lack("the doctor's languages");
  return lines.join("\n");
}

/** WhatsApp shows JPEG and PNG photos only. */
const canShow = (path: string) => /\.(jpe?g|png)$/i.test(path);

/** Up to three photos, shared fairly when the quotation has several hospitals. */
function choosePhotos(hospitals: readonly TrustHospital[], missing: string[]): TrustPhoto[] {
  const own = hospitals.map((h) => {
    const good = h.photoPaths.filter(canShow);
    if (good.length < h.photoPaths.length) {
      missing.push(`${h.name.en}: WhatsApp cannot show a WebP photo. Upload it as JPEG or PNG.`);
    } else if (!good.length) missing.push(`${h.name.en}: photos of the hospital`);
    else if (good.length === 1 && hospitals.length === 1) {
      missing.push(`${h.name.en}: more photos (there is only one)`);
    }
    return good.map((path) => ({ path, label: h.name.ar ?? h.name.en }));
  });
  const photos: TrustPhoto[] = [];
  for (let turn = 0; turn < MAX_PHOTOS; turn += 1) {
    for (const list of own) {
      if (list[turn] && photos.length < MAX_PHOTOS) photos.push(list[turn]);
    }
  }
  return photos;
}

export function buildTrustPack(input: {
  hospitals: readonly TrustHospital[];
  reviews: readonly PatientReview[];
}): TrustPack {
  const missing: string[] = [];
  const blocks = input.hospitals.map((h) => hospitalLines(h, missing));
  const photos = choosePhotos(input.hospitals, missing);
  if (!input.reviews.length)
    missing.push("An approved patient review for the same treatment in the review library");
  const reviews = input.reviews.map(
    (r) => `«${r.textAr}»${r.countryAr ? `\nمن مرضانا في ${r.countryAr}` : ""}`,
  );
  return {
    text: [
      "السلام عليكم، هذي نبذة عن المستشفى والطبيب عشان تكون الصورة واضحة لكم:",
      ...blocks,
      ...(reviews.length ? [`من تجارب مرضانا، بموافقتهم:\n${reviews.join("\n\n")}`] : []),
      "إذا عندكم أي سؤال، إحنا حاضرين.\nفريق RiayahCare",
    ].join("\n\n"),
    photos,
    missing,
  };
}

/* ---------- the timeline ---------- */

export const TRUST_PACK_ACTION = "trust_pack_event";

export function trustPackEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const photos = Number(change.photos) || 0;
  return {
    title: change.event === "sent" ? "Trust pack sent" : "Trust pack skipped",
    detail:
      [
        change.method === "phone" ? "Sent from WhatsApp by hand" : null,
        photos ? `${photos} ${photos === 1 ? "photo" : "photos"}` : null,
      ]
        .filter(Boolean)
        .join(" · ") || null,
    byAi: false,
  };
}
