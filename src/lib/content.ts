/**
 * The content calendar: five posts a week for Instagram, Snapchat and TikTok. Pure code:
 * which question each post answers, when it goes out, and what a post may never say. The AI
 * writes drafts, an admin approves them, and a person posts them.
 */

import { textProblem, type TwoLanguages } from "./agents";
import { addDays } from "./india-week";
import { QUESTION_KEYS, QUESTION_TOPICS, hasGap, type QuestionTopic } from "./insights";
import { coachProblem, withoutIds } from "./reply-coach";

export const KIND_LABEL = { reel: "Reel", image: "Image post", story: "Story" } as const;
export type ContentKind = keyof typeof KIND_LABEL;
export const PLATFORM_LABEL = {
  instagram: "Instagram",
  snapchat: "Snapchat",
  tiktok: "TikTok",
} as const;
export type Platform = keyof typeof PLATFORM_LABEL;
export const STATUS_LABEL = {
  draft: "Draft",
  approved: "Approved",
  posted: "Posted",
  skipped: "Skipped",
} as const;
export type ContentStatus = keyof typeof STATUS_LABEL;

export type Scene = { show: string; ar: string; en: string };
export type PostWords = {
  captionAr: string;
  captionEn: string;
  visual: string;
  hashtags: string[];
  /** Only for a reel: what is on the screen and what is said. */
  scenes: Scene[];
  /** Only for a story. */
  sticker: TwoLanguages | null;
};

/* ---------- the week ---------- */

/** The plan: from Tuesday, because the drafts come on Monday. Times in the Gulf (UTC+4). */
export const SLOTS: {
  slot: number;
  kind: ContentKind;
  platform: Platform;
  day: number;
  time: string;
}[] = [
  { slot: 1, kind: "image", platform: "instagram", day: 1, time: "20:00" },
  { slot: 2, kind: "reel", platform: "instagram", day: 2, time: "21:00" },
  { slot: 3, kind: "story", platform: "instagram", day: 3, time: "18:00" },
  { slot: 4, kind: "image", platform: "snapchat", day: 4, time: "17:00" },
  { slot: 5, kind: "reel", platform: "tiktok", day: 5, time: "21:00" },
];
export const GULF_TIME = "Gulf time (UAE and Oman; one hour earlier in Saudi Arabia and Kuwait)";

/** The day of a post. When the week is made late, a day that is over becomes tomorrow. */
export function postDay(week: string, day: number, today: string): string {
  const planned = addDays(week, day);
  if (planned > today) return planned;
  const sunday = addDays(week, 6);
  const tomorrow = addDays(today, 1);
  return tomorrow < sunday ? tomorrow : sunday;
}

/** Without a run of the insights yet: what patients usually ask first. */
const USUAL: QuestionTopic[] = [
  "reports",
  "visa",
  "language",
  "food",
  "waiting",
  "companion",
  "travel",
  "accommodation",
  "follow_up",
  "duration",
  "hospital",
  "doctor",
  "payment",
  "included",
];

export type AskedTopic = { topic: QuestionTopic; examples: string[] };

/**
 * One question for each of the five posts: the most asked first. A question of the week
 * before waits, so that the calendar does not repeat itself.
 */
export function chooseTopics(
  asked: readonly { topic: string; examples: string[] }[],
  lastWeek: readonly string[],
): AskedTopic[] {
  const known = asked.filter(
    (q): q is AskedTopic =>
      q.topic !== "other" && (QUESTION_KEYS as readonly string[]).includes(q.topic),
  );
  const all: AskedTopic[] = [
    ...known,
    ...USUAL.filter((topic) => !known.some((q) => q.topic === topic)).map((topic) => ({
      topic,
      examples: [],
    })),
  ];
  const fresh = all.filter((q) => !lastWeek.includes(q.topic));
  return [...fresh, ...all.filter((q) => lastWeek.includes(q.topic))].slice(0, SLOTS.length);
}

export const topicQuestion = (topic: string): TwoLanguages =>
  QUESTION_TOPICS[(topic in QUESTION_TOPICS ? topic : "other") as QuestionTopic];

/* ---------- what a post may never say ---------- */

/** The free opinion and estimate are a real service: the only "free" that is allowed. */
const FREE_SERVICE =
  /\bfree (?:of charge )?(?:second |medical |hospital )*(?:opinion|review|cost estimate|estimate)s?\b|(?:رأي|راي|الرأي|الراي)(?: (?:ال)?(?:طبي|ثاني|ثانٍ|أولي))* (?:ال)?مجان\S*|تقدير (?:ال|لل)?(?:تكلفة|تكاليف) مجان\S*/gi;
const PATIENT_STORY =
  /\b(testimonials?|success stor(?:y|ies)|before[- ]and[- ]after|(?:real|actual|former|our) patients?(?:'s?|’s?)? (?:story|stories|face|faces|photo|photos|name|names|report|reports|video|videos)|patients?(?:'s?|’s?) (?:story|stories|face|faces|photo|photos|name|names|reports?|videos?)|one of our patients|a patient (?:from|named|called|told|said))\b|قصة (?:نجاح|مريض|المريض)|قصص (?:نجاح|مرضى|المرضى|مرضانا)|تجربة (?:مريض|المريض|مريضنا)|شهادة (?:مريض|المريض)|(?:صورة|صور|وجه|اسم|تقرير) (?:ال)?(?:مريض|مرضى|مرضانا)|أحد مرضانا|واحد من مرضانا|قبل وبعد العملية/i;
/** Says that something is the best. */
export const BEST =
  /\b(the best|number one|no\. ?1|world[- ]class|unmatched|leading in the world)\b|رقم واحد|رقم 1|الأفضل|الافضل|(?:أفضل|افضل|أحسن|احسن) (?:مستشفى|مستشفيات|دكتور|طبيب|أطباء|علاج|دكاترة)|الأول في|على مستوى العالم/i;
export const HEALS = /\b(cures?|cured|heals?|healed|miracle)\b|شفاء|يشفي|تتعافى|يعالجك|معجزة/i;
/** Anything else that is called free. "Feel free to write" is fine. */
const OTHER_FREE = /(?<!\bfeel )(?<!-)\bfree\b/i;
const EXACT_TIME =
  /\b(?:within|in) \d+ (?:hours?|days?)\b|خلال [\d٠-٩]+ (?:ساعة|ساعات|يوم|أيام|ايام)/i;
const USUALLY = /\busually\b|عادة|عادةً|غالبًا|غالبا/i;

/** Why a post cannot be approved, or null when the rules find nothing. */
export function contentProblem(words: PostWords): string | null {
  const said = [
    words.captionAr,
    words.captionEn,
    words.hashtags.join(" ").replace(/[#_]/g, " "),
    ...words.scenes.flatMap((s) => [s.ar, s.en]),
    words.sticker?.ar ?? "",
    words.sticker?.en ?? "",
  ];
  if (!words.captionAr.trim() || !words.captionEn.trim()) return "a caption is empty";
  if (!words.visual.trim()) return "the suggested visual is empty";
  const shown = [words.visual, ...words.scenes.map((s) => s.show)];
  // "No patient's face" in the visual is the rule itself, not a breach of it.
  const visual = shown
    .join("\n")
    .replace(/\b(?:no|without|never|avoid|not)\b[^.;\n]*/gi, " ")
    .replace(/(?:بدون|دون|من غير|لا)\s[^.؛\n]*/g, " ");
  const all = said.join("\n");
  if (hasGap(all)) return "something in [brackets] still has to be filled in or removed";
  const digits = all.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  if (withoutIds(all) !== digits) return "it has a phone, ID or email in it";
  if (PATIENT_STORY.test(all) || PATIENT_STORY.test(visual))
    return "it shows or tells of a patient";
  for (const text of said) {
    const rest = text.replace(FREE_SERVICE, " ");
    const problem = textProblem(rest);
    if (problem) return problem;
    const more = coachProblem(rest, new Set());
    if (more) return `it has ${more} in it`;
    if (OTHER_FREE.test(rest)) return "only the opinion and the estimate may be called free";
    if (HEALS.test(rest)) return "it promises a result";
    if (BEST.test(rest)) return "it says that something is the best";
    if (EXACT_TIME.test(rest) && !USUALLY.test(rest)) return "it promises a time";
  }
  return null;
}

/* ---------- the parts of a post ---------- */

export const REEL_SECONDS = 30;

/** "0-6 s", "6-12 s": the thirty seconds, shared by the scenes. */
export function sceneTime(index: number, count: number): string {
  const at = (n: number) => Math.round((REEL_SECONDS * n) / count);
  return `${at(index)}-${at(index + 1)} s`;
}

/** "#الهند", with underscores for spaces, each once and at most eight. */
export function cleanHashtags(tags: readonly string[]): string[] {
  const words = tags
    .flatMap((tag) => tag.split(/[#,،\n]+/))
    .map((tag) =>
      tag
        .trim()
        .replace(/\s+/g, "_")
        .replace(/[^\p{L}\p{M}\p{N}_]/gu, ""),
    )
    .filter(Boolean);
  return [...new Set(words)].slice(0, 8).map((word) => `#${word.slice(0, 60)}`);
}

/** What the "Copy caption" button copies. */
export const captionToPost = (post: Pick<PostWords, "captionAr" | "hashtags">) =>
  [post.captionAr.trim(), post.hashtags.join(" ")].filter(Boolean).join("\n\n");

export type ContentAction = "approve" | "reopen" | "skip" | "posted";

/** What a person may do with a post now. Approving is for admins; staff may say it is posted. */
export function contentActions(status: ContentStatus, isAdmin: boolean): ContentAction[] {
  if (status === "approved") return isAdmin ? ["posted", "reopen", "skip"] : ["posted"];
  if (!isAdmin) return [];
  if (status === "draft") return ["approve", "skip"];
  return ["reopen"];
}
