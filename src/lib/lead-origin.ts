/**
 * Where a lead came from, for the ad tracker: an ad, the page for a free second opinion,
 * organic, the website or a referral.
 * RiayahOS works it out from the first message (Meta says which ad was clicked); what
 * staff set by hand always wins. Pure code, used on the page and on the server.
 */

import { isMissingSchemaError } from "./hospital-profile";

/** Also the `source_type` of the page's leads in lead_attribution. */
export const OPINION_SOURCE = "second_opinion_page";
export const LEAD_SOURCES = ["ad", OPINION_SOURCE, "organic", "website", "referral"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
export const SOURCE_LABELS: Record<LeadSource, string> = {
  ad: "Ad",
  second_opinion_page: "Second opinion page",
  organic: "Organic (no ad)",
  website: "Website",
  referral: "Referral",
};

export const NEEDS_GROWTH_MIGRATION =
  "This starts once migration 0022 (0022_growth_agents.sql) is applied in Supabase.";

export type LeadOrigin = {
  source: LeadSource;
  /** Staff chose it, so it is not worked out any more. */
  isSetByStaff: boolean;
  adId: string | null;
  /** The ad's headline, or its name in Meta. */
  adName: string | null;
  campaign: string | null;
  url: string | null;
};

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

const AD_SOURCES = ["meta_ads", "google_ads", "facebook_lead_ad", "instagram_lead_ad", "lead_ad"];
const PAID = /^(cpc|ppc|paid|paid[-_ ]?social|ads?)$/i;

export function isLeadSource(value: unknown): value is LeadSource {
  return (LEAD_SOURCES as readonly unknown[]).includes(value);
}

/** Only a web address may become a link. */
function webAddress(value: unknown): string | null {
  const url = text(value);
  return url && /^https?:\/\//i.test(url) && URL.canParse(url) ? url : null;
}

/** `first` is the lead's first row in lead_attribution: the message that created it. */
export function leadOrigin(
  lead: { sourceSet: unknown; leadSource: unknown },
  first: Row | null | undefined,
): LeadOrigin {
  const adId = text(first?.ad_id);
  const known = String(lead.leadSource ?? "");
  const isAd =
    Boolean(adId) ||
    text(first?.source_type) === "ad" ||
    PAID.test(text(first?.utm_medium) ?? "") ||
    AD_SOURCES.includes(known);
  // The page is a source of its own, also for a visitor whom an ad brought there.
  const found: LeadSource =
    text(first?.source_type) === OPINION_SOURCE
      ? OPINION_SOURCE
      : isAd
        ? "ad"
        : known === "referral" || known === "partner" || text(first?.referral_partner_id)
          ? "referral"
          : known === "website"
            ? "website"
            : "organic";
  const isSetByStaff = isLeadSource(lead.sourceSet);
  const source = isLeadSource(lead.sourceSet) ? lead.sourceSet : found;
  const isFromAd = source === "ad" || (source === OPINION_SOURCE && isAd);
  return {
    source,
    isSetByStaff,
    adId: isFromAd ? adId : null,
    adName: isFromAd ? text(first?.ad_name) : null,
    campaign: isFromAd ? (text(first?.campaign_name) ?? text(first?.utm_campaign)) : null,
    url: webAddress(first?.referrer_url),
  };
}

/** Runs an insert again without the columns of migration 0022 while they are not there yet. */
export async function insertWithout<T extends Row>(
  insert: (row: T) => PromiseLike<{ error: unknown }>,
  row: T,
  newColumns: readonly string[],
): Promise<{ error: unknown }> {
  const kept = Object.fromEntries(
    Object.entries(row).filter(([key, value]) => !(newColumns.includes(key) && value == null)),
  ) as T;
  const first = await insert(kept);
  if (!first.error || !isMissingSchemaError(first.error)) return first;
  return insert(
    Object.fromEntries(Object.entries(kept).filter(([key]) => !newColumns.includes(key))) as T,
  );
}
