/**
 * What patients praise and complain about in one month, for ourselves only. Counted by
 * words, without the AI, so that the same month always gives the same numbers.
 */

import { complaintWords } from "./complaint-words";
import { withoutPerson } from "./insights";
import { ar, clauses } from "./urgent-words";

const TOPICS: ReadonlyArray<{ topic: string; patterns: RegExp[] }> = [
  {
    topic: "Doctors",
    patterns: [/\b(doctors?|dr|surgeons?)\b/, ar("(?:ال|لل|بال)?(?:دكتور|دكاتره|طبيب|اطباء|جراح)")],
  },
  {
    topic: "Hospital and nurses",
    patterns: [
      /\b(hospital|nurses?|nursing|ward|clean\w*|dirty)\b/,
      ar("(?:ال|لل|بال)?(?:مستشفي|تمريض|ممرض|نظاف|نظيف|وسخ|غرفه)"),
    ],
  },
  {
    topic: "Our team and answers",
    patterns: [
      /\b(team|staff|coordinator|riayah\w*|repl(y|ies|ied)|answer\w*|communication|support|follow(ed)?[- ]?up)\b/,
      ar("(?:ال|لل|بال)?(?:فريق|موظف|منسق|رعايه|رد|ردكم|تواصل|متابع|تعامل|تنسيق)"),
    ],
  },
  {
    topic: "Translation",
    patterns: [/\b(translat\w*|interpret\w*|language)\b/, ar("(?:ال|لل|بال)?(?:مترجم|ترجم|لغه)")],
  },
  {
    topic: "Travel and pickup",
    patterns: [
      /\b(airport|pick ?up|driver|car|taxi|visa|flight|travel)\b/,
      ar("(?:ال|لل|بال)?(?:مطار|استقبال|سايق|سائق|سياره|فيزا|تاشير|رحل|سفر|مواصلات)"),
    ],
  },
  {
    topic: "Hotel and food",
    patterns: [
      /\b(hotel|apartment|accommodation|food|meals?|halal)\b/,
      ar("(?:ال|لل|بال)?(?:فندق|شقه|سكن|اكل|طعام|وجب|حلال)"),
    ],
  },
  {
    topic: "Waiting and timing",
    patterns: [
      /\b(wait\w*|late|delay\w*|slow|quick\w*|fast|on time|hours)\b/,
      ar("(?:ال|لل|بال)?(?:انتظ|تاخ|متاخ|بطي|سريع|سرعه|موعد|مواعيد)"),
    ],
  },
  {
    topic: "Prices",
    patterns: [
      /\b(prices?|costs?|expensive|cheap|bill|money|refund\w*|paid|payment)\b/,
      ar("(?:ال|لل|بال)?(?:سعر|اسعار|تكلف|تكاليف|غالي|فاتوره|فلوس|مبلغ|رخيص)"),
    ],
  },
];
const OTHER = "Other";

const BAD =
  /\b(bad|late|delay\w*|slow|rude|dirty|expensive|poor|terrible|worst|horrible|awful|problem\w*|nobody|no one|wrong|not (?:\w+ )?(?:good|clean|nice|happy|clear|helpful)|never|ignored|disappoint\w*)\b|(?<![\u0621-\u064a])(?:و|ال)*(?:سيء|سيئ|سييه|تاخ|متاخ|بطي|وسخ|غالي|زعل|محد|ما حد|ما احد|ضعيف|مشكل|مشاكل|تعبنا|(?:مو|مب|مش|ما كان) (?:زين|نظيف|واضح|حلو|مناسب)|ما (?:عجب|رد|ساعد))/;
const GOOD =
  /\b(good|great|excellent|amazing|wonderful|best|kind|helpful|clean|quick\w*|fast|perfect|thank\w*|professional|friendly|nice|caring|love\w*|recommend)\b|(?<![\u0621-\u064a])(?:و|ال|بال)*(?:ممتاز|رائع|جيد|زين|حلو|نظيف|سريع|شكر|مشكور|محترم|طيب|افضل|احسن|راقي|ما قصر|يعطيكم العافيه|انصح)/;

export type Said = { text: string; rating: number | null; names: readonly (string | null)[] };
export type Counted = { topic: string; count: number; examples: string[] };
export type MonthSummary = {
  heard: number;
  average: number | null;
  praise: Counted[];
  complaints: Counted[];
};

const TOP = 5;
const EXAMPLES = 2;

export function summariseMonth(said: readonly Said[]): MonthSummary {
  const found = { praise: new Map<string, Counted>(), complaints: new Map<string, Counted>() };
  for (const { text, rating, names } of said) {
    // Each patient counts once for a topic, however often it is mentioned.
    const topics = { praise: new Set<string>(), complaints: new Set<string>() };
    for (const clause of clauses(text)) {
      const isBad =
        complaintWords(clause).length > 0 || BAD.test(clause.replace(/\bnot bad\b/g, " good "));
      const side = isBad
        ? "complaints"
        : GOOD.test(clause)
          ? "praise"
          : rating === null
            ? null
            : rating <= 3
              ? "complaints"
              : "praise";
      if (!side || !/[a-z\u0621-\u064a]{2}/.test(clause)) continue;
      const about = TOPICS.filter((t) => t.patterns.some((p) => p.test(clause)));
      for (const topic of about.length ? about.map((t) => t.topic) : [OTHER]) {
        topics[side].add(topic);
      }
    }
    for (const side of ["praise", "complaints"] as const) {
      // Something named is more useful than "other".
      if (topics[side].size > 1) topics[side].delete(OTHER);
      for (const topic of topics[side]) {
        const entry = found[side].get(topic) ?? { topic, count: 0, examples: [] };
        entry.count += 1;
        const clean = withoutPerson(text, names).replace(/\s+/g, " ").trim();
        const quote = clean.length > 160 ? `${clean.slice(0, 159).trimEnd()}…` : clean;
        if (entry.examples.length < EXAMPLES) entry.examples.push(quote);
        found[side].set(topic, entry);
      }
    }
  }
  const top = (side: Map<string, Counted>) =>
    [...side.values()]
      .sort((a, b) => Number(a.topic === OTHER) - Number(b.topic === OTHER) || b.count - a.count)
      .slice(0, TOP);
  const ratings = said.flatMap((s) => s.rating ?? []);
  return {
    heard: said.length,
    average: ratings.length
      ? Math.round((10 * ratings.reduce((sum, r) => sum + r, 0)) / ratings.length) / 10
      : null,
    praise: top(found.praise),
    complaints: top(found.complaints),
  };
}
