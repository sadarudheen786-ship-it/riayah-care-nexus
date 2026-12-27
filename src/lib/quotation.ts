/**
 * The data a patient quotation is made from, and how its prices, stays and
 * dates are written in English and Arabic. Pure code: no database, no browser.
 *
 * RiayahCare's own fees never belong here. The quotation shows only what the
 * hospital charges.
 */

/** The same text in both languages. */
export type Bilingual = { en: string; ar: string };

/** True when either language has text. */
export function hasText(text: Bilingual | undefined): text is Bilingual {
  return Boolean(text && (text.en.trim() || text.ar.trim()));
}

export type QuotationLanguage = "ar" | "en";

export type QuotationCurrency = "OMR" | "AED" | "SAR" | "KWD";

export type QuotationPrice =
  | { kind: "fixed"; amount: number }
  | { kind: "range"; low: number; high: number }
  /** The hospital gives the treatment cost only after it has seen the patient. */
  | { kind: "after_evaluation" };

export type DayRange = { low: number; high?: number };

export type QuotationDoctor = {
  /** Leave out to show the text alone. */
  photoUrl?: string;
  name: Bilingual;
  specialty: Bilingual;
  yearsOfExperience: number;
  languages: Bilingual;
  bio: Bilingual;
};

export type QuotationHospital = {
  id: string;
  name: Bilingual;
  city: Bilingual;
  /** Leave out to show the drawn placeholder. */
  photoUrl?: string;
  photoCredit?: string;
  /** The hospital's page on www.riayahcare.com. Leave out when that page is not ready. */
  pageUrl?: string;
  /** Short accreditation names, shown as text chips: JCI, NABH, NABL. */
  accreditations: string[];
  about: Bilingual;
  centresOfExcellence: Bilingual[];
  /** Shown only when true. */
  halalFood?: boolean;
  prayerRoom?: boolean;
  doctor: QuotationDoctor;
  treatmentPlan: Bilingual;
  stayInHospital: DayRange;
  stayInIndia: DayRange;
  evaluationCost: QuotationPrice;
  treatmentCost: QuotationPrice;
  inclusions: Bilingual[];
  exclusions: Bilingual[];
  /** What an extra day costs, e.g. "USD 50–500 per day, depending on the room". */
  extraStay?: Bilingual;
  /** The deposit and how the hospital is paid. */
  paymentPolicy?: Bilingual;
  notes: Bilingual[];
};

export type Quotation = {
  /** Q-RC-… */
  number: string;
  /** Leads on every line; the other language supports it. */
  primaryLanguage: QuotationLanguage;
  /** Who greets the patient on the cover. Leave out the photo to show a placeholder. */
  preparedBy?: { name: Bilingual; photoUrl?: string };
  /** Dates are YYYY-MM-DD. */
  issuedOn: string;
  validUntil: string;
  patient: { name: Bilingual; country: Bilingual; condition: Bilingual };
  currency: QuotationCurrency;
  exchangeRate: { usdPerUnit: number; asOf: string };
  /** One to three hospitals, compared side by side on the cover. */
  hospitals: QuotationHospital[];
  contact: { whatsapp: string; email: string; website: string };
  /** Marks every page as a sample, so it is never mistaken for a real quotation. */
  isSample?: boolean;
};

/** Opens a WhatsApp chat with the number, with the message ready to send. */
export function whatsappLink(phone: string, message?: string): string {
  const url = `https://wa.me/${phone.replace(/\D/g, "")}`;
  return message ? `${url}?text=${encodeURIComponent(message)}` : url;
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(value);
}

function amounts(price: { low: number; high: number }, unit: number): string {
  const low = formatNumber(price.low * unit);
  const high = formatNumber(price.high * unit);
  return low === high ? low : `${low}–${high}`;
}

/** "250–300 OMR" with "≈ USD 650–780"; null when the cost comes after evaluation. */
export function formatPrice(
  price: QuotationPrice,
  currency: QuotationCurrency,
  usdPerUnit: number,
): { local: string; usd: string } | null {
  if (price.kind === "after_evaluation") return null;
  const range = price.kind === "fixed" ? { low: price.amount, high: price.amount } : price;
  return {
    local: `${amounts(range, 1)} ${currency}`,
    usd: `≈ USD ${amounts(range, usdPerUnit)}`,
  };
}

/** An exchange rate: 2.6 as "2.60" and 0.2723 in full. */
export function formatRate(usdPerUnit: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(usdPerUnit);
}

/** Arabic counts days differently for 1, 2, 3–10 and 11 or more. */
function arabicDays(count: number): string {
  if (count === 1) return "يوم واحد";
  if (count === 2) return "يومين";
  const lastTwo = count % 100;
  if (lastTwo >= 3 && lastTwo <= 10) return `${count} أيام`;
  return lastTwo >= 11 ? `${count} يومًا` : `${count} يوم`;
}

export function formatDays({ low, high = low }: DayRange): Bilingual {
  if (low === high) {
    return { en: `${low} ${low === 1 ? "day" : "days"}`, ar: arabicDays(low) };
  }
  // "من … إلى …" and not a dash: "4–5" can read as 5 to 4 in right-to-left text.
  return { en: `${low}–${high} days`, ar: `من ${low} إلى ${arabicDays(high)}` };
}

/** "27 Dec 2026" and "27 ديسمبر 2026", with the same digits in both. */
export function formatQuotationDate(isoDate: string): Bilingual {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const options = { day: "numeric", year: "numeric", timeZone: "UTC" } as const;
  return {
    en: new Intl.DateTimeFormat("en-GB", { ...options, month: "short" }).format(date),
    ar: new Intl.DateTimeFormat("ar-AE-u-nu-latn", { ...options, month: "long" }).format(date),
  };
}

/**
 * Splits blocks over pages, in order, so that no block is cut in two. A block
 * taller than a whole page gets a page to itself.
 */
export function packIntoPages(heights: number[], pageHeight: number, gap: number): number[][] {
  const pages: number[][] = [];
  let used = 0;
  heights.forEach((height, index) => {
    const page = pages[pages.length - 1];
    if (page && used + gap + height <= pageHeight) {
      page.push(index);
      used += gap + height;
    } else {
      pages.push([index]);
      used = height;
    }
  });
  return pages;
}
