/**
 * Finds strong complaint words in a patient's message, in English and Arabic (also Gulf
 * dialect). Plain code and no AI, like the urgent medical words. A false alarm costs a
 * friendly call; a missed one can cost a bad review.
 */

import { ar, clauses, isNegated } from "./urgent-words";

const BAD_EN = "(?:bad|poor|terrible|worst|horrible|awful|unacceptable|rude|pathetic|useless)";
const OURS_EN =
  "(?:services?|experience|staff|teams?|company|support|communication|behaviou?r|treatment|hospital|hotel|driver|translator)";
const BAD_AR = "(?:سيء|سيءه|سيئه?|سيئين|سييه?|زفت|زباله|فاشل\\S*|تعيس\\S*|مقرف\\S*)";
const OURS_AR =
  "(?:(?:ال|لل|بال)?(?:خدم[هات]\\S*|تعامل\\S*|معامل[هت]\\S*|تجرب[هت]\\S*|شرك[هت]\\S*|موظف\\S*|استقبال\\S*|مستشفي\\S*|سايق\\S*|مترجم\\S*|فندق\\S*|تنظيم\\S*|متابع[هت]\\S*|رد|ردكم|اسلوب\\S*)|خدمتكم)";

/** "Is this a scam?" is a question of a new patient, not a complaint. */
const ASKS =
  /\b(how (do|can) (i|we) (know|trust)|is (this|it|that)|are you|not sure if|afraid|worried|scared)\b|كيف (?:اعرف|اتاكد|نتاكد|نعرف|اثق)|(?<![\u0621-\u064a])هل(?![\u0621-\u064a])|(?:ا|ن|ي|ت)?خاف\S*|خايف\S*|خوف/;

const COMPLAINTS: ReadonlyArray<{ word: string; patterns: RegExp[]; unless?: RegExp }> = [
  {
    word: "disappointed",
    patterns: [
      /\bdisappoint(ed|ing|ment)\b|\b(very |really |so |extremely )(unhappy|upset|dissatisfied)\b|\b(not|never) (at all )?(happy|satisfied|pleased) (with|about)\b|\b(unhappy|dissatisfied|fed up) (with|about)\b/,
      ar(
        "خيب\\S* (?:ال)?(?:امل|امال|ظن)\\S*|خيبتو\\S*|خاب ظن\\S*|(?:ال)?خذل(?:ان|تو|ت)\\S*|(?:مو|مب|مش|غير|ماني|لست) راضي\\S*|مستا(?:ء|ءه|ءين|ئين)|(?:ندم|ندمان|نادم)\\S* (?:اني|اننا|علي|انا)\\S*",
      ),
    ],
  },
  {
    word: "bad service",
    patterns: [
      new RegExp(
        `\\b${BAD_EN}(?: \\w+){0,2} ${OURS_EN}\\b|\\b${OURS_EN}(?: \\w+){0,2} (?:is|was|were|are)(?: \\w+){0,2} ${BAD_EN}\\b`,
      ),
      /\b(nobody|no one) (cares?|helps?|helped|answers?|answered|replie[sd])\b|\b(ignored|ignoring) (us|me)\b/,
      ar(
        `${OURS_AR}(?: \\S+){0,2} ${BAD_AR}|اسوا(?: \\S+)? ${OURS_AR}|(?:اهمال|اهملتو\\S*|طنشتو\\S*|تجاهلتو\\S*)`,
      ),
      // Alone, "سيء" is about us; next to the health it is not.
      ar(`${BAD_AR}(?![\\u0621-\\u064a])`),
    ],
    unless:
      /(?:حال|صح|وضع|نفسي|نوم|الم|وجع|جرح|شهي|تنفس)\S* (?:\S+ ){0,3}(?:سيء|سيئ|سيي|تعيس)|\bbad (?:pain|condition|news)\b/,
  },
  {
    word: "cheated",
    patterns: [
      /\b(cheat(ed|ing|ers?|s)?|scam(med|mers?|s)?|fraud(sters?|ulent)?|ripped? (us |me )?off|(you|they) (lied|are liars?)|lied to (us|me)|liars?|dishonest|misled)\b/,
      ar(
        "(?:ال)?(?:نصب|نصاب\\S*|احتيال|محتال\\S*|نصبتو\\S*|نصبوا?)(?![\\u0621-\\u064a])|غشيتو\\S*|غشاش\\S*|غشون\\S*|خدعتو\\S*|خدعون\\S*|كذابين|كذبتو\\S*|كذبتم|ضحكتو\\S* علي\\S*|سرقتو\\S*|حراميه",
      ),
    ],
    unless: ASKS,
  },
  {
    word: "complaint",
    patterns: [
      /\bcomplain(ts?|ed|ing)?\b(?! of)/,
      ar("(?:ال|ب|لل)?(?:شكوي|شكاوي|شكوا)(?! (?:من )?(?:ال)?(?:الم|وجع|رئيسيه|مرضيه|صحيه))"),
      ar("(?:ب|راح |ا|ن)(?:ا|ن)?شتكي\\S* (?:علي|ضد|عند|لل)\\S*"),
    ],
    unless:
      /\b(chief|presenting|main|medical|physical|health|current|present|patient'?s?|he|she) complain|\bcomplain\w* (of|about) (\w+ )?(pain|ache)/,
  },
  {
    word: "refund",
    patterns: [
      /\brefund(s|ed|ing)?\b(?! policy)|\b(money|deposit|payment|amount) back\b|\breturn (my|our|the) (money|deposit|payment)\b/,
      ar(
        "(?:استرجاع|استرداد|(?:ا|ن)?سترد|(?:ا|ن)?سترجع|رجع\\S*|ارجع\\S*|ترجع\\S*) (?:لي |لنا |لن\\S* )?(?:ال)?(?:مبلغ|فلوس|مبالغ|عربون|دفعه)\\S*|(?:ابي|ابغي|نبي|نبغي|اريد|نريد|رجعوا) فلوس(?:ي|نا)",
      ),
    ],
    unless: /سياسه (?:ال)?استر/,
  },
  {
    word: "will not recommend",
    patterns: [
      /\b(i|we|i'd|we'd|i'll|we'll|will|would)\b(?: \w+){0,2} (?:not|never|n't) (?:ever )?recommend\b|\b(won't|wouldn't|don't|cannot|can't|never) (?:ever )?recommend (you|your|this|it|riayah\w*|them|anyone|anybody)\b/,
      ar("(?:لن|لا|ما|ماراح|ما راح|مستحيل|ابدا ما) (?:ا|ن)نصح\\S*"),
    ],
    unless: /\b(doctors?|dr|surgeon)\b|(?:ال)?(?:دكتور|طبيب|جراح)/,
  },
  {
    word: "talks of posting it",
    patterns: [
      /\b(bad|negative|one[- ]star|1[- ]star|honest) (google )?(review|rating)\b|\b(post|write|share|publish|tell everyone) (about )?(this|it|you|everything|my experience|our experience) (on|in|to) (google|facebook|instagram|twitter|tiktok|snapchat|social media|everyone|the internet)\b|\bexpose you\b/,
      ar(
        "(?:ال)?تقييم (?:سيء|سلبي|نجمه)|(?:ب|راح |س)(?:ا|ن)?(?:نشر|فضح|شهر)\\S*|(?:ا|ن)?(?:فضحكم|نشر تجربت\\S*)",
      ),
    ],
  },
  {
    word: "legal steps",
    patterns: [
      /\b(lawyers?|legal action|sue you|consumer (court|protection)|report you)\b/,
      ar("(?:ال|لل)?محامي\\S*|حمايه المستهلك|(?:ا|ن)?رفع \\S*(?:قضيه|دعوي)"),
    ],
  },
];

/** The complaints in a message, in plain English; empty when there are none. */
export function complaintWords(text: string | null | undefined): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const clause of clauses(text)) {
    for (const { word, patterns, unless } of COMPLAINTS) {
      if (unless?.test(clause)) continue;
      const isThere = patterns.some((pattern) =>
        [...clause.matchAll(new RegExp(pattern.source, "g"))].some(
          (match) => !isNegated(clause, match.index),
        ),
      );
      if (isThere) found.add(word);
    }
  }
  return COMPLAINTS.map((c) => c.word).filter((word) => found.has(word));
}
