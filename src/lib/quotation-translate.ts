/**
 * Keeps both languages of a quotation filled in: finds texts that have only one,
 * and puts the AI's text for the other in place. Pure code; the AI call is in
 * quotation-reply.functions.ts. What the AI wrote waits for a staff check.
 */

import type { Bilingual } from "./quotation";
import type { QuotationDraft } from "./quotation-draft";

/** Texts by the text they were made from. */
export type Translations = {
  /** English to Arabic. */
  arabic: Record<string, string>;
  /** Arabic to English. */
  english: Record<string, string>;
};

const isBilingual = (value: object): value is Bilingual =>
  Object.keys(value).length === 2 && "en" in value && "ar" in value;

/** Every English and Arabic pair in the draft, changed by "change". */
function mapPairs<T>(value: T, change: (text: Bilingual) => Bilingual): T {
  if (Array.isArray(value)) return value.map((item) => mapPairs(item, change)) as T;
  if (typeof value !== "object" || value === null) return value;
  if (isBilingual(value)) return change(value) as T;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, mapPairs(item, change)]),
  ) as T;
}

/** The Arabic was written by AI for an English text that has changed since. */
function isOutdated(text: Bilingual, written: Record<string, string>): boolean {
  const ar = text.ar.trim();
  if (!ar || !text.en.trim() || written[text.en.trim()] === ar) return false;
  return Object.values(written).includes(ar);
}

/** Texts that need the other language. "written" is the Arabic AI wrote since the page opened. */
export function textsToTranslate(
  draft: QuotationDraft,
  written: Record<string, string>,
): { toArabic: string[]; toEnglish: string[] } {
  const toArabic = new Set<string>();
  const toEnglish = new Set<string>();
  mapPairs(draft, (text) => {
    const [en, ar] = [text.en.trim(), text.ar.trim()];
    if (en && (!ar || isOutdated(text, written))) toArabic.add(en);
    else if (ar && !en) toEnglish.add(ar);
    return text;
  });
  return { toArabic: [...toArabic], toEnglish: [...toEnglish] };
}

/** The draft with the translations in the boxes that still need them, waiting to be checked. */
export function applyTranslations(
  draft: QuotationDraft,
  made: Translations,
  written: Record<string, string>,
): QuotationDraft {
  const notes = new Set<string>();
  const { review, ...document } = draft;
  const next = mapPairs(document, (text) => {
    const [en, ar] = [text.en.trim(), text.ar.trim()];
    const arabic = made.arabic[en];
    if (en && arabic && arabic !== ar && (!ar || isOutdated(text, written))) {
      notes.add(`Written by AI: ${en} = ${arabic}`.slice(0, 500));
      return { ...text, ar: arabic };
    }
    const english = made.english[ar];
    if (ar && !en && english) {
      notes.add(`Written by AI: ${ar} = ${english}`.slice(0, 500));
      return { ...text, en: english };
    }
    return text;
  });
  if (!notes.size) return draft;
  return {
    ...next,
    review: {
      needed: true,
      notes: [...new Set([...review.notes, ...notes])].slice(-40),
    },
  };
}
