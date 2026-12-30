/**
 * The satisfaction pulse: a short question for a rating from 1 to 5 at four moments of
 * the journey (migration 0024). Pure code, fixed words, no AI. Staff approve each one.
 */

import { readChoiceText } from "./calls";
import type { TwoLanguages } from "./agents";

export const PULSE_MOMENTS = ["arrival", "consultation", "treatment", "discharge"] as const;
export type PulseMoment = (typeof PULSE_MOMENTS)[number];
export const MOMENT_LABEL: Record<PulseMoment, string> = {
  arrival: "Arrival in India",
  consultation: "First consultation",
  treatment: "Surgery or treatment",
  discharge: "Discharge",
};
/** The arrival is about our own service, so it does not count for the hospital. */
export const HOSPITAL_MOMENTS: readonly PulseMoment[] = ["consultation", "treatment", "discharge"];
export const LOW_RATING = 3;
export const isLow = (rating: number | null): rating is number =>
  rating !== null && rating <= LOW_RATING;

const ASK: TwoLanguages = {
  // "من 1 إلى 5" stays: the database knows a question for a rating by it.
  ar: "كيف تقيّمون تجربتكم من 1 إلى 5؟ (5 ممتاز، 1 ضعيف)\nيكفي ترسلون الرقم، وإذا فيه شي ما عجبكم خبرونا ونحن معكم.",
  en: "How do you rate your experience from 1 to 5? (5 excellent, 1 poor)\nJust send the number. If something was not right, tell us: we are with you.",
};
const OPENING: Record<PulseMoment, TwoLanguages> = {
  arrival: {
    ar: "الحمد لله على سلامتكم، ونورتوا الهند. حبينا نطمن على الاستقبال والوصول.",
    en: "Thank God you arrived safely, and welcome to India. We would like to know how the pickup and arrival went.",
  },
  consultation: {
    ar: "نتمنى إن موعدكم الأول مع الطبيب مشى بشكل مريح.",
    en: "We hope that your first appointment with the doctor went well.",
  },
  treatment: {
    ar: "نتمنى لكم الشفاء العاجل. حبينا نطمن على راحتكم وعلى الخدمة في المستشفى.",
    en: "We wish you a quick recovery. We would like to know if you are comfortable and how the service in the hospital is.",
  },
  discharge: {
    ar: "الحمد لله على السلامة. يهمنا رأيكم في تجربتكم مع المستشفى ومع رعاية.",
    en: "We are glad that you have left the hospital. Your opinion of the hospital and of Riayahcare matters to us.",
  },
};
export const pulseText = (moment: PulseMoment): TwoLanguages => ({
  ar: `${OPENING[moment].ar}\n\n${ASK.ar}`,
  en: `${OPENING[moment].en}\n\n${ASK.en}`,
});

const WORDS: Record<string, number> = {
  واحد: 1,
  اثنين: 2,
  اثنان: 2,
  ثلاثه: 3,
  اربعه: 4,
  خمسه: 5,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};

/**
 * The rating, only when the message surely is one: "4", "٥", "4/5", "4 من 5", "⭐⭐⭐⭐",
 * "3, the driver was late". "3 days more?" and "between 2 and 4" are for a person to read.
 */
export function readRating(text: string | null | undefined): number | null {
  const raw = (text ?? "").normalize("NFKC").trim();
  const stars = raw.replace(/[\s\ufe0f]/g, "");
  if (/^(?:⭐|★|🌟){1,5}$/u.test(stars)) return [...stars].length;
  // A comment may follow after a comma, a full stop or a new line.
  const [first, ...rest] = raw.split(/[\n،,:؛;!-]+|\.(?!\d)/);
  const said = readChoiceText(first)
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f]/gu, "")
    .replace(/(?: ?(?:شكرا|شكرا لكم|thanks|thank you|please|نجوم|نجمه|stars?))+$/, "")
    .replace(/^(?:التقييم|تقييمي|تقييم|رقم|my rating is|rating|number) /, "")
    .trim();
  const found =
    said.match(/^([1-5])(?: ?\/ ?5| ?من ?5| ?out of ?5)?$/)?.[1] ??
    WORDS[said.replace(/ من خمسه$/, "")];
  if (!found) return null;
  // "2, 4" or "3 - 5" is not one rating.
  if (/^\s*[1-5٠-٩]\s*$/.test(rest.find((part) => part.trim()) ?? "")) return null;
  return Number(found);
}

export const average = (ratings: readonly number[]): number | null =>
  ratings.length
    ? Math.round((10 * ratings.reduce((sum, r) => sum + r, 0)) / ratings.length) / 10
    : null;

/* ---------- the timeline ---------- */

export const PULSE_ACTION = "pulse_event";
export type PulseEvent = "sent" | "skipped" | "rated" | "handled";

export function pulseEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const moment = MOMENT_LABEL[change.moment as PulseMoment] ?? "the journey";
  const titles: Record<PulseEvent, string> = {
    sent: `Asked for a rating: ${moment}`,
    skipped: `Question for a rating skipped: ${moment}`,
    rated: `Rating ${Number(change.rating) || "?"} of 5: ${moment}`,
    handled: `Low rating solved: ${moment}`,
  };
  return {
    title: titles[change.event as PulseEvent] ?? "Rating",
    detail:
      text(change.words) ??
      text(change.note) ??
      (change.method === "phone" ? "Sent from WhatsApp by hand" : null),
    byAi: false,
  };
}
