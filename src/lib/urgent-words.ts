/**
 * Finds urgent medical words in a patient's message, in English and Arabic (also Gulf
 * dialect). Plain code and no AI, so that it always works and always finds the same.
 * A false alarm costs a phone call; a missed one can cost much more.
 */

/** One spelling for the Arabic letters people mix up, Latin digits, no vowel marks. */
export function normalizeText(text: string): string {
  return text
    .replace(/[\u064b-\u065f\u0670\u0640\u200c-\u200f]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[’‘`]/g, "'")
    .toLowerCase();
}

/** Arabic has no word boundary in JavaScript: a word starts after anything but a letter. */
const AR = "(?<![\\u0621-\\u064a])[وف]?";
export const ar = (pattern: string) => new RegExp(AR + `(?:${pattern})`);

const URGENT: ReadonlyArray<{ word: string; patterns: RegExp[] }> = [
  {
    word: "chest pain",
    patterns: [
      /\bchest (pains?|tightness|pressure|hurts?|is (tight|hurting))|\b(pains?|tightness|pressure|heaviness) (in|on) (my|his|her|the|their) chest|\bchest \w+ pain/,
      ar(
        "(?:ال)?(?:الم|الام|وجع|اوجاع|ضيقه?|نغزه?|نغزات|حرقه|حرقان|ضغط|ثقل|كتمه)(?: (?:شديده?|قويه?|كبيره?))? (?:في |ب|علي )?ال?صدر\\S*",
      ),
      ar("صدر(?:ي|ه|ها|و)? (?:ي|ت)?(?:عور|وجع|الم|ولم|حرق)\\S*"),
      ar("ي(?:عور|وجع|الم|ولم)\\S* (?:في )?صدر\\S*"),
    ],
  },
  {
    word: "bleeding",
    patterns: [
      /\b(bleeding|bleeds?|ha?emorrhag\w*)\b|\b(vomit\w*|cough\w*|throw\w* up|losing|lost( a lot of)?) (up )?blood\b|\bblood in (the |my |his |her )?(urine|stool|vomit)\b/,
      ar("(?:ال)?نزيف|(?:ي|ت)نزف\\S*|نزف\\S*"),
      ar(
        "(?:ي|ت)?(?:رجع|ترجع|تستفرغ|ستفرغ|طلع|كح|تقيا)\\S* (?:منه |معه |عنده )?دم(?![\\u0621-\\u064a])",
      ),
      ar("دم (?:في|مع) (?:ال)?(?:بول|براز|كحه|سعال|ترجيع|قي)"),
    ],
  },
  {
    word: "fainting",
    patterns: [
      /\b(faint(ed|ing|s)|pass(ed|es|ing) out|unconscious|unresponsive|collapsed|los(t|ing|es) consciousness|black(ed|ing) out|won't wake|not waking|cannot wake|can't wake)\b/,
      ar("(?:ال)?اغما\\S*|اغمي|(?:ي|ا)غمي|مغمي|غمي علي\\S*|غيبوبه"),
      ar("(?:فقد|يفقد|تفقد|فاقد)\\S* (?:ال)?وعي\\S*"),
      ar("ما (?:ي|ت)صحي|(?:طاح|طاحت) (?:فجاه|علينا)"),
    ],
  },
  {
    word: "breathing difficulty",
    patterns: [
      /\b(difficulty|trouble|problems?|hard time) (in |with )?breathing\b|\bshort(ness)? of breath\b|\b(can't|cannot|can not|cant|unable to|struggling to|hard to|difficult to) breathe?\b|\bbreathless\b|\bchoking\b/,
      ar("ضيقه? (?:في |ب)?(?:ال)?(?:تنفس|نفس)|صعوبه (?:في |ب)?(?:ال)?(?:تنفس|نفس)"),
      ar(
        "(?:ما|مو|مش|لا) ?(?:ي|ا|ت|ن)?(?:قدر|قادر|ستطيع|عرف)\\S* (?:ي|ا|ت)?(?:تنفس|اخذ نفس|خذ نفس)",
      ),
      ar("ما ?في(?:ه)? نفس|(?:ي|ت)ختنق\\S*|(?:ال)?اختناق|مختنق\\S*|نفسه? (?:مقطوع|ضايق|ينقطع)"),
    ],
  },
  {
    word: "high fever",
    patterns: [
      /\b(very |really )?high (fever|temperature)\b|\bfever (is |of |at |reached )?(39|4[0-2])|\b(39|4[0-2])(\.\d)? ?(°|degrees?|c\b)[^.]{0,12}fever|\btemperature (is |of |at |reached )?(39|4[0-2])/,
      ar(
        "(?:ال)?(?:حراره|سخونه|حمي|حرارت\\S*|سخونت\\S*) (?:(?:جدا|عنده|عندها|صارت|وصلت|واصله) )?(?:عاليه|مرتفعه|شديده|قويه|39|4[0-2])",
      ),
    ],
  },
  {
    word: "stroke or heart attack",
    patterns: [
      /\b(heart attack|stroke|slurred speech|(can't|cannot|cant) (move|feel) (one|his|her|my|the) (side|arm|leg|left|right)|face (is )?droop\w*)\b/,
      ar("(?:ال)?(?:جلطه|سكته)|(?:نوبه|ازمه) قلبيه|ذبحه صدريه"),
      ar("(?:فجاه|مره وحده) [^.،]{0,20}(?:شلل|ما يتكلم|ما يقدر يتكلم|ما يحرك)"),
    ],
  },
  {
    word: "seizure",
    patterns: [/\b(seizures?|convulsions?|having fits?)\b/, ar("(?:ال)?تشنج\\S*|(?:ي|ت)تشنج\\S*")],
  },
  {
    word: "talk of self-harm",
    patterns: [
      /\b(kill (my|him|her)self|suicid\w*|(want|wants) to die|end my life)\b/,
      ar("(?:ا|ي|ت)?نتحر\\S*|انتحار|(?:ابي|ابغي|اريد|ودي|بدي) اموت|(?:ا)?نهي حيات\\S*"),
    ],
  },
];

/** Right before the word: "no chest pain", "بدون نزيف", "risk of bleeding". */
const NOT_NOW =
  /(?:\b(?:no|not|without|never had|denies|risk of|chance of|any)|(?<![\u0621-\u064a])(?:بدون|بلا|من غير|لا يوجد|لا توجد|ما (?:في|فيه|عندي|عنده|عندها|عندنا|عندهم|يوجد)|مافي|مافيه|خطر|احتمال))(?: (?:any|اي))? ?(?:ال)?$/;
/** The same sentence says that it was long ago, and nothing says that it goes on. */
const LONG_AGO =
  /\b(years?|months?) ago\b|\blast year\b|\bin (19|20)\d\d\b|قبل \S*(?: \S+)? ?(?:سنه|سنوات|سنين|سنتين|شهور|اشهر|شهرين)|السنه (?:الماضيه|اللي فاتت|اللي راحت)|(?:في|سنه|عام) (?:19|20)\d\d/;
const STILL =
  /\b(now|today|again|still|since|keeps?|always)\b|الحين|الان|اليوم|لسه|للحين|مازال|ما زال|من (?:امس|البارح)|منذ|رجع/;

/** The parts of a message, each with one spelling for every letter. */
export const clauses = (text: string): string[] =>
  normalizeText(text).split(/[.,،؛;!?؟\n]+(?!\d)|\bbut\b|\s(?:بس|لكن)\s/);

/** "No", "without" and the like stand right before this place. */
export const isNegated = (clause: string, at: number): boolean =>
  NOT_NOW.test(clause.slice(0, at).trimEnd());

/** The urgent things a message mentions, in plain English; empty when there are none. */
export function urgentWords(text: string | null | undefined): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const clause of clauses(text)) {
    const isOver = LONG_AGO.test(clause) && !STILL.test(clause);
    if (isOver) continue;
    for (const { word, patterns } of URGENT) {
      const isThere = patterns.some((pattern) =>
        [...clause.matchAll(new RegExp(pattern.source, "g"))].some(
          (match) => !isNegated(clause, match.index),
        ),
      );
      if (isThere) found.add(word);
    }
  }
  return URGENT.map((u) => u.word).filter((word) => found.has(word));
}
