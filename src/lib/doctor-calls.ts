/**
 * Video calls with the hospital's doctor: the times to ask for, the fixed words, and what
 * the hospital answered. Pure code, no AI. Staff approve the email and the message to the
 * patient; only the reminder goes out by itself.
 */

import { minutesOf, readChoice, slotLabel, type Place } from "./calls";
import { addDays, indiaDate, indiaDayStart } from "./india-week";

const INDIA = "Asia/Kolkata";
const MINUTE_MS = 60_000;
export const DOCTOR_CALL_MINUTES = 10;

/* ---------- the times to ask for ---------- */

/** Hours at which a doctor is likely to have ten minutes, India time. */
const TIMES = ["11:00", "16:00", "12:30", "17:00", "14:30"];
const DAYS = 3;

const localHour = (at: Date, zone: string) =>
  Number(
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: zone }).format(
      at,
    ),
  );

/** One time on each of the next three days that are not a Sunday, by day for the patient. */
export function doctorSlots(now: Date, zone: string): string[] {
  const found: string[] = [];
  for (let day = 1; found.length < DAYS; day += 1) {
    const date = addDays(indiaDate(now), day);
    if (new Date(`${date}T12:00:00Z`).getUTCDay() === 0) continue;
    const midnight = Date.parse(indiaDayStart(date));
    const turn = found.length;
    const times = [...TIMES.slice(turn), ...TIMES.slice(0, turn)];
    const at = times
      .map((time) => new Date(midnight + minutesOf(time) * MINUTE_MS))
      .find((t) => localHour(t, zone) >= 8 && localHour(t, zone) < 21);
    found.push((at ?? new Date(midnight + minutesOf("16:00") * MINUTE_MS)).toISOString());
  }
  return found;
}

/** "2026-12-30T16:00" on an Indian clock, as a moment; null when it is not a time. */
export function fromIndiaClock(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const at = Date.parse(`${value}:00+05:30`);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

/** A moment as the value of a date and time field, on an Indian clock. */
export const toIndiaClock = (at: string) =>
  new Date(Date.parse(at) + 330 * MINUTE_MS).toISOString().slice(0, 16);

/* ---------- the email to the hospital ---------- */

const slotLines = (slots: readonly string[]) =>
  slots.map((at, i) => `${i + 1}) ${slotLabel(at, INDIA).en}`);

export function requestEmailText(input: {
  hospitalName: string;
  leadId: string;
  patientName: string | null;
  doctorName: string | null;
  slots: readonly string[];
  senderName: string;
}): string {
  const patient = `${input.leadId}${input.patientName ? ` (${input.patientName})` : ""}`;
  return [
    `Dear ${input.hospitalName} International Patient Desk,`,
    `Thank you for the treatment plan for patient ${patient}. Before deciding, the patient would like to speak with ${input.doctorName ?? "the treating doctor"} for about ${DOCTOR_CALL_MINUTES} minutes in an online video call.`,
    `Would one of these times suit the doctor? All times are India time (IST).\n${slotLines(input.slots).join("\n")}`,
    "Please reply to this email with the time that suits and the meeting link. If none of them suits, please send us another date and time.",
    `Thank you,\n${input.senderName}\nRiayahCare`,
  ].join("\n\n");
}

/** Whether an edited email still names every time with its number. */
export const emailStillFits = (text: string, slots: readonly string[]) =>
  slotLines(slots).every((line) => text.includes(line));

/* ---------- what the hospital answered ---------- */

const MEETING_HOST =
  /(?:^|\.)(?:zoom\.(?:us|com)|meet\.google\.com|teams\.(?:microsoft|live)\.com|webex\.com|whereby\.com|meet\.jit\.si|goto\.com|gotomeeting\.com)$/i;

export function safeMeetingUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && url.href.length <= 600 ? url.href : null;
  } catch {
    return null;
  }
}

/** The first link to an online meeting; other links (the hospital's website) do not count. */
export function findMeetingUrl(text: string): string | null {
  for (const [found] of text.replace(/&amp;/g, "&").matchAll(/https:\/\/[^\s<>"'()[\]]+/gi)) {
    const url = safeMeetingUrl(found.replace(/[.,;:!?]+$/, ""));
    if (url && MEETING_HOST.test(new URL(url).hostname)) return url;
  }
  return null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*";
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Every day that is named, as "2027-01-02". A day without a year is the next one. */
function findDates(text: string, now: Date): Set<string> {
  const today = indiaDate(now);
  const dates = new Set<string>();
  const add = (day: number, month: number, year?: number) => {
    const at = (y: number) => `${y}-${pad(month)}-${pad(day)}`;
    let date = at(year ?? Number(today.slice(0, 4)));
    if (!year && date < today) date = at(Number(today.slice(0, 4)) + 1);
    const real = new Date(`${date}T12:00:00Z`);
    if (!Number.isNaN(real.getTime()) && real.getUTCDate() === day) dates.add(date);
  };
  const year = (value?: string) =>
    value ? Number(value.length === 2 ? `20${value}` : value) : undefined;
  const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3)) + 1;
  for (const m of text.matchAll(
    new RegExp(
      `\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?[\\s-]+${MONTH}\\b[\\s,-]*(20\\d{2})?`,
      "g",
    ),
  )) {
    add(Number(m[1]), monthOf(m[2]), year(m[3]));
  }
  for (const m of text.matchAll(
    new RegExp(
      `\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?![:.]\\d)(?:[\\s,]+(20\\d{2}))?`,
      "g",
    ),
  )) {
    add(Number(m[2]), monthOf(m[1]), year(m[3]));
  }
  // Day first, as in India.
  for (const m of text.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/g)) {
    if (Number(m[2]) <= 12) add(Number(m[1]), Number(m[2]), year(m[3]));
  }
  if (/\btomorrow\b/.test(text)) dates.add(addDays(today, 1));
  if (/\btoday\b/.test(text)) dates.add(today);
  if (!dates.size) {
    for (const m of text.matchAll(
      /\b(?:(sun|mon|fri)(?:day)?|(tue)(?:s|sday)?|(wed)(?:nesday)?|(thu)(?:rs|rsday)?|(sat)(?:urday)?)\b/g,
    )) {
      const wanted = WEEKDAYS.indexOf(m.slice(1).find(Boolean) as string);
      const from = new Date(`${today}T12:00:00Z`).getUTCDay();
      dates.add(addDays(today, (wanted - from + 7) % 7 || 7));
    }
  }
  return dates;
}

/** Every time of day that is named, in minutes. Of "4:30 to 4:40 pm" only the start. */
function findTimes(text: string): Set<number> {
  const times = new Set<number>();
  const half = "\\s*(a\\.?m\\b\\.?|p\\.?m\\b\\.?)";
  const clock = "(\\d{1,2})(?:[:.]([0-5]\\d))?";
  const add = (hour: string, minute: string | undefined, meridiem: string | undefined) => {
    let h = Number(hour);
    if (meridiem) {
      if (h < 1 || h > 12) return;
      h = (h % 12) + (meridiem.startsWith("p") ? 12 : 0);
    } else if (h >= 1 && h <= 7) {
      // No doctor calls at half past four in the morning.
      h += 12;
    }
    if (h < 24) times.add(h * 60 + Number(minute ?? 0));
  };
  const rest = text
    .replace(
      new RegExp(`\\b${clock}(?:${half})?\\s*(?:-|–|to|until)\\s*${clock}${half}`, "g"),
      (_, h, m, own, _h, _m, end) => {
        add(h, m, own ?? end);
        return " ";
      },
    )
    .replace(new RegExp(`\\b${clock}${half}`, "g"), (_, h, m, own) => {
      add(h, m, own);
      return " ";
    });
  for (const m of rest.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)) add(m[1], m[2], undefined);
  return times;
}

const ORDER: Record<string, number> = {
  first: 1,
  "1st": 1,
  second: 2,
  "2nd": 2,
  third: 3,
  "3rd": 3,
};

/**
 * The time that the hospital names, only when there is exactly one reading of it. Anything
 * else is null, and a person reads the email and enters the time.
 */
export function readHospitalTime(
  reply: string,
  slots: readonly string[],
  now: Date,
): string | null {
  const text = reply
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/(?:meeting id|passcode|password|phone|mobile|tel)\b[^\n]*/g, " ");
  // Another clock than India's.
  if (
    /\b(?:gst|gmt|utc|ast|dubai|uae|oman|muscat|saudi|riyadh|kuwait|qatar|bahrain|gulf)\b(?! desk)/.test(
      text,
    )
  ) {
    return null;
  }
  const upcoming = (at: string | null) => (at && Date.parse(at) > now.getTime() ? at : null);
  const isRefusal =
    /\b(?:not|n't|cannot|unable|unavailable|none|neither|sorry|instead)\b|n't\b|n’t\b/.test(text);
  const [dates, times] = [findDates(text, now), findTimes(text)];
  if (times.size === 1) {
    const [minutes] = times;
    if (dates.size === 1) {
      const [date] = dates;
      return upcoming(
        new Date(Date.parse(indiaDayStart(date)) + minutes * MINUTE_MS).toISOString(),
      );
    }
    if (dates.size || isRefusal) return null;
    const same = slots.filter((at) => {
      const [h, m] = toIndiaClock(at).slice(11).split(":").map(Number);
      return h * 60 + m === minutes;
    });
    return same.length === 1 ? upcoming(same[0]) : null;
  }
  if (times.size || isRefusal) return null;
  const options = new Set<number>();
  // "Option 1 or 2" names both.
  for (const m of text.matchAll(
    /\b(?:options?|slots?|times?|choices?|numbers?|no\.?)\s*#?\s*([1-3]\b(?:\s*(?:,|\/|&|-|or|and|to)\s*[1-3]\b)*)/g,
  )) {
    for (const [digit] of m[1].matchAll(/[1-3]/g)) options.add(Number(digit));
  }
  for (const m of text.matchAll(
    /\b(first|1st|second|2nd|third|3rd)(?=(?:\s*(?:,|\/|&|or|and)\s*(?:the\s+)?(?:first|1st|second|2nd|third|3rd))*\s+(?:option|slot|time|choice|one)s?\b)/g,
  )) {
    options.add(ORDER[m[1]]);
  }
  const only = readChoice(reply.split("\n")[0], slots.length);
  if (!options.size && only) options.add(only);
  // A day that is named has to be the day of that option.
  if (options.size === 1) {
    const at = slots[[...options][0] - 1];
    const isSameDay = !dates.size || (dates.size === 1 && dates.has(indiaDate(at)));
    return isSameDay ? upcoming(at) : null;
  }
  if (options.size || dates.size !== 1) return null;
  const sameDay = slots.filter((at) => dates.has(indiaDate(at)));
  return sameDay.length === 1 ? upcoming(sameDay[0]) : null;
}

/* ---------- the messages to the patient ---------- */

export type DoctorCallWords = {
  at: string;
  place: Place;
  url: string;
  doctor: { ar: string | null; en: string | null };
  hospital: { ar: string; en: string };
};
type TwoLanguages = { ar: string; en: string };
const TEAM: TwoLanguages = { ar: "فريق RiayahCare", en: "The RiayahCare team" };

export const patientTime = (at: string, place: Place): TwoLanguages => {
  const label = slotLabel(at, place.zone);
  return { ar: `${label.ar} ${place.ar}`, en: `${label.en}, ${place.en}` };
};
const withDoctor = ({ doctor, hospital }: DoctorCallWords): TwoLanguages => ({
  ar: doctor.ar
    ? `مع الطبيب ${doctor.ar} من ${hospital.ar}`
    : `مع الطبيب المعالج من ${hospital.ar}`,
  en: `with ${doctor.en ?? "the treating doctor"} of ${hospital.en}`,
});

export function patientCallText(input: DoctorCallWords): TwoLanguages {
  const [time, whom] = [patientTime(input.at, input.place), withDoctor(input)];
  return {
    ar: [
      `السلام عليكم، رتبنا لكم مكالمة فيديو قصيرة (حوالي ${DOCTOR_CALL_MINUTES} دقائق) ${whom.ar}.`,
      `الموعد: ${time.ar}`,
      `رابط المكالمة:\n${input.url}`,
      "جهزوا أسئلتكم للطبيب، وإحنا معكم إذا احتجتوا مساعدة. إذا الوقت ما يناسبكم، خبرونا هنا.",
      TEAM.ar,
    ].join("\n\n"),
    en: [
      `Hello, we have arranged a short video call for you (about ${DOCTOR_CALL_MINUTES} minutes) ${whom.en}.`,
      `Time: ${time.en}`,
      `Link to the call:\n${input.url}`,
      "Have your questions for the doctor ready, and we are here if you need help. If the time does not suit you, tell us here.",
      TEAM.en,
    ].join("\n\n"),
  };
}

/** An edited message still has the right time and link. */
export const patientTextFits = (text: string, at: string, place: Place, url: string) =>
  text.includes(patientTime(at, place).ar) && text.includes(url);

export function doctorReminderText(input: DoctorCallWords): TwoLanguages {
  const [time, whom] = [patientTime(input.at, input.place), withDoctor(input)];
  return {
    ar: `تذكير: مكالمة الفيديو ${whom.ar}، ${time.ar}.\n\nرابط المكالمة:\n${input.url}\n\n${TEAM.ar}`,
    en: `A reminder: the video call ${whom.en}, ${time.en}.\n\nLink to the call:\n${input.url}\n\n${TEAM.en}`,
  };
}

/* ---------- the timeline ---------- */

export const DOCTOR_CALL_ACTION = "doctor_call_event";
export const DOCTOR_CALL_OUTCOMES = {
  very_positive: "Very positive",
  has_questions: "Has questions",
  not_convinced: "Not convinced",
} as const;
export type DoctorCallOutcome = keyof typeof DOCTOR_CALL_OUTCOMES;
export type DoctorCallEvent =
  | "asked"
  | "hospital_replied"
  | "told"
  | "told_by_phone"
  | "reminded"
  | "not_reminded"
  | "outcome"
  | "closed";

export function doctorCallEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const hospital = str(change.hospital) ?? "the hospital";
  const at = str(change.at);
  const outcome = DOCTOR_CALL_OUTCOMES[change.outcome as DoctorCallOutcome];
  const titles: Record<DoctorCallEvent, string> = {
    asked: `Doctor video call requested from ${hospital}`,
    hospital_replied: `${hospital} replied about the doctor video call`,
    told: "Patient told about the doctor video call",
    told_by_phone: "Patient told about the doctor video call",
    reminded: "Reminder of the doctor video call sent to the patient",
    not_reminded: "The patient could not be reminded of the doctor video call",
    outcome: `After the doctor video call: ${outcome ?? "written down"}`,
    closed: "Doctor video call closed",
  };
  return {
    title: titles[change.event as DoctorCallEvent] ?? "Doctor video call",
    detail:
      [
        at ? `${slotLabel(at, INDIA).en}, India time` : null,
        change.event === "told_by_phone" ? "Sent from WhatsApp by hand" : null,
        str(change.note),
      ]
        .filter(Boolean)
        .join(" · ") || null,
    byAi: false,
  };
}
