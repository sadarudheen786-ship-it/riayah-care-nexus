/**
 * The automatic first reply to a new lead, and how fast leads got one. Pure code. Every
 * word comes from the fixed texts that an admin approved in Settings, Agents; until then
 * the older texts in whatsapp-replies.ts are sent, without the lines about a call.
 */

import { textProblem } from "./agents";
import {
  minutesOf,
  placeOfPhone,
  readChoiceText,
  slotLabel,
  type CallSettings,
  type Place,
} from "./calls";
import { CONSENT_BUTTON } from "./consent";
import { addDays, indiaDate, indiaDayStart, weekStart } from "./india-week";
import { WHATSAPP_REPLIES, type AutoReplyKind, type ReplyLanguage } from "./whatsapp-replies";

export const NEEDS_SALES_MIGRATION =
  "This starts once migration 0023 (0023_sales_agents.sql) is applied in Supabase.";

/* ---------- the texts ---------- */

export const FIRST_REPLY_TEXTS = [
  "welcome",
  "report_received",
  "call_open",
  "call_closed",
] as const;
export type FirstReplyText = (typeof FIRST_REPLY_TEXTS)[number];
export type FirstReplyTexts = Record<FirstReplyText, Record<ReplyLanguage, string>>;
export type ConsentTexts = Record<ReplyLanguage, string>;
export type FirstReplySettings = {
  isOn: boolean;
  texts: FirstReplyTexts;
  /** The question for consent. Null: the admin has not approved one yet, so nobody is asked. */
  consent: ConsentTexts | null;
};

/** Where the time goes at which the team is back, in the patient's own time. */
export const TIME_FIELD = "{time}";
/** WhatsApp allows 1,024 characters in a message with a button. */
const MAX_WITH_BUTTONS = 1024;
export const TEXT_LIMITS: Record<FirstReplyText | "consent", number> = {
  consent: 320,
  welcome: 640,
  report_received: 640,
  call_open: 280,
  call_closed: 280,
};

/** What the admin sees first in Settings. Nothing of it is sent before it is approved. */
export const SUGGESTED_TEXTS: FirstReplyTexts = {
  welcome: {
    ar: [
      "حياكم الله في رعاية كير 🌿",
      "شكرًا لتواصلكم معنا. نساعد المرضى من دول الخليج في العلاج بمستشفيات ولاية كيرلا في الهند، ونكون معكم خطوة بخطوة.",
      "عشان نخدمكم بشكل أسرع، أرسلوا لنا:",
      "١. التقرير الطبي (ملف PDF أو صورة واضحة)",
      "٢. اسم المريض",
      "٣. الدولة والمدينة",
    ].join("\n"),
    en: [
      "Welcome to Riayah Care 🌿",
      "Thank you for writing to us. We help patients from the Gulf get treatment at hospitals in Kerala, India, and we stay with you at every step.",
      "To help you faster, please send us:",
      "1. The medical report (PDF or a clear photo)",
      "2. The patient's name",
      "3. Your country and city",
    ].join("\n"),
  },
  report_received: {
    ar: "شكرًا لكم، وصلنا التقرير الطبي ✅\nفريقنا بيراجعه وبنتواصل معكم خلال ٢٤ ساعة إن شاء الله. إذا عندكم تقارير أو صور أشعة ثانية، أرسلوها هنا.",
    en: "Thank you, we have received the medical report ✅\nOur team will look at it and contact you within 24 hours. If you have more reports or scans, please send them here.",
  },
  call_open: {
    ar: "وإذا تحبون نتكلم معكم بمكالمة قصيرة، اضغطوا الزر أو اكتبوا: مكالمة",
    en: "If you would like a short call with us, press the button or write: call",
  },
  call_closed: {
    ar: `فريقنا خارج أوقات العمل حاليًا، وبنرد عليكم ${TIME_FIELD}. وإذا تحبون نحجز لكم مكالمة، اضغطوا الزر أو اكتبوا: مكالمة`,
    en: `Our team is away right now and will reply on ${TIME_FIELD}. If you would like us to book a call for you, press the button or write: call`,
  },
};

/** Stands under "report received", as long as the patient did not agree yet. */
export const SUGGESTED_CONSENT: ConsentTexts = {
  ar: "وعشان نعرض حالتكم على المستشفيات المناسبة، نحتاج موافقتكم على إرسال تقاريركم الطبية لها. التقارير توصل فقط للمستشفيات اللي بتراجع حالتكم. هل توافقون؟ اضغطوا الزر أو اكتبوا: نعم",
  en: "To ask suitable hospitals about your case, we need your consent to send them your medical reports. Only the hospitals that review your case receive them. Do you agree? Press the button or write: yes",
};

export const isFirstReplyComplete = (texts: FirstReplyTexts) =>
  FIRST_REPLY_TEXTS.every((name) => texts[name].ar.trim() && texts[name].en.trim());

/** The settings an admin approved, or null when there are none. */
export function readFirstReply(value: unknown): FirstReplySettings | null {
  const saved = value as { isOn?: unknown; texts?: Partial<FirstReplyTexts> } | null | undefined;
  if (!saved?.texts) return null;
  const word = (name: FirstReplyText, language: ReplyLanguage) => {
    const text = saved.texts?.[name]?.[language];
    return typeof text === "string" ? text : "";
  };
  const texts = Object.fromEntries(
    FIRST_REPLY_TEXTS.map((name) => [name, { ar: word(name, "ar"), en: word(name, "en") }]),
  ) as FirstReplyTexts;
  if (!isFirstReplyComplete(texts)) return null;
  const { ar, en } = (saved as { consent?: Partial<ConsentTexts> | null }).consent ?? {};
  const consent = ar?.trim() && en?.trim() ? { ar: ar.trim(), en: en.trim() } : null;
  return { isOn: saved.isOn === true, texts, consent };
}

/** Why a text cannot be approved, or null when it is fine. */
export function firstReplyProblem(name: FirstReplyText | "consent", text: string): string | null {
  if (!text.trim()) return "It is empty.";
  if (text.length > TEXT_LIMITS[name]) return `It is longer than ${TEXT_LIMITS[name]} characters.`;
  if (name === "call_closed" && !text.includes(TIME_FIELD)) {
    return `Keep ${TIME_FIELD} in it: the time when you are back goes there.`;
  }
  const problem = textProblem(text);
  return problem ? `It cannot be sent automatically, because ${problem}.` : null;
}

/* ---------- the call hours ---------- */

/** Whether somebody is there now, and if not, when the next call hours begin. */
export function officeState(
  settings: CallSettings,
  now: Date,
): { isOpen: true } | { isOpen: false; opensAt: string } {
  const today = indiaDate(now);
  for (let day = 0; day <= 7; day += 1) {
    const date = addDays(today, day);
    const hours = settings.hours[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7];
    if (!hours) continue;
    const midnight = Date.parse(indiaDayStart(date));
    const from = midnight + minutesOf(hours.from) * 60_000;
    const to = midnight + minutesOf(hours.to) * 60_000;
    if (now.getTime() < from) return { isOpen: false, opensAt: new Date(from).toISOString() };
    if (now.getTime() < to) return { isOpen: true };
  }
  // Settings always hold at least one day, so this is never reached.
  return { isOpen: true };
}

const timeText = (at: string, place: Place, language: ReplyLanguage) => {
  const label = slotLabel(at, place.zone)[language];
  return language === "ar" ? `${label} ${place.ar}` : `${label}, ${place.en}`;
};

export const CALL_WISH_BUTTON = "call:wish";
const WISH_TITLE: Record<ReplyLanguage, string> = { ar: "أريد مكالمة", en: "I'd like a call" };

export const CONSENT_YES: Record<ReplyLanguage, string> = { ar: "نعم، موافق", en: "Yes, I agree" };

/**
 * One message: the fixed text, with the very first one the line about a call, and at the
 * end the question for consent, so that a "yes" can only be the answer to that.
 */
export function composeReply(input: {
  kind: AutoReplyKind;
  language: ReplyLanguage;
  settings: FirstReplySettings | null;
  /** Null: no call hours are set, so no call is offered. */
  calls: CallSettings | null;
  isFirst: boolean;
  phone: string | null;
  now: Date;
  /** The patient did not agree yet that reports are shared with hospitals. */
  needsConsent?: boolean;
}): { text: string; buttons: { id: string; title: string }[]; consentText: string | null } {
  const { kind, language, settings, calls } = input;
  if (!settings) {
    return { text: WHATSAPP_REPLIES[kind][language], buttons: [], consentText: null };
  }
  const main = settings.texts[kind][language].trim();
  const consentText =
    kind === "report_received" && input.needsConsent
      ? (settings.consent?.[language] ?? null)
      : null;
  const plain = {
    text: [main, consentText].filter(Boolean).join("\n\n"),
    buttons: consentText ? [{ id: CONSENT_BUTTON, title: CONSENT_YES[language] }] : [],
    consentText,
  };
  if (!calls || !input.isFirst) return plain;
  const office = officeState(calls, input.now);
  const line = office.isOpen
    ? settings.texts.call_open[language]
    : settings.texts.call_closed[language].replaceAll(
        TIME_FIELD,
        timeText(office.opensAt, placeOfPhone(input.phone), language),
      );
  const text = [main, line.trim(), consentText].filter(Boolean).join("\n\n");
  // Consent matters more than the offer of a call.
  if (consentText && text.length > MAX_WITH_BUTTONS) return plain;
  return {
    text,
    buttons: [...plain.buttons, { id: CALL_WISH_BUTTON, title: WISH_TITLE[language] }],
    consentText,
  };
}

/** The patient pressed the button, or wrote only the word for a call. */
export function wantsCall(text: string | null, buttonId: string | null): boolean {
  if (buttonId) return buttonId === CALL_WISH_BUTTON;
  return /^(?:(?:ا?ريد|ابي|ابغي|ابغى|بغيت|احتاج) )?(?:مكالمه|اتصال|اتصلوا|اتصلوا بي)$|^(?:a )?call(?: me)?$|^i(?:'d| would) like a call$/.test(
    readChoiceText(text),
  );
}

/* ---------- how fast ---------- */

export type ReplyMessage = {
  caseId: string;
  at: string;
  isFromPatient: boolean;
  isAutomatic: boolean;
};
export type FirstReplyLead = {
  caseId: string;
  leadId: string;
  name: string;
  cameAt: string;
  /** Null: nobody replied yet. */
  firstMs: number | null;
  isAutomatic: boolean;
  /** Until a person replied. */
  personMs: number | null;
};
export type WeekAverage = {
  leads: number;
  waiting: number;
  firstMs: number | null;
  personMs: number | null;
};

/** Leads that wrote to us first, newest first, with the time until the first replies. */
export function firstReplies(
  leads: readonly { caseId: string; leadId: string; name: string }[],
  messages: readonly ReplyMessage[],
): FirstReplyLead[] {
  const byCase = new Map<string, ReplyMessage[]>();
  for (const m of messages) byCase.set(m.caseId, [...(byCase.get(m.caseId) ?? []), m]);
  return leads
    .flatMap((lead): FirstReplyLead[] => {
      const chat = (byCase.get(lead.caseId) ?? []).sort(
        (a, b) => Date.parse(a.at) - Date.parse(b.at),
      );
      const came = chat.findIndex((m) => m.isFromPatient);
      // We wrote first, or nobody wrote: there is no reply to measure.
      if (came !== 0) return [];
      const start = Date.parse(chat[0].at);
      const first = chat.find((m) => !m.isFromPatient);
      const person = chat.find((m) => !m.isFromPatient && !m.isAutomatic);
      return [
        {
          ...lead,
          cameAt: chat[0].at,
          firstMs: first ? Date.parse(first.at) - start : null,
          isAutomatic: first?.isAutomatic ?? false,
          personMs: person ? Date.parse(person.at) - start : null,
        },
      ];
    })
    .sort((a, b) => Date.parse(b.cameAt) - Date.parse(a.cameAt));
}

export function weekAverages(
  leads: readonly FirstReplyLead[],
  now: Date,
): { thisWeek: WeekAverage; lastWeek: WeekAverage } {
  const monday = weekStart(indiaDate(now));
  const mean = (values: (number | null)[]) => {
    const known = values.filter((v): v is number => v !== null);
    return known.length ? known.reduce((sum, v) => sum + v, 0) / known.length : null;
  };
  const of = (week: string): WeekAverage => {
    const own = leads.filter((lead) => weekStart(indiaDate(lead.cameAt)) === week);
    return {
      leads: own.length,
      waiting: own.filter((lead) => lead.firstMs === null).length,
      firstMs: mean(own.map((lead) => lead.firstMs)),
      personMs: mean(own.map((lead) => lead.personMs)),
    };
  };
  return { thisWeek: of(monday), lastWeek: of(addDays(monday, -7)) };
}

/** "4 sec", "12 min", "3 h 5 min", "2 days" */
export function durationText(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  return `${Math.round(hours / 24)} days`;
}
