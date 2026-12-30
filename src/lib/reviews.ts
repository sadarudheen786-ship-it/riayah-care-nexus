/**
 * Asking a patient for a review: when, with which words, and what the timeline says. The
 * database decides who may be asked (migration 0026). Pure code, fixed words, no AI, and
 * staff approve each message.
 */

import type { TwoLanguages } from "./agents";

export const NEEDS_REVIEWS_MIGRATION =
  "This starts once migration 0026 (0026_reviews.sql) is applied in Supabase.";

/* ---------- the settings ---------- */

export type ReviewSettings = { googleUrl: string; facebookUrl: string; days: number };
export const DEFAULT_REVIEW_DAYS = 4;
export const MAX_REVIEW_DAYS = 30;
/** Later than this after coming home, nobody is asked out of the blue. */
export const LATEST_REVIEW_DAYS = 90;
export const REMINDER_DAYS = 7;

const HOSTS = {
  google: /^(?:(?:[a-z-]+\.)*google\.(?:com?\.)?[a-z]{2,3}|g\.page|g\.co|maps\.app\.goo\.gl)$/,
  facebook: /^(?:(?:[a-z-]+\.)*facebook\.com|fb\.(?:com|me))$/,
};
/** A real https link to Google or Facebook, and nothing that only looks like one. */
export function isReviewLink(url: string, site: keyof typeof HOSTS): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname, username } = new URL(url);
  return protocol === "https:" && !username && HOSTS[site].test(hostname);
}

export function readReviewSettings(value: unknown): ReviewSettings {
  const saved = (value ?? {}) as Partial<Record<keyof ReviewSettings, unknown>>;
  const link = (url: unknown, site: keyof typeof HOSTS) =>
    typeof url === "string" && isReviewLink(url, site) ? url : "";
  const days = Number(saved.days ?? DEFAULT_REVIEW_DAYS);
  return {
    googleUrl: link(saved.googleUrl, "google"),
    facebookUrl: link(saved.facebookUrl, "facebook"),
    days:
      Number.isInteger(days) && days >= 0 && days <= MAX_REVIEW_DAYS ? days : DEFAULT_REVIEW_DAYS,
  };
}

/* ---------- the messages ---------- */

export const REVIEW_KINDS = ["request", "companion", "reminder"] as const;
export type ReviewKind = (typeof REVIEW_KINDS)[number];
export const REVIEW_KIND_LABEL: Record<ReviewKind, string> = {
  request: "Review request",
  companion: "Review request to the companion",
  reminder: "Gentle reminder",
};

/** Asks for an honest opinion and promises nothing in return: Google does not allow that. */
export function reviewText(kind: ReviewKind, settings: ReviewSettings): TwoLanguages {
  const { googleUrl, facebookUrl } = settings;
  const links = {
    ar: `${googleUrl}${facebookUrl ? `\nأو على فيسبوك:\n${facebookUrl}` : ""}`,
    en: `${googleUrl}${facebookUrl ? `\nor on Facebook:\n${facebookUrl}` : ""}`,
  };
  if (kind === "reminder") {
    return {
      ar: `السلام عليكم، نتمنى إنكم بخير وعافية.\nتذكير بسيط منا: إذا عندكم دقيقة، يهمنا رأيكم الصريح في تجربتكم مع رعاية:\n${links.ar}\n\nوإذا ما يناسبكم، ما فيه أي مشكلة. شكراً لكم.\nفريق RiayahCare`,
      en: `Peace be upon you, we hope you are well.\nA small reminder from us: if you have a minute, your honest opinion of your experience with RiayahCare matters to us:\n${links.en}\n\nIf it does not suit you, that is no problem at all. Thank you.\nThe RiayahCare team`,
    };
  }
  const opening = {
    request: {
      ar: "السلام عليكم، الحمد لله على سلامتكم، وشكراً لكم على ثقتكم في رعاية.",
      en: "Peace be upon you. We are glad that you are safely back home. Thank you for your trust in RiayahCare.",
    },
    companion: {
      ar: "السلام عليكم، الحمد لله على سلامتكم. شكراً لكم على صبركم ووقفتكم طول الرحلة، وعلى ثقتكم في رعاية.",
      en: "Peace be upon you. We are glad that you are safely back home. Thank you for your patience and support during the whole journey, and for your trust in RiayahCare.",
    },
  }[kind];
  return {
    ar: `${opening.ar}\n\nيهمنا رأيكم الصريح، وهو يساعد عوائل ثانية تدور على علاج. بضغطة وحدة تكتبونه هني:\n${links.ar}\n\nمثال، والكلام كلامكم: «ساعدونا في ترتيب المواعيد والسفر، وكان الرد سريع.»\n\nوإذا فيه شي ما عجبكم، خبرونا ونحن معكم.\nفريق RiayahCare`,
    en: `${opening.en}\n\nYour honest opinion matters to us, and it helps other families who look for treatment. One tap to write it here:\n${links.en}\n\nAn example, but use your own words: “They helped us to arrange the appointments and the travel, and they answered quickly.”\n\nIf something was not right, tell us: we are with you.\nThe RiayahCare team`,
  };
}

/* ---------- who may not be asked ---------- */

const BLOCKS: Record<string, string> = {
  lost: "This lead is lost or cancelled.",
  stage: "The patient is asked once the lead is at “Aftercare follow-up”.",
  posted: "The review is posted.",
  open_complaint: "There is an open complaint or a low rating. Call the patient first.",
  urgent: "There is an urgent medical message. Take care of the patient first.",
  low_rating: "The latest rating is 1 to 3, so nobody asks this patient for a review.",
  complaint:
    "The patient complained and has not given a good rating since, so nobody asks for a review.",
};
export const blockText = (block: string | null): string | null =>
  block ? (BLOCKS[block] ?? "This patient cannot be asked for a review now.") : null;

/* ---------- a review that staff saw ---------- */

export const REVIEW_SITES = { google: "Google", facebook: "Facebook", other: "Another place" };
export type ReviewSite = keyof typeof REVIEW_SITES;

/* ---------- the timeline ---------- */

export const REVIEW_ACTION = "review_event";
export type ReviewEvent = "sent" | "skipped" | "posted" | "not_posted";

export function reviewEventText(change: Record<string, unknown>): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const kind = REVIEW_KIND_LABEL[change.kind as ReviewKind] ?? "Review request";
  const site = REVIEW_SITES[change.site as ReviewSite];
  const titles: Record<ReviewEvent, string> = {
    sent: `${kind} sent`,
    skipped: `${kind} skipped`,
    posted: "Review posted",
    not_posted: "“Review posted” taken back",
  };
  return {
    title: titles[change.event as ReviewEvent] ?? "Review",
    detail: change.method === "phone" ? "Sent from WhatsApp by hand" : (site ?? null),
    byAi: false,
  };
}
