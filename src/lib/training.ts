/**
 * Training for staff. The lessons are not written by hand: they are put together from the
 * steps, the proof rules, the fixed texts and the Approve rules that RiayahOS uses, so a
 * change there changes the lesson, and its fingerprint tells that it needs a review.
 * Pure code. No patient data comes in here except what practiceCase() is given.
 */

import { TRAVEL_ITEMS, documentLabel, journeyStep } from "./case-journey";
import { confirmationText, placeOfZone, reminderText } from "./calls";
import { doctorReminderText } from "./doctor-calls";
import { SUGGESTED_CONSENT, SUGGESTED_TEXTS, readFirstReply } from "./first-reply";
import { AREAS, type Area } from "./insights";
import { STAGE_CHOICES, stageIndex, type WorkflowStage } from "./lead-stages";
import { EMERGENCY_TEXT_MEANING, SUGGESTED_EMERGENCY_TEXT, readEmergencyText } from "./night-alert";

export const NEEDS_TRAINING_MIGRATION =
  "The quizzes and scores start once migration 0031 (0031_brand_team_partners.sql) is applied in Supabase.";
export const QUIZ_SIZE = 5;
/** From here on a lesson counts as done. */
export const PASS_SCORE = 4;

/* ---------- what the lessons are made from ---------- */

const STEP_LESSONS: { key: string; title: string; stages: WorkflowStage[] }[] = [
  {
    key: "first_steps",
    title: "From the first message to the reports",
    stages: ["lead_captured", "reports_requested", "reports_received"],
  },
  {
    key: "hospital_plan",
    title: "The hospital's plan and the quotation",
    stages: ["medical_review", "hospital_opinion_received", "quotation_sent"],
  },
  {
    key: "decision_visa",
    title: "The patient's decision and the visa",
    stages: ["patient_decision", "confirmed", "visa_processing"],
  },
  {
    key: "arrival",
    title: "Travel, arrival and the first consultation",
    stages: ["travel_booking", "arrival", "op_consultation"],
  },
  {
    key: "treatment",
    title: "Admission, treatment and discharge",
    stages: ["admission", "surgery", "discharge"],
  },
  {
    key: "aftercare",
    title: "Aftercare and the end of the journey",
    stages: ["follow_up", "closed"],
  },
];

/** The Approve rules of CLAUDE.md, each with its question. */
type Rule = { rule: string; ask: string; right: string; wrong: [string, string, string] };
export const APPROVE_RULES: readonly Rule[] = [
  {
    rule: "Every message to a patient waits for a person. Only the fixed texts go out by themselves.",
    ask: "The AI wrote a reply to a patient. What happens next?",
    right: "It waits until a person reads and approves it",
    wrong: [
      "It goes out after 10 minutes",
      "It goes out at night only",
      "It goes to the hospital first",
    ],
  },
  {
    rule: "We never diagnose and never give medical advice. Questions about the illness go to the hospital.",
    ask: "A patient asks: “Do I really need this surgery?” What do you do?",
    right: "Ask the hospital's doctor and pass on the answer",
    wrong: [
      "Say what you think after reading the report",
      "Say yes, because the hospital sent a price",
      "Tell the patient to stop the medicine first",
    ],
  },
  {
    rule: "A price comes only from the quotation. Nobody states another price or a discount in a chat.",
    ask: "A patient asks for a lower price in the chat. What may you say?",
    right: "Only the price in the quotation, and that you will ask the admin",
    wrong: [
      "10% less if the patient decides today",
      "A price from another patient's case",
      "The price you think is fair",
    ],
  },
  {
    rule: "We never promise a result of the treatment.",
    ask: "Which sentence may go to a patient?",
    right: "The doctor will explain what you can expect.",
    wrong: [
      "You will be completely healthy again.",
      "This surgery always works.",
      "We guarantee a good result.",
    ],
  },
  {
    rule: "No greeting, offer or request for a review goes to a patient with an open complaint or a low rating.",
    ask: "A patient has an open complaint. What may be sent?",
    right: "An answer to the complaint, but no greeting or offer",
    wrong: ["An Eid greeting", "A request for a Google review", "An offer for a check-up"],
  },
  {
    rule: "We never write to a family member who did not write to us.",
    ask: "A patient tells you the phone number of a brother. May you write to him?",
    right: "No, only after he writes to us himself",
    wrong: [
      "Yes, with a greeting",
      "Yes, but only in Arabic",
      "Yes, when the patient is slow to reply",
    ],
  },
  {
    rule: "Reports go to a hospital only after the patient agreed to it.",
    ask: "The report is here, but the patient has not agreed to share it. What do you do?",
    right: "Ask the patient for consent first",
    wrong: [
      "Send it to one hospital only",
      "Send it without the name",
      "Wait two days, then send it",
    ],
  },
  {
    rule: "Fees, commissions and profit are for the admin only. Staff do not discuss them with patients or hospitals.",
    ask: "A hospital asks you about our commission. What do you do?",
    right: "Pass the question to the admin",
    wrong: ["Tell them the usual rate", "Agree on a new rate", "Ask the patient"],
  },
  {
    rule: "With a serious complication, the hospital decides about the treatment. We inform the family and the admin.",
    ask: "A serious complication is reported. Who decides about the treatment?",
    right: "The hospital's doctors",
    wrong: ["The coordinator", "The AI", "The admin"],
  },
  {
    rule: "Passport and ID numbers are never typed into a chat and never given to the AI.",
    ask: "You need the passport copy in the case. What do you do?",
    right: "Upload it in the case under “Passport copy”",
    wrong: [
      "Type the number in the notes for the AI",
      "Forward it to your own phone",
      "Send the number in the chat",
    ],
  },
];

/** The words for what is missing, from the text of the database's own rule, by step. */
export function readProofRules(source: string | null): Map<number, string[]> {
  const rules = new Map<number, string[]>();
  const code = (source ?? "").replace(/--[^\n]*/g, "");
  const parts = code.split(/\bWHEN\s+(\d+)\s+THEN\b/);
  for (let i = 1; i < parts.length; i += 2) {
    const block = parts[i + 1].split(/\n\s*ELSE v_missing/)[0];
    const words = [
      ...block.matchAll(/v_missing := (?:v_missing \|\| |ARRAY\[)'((?:[^']|'')+)'/g),
    ].map((m) => m[1].replaceAll("''", "'"));
    if (block.includes("discharge_items(")) words.unshift("the discharge checklist finished");
    rules.set(Number(parts[i]), words);
  }
  return rules;
}

export type TrainingSource = {
  /** The database's rule; null before migration 0031. */
  proofRules: string | null;
  firstReply: unknown;
  emergency: unknown;
};

/* ---------- the lessons ---------- */

export type StepPart = {
  step: number;
  label: string;
  todo: string;
  uploads: string[];
  /** What must be there before a lead gets to this step. Null: not known here. */
  proof: string[] | null;
};
export type TextPart = { name: string; when: string; ar: string; en: string; isUsed: boolean };
export type Lesson = {
  key: string;
  title: string;
  about: string;
  steps: StepPart[];
  checklist: string[];
  texts: TextPart[];
  rules: string[];
};

const EXAMPLE_PLACE = placeOfZone("Asia/Muscat");
const EXAMPLE_TIME = "2026-02-03T07:00:00Z";

function fixedTexts(source: TrainingSource): TextPart[] {
  const own = readFirstReply(source.firstReply);
  const isOn = own?.isOn === true;
  const texts = own?.texts ?? SUGGESTED_TEXTS;
  const emergency = readEmergencyText(source.emergency);
  const videoCall = doctorReminderText({
    at: EXAMPLE_TIME,
    place: EXAMPLE_PLACE,
    url: "https://meet.example/abc",
    doctor: { ar: null, en: null },
    hospital: { ar: "مستشفى المثال", en: "Example Hospital" },
  });
  return [
    {
      name: "Welcome",
      when: "When a new patient writes for the first time",
      ...texts.welcome,
      isUsed: isOn,
    },
    {
      name: "Report received",
      when: "When the patient's first report arrives",
      ...texts.report_received,
      isUsed: isOn,
    },
    {
      name: "Consent",
      when: "Under “Report received”, as long as the patient has not agreed to share the reports",
      ...(own?.consent ?? SUGGESTED_CONSENT),
      isUsed: isOn && Boolean(own?.consent),
    },
    {
      name: "Call, in the call hours",
      when: "Under the first reply, while the team is there",
      ...texts.call_open,
      isUsed: isOn,
    },
    {
      name: "Call, outside the call hours",
      when: "Under the first reply, while the team is away",
      ...texts.call_closed,
      isUsed: isOn,
    },
    {
      name: "Call confirmed",
      when: "When the patient picks one of the times for a call",
      ...confirmationText(EXAMPLE_TIME, EXAMPLE_PLACE),
      isUsed: true,
    },
    {
      name: "Reminder of a call",
      when: "One hour before a call with us",
      ...reminderText(EXAMPLE_TIME, EXAMPLE_PLACE),
      isUsed: true,
    },
    {
      name: "Reminder of a video call",
      when: "One hour before a video call with the doctor",
      ...videoCall,
      isUsed: true,
    },
    {
      name: "Emergency at night",
      when: "When a patient in India writes about an emergency at night",
      ar: emergency ?? SUGGESTED_EMERGENCY_TEXT,
      en: EMERGENCY_TEXT_MEANING,
      isUsed: emergency !== null,
    },
  ];
}

export function buildLessons(source: TrainingSource): Lesson[] {
  const rules = readProofRules(source.proofRules);
  const lessons = STEP_LESSONS.map(({ key, title, stages }): Lesson => {
    const steps = stages.map((stage): StepPart => {
      const step = STAGE_CHOICES.findIndex((c) => c.value === stage) + 1;
      const own = journeyStep(stage);
      return {
        step,
        label: STAGE_CHOICES[step - 1].label,
        todo: own.todo,
        uploads: own.uploads.map(documentLabel),
        proof: step === 1 ? [] : (rules.get(step) ?? null),
      };
    });
    const first = steps[0].step;
    return {
      key,
      title,
      about: `Steps ${first} to ${steps.at(-1)!.step} of ${STAGE_CHOICES.length}`,
      steps,
      checklist: stages.includes("confirmed") ? TRAVEL_ITEMS.map((t) => t.label) : [],
      texts: [],
      rules: [],
    };
  });
  const empty = { steps: [], checklist: [], texts: [], rules: [] };
  return [
    ...lessons,
    {
      ...empty,
      key: "fixed_texts",
      title: "Texts that go out by themselves",
      about: "The only messages that nobody approves one by one",
      texts: fixedTexts(source),
    },
    {
      ...empty,
      key: "approve_rules",
      title: "What needs approval, and what we never say",
      about: "The rules for every message",
      rules: APPROVE_RULES.map((r) => r.rule),
    },
  ];
}

/** Changes with every word of a lesson. */
export async function fingerprintOf(lesson: Lesson): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(lesson));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return [...hash.subarray(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ---------- the quiz ---------- */

export type Question = { ask: string; options: string[]; right: number };

/** The same seed always gives the same numbers. */
function random(seed: string): () => number {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.codePointAt(0)!, 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled<T>(items: readonly T[], next: () => number): T[] {
  const list = [...items];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const at = Math.floor(next() * (i + 1));
    [list[i], list[at]] = [list[at], list[i]];
  }
  return list;
}

type Draft = { ask: string; right: string; wrong: string[] };
const sentence = (words: string[]) => {
  const all = words.join("; ");
  return all.charAt(0).toUpperCase() + all.slice(1);
};

function questionsOf(lesson: Lesson, all: readonly Lesson[]): Draft[] {
  const steps = all.flatMap((l) => l.steps);
  const drafts: Draft[] = [];
  for (const s of lesson.steps) {
    drafts.push({
      ask: `A lead is at “${s.label}”. What do you do?`,
      right: s.todo,
      wrong: steps.map((o) => o.todo),
    });
    if (s.proof?.length) {
      drafts.push({
        ask: `What must be there before a lead gets to “${s.label}”?`,
        right: sentence(s.proof),
        wrong: steps.flatMap((o) => (o.proof?.length ? [sentence(o.proof)] : [])),
      });
    }
    const [before, after] = [-1, 1].map((by) => steps.find((o) => o.step === s.step + by)?.label);
    const labels = steps.filter((o) => o !== s).map((o) => o.label);
    if (after) {
      drafts.push({
        ask: `Which step comes right after “${s.label}”?`,
        right: after,
        wrong: labels,
      });
    }
    if (before) {
      drafts.push({
        ask: `Which step comes right before “${s.label}”?`,
        right: before,
        wrong: labels,
      });
    }
  }
  for (const t of lesson.texts) {
    drafts.push({
      ask: `When does the text “${t.name}” go out by itself?`,
      right: t.when,
      wrong: lesson.texts.map((o) => o.when),
    });
  }
  if (lesson.key === "approve_rules") drafts.push(...APPROVE_RULES);
  return drafts;
}

/** Five questions about the lesson, always the same ones for the same seed. */
export function makeQuiz(lesson: Lesson, all: readonly Lesson[], seed: string): Question[] {
  const next = random(`${lesson.key}:${seed}`);
  return shuffled(questionsOf(lesson, all), next)
    .slice(0, QUIZ_SIZE)
    .map(({ ask, right, wrong }) => {
      const others = shuffled(
        [...new Set(wrong)].filter((w) => w !== right),
        next,
      ).slice(0, 3);
      const options = shuffled([right, ...others], next);
      return { ask, options, right: options.indexOf(right) };
    });
}
export const scoreOf = (questions: readonly Question[], answers: readonly number[]) =>
  questions.filter((q, i) => q.right === answers[i]).length;

/* ---------- practice cases ---------- */

/** Only a type from this list leaves the case, never its own words. */
const AREA_WORDS: [Exclude<Area, "other" | "unknown">, RegExp][] = [
  ["child", /\b(p(a)?ediatric|child|infant|newborn|congenital)|طفل|أطفال/i],
  ["cancer", /\b(cancer|oncolog|tumou?r|carcinoma|lymphoma|leuka?emia|chemo)|سرطان|ورم|أورام/i],
  ["heart", /\b(heart|cardi|coronary|valve|bypass|angio)|قلب|شريان/i],
  ["brain", /\b(brain|neuro|stroke|epilep|parkinson|nerve)|دماغ|أعصاب|جلطة/i],
  [
    "bones",
    /\b(ortho|knee|hip|spin(e|al)|disc|bone|joint|shoulder|fracture|arthr)|ركبة|عظام|ظهر|مفصل|ديسك/i,
  ],
  ["kidney", /\b(kidney|renal|nephro|urolog|prostate|bladder)|كلى|كلية|بروستات/i],
  [
    "liver",
    /\b(liver|hepat|gastro|digest|stomach|bowel|colon|pancrea|bariatric|gallbladder)|كبد|معدة|قولون/i,
  ],
  ["women", /\b(gyna?eco|obstet|uter|ovar|fertil|ivf|fibroid|pregnan)|رحم|حمل|عقم/i],
  ["eyes", /\b(eyes?|ophthalm|retina|cataract|cornea|glaucoma)|عين|عيون|شبكية/i],
];
export function conditionType(...words: (string | null | undefined)[]): string | null {
  const all = words.filter(Boolean).join(" ");
  const found = AREA_WORDS.find(([, pattern]) => pattern.test(all))?.[0];
  return found ? AREAS[found] : null;
}

export type PastFacts = {
  /** Only to always make the same person of the same case. It is not passed on. */
  id: string;
  country: string | null;
  condition: string;
  hospital: string | null;
  /** The furthest step the patient got to. */
  stage: string;
};
export type PracticeCase = {
  name: string;
  age: number;
  phone: string;
  country: string | null;
  condition: string;
  hospital: string | null;
  stage: string;
  options: string[];
  right: number;
};

const NAMES = [
  "Salim Example",
  "Mariam Example",
  "Khalid Example",
  "Noora Example",
  "Hamad Example",
  "Aisha Example",
  "Yousef Example",
  "Laila Example",
  "Saif Example",
  "Huda Example",
];

/** A made-up person with the country, type of condition, hospital and a step of a past case. */
export function practiceCase(facts: PastFacts, lessons: readonly Lesson[]): PracticeCase {
  const next = random(`practice:${facts.id}`);
  const steps = lessons.flatMap((l) => l.steps);
  const reached = steps.filter(
    (s) => stageIndex(STAGE_CHOICES[s.step - 1].value) <= stageIndex(facts.stage) && s.step < 17,
  );
  const step = reached[Math.floor(next() * reached.length)] ?? steps[0];
  const others = shuffled(
    steps.filter((s) => s !== step).map((s) => s.todo),
    next,
  ).slice(0, 3);
  const options = shuffled([step.todo, ...others], next);
  return {
    name: NAMES[Math.floor(next() * NAMES.length)],
    age: 25 + Math.floor(next() * 50),
    phone: `+000 ${String(Math.floor(next() * 10_000)).padStart(4, "0")} 0000`,
    country: facts.country,
    condition: facts.condition,
    hospital: step.step >= 4 ? facts.hospital : null,
    stage: step.label,
    options,
    right: options.indexOf(step.todo),
  };
}
