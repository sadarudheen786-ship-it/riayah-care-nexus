/**
 * Riayahcare's public pages, linked from the patient quotation. A page that is
 * null has no address yet and is left out of real quotations.
 */
export const COMPANY_LINKS: Record<
  "about" | "instagram" | "facebook" | "googleBusiness",
  string | null
> = {
  about: "https://www.riayahcare.com/en/aboutus",
  instagram: null,
  facebook: null,
  // Google Business Profile, once it is set up: its "share profile" or review link.
  googleBusiness: null,
};

/** How patients reach Riayahcare, on every quotation. */
export const COMPANY_CONTACT = {
  whatsapp: "+91 85898 68653",
  email: "sadarudheen.anwar@riayahcare.com",
  website: "www.riayahcare.com",
};

/** Who greets the patient on a new quotation. Staff can change it on each one. */
export const QUOTATION_PREPARED_BY = { en: "Sadarudheen Anwar", ar: "صدر الدين أنور" };

/** "https://www.instagram.com/name/?x=1" as "instagram.com/name", readable on paper. */
export function shortLink(url: string): string {
  const { hostname, pathname } = new URL(url);
  return hostname.replace(/^www\./, "") + pathname.replace(/\/+$/, "");
}
