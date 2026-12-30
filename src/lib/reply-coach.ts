/**
 * The Reply coach's rules, as pure code: what the AI may see, what it may say, and how
 * its steps read on the timeline. It only helps staff: nothing here reaches a patient
 * until a person puts a reply in the box, reads it and presses Send.
 */

import { normalizeText } from "./urgent-words";

export const MOODS = ["worried", "positive", "hesitant", "angry", "urgent"] as const;
export const READINESS = ["hot", "warm", "cold"] as const;
export type Mood = (typeof MOODS)[number];
export type Readiness = (typeof READINESS)[number];

export const REPLY_STYLES = ["urgent", "short", "warm", "detailed"] as const;
export type ReplyStyle = (typeof REPLY_STYLES)[number];
export const STYLE_LABELS: Record<ReplyStyle, string> = {
  urgent: "Urgent",
  short: "Short",
  warm: "Warm",
  detailed: "Detailed",
};
export type SuggestedReply = { style: ReplyStyle; ar: string; en: string };

export type Coaching = {
  /** Fixed emergency advice instead of the AI's. */
  isUrgent?: boolean;
  wants: string;
  mood: Mood | null;
  readiness: Readiness | null;
  /** Why this mood and readiness, in one line. */
  reason: string;
  say: string[];
  avoid: string[];
  replies: SuggestedReply[];
  /** Set instead of replies when a person should call. */
  callReason: string | null;
};

/** What the AI answered, before the rules below. */
export type CoachReading = Omit<Coaching, "callReason" | "avoid" | "isUrgent"> & {
  avoid: AvoidTopic[];
  isUnsure: boolean;
  unsureReason: string;
};

export const NEEDS_COACH_MIGRATION =
  "The Reply coach starts once migration 0021 is applied in Supabase.";

/**
 * What staff should not say. The AI only picks from this list, so that it can never put
 * a symptom or other words of the patient there.
 */
export const AVOID = {
  price: "A price that is not in the quotation",
  discount: "A discount or a cheaper price",
  diagnosis: "A diagnosis or medical advice",
  promise: "A promise about the result",
  pressure: "Pressure to decide or pay quickly",
  date: "A fixed date that nobody has confirmed yet",
  blame: "Arguing, or blaming the patient",
} as const;
export type AvoidTopic = keyof typeof AVOID;
export const AVOID_TOPICS = Object.keys(AVOID) as AvoidTopic[];
const DEFAULT_AVOID: string[] = [AVOID.diagnosis, AVOID.price, AVOID.pressure];

/** Fixed words, never the AI's, for a message with urgent medical words. */
export const URGENT_SAY = [
  "Get local emergency care now: call an ambulance or go to the nearest emergency department",
  "We will call you now",
  "Where are you right now?",
];
export const URGENT_AVOID = [
  AVOID.diagnosis,
  "Any price or quotation",
  "That a hospital in India will contact them",
];
export const URGENT_REPLIES: SuggestedReply[] = [
  {
    style: "urgent",
    ar: "سلامتكم أهم شي عندنا. إذا الوضع طارئ، لا تنتظرون ردنا: اتصلوا بالإسعاف عندكم أو توجهوا الحين لأقرب طوارئ. وإحنا بنتصل فيكم الحين. وين أنتم موجودين الحين؟",
    en: "Your safety matters most to us. If this is an emergency, do not wait for our reply: call your local ambulance or go to the nearest emergency department now. We are calling you now. Where are you right now?",
  },
  {
    style: "short",
    ar: "اتصلوا بالإسعاف أو توجهوا لأقرب طوارئ الحين. بنتصل فيكم الحين. وين أنتم موجودين؟",
    en: "Call an ambulance or go to the nearest emergency department now. We are calling you now. Where are you?",
  },
];

/**
 * What the card shows. For an urgent medical message only the line about what the patient
 * wants is the AI's (null when it has not answered); readiness is not judged.
 */
export function coachingToShow(coaching: Coaching | null, isUrgent: boolean): Coaching | null {
  if (isUrgent) {
    return {
      isUrgent: true,
      wants: coaching?.wants ?? "",
      mood: "urgent",
      readiness: null,
      reason: "",
      say: URGENT_SAY,
      avoid: URGENT_AVOID,
      replies: URGENT_REPLIES,
      callReason: null,
    };
  }
  if (!coaching) return null;
  // Suggestions saved before the fixed list can have other words here.
  const known = coaching.avoid.filter((point) => Object.values<string>(AVOID).includes(point));
  return { ...coaching, avoid: known.length ? known : DEFAULT_AVOID };
}

/* ---------- what the AI may see ---------- */

const REMOVED = "[number removed]";
const ID_WORD =
  /(passport|جواز|civil id|id (?:number|card|no)|emirates id|iqama|resident card|national id|هويه|هوية|بطاقة|بطاقه|الرقم المدني|رقم مدني|اقامه|إقامة|uhid|mrn)/i;

/** A date is matched first, so that it stays, also with a time after it. */
const DATE_OR_LONG_NUMBER =
  /\b(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}-\d{1,2}-\d{4})\b(?![ -]?\d{3})|\+?(?:\b[A-Z]{1,3}[ -]?)?\d(?:[ -]?\d){6,}\b/gi;

/**
 * Takes out passport, ID and phone numbers. Prices, ages and dates stay: a number goes
 * when it is long, has a passport's letters, or stands after a word such as "passport".
 */
export function withoutIds(text: string): string {
  const digits = text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  return digits
    .replace(/[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/g, "[email removed]")
    .replace(
      new RegExp(`${ID_WORD.source}([^\\d\\n]{0,40}?)([A-Z]{0,3}[ -]?\\d[\\dA-Z -]{2,}\\d)`, "gi"),
      (_all, word: string, between: string) => `${word}${between}${REMOVED}`,
    )
    .replace(DATE_OR_LONG_NUMBER, (_all, date?: string) => date ?? REMOVED)
    .replace(/\b[A-Z]{1,3}\d{5,}\b/gi, REMOVED);
}

/* ---------- what it may say ---------- */

const CURRENCY =
  "(?:omr|aed|sar|kwd|qar|bhd|usd|inr|eur|rs|rupees?|dollars?|dirhams?|riyals?|rials?|dinars?|euros?|ريال|درهم|دينار|دولار|روبيه|يورو|[$€£₹])";
const NUMBER = "\\d+(?:\\.\\d+)?";
const WRITTEN_AMOUNT = new RegExp(
  `(?:\\b(?:hundreds?|thousands?|lakhs?|million)\\b|(?<![\\u0621-\\u064a])(?:الف|الاف|الفين|ميه|مئه|مايه|ميتين|مليون))(?:\\s+\\S+)?\\s*${CURRENCY}`,
  "i",
);
const CHANGES_PRICE =
  /\b(discounts?|cheaper|(better|best|special|new|another) (offer|price|deal|quotation)|lower (the |your )?(price|cost)|reduce (the |your )?(price|cost)|free of charge|for free)\b|خصم|تخفيض|(?:عرض|سعر)(?: \S+)? (?:افضل|احسن|اقل|خاص|ثاني|جديد)|ارخص|ننزل السعر|نقلل السعر|مجان/i;
const PROMISES =
  /\b(guarantee[ds]?|certainly|definitely|100 ?%|will (be )?(fully |completely )?(cured?|recover(ed)?|heal(ed)?)|full recovery|no risks?|completely safe|success rate)\b|100 ?%|٪|نضمن|مضمون|ضمان|شفاء تام|بدون مخاطر|نسبه النجاح|(?:راح|سوف|اكيد|(?<![\u0621-\u064a])ب) ?(?:ي|ت)?(?:تشافي|شفي|تعافي|تتعاف|تشاف)\S*/i;
/** "Cannot be guaranteed" is the honest answer, not a promise. */
const HONEST_NO =
  /\b(?:cannot|can't|can not|not|never|no (?:one|doctor|hospital|surgery|operation)(?: \w+){0,3}|nobody can)(?: be)?(?: (?:fully|completely|100 ?%))? guarantee[ds]?\b|\bno guarantees?\b|(?<![\u0621-\u064a])(?:(?:ما|لا|محد|ماحد|مب|مو) (?:(?:حد|احد|في|فيه|طبيب|دكتور|مستشفي|نقدر|يقدر|تقدر|يمكن|يمكننا|نستطيع|يوجد)\s?){0,3}|غير )(?:ي|ن|ت)?(?:ضمن|ضمان|مضمون)\S*/g;
const PRESSURES =
  /\b(last chance|hurry|only today|limited (time|offer)|before it('s| is) too late|you must (decide|pay|book|confirm)|act now)\b|اخر فرصه|اليوم فقط|بس اليوم|عرض محدود|قبل ما يفوت|لازم (?:تقرر|تدفع|تحجز|تاكد)\S*|استعجل\S*/i;
const ADVISES =
  /\b(you (have|are suffering from) (a |an )?(\w+ )?(cancer|tumou?r|disease|infection|fracture|tear|arthritis|stroke)|your diagnosis is|it (is|sounds like|looks like) (a |an )?(cancer|tumou?r|infection|fracture)|(take|stop|start|increase|reduce) (taking )?(your |the )?(medicines?|medication|tablets?|pills?|antibiotics?|painkillers?|insulin)|\d+ ?mg|you (need|should have|must have) (a |an |the )?(\w+ )?(surgery|operation))\b|(?:خذ|خذوا|تاخذ|تاخذون|وقف|وقفوا|اوقف|زيد|قلل)\S* (?:ال)?(?:دواء|دوا|ادويه|حبوب|علاج|مسكن|مضاد)|تشخيصك|عندكم (?:سرطان|ورم|التهاب|كسر)|عندك (?:سرطان|ورم|التهاب|كسر)|(?:تحتاج|تحتاجون|لازم تسوي|لازم تسوون)\S* (?:الي )?عمليه|\d+ ?(?:ملغ|ملجم)/i;

function numbersIn(text: string): number[] {
  return [...text.replace(/(\d)[,٬](?=\d{3})/g, "$1").matchAll(new RegExp(NUMBER, "g"))].map((m) =>
    Number(m[0]),
  );
}

/** For the brand check, which also looks at texts that may name a price. */
export const promisesResult = (raw: string) =>
  PROMISES.test(normalizeText(raw).replace(HONEST_NO, " "));
export const putsPressure = (raw: string) => PRESSURES.test(normalizeText(raw));

/** Every number the sent quotation shows; the coach may repeat these and no other price. */
export function quotationNumbers(texts: readonly string[]): Set<number> {
  return new Set(texts.flatMap((text) => numbersIn(normalizeText(text))));
}

/** Why a suggestion may not be shown, or null when it is fine. */
export function coachProblem(raw: string, prices: ReadonlySet<number>): string | null {
  const text = normalizeText(raw).replace(/(\d)[,٬](?=\d{3})/g, "$1");
  if (WRITTEN_AMOUNT.test(text)) return "a price that is not in the quotation";
  const nextTo = new RegExp(
    `(${NUMBER})(?:\\s*[-–]\\s*(${NUMBER}))?\\s*${CURRENCY}|${CURRENCY}\\s*(${NUMBER})(?:\\s*[-–]\\s*(${NUMBER}))?`,
    "gi",
  );
  const amounts = [...text.matchAll(nextTo)].flatMap((m) => m.slice(1).filter(Boolean).map(Number));
  // A big number without a currency can be a price as well; a year cannot.
  const big = numbersIn(text).filter((n) => n >= 100 && !(n >= 2020 && n <= 2040));
  if ([...amounts, ...big].some((n) => !prices.has(n))) {
    return "a price that is not in the quotation";
  }
  if (CHANGES_PRICE.test(text)) return "a change of the price";
  if (PROMISES.test(text.replace(HONEST_NO, " "))) return "a promise";
  if (PRESSURES.test(text)) return "pressure";
  return ADVISES.test(text) ? "medical advice" : null;
}

const ARABIC = /[\u0621-\u064a]/;
const LATIN = /[a-z]/i;
const clip = (text: string, max: number) => {
  const tidy = text.trim().replace(/[ \t]+/g, " ");
  return tidy.length > max ? `${tidy.slice(0, max - 1).trimEnd()}…` : tidy;
};

/** The AI's answer after the rules: what breaks one is left out; with no reply left, call. */
export function applyCoachRules(reading: CoachReading, prices: ReadonlySet<number>): Coaching {
  const isFine = (text: string) => coachProblem(text, prices) === null;
  const styles = new Set<ReplyStyle>();
  const replies = reading.replies.flatMap((reply): SuggestedReply[] => {
    const words = { ar: reply.ar.trim(), en: reply.en.trim() };
    const isUsable =
      reply.style !== "urgent" &&
      !styles.has(reply.style) &&
      ARABIC.test(words.ar) &&
      LATIN.test(words.en) &&
      words.ar.length <= 1200 &&
      !words.ar.includes(REMOVED) &&
      isFine(words.ar) &&
      isFine(words.en);
    if (!isUsable) return [];
    styles.add(reply.style);
    return [{ style: reply.style, ...words }];
  });
  replies.sort((a, b) => REPLY_STYLES.indexOf(a.style) - REPLY_STYLES.indexOf(b.style));
  const points = (list: readonly string[], max: number) =>
    list.flatMap((point) => (point.trim() ? [clip(point, 200)] : [])).slice(0, max);
  const avoid = [...new Set(reading.avoid)].slice(0, 3).map((topic) => AVOID[topic]);
  const callReason = reading.isUnsure
    ? clip(reading.unsureReason, 200) || "The AI is not sure what fits here."
    : replies.length
      ? null
      : "No suggested reply kept to the rules (no medical advice, new price or promise).";
  return {
    wants: clip(reading.wants, 240),
    mood: reading.mood,
    readiness: reading.readiness,
    reason: clip(reading.reason, 240),
    say: points(reading.say, 6).filter(isFine).slice(0, 4),
    avoid: avoid.length ? avoid : DEFAULT_AVOID,
    replies: callReason ? [] : replies,
    callReason,
  };
}

/* ---------- the timeline ---------- */

/** The ai_intake_audit action of every step of the coach. */
export const COACH_ACTION = "reply_coach";
export type CoachEvent = "shown" | "sent" | "copied" | "urgent" | "urgent_handled";

export function coachEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const label = STYLE_LABELS[change.style as ReplyStyle] ?? "Suggested";
  const words = Array.isArray(change.words) ? change.words.join(", ") : "";
  switch (change.event as CoachEvent) {
    case "shown":
      return {
        title:
          change.call === true
            ? "Reply coach advised to call the patient"
            : "Reply coach showed suggestions",
        detail: typeof change.wants === "string" ? change.wants : null,
        byAi: true,
      };
    case "sent":
      return {
        title: `Reply coach: ${label} reply used`,
        detail: change.edited === true ? "Changed before sending" : "Sent without changes",
        byAi: false,
      };
    case "copied":
      return {
        title: `Reply coach: ${label} reply copied`,
        detail: "To send from WhatsApp by hand",
        byAi: false,
      };
    case "urgent":
      return { title: `Urgent words in a message: ${words}`, detail: null, byAi: true };
    case "urgent_handled":
      return { title: "Urgent message handled", detail: words || null, byAi: false };
    default:
      return { title: "Reply coach", detail: null, byAi: false };
  }
}
