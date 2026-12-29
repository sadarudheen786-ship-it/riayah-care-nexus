/**
 * The public page for a free second opinion (/opinion). Pure code: the words and rules that
 * the page, the form's endpoints, the WhatsApp webhook and the Funnel ads page share.
 */

import { z } from "zod";
import { sniffImageType } from "./hospital-profile";
import { OPINION_SOURCE } from "./lead-origin";
import type { AttributionInput } from "./intake/types";
import type { ReplyLanguage } from "./whatsapp-replies";

export const OPINION_PATH = "/opinion";
/** The provider of the form's entries in lead_intake_events. */
export const OPINION_PROVIDER = "opinion_form";
export const NEEDS_MARKETING_MIGRATION =
  "This starts once migration 0025 (0025_marketing.sql) is applied in Supabase.";

/* ---------- which ad or link brought the visitor ---------- */

export type Tracking = {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  adId: string | null;
  clickId: string | null;
};

const clean = (value: string | null | undefined, max = 120) =>
  (value ?? "")
    .replace(/[^\p{L}\p{N} ._:/-]/gu, "")
    .trim()
    .slice(0, max) || null;

/** Reads the address of the page. An ad id is digits: Meta puts it in for {{ad.id}}. */
export function readTracking(params: URLSearchParams): Tracking {
  const adId = params.get("ad_id")?.trim() ?? "";
  return {
    source: clean(params.get("utm_source")),
    medium: clean(params.get("utm_medium")),
    campaign: clean(params.get("utm_campaign")),
    adId: /^\d{5,30}$/.test(adId) ? adId : null,
    clickId: /^[\w.-]{1,500}$/.exec(params.get("fbclid") ?? "")?.[0] ?? null,
  };
}

/** For `lead_attribution`: the page is the source, and the ad stays known beside it. */
export function opinionAttribution(t: Tracking): AttributionInput {
  return {
    sourceType: OPINION_SOURCE,
    utmSource: t.source,
    utmMedium: t.medium,
    utmCampaign: t.campaign,
    adId: t.adId,
    clickId: t.clickId,
  };
}

/* ---------- the WhatsApp button ---------- */

const OPENING = {
  ask: { ar: "أبغى رأي طبي مجاني", en: "I would like a free medical opinion" },
  /** After the form: opens the chat in which we can answer. */
  sent: {
    ar: "أرسلت طلبي في صفحة الرأي الطبي المجاني",
    en: "I sent my request on the free medical opinion page",
  },
};
const PAGE_NAME: Record<ReplyLanguage, string> = {
  ar: "صفحة الرأي الطبي",
  en: "Opinion page",
};
const MARKER = /\((?:صفحة الرأي الطبي|opinion page)(?::([^()]{0,400}))?\)/i;

/** The words the patient sends, with the page and the ad behind them in brackets. */
export function opinionMessage(
  kind: keyof typeof OPENING,
  language: ReplyLanguage,
  t: Tracking,
): string {
  const parts = Object.entries({ s: t.source, m: t.medium, c: t.campaign, a: t.adId }).flatMap(
    ([key, value]) => (value ? `${key}=${value.replace(/\s+/g, "_")}` : []),
  );
  const marker = [PAGE_NAME[language], parts.join(" ")].filter(Boolean).join(": ");
  return `${OPENING[kind][language]}\n\n(${marker})`;
}

/** What the brackets say, or null when the message did not come from the page. */
export function readOpinionMessage(text: string | null | undefined): Tracking | null {
  const found = MARKER.exec(text ?? "");
  if (!found) return null;
  const values = new Map(
    (found[1] ?? "").split(/\s+/).flatMap((part) => {
      const at = part.indexOf("=");
      return at > 0 ? [[part.slice(0, at), part.slice(at + 1)] as const] : [];
    }),
  );
  const params = new URLSearchParams();
  const names = { s: "utm_source", m: "utm_medium", c: "utm_campaign", a: "ad_id" };
  for (const [key, name] of Object.entries(names)) params.set(name, values.get(key) ?? "");
  return readTracking(params);
}

/* ---------- the form ---------- */

/** `dial` is empty for "another country": the number then has to begin with its code. */
export const FORM_COUNTRIES = [
  { code: "OM", en: "Oman", ar: "عُمان", dial: "968" },
  { code: "AE", en: "UAE", ar: "الإمارات", dial: "971" },
  { code: "SA", en: "Saudi Arabia", ar: "السعودية", dial: "966" },
  { code: "KW", en: "Kuwait", ar: "الكويت", dial: "965" },
  { code: "QA", en: "Qatar", ar: "قطر", dial: "974" },
  { code: "BH", en: "Bahrain", ar: "البحرين", dial: "973" },
  { code: "YE", en: "Yemen", ar: "اليمن", dial: "967" },
  { code: "IQ", en: "Iraq", ar: "العراق", dial: "964" },
  { code: "XX", en: "Another country", ar: "دولة أخرى", dial: "" },
] as const;
export type FormCountry = (typeof FORM_COUNTRIES)[number];

const westernDigits = (text: string) =>
  text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

/** "+96890011009", or null when it cannot be a WhatsApp number. */
export function fullPhone(typed: string, dial: string): string | null {
  const raw = westernDigits(typed).trim();
  if (/[^\d\s()+.-]/.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  const isInternational = /^\s*(\+|00)/.test(raw);
  let full: string;
  if (isInternational) full = digits.replace(/^00/, "");
  // The form shows a "+" in front of the field.
  else if (!dial) full = digits;
  // Typed with the country code but without the plus.
  else if (digits.startsWith(dial) && digits.length >= dial.length + 8) full = digits;
  else full = dial + digits.replace(/^0+/, "");
  const known = FORM_COUNTRIES.find((c) => c.dial && full.startsWith(c.dial));
  const least = known ? known.dial.length + 7 : 9;
  return !full.startsWith("0") && full.length >= least && full.length <= 15 ? `+${full}` : null;
}

export const FORM_LIMITS = { name: 80, condition: 500 };
export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export const opinionFormSchema = z.object({
  /** Made by the page, so that sending twice makes one lead. */
  id: z.string().uuid(),
  language: z.enum(["ar", "en"]),
  name: z.string().trim().min(2).max(FORM_LIMITS.name),
  country: z.enum(FORM_COUNTRIES.map((c) => c.code) as [string, ...string[]]),
  phone: z.string().max(40),
  condition: z.string().trim().min(2).max(FORM_LIMITS.condition),
  files: z.number().int().min(0).max(MAX_FILES),
  consent: z.literal(true),
  /** Which text stood above the checkbox. */
  consentKey: z.string().max(100),
  token: z.string().min(1).max(4096),
  /** The part of the page's address after the "?". */
  query: z.string().max(4000),
});
export type OpinionForm = z.infer<typeof opinionFormSchema>;

/** The lead's first message, for staff and the AI. */
export function formMessage(form: Pick<OpinionForm, "name" | "condition" | "files" | "country">) {
  const country = FORM_COUNTRIES.find((c) => c.code === form.country);
  return [
    "Form on the free second opinion page",
    `Name: ${form.name}`,
    ...(country?.dial ? [`Country: ${country.en}`] : []),
    `Condition: ${form.condition}`,
    `Report files: ${form.files || "none yet"}`,
    "The box for the consent was ticked.",
  ].join("\n");
}

/**
 * The approved consent text for a checkbox. In WhatsApp it ends with how to answer
 * ("press the button or write yes"), which makes no sense in a form.
 */
export function formConsent(text: string): string {
  const sentences = text.trim().match(/[^.!?؟\n]+[.!?؟]*\s*/g) ?? [text];
  while (
    sentences.length > 1 &&
    /اضغط|اكتب|الزر|\b(press|write|reply|tap|button)\b/i.test(sentences.at(-1) ?? "")
  ) {
    sentences.pop();
  }
  return sentences.join("").trim();
}

/** The type a file really has, whatever it is called. */
export function reportType(bytes: Uint8Array): { mime: string; ext: string } | null {
  // A PDF may have a few bytes before its mark.
  const start = String.fromCharCode(...bytes.slice(0, 1024));
  if (start.includes("%PDF-")) return { mime: "application/pdf", ext: "pdf" };
  const image = sniffImageType(bytes);
  if (image === "image/jpeg") return { mime: image, ext: "jpg" };
  return image === "image/png" ? { mime: image, ext: "png" } : null;
}

/** The patient's file name without anything that could confuse a computer. */
export function reportName(name: string, position: number, ext: string): string {
  const stem = name
    .replace(/\.[^.]*$/, "")
    .replace(/[^\p{L}\p{N} _-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${stem || `report-${position}`}.${ext}`;
}

/* ---------- the links for the ads ---------- */

export const LINK_COUNTRIES = ["OM", "AE", "SA", "KW"] as const;

/** `{{ad.id}}` stays as it is: Meta replaces it with the ad's own number. */
export function trackedLink(origin: string, country: (typeof LINK_COUNTRIES)[number]): string {
  const name = { OM: "oman", AE: "uae", SA: "saudi", KW: "kuwait" }[country];
  return `${origin}${OPINION_PATH}?c=${country}&utm_source=meta&utm_medium=paid&utm_campaign=second_opinion_${name}&ad_id={{ad.id}}`;
}
