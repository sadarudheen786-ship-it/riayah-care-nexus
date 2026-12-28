/**
 * The agents' rules, as pure code: when the Hospital chaser may write, when a
 * follow-up is due, what it says, and what an agent must leave to a person.
 *
 * The AI never writes to a patient. It only says which checked answer (FAQ) fits
 * the patient's last question; the words are the ones below and in the FAQ. So an
 * agent cannot give medical advice, name a price or promise a result.
 */

import { isAfterIndiaHour, isOpenLead } from "./command-center";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const time = (iso: string) => new Date(iso).getTime();

export const DEFAULT_FOLLOW_UP_DAYS = [1, 3, 7];
export const MAX_FOLLOW_UP_DAY = 60;
export const NEEDS_AGENTS_MIGRATION =
  "Agents start once migrations 0019 and 0020 are applied in Supabase.";

/* ---------- Hospital chaser ---------- */

/** No emails to hospitals between 21:00 and 08:00 India time. */
export function isQuietHour(now: Date): boolean {
  return isAfterIndiaHour(now, 21) || !isAfterIndiaHour(now, 8);
}

/** After this the chaser stays silent and the Command Center shows the hospital. */
export const CHASER_STOPS_AFTER_HOURS = 48;

/** The one automatic reminder: after the first day, never at night, never after 48 hours. */
export function isReminderDue(
  request: { sentAt: string; reminderCount: number },
  now: Date,
  afterHours = 24,
): boolean {
  const age = (now.getTime() - time(request.sentAt)) / HOUR_MS;
  return (
    request.reminderCount === 0 &&
    age >= afterHours &&
    age < Math.max(CHASER_STOPS_AFTER_HOURS, afterHours + 24) &&
    !isQuietHour(now)
  );
}

/**
 * Whether a reply to this request is already in the CRM. A reply that could not be
 * matched to one hospital counts too: a person looks at it before anyone is reminded.
 */
export function hasHospitalReply(
  request: { id: string; sentAt: string },
  replies: ReadonlyArray<{ requestId: string | null; occurredAt: string }>,
): boolean {
  return replies.some(
    (r) =>
      r.requestId === request.id ||
      (r.requestId === null && time(r.occurredAt) >= time(request.sentAt)),
  );
}

/* ---------- Follow-up agent: when ---------- */

export const FOLLOW_UP_STAGES = ["quotation_sent", "patient_decision"];

export function isFollowUpLead(status: string, workflowStage: string): boolean {
  return isOpenLead(status, workflowStage) && FOLLOW_UP_STAGES.includes(workflowStage);
}

/** Sorted, without doubles, whole days from 1 to 60; null when there is nothing usable. */
export function cleanFollowUpDays(days: readonly number[]): number[] | null {
  const clean = [...new Set(days)].sort((a, b) => a - b);
  const isGood = clean.every((d) => Number.isInteger(d) && d >= 1 && d <= MAX_FOLLOW_UP_DAY);
  return isGood && clean.length >= 1 && clean.length <= 5 ? clean : null;
}

/** "1, 3, 7" as typed in Settings. */
export function readFollowUpDays(text: string): number[] | null {
  const parts = text.split(/[\s,;،]+/).filter(Boolean);
  return cleanFollowUpDays(parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN)));
}

/** Since when the patient is silent: their last message, or the quotation if that is later. */
export function silentSince(lastPatientMessage: string | null, quotationAt: string): string {
  return lastPatientMessage && time(lastPatientMessage) > time(quotationAt)
    ? lastPatientMessage
    : quotationAt;
}

export type AgentDraftKind = "message" | "task" | "decision";
export type AgentDraftStatus = "waiting" | "sent" | "skipped" | "done" | "withdrawn";
export type FollowUpRecord = {
  id: string;
  kind: AgentDraftKind;
  stepDay: number;
  roundAt: string;
  status: AgentDraftStatus;
  decidedAt: string | null;
};

export type FollowUpStep = { kind: "follow_up" | "decision"; day: number };

/**
 * WhatsApp lets RiayahOS write, free of charge, for 24 hours after the patient's last
 * message. The day 1 follow-up is therefore ready after 20, so staff can still press
 * Send; but never sooner than 8 hours after a quotation.
 */
export const EARLY_AFTER_HOURS = 20;
export const QUOTATION_REST_HOURS = 8;

function isEarlyDue(now: Date, since: string, lastWhatsApp: string | null): boolean {
  if (!lastWhatsApp) return false;
  const hoursSince = (iso: string) => (now.getTime() - time(iso)) / HOUR_MS;
  const age = hoursSince(lastWhatsApp);
  return age >= EARLY_AFTER_HOURS && age < 24 && hoursSince(since) >= QUOTATION_REST_HOURS;
}

/** What to prepare now for a silent patient, or null. */
export function nextFollowUp(input: {
  now: Date;
  days: readonly number[];
  since: string;
  records: readonly FollowUpRecord[];
  /** The patient's last WhatsApp message, when there is one. */
  lastWhatsApp?: string | null;
}): FollowUpStep | null {
  const { now, days, since } = input;
  const silentDays = (now.getTime() - time(since)) / DAY_MS;
  const due =
    days.filter((d) => d <= silentDays).at(-1) ??
    (days[0] === 1 && isEarlyDue(now, since, input.lastWhatsApp ?? null) ? 1 : undefined);
  if (due === undefined) return null;

  // Only this silence counts: a new message or a new quotation starts again at day one.
  const round = input.records.filter((r) => time(r.roundAt) === time(since));
  if (round.some((r) => r.kind === "decision")) return null;
  const latest = round.filter((r) => r.stepDay >= due);
  if (!latest.length) return { kind: "follow_up", day: due };

  const isLastDay = due === days.at(-1);
  const isHandled = latest.every(
    (r) => r.status !== "waiting" && r.decidedAt && now.getTime() - time(r.decidedAt) >= DAY_MS,
  );
  return isLastDay && isHandled && silentDays >= due + 1 ? { kind: "decision", day: due } : null;
}

export type StopReason = "stage_moved" | "patient_replied" | "new_quotation";
export const STOP_REASON_TEXT: Record<StopReason, string> = {
  stage_moved: "The lead moved on",
  patient_replied: "The patient replied",
  new_quotation: "A new quotation was sent",
};

/** Why a waiting draft no longer makes sense, or null when it still does. */
export function stopReason(
  draft: { roundAt: string },
  lead: { status: string; workflowStage: string } | null,
  lastPatientMessage: string | null,
  quotationSentAt: string | null = null,
): StopReason | null {
  if (!lead || !isFollowUpLead(lead.status, lead.workflowStage)) return "stage_moved";
  if (lastPatientMessage && time(lastPatientMessage) > time(draft.roundAt)) {
    return "patient_replied";
  }
  return quotationSentAt && time(quotationSentAt) > time(draft.roundAt) ? "new_quotation" : null;
}

/* ---------- Follow-up agent: what it may not touch ---------- */

export type SensitiveTopic = "medical" | "price";

const PRICE =
  /سعر|أسعار|اسعار|تكلف|خصم|تخفيض|أرخص|ارخص|غالي|(^|\s)(بكم|كم)(\s|؟|$)|\b(price|cost|discount|cheap(er)?|expensive|how much|fees?|refund)\b/i;
const MEDICAL =
  /دواء|أدوية|ادوية|جرع|ألم|وجع|يوجع|حرارة|نزيف|ورم|أعراض|اعراض|مضاعفات|خطر|خطير|نسبة النجاح|تخدير|\b(medicines?|medication|tablets?|dose|pain|fever|bleeding|swelling|symptoms?|side effects?|complications?|risks?|risky|dangerous|success rate|anaesthesia|anesthesia|infection)\b/i;

/** A question only a person may answer, found by its words. A false alarm only makes a task. */
export function sensitiveTopic(text: string): SensitiveTopic | null {
  if (MEDICAL.test(text)) return "medical";
  return PRICE.test(text) ? "price" : null;
}

const AMOUNT =
  /[$€£₹]|[\d٠-٩][\d٠-٩.,]*\s*(omr|aed|sar|kwd|qar|bhd|usd|inr|eur|ريال|درهم|دينار|دولار|روبية|يورو)|\b(omr|aed|sar|kwd|qar|bhd|usd|inr|eur)\s*[\d٠-٩]/i;
const PROMISE =
  /\b(guarantee[ds]?|100\s?%|certainly cured?|will (be )?cured?|full recovery|no risks?)\b|100\s?%|٪|نضمن|مضمون|ضمان|شفاء تام|بدون مخاطر/i;

/** Why a text may not come from an agent, or null when it is fine. */
export function textProblem(text: string): string | null {
  if (AMOUNT.test(text)) return "it names a price";
  if (PROMISE.test(text)) return "it promises a result";
  return MEDICAL.test(text) ? "it gives medical information" : null;
}

/* ---------- Follow-up agent: what it says ---------- */

export type FaqAnswer = {
  id: string;
  questionEn: string;
  questionAr: string;
  answerEn: string;
  answerAr: string;
  isChecked: boolean;
};

export type TwoLanguages = { ar: string; en: string };
/** Known only when the quotation went out as a link; null for a PDF. */
export type IsOpened = boolean | null;

const MIDDLE: Record<"first" | "middle" | "last", (opened: IsOpened) => TwoLanguages> = {
  first: (opened) =>
    opened === false
      ? {
          ar: "أرسلنا لكم عرض السعر وحبينا نتأكد إنه وصلكم. إذا ما فتح معكم، خبرونا ونرسله لكم مرة ثانية.",
          en: "We sent you the quotation and wanted to make sure it reached you. If it does not open, tell us and we will send it again.",
        }
      : {
          ar: "نتمنى إن عرض السعر وصلكم وكان واضح. إذا عندكم أي سؤال عنه، إحنا حاضرين.",
          en: "We hope the quotation reached you and was clear. If you have any question about it, we are here.",
        },
  middle: (opened) =>
    opened === false
      ? {
          ar: "عرض السعر موجود عندكم متى ما حبيتوا تطلعون عليه. وإذا تحبون نشرحه لكم بمكالمة قصيرة، خبرونا بالوقت اللي يناسبكم.",
          en: "The quotation is there whenever you want to look at it. If you would like us to explain it in a short call, tell us what time suits you.",
        }
      : {
          ar: "نعرف إن القرار يحتاج وقت، وخذوا راحتكم. وإذا تحبون نجاوب على أسئلتكم بمكالمة قصيرة، خبرونا بالوقت اللي يناسبكم.",
          en: "We know the decision needs time, so please take yours. If you would like us to answer your questions in a short call, tell us what time suits you.",
        },
  last: () => ({
    ar: "ما ودنا نثقل عليكم، بس حبينا نقول لكم إننا موجودين متى ما احتجتونا. وإذا تحبون تكملون أو تغير شي عندكم، يسعدنا نسمع منكم.",
    en: "We do not want to trouble you; we only want to say that we are here whenever you need us. If you would like to go ahead, or something has changed, we would be glad to hear from you.",
  }),
};

/** The whole message, in Arabic and with its meaning in English. */
export function followUpText(input: {
  name: TwoLanguages;
  day: number;
  days: readonly number[];
  isOpened: IsOpened;
  answers: ReadonlyArray<Pick<FaqAnswer, "answerAr" | "answerEn">>;
  /** An approved reply (Patient insights) for what worried this patient. */
  example?: TwoLanguages | null;
}): TwoLanguages {
  const { name, day, days, answers } = input;
  const position = day === days[0] ? "first" : day === days.at(-1) ? "last" : "middle";
  const middle = MIDDLE[position](input.isOpened);
  // Said once, between the first and the last message, and never beside another answer.
  const example = position === "middle" && !answers.length ? input.example : null;
  const nameAr = name.ar.trim();
  const nameEn = name.en.trim();
  return {
    ar: [
      `السلام عليكم${nameAr ? ` ${nameAr}` : ""}، كيف حالكم؟ عساكم بخير.`,
      ...(answers.length ? [`بخصوص سؤالكم: ${answers.map((a) => a.answerAr).join(" ")}`] : []),
      ...(example ? [example.ar] : []),
      middle.ar,
      "فريق RiayahCare",
    ].join("\n\n"),
    en: [
      `Hello${nameEn ? ` ${nameEn}` : ""}, how are you? We hope you are well.`,
      ...(answers.length
        ? [`About your question: ${answers.map((a) => a.answerEn).join(" ")}`]
        : []),
      ...(example ? [example.en] : []),
      middle.en,
      "The RiayahCare team",
    ].join("\n\n"),
  };
}

/** What the AI said about the patient's last messages. */
export type QuestionReading = {
  topic: "none" | "answered" | "faq" | "medical" | "price" | "other";
  /** Numbers in the list of answers it was given, from 1. */
  answers: number[];
  question: string;
};

export type FollowUpContent =
  | { kind: "message"; answers: FaqAnswer[]; question: string | null }
  | { kind: "task"; reason: string; question: string | null };

const TASK_REASON = {
  medical: "The patient asked a medical question. Please answer it yourself.",
  price: "The patient asked about the price. Please answer it yourself.",
  other: "The patient's last message needs an answer from a person.",
};

/** A message built from checked answers, or a task when a person has to answer. */
export function chooseContent(
  reading: QuestionReading | SensitiveTopic,
  faq: readonly FaqAnswer[],
): FollowUpContent {
  if (typeof reading === "string") {
    return { kind: "task", reason: TASK_REASON[reading], question: null };
  }
  const question = reading.question.trim() || null;
  if (reading.topic === "none" || reading.topic === "answered") {
    return { kind: "message", answers: [], question: null };
  }
  if (reading.topic !== "faq")
    return { kind: "task", reason: TASK_REASON[reading.topic], question };
  const answers = [...new Set(reading.answers)].flatMap((n) => faq[n - 1] ?? []);
  if (!answers.length || answers.length > 2) {
    return { kind: "task", reason: TASK_REASON.other, question };
  }
  const unchecked = answers.find((a) => !a.isChecked);
  return unchecked
    ? {
        kind: "task",
        reason: `The answer "${unchecked.questionEn}" is not checked yet (Settings, Agents), so please answer yourself.`,
        question,
      }
    : { kind: "message", answers, question };
}
