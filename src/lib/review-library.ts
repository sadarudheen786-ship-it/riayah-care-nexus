/**
 * The review library: every review and testimonial that may be shown to others, with how
 * the patient agreed. Trust packs and the content calendar pick only from it. Pure code.
 */

import type { PostWords } from "./content";
import { withoutPerson } from "./insights";
import { FORM_COUNTRIES } from "./opinion";
import { withoutIds } from "./reply-coach";

export const REVIEW_TYPES = { text: "Text", google: "Google review", video: "Video" } as const;
export type ReviewType = keyof typeof REVIEW_TYPES;
export const REVIEW_LANGUAGES = { ar: "Arabic", en: "English", other: "Other" } as const;
export type ReviewLanguage = keyof typeof REVIEW_LANGUAGES;
export const CONSENTS = {
  message: "Written message",
  form: "Signed form",
  phone: "Phone note",
} as const;
export type Consent = keyof typeof CONSENTS;

export type LibraryReview = {
  id: string;
  kind: ReviewType;
  treatment: string;
  country: string;
  countryAr: string;
  hospitalId: string | null;
  hospital: string | null;
  language: ReviewLanguage;
  textAr: string;
  textEn: string;
  link: string;
  /** Null for a review that was approved before migration 0026, or has no consent yet. */
  consent: Consent | null;
  consentNote: string;
  /** The patient also agreed to the name or the face. */
  nameAgreed: boolean;
  personName: string;
  isApproved: boolean;
  leadId: string | null;
};

/** What the form of an admin holds. */
export type ReviewDraft = Omit<LibraryReview, "hospital" | "isApproved" | "leadId" | "id"> & {
  id: string | null;
  feedbackId: string | null;
};
export const NEW_REVIEW: ReviewDraft = {
  id: null,
  feedbackId: null,
  kind: "google",
  treatment: "",
  country: "",
  countryAr: "",
  hospitalId: null,
  language: "ar",
  textAr: "",
  textEn: "",
  link: "",
  consent: null,
  consentNote: "",
  nameAgreed: false,
  personName: "",
};

export const REVIEW_COUNTRIES = [
  ...FORM_COUNTRIES.filter((c) => c.dial).map(({ en, ar }) => ({ en, ar })),
  { en: "United Kingdom", ar: "بريطانيا" },
  { en: "Germany", ar: "ألمانيا" },
  { en: "France", ar: "فرنسا" },
  { en: "Netherlands", ar: "هولندا" },
  { en: "Sweden", ar: "السويد" },
];
export const countryInArabic = (country: string): string =>
  REVIEW_COUNTRIES.find((c) => c.en.toLowerCase() === country.trim().toLowerCase())?.ar ?? "";

type Who = Pick<
  LibraryReview,
  "treatment" | "country" | "countryAr" | "nameAgreed" | "personName" | "consent"
>;
const mayName = (r: Who) => r.nameAgreed && r.consent !== null && Boolean(r.personName);

/** "Patient from Oman, knee replacement", or the name when the patient agreed to it. */
export function reviewWho(review: Who): { ar: string; en: string } {
  const { country, countryAr, personName } = review;
  const treatment = review.treatment.trim();
  return mayName(review)
    ? {
        en: [personName, country, treatment].filter(Boolean).join(", "),
        ar: [personName, countryAr].filter(Boolean).join("، "),
      }
    : {
        en: [country ? `Patient from ${country}` : "Patient", treatment].filter(Boolean).join(", "),
        ar: countryAr ? `من مرضانا في ${countryAr}` : "من مرضى رعاية",
      };
}

/** A face or a public profile shows only with the patient's recorded consent to it. */
export const mayShowLink = (review: Pick<LibraryReview, "nameAgreed" | "consent" | "link">) =>
  Boolean(review.link) && review.nameAgreed && review.consent !== null;

/** What the "Copy text" button copies. */
export function reviewCopy(review: LibraryReview): string {
  const who = reviewWho(review);
  const parts = [
    review.textAr ? `«${review.textAr}»\n${who.ar}` : null,
    !review.textAr && review.textEn ? `“${review.textEn}”\n${who.en}` : null,
    review.kind === "video" && mayShowLink(review) ? review.link : null,
  ];
  return parts.filter(Boolean).join("\n\n");
}

/** Why a review cannot be approved for other patients, or null. */
export function libraryProblem(
  review: Omit<LibraryReview, "id" | "hospital" | "isApproved" | "leadId">,
  names: readonly (string | null | undefined)[] = [],
): string | null {
  if (!review.consent) return "Write down how the patient agreed first.";
  if (!review.consentNote.trim()) {
    return "Add a short note about the consent: the message, the form or the call.";
  }
  if (review.treatment.trim().length < 2) return "Write the treatment.";
  if (review.personName && !review.nameAgreed) return "The patient did not agree to the name.";
  if (review.kind === "video" && !review.nameAgreed) {
    return "A video shows the patient's face, so the consent has to include the name or face.";
  }
  const westernDigits = (s: string) =>
    s
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  for (const words of [review.textAr, review.textEn]) {
    if (withoutIds(words) !== westernDigits(words)) {
      return "There is a phone, ID or email in the text. Take it out first.";
    }
    if (!review.nameAgreed && withoutPerson(words, names) !== westernDigits(words)) {
      return "The patient's name is in the text. Take it out, or record the consent to the name.";
    }
  }
  return null;
}

export type LibraryFilter = { treatment: string; country: string; hospital: string };
export function filterReviews<
  T extends Pick<LibraryReview, "treatment" | "country" | "hospitalId">,
>(reviews: readonly T[], filter: LibraryFilter): T[] {
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  return reviews.filter(
    (r) =>
      (!filter.treatment || same(r.treatment, filter.treatment)) &&
      (!filter.country || same(r.country, filter.country)) &&
      (!filter.hospital || r.hospitalId === filter.hospital),
  );
}

/* ---------- a post of the content calendar ---------- */

const REVIEW_OPENING = {
  ar: "من تجارب مرضانا، بموافقتهم:",
  en: "From our patients, with their permission:",
};

/** Fixed words around the patient's own words; nothing of them is changed. */
export function reviewPost(
  review: LibraryReview,
): Pick<PostWords, "captionAr" | "captionEn" | "visual"> {
  const who = reviewWho(review);
  return {
    captionAr: `${REVIEW_OPENING.ar}\n\n«${review.textAr}»\n${who.ar}\n\nعندكم سؤال أو تقرير طبي؟ راسلونا، ونحن معكم.`,
    captionEn: `${REVIEW_OPENING.en}\n\n“${review.textEn}”\n${who.en}\n\nDo you have a question or a medical report? Write to us, we are with you.`,
    visual: "The words of the review on a plain background in our colours, with our logo.",
  };
}

/**
 * Why a post cannot show its review, or null. `review` is null when the post has none, and
 * undefined when its review is not in the library any more.
 */
export function postReviewProblem(
  post: Pick<PostWords, "captionAr" | "captionEn">,
  review: LibraryReview | null | undefined,
): string | null {
  if (review === null) {
    return post.captionAr.includes(REVIEW_OPENING.ar) || post.captionEn.includes(REVIEW_OPENING.en)
      ? "it shows a review that was not picked from the review library"
      : null;
  }
  if (!review?.isApproved) return "its review is not in the review library any more";
  const who = reviewWho(review);
  return post.captionAr.includes(review.textAr) &&
    post.captionAr.includes(who.ar) &&
    post.captionEn.includes(review.textEn)
    ? null
    : "the patient's words are not the same as in the review library";
}
