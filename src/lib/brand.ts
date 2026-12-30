/**
 * How the company speaks (Settings > Brand), and the check of a text before a person approves
 * it. The check only warns, with a short fix for each point: it never blocks or changes a
 * text. The fixed texts of CLAUDE.md are approved in their own settings and are not checked.
 * Pure code, so that a text is checked again while staff change it.
 */

import { z } from "zod";
import { BEST, HEALS } from "./content";
import { promisesResult, putsPressure } from "./reply-coach";
import { normalizeText } from "./urgent-words";

export const NEEDS_BRAND_MIGRATION =
  "This starts once migration 0031 (0031_brand_team_partners.sql) is applied in Supabase.";

const line = (max: number, what: string) =>
  z.string().trim().max(max, `${what} may have up to ${max} characters.`);
const words = z
  .array(line(60, "A word or phrase"))
  .max(60, "Up to 60 words or phrases.")
  .transform((list) => [...new Set(list.filter(Boolean))]);
export const brandSchema = z.object({
  nameEn: line(60, "The name"),
  nameAr: line(60, "The name"),
  taglineEn: line(160, "The tagline"),
  taglineAr: line(160, "The tagline"),
  use: words,
  never: words,
  tone: line(1000, "The notes"),
});
export type Brand = z.infer<typeof brandSchema>;
export const EMPTY_BRAND: Brand = {
  nameEn: "",
  nameAr: "",
  taglineEn: "",
  taglineAr: "",
  use: [],
  never: [],
  tone: "",
};

/** Null while nothing is filled in: then nothing is checked. */
export function readBrand(value: unknown): Brand | null {
  const read = brandSchema.safeParse(value);
  if (!read.success) return null;
  return Object.values(read.data).some((v) => v.length > 0) ? read.data : null;
}

export type BrandWarning = { what: string; fix: string };

const ARABIC = /[\u0621-\u064a]/;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** How many letters differ. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

type Word = { text: string; at: number };
/** Links and email addresses are left out: the name is written together there. */
const wordsOf = (text: string): Word[] =>
  [
    ...text
      .replace(/https?:\/\/\S+|www\.\S+|\S+@\S+|#\S+/g, (found) => " ".repeat(found.length))
      .matchAll(/[\p{L}\p{M}\p{N}]+/gu),
  ].map((m) => ({ text: m[0], at: m.index }));

const joined = (text: string) => normalizeText(text).replace(/[^\p{L}\p{N}]/gu, "");

/** The name as it stands in the text, when it is not written as it should be. */
export function misspelledName(text: string, name: string): string | null {
  const right = name.trim();
  if (!right) return null;
  const wanted = joined(right);
  const found = wordsOf(text);
  const count = wordsOf(right).length;
  const isArabic = ARABIC.test(right);
  // A short word is too close to other words: "رعاية" is also simply "care".
  const allowed = count === 1 && isArabic ? 0 : wanted.length >= 8 ? 2 : wanted.length >= 5 ? 1 : 0;
  // "Riayah Care" for "RiayahCare": one word more or less than it should have.
  const sizes = isArabic ? [count] : [count, count + 1, count - 1].filter((n) => n > 0);
  for (const size of sizes) {
    for (let i = 0; i + size <= found.length; i += 1) {
      const last = found[i + size - 1];
      const raw = text.slice(found[i].at, last.at + last.text.length);
      if (raw === right || /[.!?؟\n]/.test(raw)) continue;
      // The right name with a word before or after it is not a mistake.
      if (raw.includes(right) || right.includes(raw)) continue;
      const own = joined(raw);
      if (own === wanted || (allowed && own[0] === wanted[0] && distance(own, wanted) <= allowed)) {
        return raw;
      }
    }
  }
  return null;
}

/** Most words of the tagline are there, but not the tagline itself. */
export function changedTagline(text: string, tagline: string): boolean {
  const wanted = wordsOf(normalizeText(tagline)).map((w) => w.text);
  if (wanted.length < 3) return false;
  const plain = (t: string) =>
    wordsOf(normalizeText(t))
      .map((w) => w.text)
      .join(" ");
  if (plain(text).includes(wanted.join(" "))) return false;
  const all = wordsOf(normalizeText(text)).map((w) => w.text);
  for (let i = 0; i < all.length; i += 1) {
    const part = new Set(all.slice(i, i + wanted.length + 1));
    const shared = wanted.filter((w) => part.has(w)).length;
    if (shared >= 3 && shared / wanted.length >= 0.7) return true;
  }
  return false;
}

/** The phrase as whole words; in Arabic also with "the", "and", "for" and the like before it. */
function has(text: string, phrase: string): boolean {
  const own = escape(normalizeText(phrase.trim())).replace(/\s+/g, "\\s+");
  if (!own) return false;
  const before = ARABIC.test(phrase) ? "(?<!\\p{L})(?:[وفبلك]?(?:ال)?|لل)" : "(?<![\\p{L}\\p{N}])";
  return new RegExp(`${before}${own}(?![\\p{L}\\p{N}])`, "u").test(normalizeText(text));
}

const PUSHY =
  /\b(don't miss|do not miss|book now|buy now|call now and|special offer|best (?:price|deal|offer)|exclusive|amazing|incredible|unbeatable|once in a lifetime|act fast|today only|limited seats)\b|لا تفوت\S*|احجز(?:وا)? الحين|احجز(?:وا)? الان|عرض خاص|عرض حصري|فرصه لا تعوض|لفتره محدوده|سارع\S*|ارخص|اقوي العروض/i;
const LOUD = /[!！]{2,}|(?:\b[A-Z]{4,}\b[ ,]+){2}\b[A-Z]{4,}\b/;

/** Words of other dialects, or stiff ones, with what people in the Gulf say. */
const NOT_GULF: [found: string, say: string][] = [
  ["عايز|عايزين|عاوز|عاوزين", "تبون"],
  ["ازاي|إزاي", "شلون"],
  ["دلوقتي|دلوقت|هلق|هلأ", "الحين"],
  ["كده|كدا|هيك", "جذي أو كذا"],
  ["بدك|بدكم|بدكن", "تبون"],
  ["كتير|أوي|بزاف", "وايد أو كثير"],
  ["منيح|كويس|كويسة|مزيان", "زين"],
  ["احنا هنتصل|هنتصل|هنبعت|هنرد", "بنتصل أو بنرسل أو بنرد"],
  ["ابعتوا|ابعت|ابعتولنا|بعتولنا", "أرسلوا"],
  ["بتاعكم|بتاعك|تبعكم|تبعك", "حقكم"],
  ["معندناش|مفيش|مافيش", "ما عندنا أو ما في"],
  ["ليه|ليش هيك", "ليش"],
  ["سوف نقوم|سنقوم|سوف نتواصل|سنتواصل", "بنتواصل"],
  ["يرجى|نرجو منكم", "ياليت أو لو سمحتوا"],
  ["هل ترغبون|هل ترغب|إذا رغبتم", "إذا تحبون"],
];
/** One stiff or foreign word is enough, but only in a text that is mostly Arabic. */
function notGulf(text: string): { word: string; say: string } | null {
  const plain = normalizeText(text);
  for (const [found, say] of NOT_GULF) {
    const word = plain.match(
      new RegExp(`(?<!\\p{L})و?(${normalizeText(found)})(?!\\p{L})`, "u"),
    )?.[1];
    if (word) return { word, say };
  }
  return null;
}

/** What staff should look at before they approve. `isForPost`: "the best" counts there too. */
export function checkBrand(text: string, brand: Brand | null): BrandWarning[] {
  if (!brand || !text.trim()) return [];
  const warnings: BrandWarning[] = [];
  const add = (what: string, fix: string) => warnings.push({ what, fix });
  for (const name of [brand.nameEn, brand.nameAr]) {
    const wrong = misspelledName(text, name);
    if (wrong) add(`The name is written “${wrong}”`, `Write it “${name}”.`);
  }
  for (const tagline of [brand.taglineEn, brand.taglineAr]) {
    if (changedTagline(text, tagline)) add("The tagline was changed", `Write it “${tagline}”.`);
  }
  for (const word of brand.never) {
    if (!has(text, word)) continue;
    const isArabic = ARABIC.test(word);
    const other = brand.use.filter((w) => ARABIC.test(w) === isArabic).slice(0, 3);
    add(
      `“${word}” is on your list of words never to use`,
      other.length
        ? `Take it out. Words you like: ${other.map((w) => `“${w}”`).join(", ")}.`
        : "Take it out.",
    );
  }
  if (promisesResult(text) || HEALS.test(text)) {
    add(
      "It sounds like a promise of a result",
      "Say what the doctors will do, and that the result is different for each patient.",
    );
  }
  if (putsPressure(text) || PUSHY.test(normalizeText(text)) || LOUD.test(text)) {
    add("It sounds pushy", "Take the pressure out, for example: “Take your time, we are here.”");
  } else if (BEST.test(text)) {
    add("It says that something is the best", "Say what is special instead, with a fact.");
  }
  const other = notGulf(text);
  if (other) add(`“${other.word}” is not Gulf Arabic`, `Say “${other.say}”.`);
  return warnings;
}
