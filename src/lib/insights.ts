/**
 * Patient insights: what patients ask, what worries them, which of our replies came
 * before they went on, and where they stop. The AI only sorts one conversation at a time
 * into the topics below; every number is counted here, in plain code.
 */

import { textProblem } from "./agents";
import { withoutIds } from "./reply-coach";
import { listedStage } from "./case-journey";
import { stageLabel, lostReasonLabel } from "./lead-stages";

type Label = { en: string; ar: string };

export const QUESTION_TOPICS = {
  cost: { en: "How much does it cost?", ar: "كم التكلفة؟" },
  included: { en: "What does the price include?", ar: "وش يشمل السعر؟" },
  payment: { en: "How and when do I pay?", ar: "كيف ومتى ندفع؟" },
  reports: { en: "Which reports do you need?", ar: "وش التقارير المطلوبة؟" },
  hospital: { en: "Which hospital is it?", ar: "أي مستشفى؟" },
  doctor: { en: "Who is the doctor?", ar: "من هو الطبيب؟" },
  results: { en: "How good are the results?", ar: "كيف نتائج العلاج؟" },
  duration: { en: "How long is the stay?", ar: "كم مدة الإقامة؟" },
  visa: { en: "How do I get the visa?", ar: "كيف نحصل على التأشيرة؟" },
  travel: {
    en: "How do flights and airport pickup work?",
    ar: "كيف الطيران والاستقبال من المطار؟",
  },
  accommodation: { en: "Where do we stay?", ar: "وين نسكن؟" },
  companion: { en: "Can someone come with me?", ar: "هل يقدر أحد يرافقني؟" },
  language: { en: "Is there an Arabic translator?", ar: "هل يوجد مترجم عربي؟" },
  food: { en: "Is there halal food?", ar: "هل الأكل حلال؟" },
  waiting: { en: "When do I get an answer?", ar: "متى يوصلني الرد؟" },
  follow_up: { en: "What happens after I go home?", ar: "وش المتابعة بعد الرجوع؟" },
  other: { en: "Other questions", ar: "أسئلة أخرى" },
} satisfies Record<string, Label>;
export type QuestionTopic = keyof typeof QUESTION_TOPICS;
export const QUESTION_KEYS = Object.keys(QUESTION_TOPICS) as QuestionTopic[];

export const WORRIES = {
  price: "The price is high",
  treatment: "Afraid of the surgery or treatment",
  trust: "Can we be trusted?",
  hospital: "Is the hospital or doctor good?",
  family: "The family has to agree",
  travel: "Afraid of travelling to India",
  alone: "Being alone, language, or food",
  timing: "Not a good time now",
  other: "Another worry",
} satisfies Record<string, string>;
export type Worry = keyof typeof WORRIES;
export const WORRY_KEYS = Object.keys(WORRIES) as Worry[];

export const AREAS = {
  bones: "Bones, joints and spine",
  heart: "Heart",
  cancer: "Cancer",
  brain: "Brain and nerves",
  kidney: "Kidney and urology",
  liver: "Liver and digestion",
  women: "Women's health and fertility",
  eyes: "Eyes",
  child: "Children",
  other: "Other",
  unknown: "Not known",
} satisfies Record<string, string>;
export type Area = keyof typeof AREAS;
export const AREA_KEYS = Object.keys(AREAS) as Area[];

/** What the AI found in one conversation. Its message numbers are already our messages. */
export type Reading = {
  area: Area;
  questions: { topic: QuestionTopic; example: string; reply: string | null }[];
  worries: { topic: Worry; reply: ReplyFound | null }[];
};
export type ReplyFound = { key: string; at: string; ar: string; en: string };

/* ---------- names and numbers stay out ---------- */

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Takes out ID and phone numbers, and the patient's names. */
export function withoutPerson(text: string, names: readonly (string | null | undefined)[]): string {
  const words = [...new Set(names.flatMap((n) => (n ?? "").split(/\s+/)))]
    .filter((word) => word.length >= 3 && !/^(unknown|patient|the|bin|bint|abu)$/i.test(word))
    .sort((a, b) => b.length - a.length);
  const clean = withoutIds(text);
  if (!words.length) return clean;
  const name = new RegExp(
    `(?<!\\p{L})(?:${words.map(escape).join("|")})(?!\\p{L})(?:\\s+(?:${words.map(escape).join("|")})(?!\\p{L}))*`,
    "giu",
  );
  return clean.replace(name, "[name]");
}

/** Something in square brackets still has to be filled in by a person. */
export const hasGap = (text: string) => /\[[^\]]*\]/.test(text);

/** Why a text cannot be approved for other patients, or null. */
export function approvalProblem(...texts: string[]): string | null {
  const all = texts.join("\n");
  if (texts.some((t) => !t.trim())) return "a text is empty";
  if (withoutIds(all) !== all.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))) {
    return "it has a phone, ID or email in it";
  }
  if (hasGap(all)) return "something in [brackets] still has to be filled in or removed";
  return textProblem(all);
}

/* ---------- one conversation, counted ---------- */

export type Message = { isFromPatient: boolean; at: string };
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const time = (iso: string) => new Date(iso).getTime();

/** Minutes until we answered, for each time the patient wrote. Oldest message first. */
export function replyMinutes(chat: readonly Message[]): number[] {
  const found: number[] = [];
  let since: string | null = null;
  for (const m of chat) {
    if (m.isFromPatient) since ??= m.at;
    else if (since) {
      found.push(Math.round((time(m.at) - time(since)) / 60_000));
      since = null;
    }
  }
  return found;
}

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** After this many silent days we say that a patient stopped replying. */
export const SILENT_DAYS = 3;
/** A step forward counts for a reply when it came within two weeks. */
const FORWARD_MS = 14 * DAY_MS;

export type Conversation = {
  leadId: string;
  firstName: string | null;
  country: string;
  stage: string;
  /** Steps of the funnel, 0 to 5. */
  step: number;
  isLost: boolean;
  lostReason: string | null;
  source: string;
  chat: readonly Message[];
  /** When the lead went a step forward. */
  forwardAt: readonly string[];
  reading: Reading | null;
};

const PATIENT_YES = 4;
const isBooked = (c: Conversation) => c.step >= PATIENT_YES;

export function movedForward(c: Pick<Conversation, "forwardAt">, replyAt: string): boolean {
  return c.forwardAt.some(
    (at) => time(at) > time(replyAt) && time(at) - time(replyAt) <= FORWARD_MS,
  );
}

function hasStopped(c: Conversation, now: Date): boolean {
  const last = c.chat.at(-1);
  if (isBooked(c) || !last || last.isFromPatient) return false;
  return now.getTime() - time(last.at) >= SILENT_DAYS * DAY_MS;
}

/* ---------- all conversations together ---------- */

export type Counted = { topic: string; label: string; count: number };
export type Pattern = {
  name: string;
  count: number;
  booked: number;
  quoted: number;
  topQuestion: string | null;
  topWorry: string | null;
  isEarly: boolean;
};
export type Timing = { count: number; first: number | null; usual: number | null };
export type Fix = { title: string; why: string; todo: string };
export type Insights = {
  conversations: number;
  read: number;
  booked: number;
  questions: (Counted & { examples: string[] })[];
  worries: (Counted & { answered: number; forward: number })[];
  stops: (Counted & { leads: { leadId: string; firstName: string | null }[] })[];
  timing: { booked: Timing; others: Timing };
  countries: Pattern[];
  conditions: Pattern[];
  sources: Pattern[];
  fixes: Fix[];
};

/** Fewer than this is only an early sign. */
export const ENOUGH_CASES = 10;

function countBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return new Map([...groups].sort((a, b) => b[1].length - a[1].length));
}

const topicsOf = (c: Conversation) => [...new Set(c.reading?.questions.map((q) => q.topic) ?? [])];
const worriesOf = (c: Conversation) => [...new Set(c.reading?.worries.map((w) => w.topic) ?? [])];

function patterns(all: readonly Conversation[], key: (c: Conversation) => string): Pattern[] {
  return [...countBy(all, key)].map(([name, group]) => {
    const top = (topics: string[]) =>
      [...countBy(topics, (t) => t)].find(([t, found]) => t !== "other" && found.length > 1)?.[0] ??
      null;
    const question = top(group.flatMap(topicsOf)) as QuestionTopic | null;
    const worry = top(group.flatMap(worriesOf)) as Worry | null;
    return {
      name,
      count: group.length,
      booked: group.filter(isBooked).length,
      quoted: group.filter((c) => c.step >= 3).length,
      topQuestion: question && QUESTION_TOPICS[question].en,
      topWorry: worry && WORRIES[worry],
      isEarly: group.length < ENOUGH_CASES,
    };
  });
}

function timing(group: readonly Conversation[]): Timing {
  const minutes = group.map((c) => replyMinutes(c.chat)).filter((m) => m.length);
  return {
    count: group.length,
    first: median(minutes.map((m) => m[0])),
    usual: median(minutes.flat()),
  };
}

export function buildInsights(all: readonly Conversation[], now: Date): Insights {
  const read = all.filter((c) => c.reading);
  const questions = [
    ...countBy(
      read.flatMap((c) => topicsOf(c).map((topic) => ({ topic, c }))),
      (x) => x.topic,
    ),
  ].map(([topic, found]) => ({
    topic,
    label: QUESTION_TOPICS[topic as QuestionTopic].en,
    count: found.length,
    examples: [
      ...new Set(
        found.flatMap(
          ({ c }) => c.reading?.questions.find((q) => q.topic === topic)?.example || [],
        ),
      ),
    ].slice(0, 3),
  }));
  const worries = [
    ...countBy(
      read.flatMap((c) => worriesOf(c).map((topic) => ({ topic, c }))),
      (x) => x.topic,
    ),
  ].map(([topic, found]) => {
    const replies = found.map(({ c }) => ({
      c,
      reply: c.reading?.worries.find((w) => w.topic === topic && w.reply)?.reply,
    }));
    return {
      topic,
      label: WORRIES[topic as Worry],
      count: found.length,
      answered: replies.filter((r) => r.reply).length,
      forward: replies.filter((r) => r.reply && movedForward(r.c, r.reply.at)).length,
    };
  });
  const stopped = all.filter((c) => hasStopped(c, now));
  const stops = [...countBy(stopped, (c) => listedStage(c.stage))].map(([stage, group]) => ({
    topic: stage,
    label: stageLabel(stage),
    count: group.length,
    leads: group.slice(0, 8).map(({ leadId, firstName }) => ({ leadId, firstName })),
  }));
  const booked = all.filter(isBooked);
  const found = {
    conversations: all.length,
    read: read.length,
    booked: booked.length,
    questions,
    worries,
    stops,
    timing: { booked: timing(booked), others: timing(all.filter((c) => !isBooked(c))) },
    countries: patterns(all, (c) => c.country),
    conditions: patterns(read, (c) => AREAS[c.reading?.area ?? "unknown"]),
    sources: patterns(all, (c) => c.source),
  };
  return { ...found, fixes: suggestFixes(found, all) };
}

export function formatMinutes(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h`;
  return `${Math.round(minutes / 1440)} days`;
}

/* ---------- three things to do this week ---------- */

const STOP_FIX: Record<string, string> = {
  lead_captured: "Answer new patients the same hour, and ask one easy question first.",
  reports_requested:
    "Tell them that a clear phone photo of the report is enough, and offer to help them get it.",
  reports_received: "Tell them the same day that the report arrived and which hospital gets it.",
  medical_review: "Write a short update every second day, also when the hospital has not replied.",
  hospital_opinion_received: "Send the quotation the same day that the hospital's plan arrives.",
  quotation_sent: "Offer a call within a day after the quotation, to go through it together.",
  patient_decision: "Offer a call: a voice answers doubts better than a long message.",
};
const patients = (n: number) => `${n} ${n === 1 ? "patient" : "patients"}`;

/** From the numbers alone, the ones that touch most patients first. */
function suggestFixes(
  found: Omit<Insights, "fixes">,
  all: readonly Conversation[],
): Insights["fixes"] {
  const ideas: (Fix & { weight: number })[] = [];
  const stop = found.stops[0];
  if (stop) {
    ideas.push({
      weight: stop.count,
      title: `Win back patients at "${stop.label}"`,
      why: `${patients(stop.count)} stopped replying there, more than anywhere else.`,
      todo: STOP_FIX[stop.topic] ?? "Write to them, and offer a call.",
    });
  }
  const question = found.questions.find((q) => q.topic !== "other");
  if (question) {
    ideas.push({
      weight: question.count,
      title: `Answer "${question.label}" before they ask`,
      why: `${patients(question.count)} asked it.`,
      todo: "Approve an answer for it in Settings, Agents, and put it in your first messages.",
    });
  }
  const worry = found.worries.find((w) => w.topic !== "other" && w.forward < w.count);
  if (worry) {
    ideas.push({
      weight: worry.count,
      title: `Have a good reply for "${worry.label}"`,
      why: `${patients(worry.count)} had this worry; ${worry.forward} went on within two weeks after our reply.`,
      todo: worry.forward
        ? "Approve the reply that worked, below, so that the Reply coach learns from it."
        : "Call these patients: none of our written replies has worked yet.",
    });
  }
  const { booked, others } = found.timing;
  if (others.first !== null && others.first > 60) {
    ideas.push({
      weight: others.count / 2,
      title: "Answer the first message faster",
      why: `Patients who did not book waited ${formatMinutes(others.first)} for the first answer${booked.first === null ? "" : `; those who booked waited ${formatMinutes(booked.first)}`}.`,
      todo: "Start each morning with the Command Center lane “Answer patients”.",
    });
  }
  const lost = all.filter((c) => c.isLost && c.lostReason && c.lostReason !== "not_patient");
  const [reason] = countBy(lost, (c) => c.lostReason as string);
  if (reason) {
    ideas.push({
      weight: reason[1].length,
      title: `Work on the lost reason "${lostReasonLabel(reason[0])}"`,
      why: `${patients(reason[1].length)} were lost for it, the most common reason.`,
      todo: "Read two of these chats, and note what you would answer today.",
    });
  }
  const unexplained = all.filter((c) => c.isLost && !c.lostReason).length;
  if (unexplained) {
    ideas.push({
      weight: unexplained / 2,
      title: "Write down why leads are lost",
      why: `${patients(unexplained)} are marked lost without a reason.`,
      todo: "Choose a reason each time: it shows what to change.",
    });
  }
  const always: Fix[] = [
    {
      title: "Set where each lead came from",
      why: "Then you can see which ad or person brings patients who book.",
      todo: "Check “Came from” in the Case Workspace of each new lead.",
    },
    {
      title: "Offer a call after each quotation",
      why: "The decision is often made by the family, and a call reaches all of them.",
      todo: "Use “Offer a call” in the Case Workspace.",
    },
    {
      title: "Check the draft answers",
      why: "The agents use an answer only after you approved it.",
      todo: "Open Settings, Agents.",
    },
  ];
  return [
    ...ideas
      .sort((a, b) => b.weight - a.weight)
      .map(({ title, why, todo }): Fix => ({ title, why, todo })),
    ...always,
  ].slice(0, 3);
}

/* ---------- what the agents may learn from ---------- */

export type PlaybookExample = { worry: Worry; situation: string; ar: string; en: string };

/** The approved replies as examples for the Reply coach. */
export function exampleLines(examples: readonly PlaybookExample[]): string {
  return examples
    .map((e) => `- When ${e.situation.replace(/\.$/, "")}: ${e.en} (Arabic: ${e.ar})`)
    .join("\n");
}
