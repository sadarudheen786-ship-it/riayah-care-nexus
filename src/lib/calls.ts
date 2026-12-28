/**
 * Calls with patients: the free times, the fixed words of the messages, and which time a
 * patient chose. Pure code. Staff approve the offer; the confirmation and the reminder
 * are the fixed texts below, and nothing here comes from the AI.
 */

import { indiaDate, indiaDayStart, addDays } from "./india-week";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/* ---------- settings ---------- */

/** Monday first. Times are India time, "HH:MM". Null: no calls on that day. */
export type CallHours = (null | { from: string; to: string })[];
export type CallSettings = { hours: CallHours; minutes: number };
export const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;
export const CALL_LENGTHS = [10, 15, 20, 30, 45, 60];
export const DEFAULT_CALL_MINUTES = 15;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const minutesOf = (value: string) => {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
};

/** Settings as they were saved, or null when no hours are set (then no calls are offered). */
export function readCallSettings(value: unknown): CallSettings | null {
  const saved = value as { hours?: unknown; minutes?: unknown } | null | undefined;
  if (!Array.isArray(saved?.hours)) return null;
  const minutes = CALL_LENGTHS.includes(Number(saved.minutes))
    ? Number(saved.minutes)
    : DEFAULT_CALL_MINUTES;
  const hours = WEEKDAYS.map((_, i) => {
    const day = (saved.hours as unknown[])[i] as { from?: string; to?: string } | null;
    const isGood =
      day &&
      TIME.test(day.from ?? "") &&
      TIME.test(day.to ?? "") &&
      minutesOf(day.to as string) - minutesOf(day.from as string) >= minutes;
    return isGood ? { from: day.from as string, to: day.to as string } : null;
  });
  return hours.some(Boolean) ? { hours, minutes } : null;
}

/* ---------- the patient's time ---------- */

export type Place = { zone: string; en: string; ar: string };
const INDIA: Place = { zone: "Asia/Kolkata", en: "India time", ar: "بتوقيت الهند" };
/** By calling code. Countries with several time zones are left out on purpose. */
const PLACES: Record<string, Place> = {
  "971": { zone: "Asia/Dubai", en: "UAE time", ar: "بتوقيت الإمارات" },
  "968": { zone: "Asia/Muscat", en: "Oman time", ar: "بتوقيت عُمان" },
  "966": { zone: "Asia/Riyadh", en: "Saudi time", ar: "بتوقيت السعودية" },
  "965": { zone: "Asia/Kuwait", en: "Kuwait time", ar: "بتوقيت الكويت" },
  "974": { zone: "Asia/Qatar", en: "Qatar time", ar: "بتوقيت قطر" },
  "973": { zone: "Asia/Bahrain", en: "Bahrain time", ar: "بتوقيت البحرين" },
  "967": { zone: "Asia/Aden", en: "Yemen time", ar: "بتوقيت اليمن" },
  "964": { zone: "Asia/Baghdad", en: "Iraq time", ar: "بتوقيت العراق" },
  "962": { zone: "Asia/Amman", en: "Jordan time", ar: "بتوقيت الأردن" },
  "20": { zone: "Africa/Cairo", en: "Egypt time", ar: "بتوقيت مصر" },
  "44": { zone: "Europe/London", en: "UK time", ar: "بتوقيت بريطانيا" },
};

export function placeOfPhone(phone: string | null | undefined): Place {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^00/, "");
  const code = Object.keys(PLACES).find((c) => digits.length >= 8 && digits.startsWith(c));
  return code ? PLACES[code] : INDIA;
}
export const placeOfZone = (zone: string): Place =>
  Object.values(PLACES).find((p) => p.zone === zone) ?? INDIA;

function localHour(at: Date, zone: string): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: zone }).format(
      at,
    ),
  );
}

/** "الأحد 28 ديسمبر، الساعة 4:30 مساءً" and "Sunday 28 December, 4:30 pm" */
export function slotLabel(at: string, zone: string): { ar: string; en: string; short: string } {
  const date = new Date(at);
  const part = (locale: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: zone }).format(date);
  const clock = part("en-US", { hour: "numeric", minute: "2-digit", hour12: true }).replace(
    /\s/g,
    " ",
  );
  const [hour, half] = clock.split(" ");
  const isMorning = half === "AM";
  const ar = "ar-EG-u-nu-latn-ca-gregory";
  const day = part(ar, { weekday: "long" });
  return {
    ar: `${day} ${part(ar, { day: "numeric", month: "long" })}، الساعة ${hour} ${isMorning ? "صباحًا" : "مساءً"}`,
    en: `${part("en-GB", { weekday: "long" })} ${part("en-GB", { day: "numeric", month: "long" })}, ${hour} ${isMorning ? "am" : "pm"}`,
    short: `${day} ${hour} ${isMorning ? "ص" : "م"}`,
  };
}

/* ---------- free times ---------- */

export type Busy = { from: string; to: string };
/** Enough time to read the offer and to answer it. */
const NOTICE_MS = 2 * HOUR_MS;
export const OFFER_DAYS = 7;
/** The patient is not called before 8 in the morning or after 9 in the evening, local time. */
const LOCAL_FROM = 8;
const LOCAL_TO = 21;
/** Two offered times are at least this far apart, so that the patient has a real choice. */
const APART_MS = 3 * HOUR_MS;

export function isFree(at: string, minutes: number, busy: readonly Busy[]): boolean {
  const from = Date.parse(at);
  const to = from + minutes * MINUTE_MS;
  return !busy.some((b) => Date.parse(b.from) < to && Date.parse(b.to) > from);
}

/** Every free start in the next days, on a quarter of an hour. */
function freeStarts(input: {
  settings: CallSettings;
  busy: readonly Busy[];
  zone: string;
  now: Date;
}): string[] {
  const { settings, busy, zone, now } = input;
  const found: string[] = [];
  const today = indiaDate(now);
  for (let day = 0; day <= OFFER_DAYS; day += 1) {
    const date = addDays(today, day);
    const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
    const hours = settings.hours[weekday];
    if (!hours) continue;
    const midnight = Date.parse(indiaDayStart(date));
    const last = minutesOf(hours.to) - settings.minutes;
    for (let m = Math.ceil(minutesOf(hours.from) / 15) * 15; m <= last; m += 15) {
      const at = new Date(midnight + m * MINUTE_MS);
      const hour = localHour(at, zone);
      if (at.getTime() < now.getTime() + NOTICE_MS || hour < LOCAL_FROM || hour >= LOCAL_TO) {
        continue;
      }
      if (isFree(at.toISOString(), settings.minutes, busy)) found.push(at.toISOString());
    }
  }
  return found;
}

/** Up to three free times: the next one, then others some hours or a day later. */
export function pickSlots(input: Parameters<typeof freeStarts>[0]): string[] {
  const free = freeStarts(input);
  const picked: string[] = [];
  for (const at of free) {
    const last = picked.at(-1);
    if (!last || Date.parse(at) - Date.parse(last) >= APART_MS) picked.push(at);
    if (picked.length === 3) return picked;
  }
  // A short day: closer times are better than none.
  for (const at of free) {
    if (picked.length === 3) break;
    if (
      picked.every(
        (p) => Math.abs(Date.parse(at) - Date.parse(p)) >= input.settings.minutes * MINUTE_MS,
      )
    ) {
      picked.push(at);
    }
  }
  return picked.sort();
}

/* ---------- the messages ---------- */

type TwoLanguages = { ar: string; en: string };
const TEAM = { ar: "فريق RiayahCare", en: "The RiayahCare team" };

export function offerText(slots: readonly string[], place: Place, minutes: number): TwoLanguages {
  const labels = slots.map((at) => slotLabel(at, place.zone));
  const lines = (language: "ar" | "en") =>
    labels.map((label, i) => `${i + 1}) ${label[language]}`).join("\n");
  const numbers = slots.map((_, i) => i + 1);
  return {
    ar: [
      `السلام عليكم، يسعدنا نتكلم معكم بمكالمة قصيرة (${minutes} دقيقة) ونجاوب على أسئلتكم.`,
      `الأوقات المتاحة ${place.ar}:\n${lines("ar")}`,
      `أي وقت يناسبكم؟ ${numbers.length > 1 ? `أرسلوا الرقم: ${numbers.join(" أو ")}` : "أرسلوا الرقم 1"}. وإذا ما يناسبكم، اكتبوا لنا الوقت اللي تفضلونه.`,
      TEAM.ar,
    ].join("\n\n"),
    en: [
      `Hello, we would be glad to have a short call with you (${minutes} minutes) and answer your questions.`,
      `The free times, ${place.en}:\n${lines("en")}`,
      `Which time suits you? ${numbers.length > 1 ? `Send the number: ${numbers.join(" or ")}` : "Send the number 1"}. If none suits you, write us the time you prefer.`,
      TEAM.en,
    ].join("\n\n"),
  };
}

/** Whether an edited offer still names every time with its number; else a "2" means nothing. */
export function offerStillFits(text: string, slots: readonly string[], place: Place): boolean {
  return slots.every((at, i) => text.includes(`${i + 1}) ${slotLabel(at, place.zone).ar}`));
}

export function confirmationText(at: string, place: Place): TwoLanguages {
  const label = slotLabel(at, place.zone);
  return {
    ar: `تم تأكيد المكالمة: ${label.ar} ${place.ar}. بنتصل عليكم على هذا الرقم. إذا تغير شي عندكم، اكتبوا لنا هنا.\n\n${TEAM.ar}`,
    en: `Your call is confirmed: ${label.en}, ${place.en}. We will call you on this number. If anything changes, write to us here.\n\n${TEAM.en}`,
  };
}

export function reminderText(at: string, place: Place): TwoLanguages {
  const label = slotLabel(at, place.zone);
  return {
    ar: `تذكير: موعد مكالمتنا ${label.ar} ${place.ar}. بنتصل عليكم على هذا الرقم.\n\n${TEAM.ar}`,
    en: `A reminder: our call is on ${label.en}, ${place.en}. We will call you on this number.\n\n${TEAM.en}`,
  };
}

/** One of the fixed messages above. They teach nothing about how staff answer. */
export const isCallText = (text: string | null | undefined): boolean =>
  /الأوقات المتاحة بتوقيت|تم تأكيد المكالمة:|تذكير: موعد مكالمتنا|رتبنا لكم مكالمة فيديو|تذكير: مكالمة الفيديو|هذي نبذة عن المستشفى والطبيب/.test(
    text ?? "",
  );

/** WhatsApp allows 20 characters on a button. */
export function offerButtons(offerId: string, slots: readonly string[], place: Place) {
  return slots.map((at, i) => ({
    id: `call:${offerId}:${i + 1}`,
    title: `${i + 1}) ${slotLabel(at, place.zone).short}`.slice(0, 20),
  }));
}

/* ---------- what the patient chose ---------- */

const CHOICE_WORDS: [RegExp, number][] = [
  [/^(?:1|one|first|the first(?: one)?|(?:ال)?(?:اول|واحد))$/, 1],
  [/^(?:2|two|second|the second(?: one)?|(?:ال)?ثاني)$/, 2],
  [/^(?:3|three|third|the third(?: one)?|(?:ال)?(?:ثالث|ثلاثه))$/, 3],
];

/** A short message without signs, numbers in one way, and one spelling of the letters. */
export function readChoiceText(text: string | null | undefined): string {
  return (text ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/\p{M}|[\u200e\u200f]/gu, "")
    .replace(/[.،,!)(:\-*#]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The number a patient sent, only when the message says nothing else: "2", "٢", "رقم 2",
 * "الثاني". "2 days?" is a question and goes to a person, and so does "الاثنين" (Monday).
 */
export function readChoice(text: string | null | undefined, count: number): number | null {
  const said = readChoiceText(text)
    .replace(/^(?:number|no|option|time|slot|رقم|الرقم|الخيار|خيار|الموعد|الوقت) /, "")
    .replace(/ (?:please|pls|thanks|thank you|لو سمحت|لو سمحتوا|من فضلك|شكرا)$/, "");
  const choice = CHOICE_WORDS.find(([pattern]) => pattern.test(said))?.[1] ?? null;
  return choice !== null && choice <= count ? choice : null;
}

/** The offer and the number behind one of our buttons. */
export function readButton(id: string | null): { offerId: string; choice: number } | null {
  const match = /^call:([0-9a-f-]{36}):([1-3])$/.exec(id ?? "");
  return match ? { offerId: match[1], choice: Number(match[2]) } : null;
}

/* ---------- the timeline ---------- */

export const CALL_ACTION = "call_event";
export const CALL_OUTCOMES = {
  booked: "Booked: the patient goes ahead",
  thinking: "Still thinking",
  not_interested: "Not interested",
} as const;
export type CallOutcome = keyof typeof CALL_OUTCOMES;
export type CallEvent =
  | "asked"
  | "offered"
  | "booked"
  | "problem"
  | "cancelled"
  | "reminded"
  | "not_reminded"
  | "outcome";

export function callEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const note = typeof change.note === "string" ? change.note : null;
  const at =
    typeof change.at === "string" ? `${slotLabel(change.at, INDIA.zone).en}, India time` : null;
  const outcome = CALL_OUTCOMES[change.outcome as CallOutcome];
  const titles: Record<CallEvent, string> = {
    asked: "The patient asked for a call",
    offered: "Call times offered to the patient",
    booked: "The patient booked a call",
    problem: "A call could not be booked",
    cancelled: "Call cancelled",
    reminded: "Call reminder sent to the patient",
    not_reminded: "The patient could not be reminded of the call",
    outcome: `After the call: ${outcome ?? "written down"}`,
  };
  return {
    title: titles[change.event as CallEvent] ?? "Call",
    detail: [at, note].filter(Boolean).join(" · ") || null,
    byAi: false,
  };
}
