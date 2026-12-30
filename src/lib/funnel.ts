/**
 * The conversion funnel: how many of the leads that came in a period have reached each
 * step so far, what the ads cost, and why leads were lost. Pure code; the numbers are
 * read in funnel.server.ts. Admins only, because of the costs.
 */

import { addDays, indiaDate, shortDate, weekStart } from "./india-week";
import { OPINION_SOURCE, SOURCE_LABELS, type LeadSource } from "./lead-origin";
import { lostReasonLabel, stageIndex } from "./lead-stages";

export const FUNNEL_STEPS = [
  "Leads",
  "Reports received",
  "Sent to hospital",
  "Quotation sent",
  "Patient yes",
  "Travelled",
] as const;
const STEP_STAGES = [
  "reports_received",
  "medical_review",
  "quotation_sent",
  "confirmed",
  "arrival",
];

/** What proves a step even when the lead's stage was not moved. */
export type StepProof = { isAtHospital: boolean; hasQuotation: boolean; hasYes: boolean };

/** The last step a lead has reached, 0 to 5. A lost lead keeps the stage it had reached. */
export function stepReached(workflowStage: string, proof: StepProof): number {
  const at = stageIndex(workflowStage);
  const byStage = STEP_STAGES.filter((stage) => at >= stageIndex(stage)).length;
  return Math.max(
    byStage,
    proof.isAtHospital ? 2 : 0,
    proof.hasQuotation ? 3 : 0,
    proof.hasYes ? 4 : 0,
  );
}

export type FunnelLead = {
  createdAt: string;
  step: number;
  /** A trust pack was sent to the patient. */
  hasTrustPack?: boolean;
  /** Back home (Aftercare or later), and what became of the review. */
  isBackHome?: boolean;
  wasAskedForReview?: boolean;
  hasPostedReview?: boolean;
  source: LeadSource;
  adId: string | null;
  adName: string | null;
  campaign: string | null;
  country: string;
  coordinatorId: string | null;
  isLost: boolean;
  lostReason: string | null;
};
export type Spend = { date: string; target: "ad" | "campaign"; key: string; amount: number };
export type AdInfo = { adId: string; name: string | null; campaign: string | null };

/** `ad`: "ad:<id>", "campaign:<name>" or "source:<source>". Dates are days in India. */
export type FunnelFilter = {
  from: string;
  to: string;
  country?: string | null;
  ad?: string | null;
  coordinator?: string | null;
};

export const NO_COORDINATOR = "none";
export const UNKNOWN_COUNTRY = "Not known";

const SAME_COUNTRY: Record<string, string> = {
  "united arab emirates": "UAE",
  emirates: "UAE",
  "u.a.e": "UAE",
  "u.a.e.": "UAE",
  ksa: "Saudi Arabia",
  saudi: "Saudi Arabia",
  "kingdom of saudi arabia": "Saudi Arabia",
  "sultanate of oman": "Oman",
};
/** One name for each country, however it was written down. */
export function countryName(value: string | null | undefined): string {
  const name = value?.trim();
  if (!name || /^unknown$/i.test(name)) return UNKNOWN_COUNTRY;
  const same = SAME_COUNTRY[name.toLowerCase()];
  if (same) return same;
  return /^uae$/i.test(name) ? "UAE" : name.charAt(0).toUpperCase() + name.slice(1);
}

export type Costs = {
  spend: number;
  /** Null: nobody got that far yet, so there is no cost for one. */
  perLead: number | null;
  perReport: number | null;
  perBooked: number | null;
};
export type FunnelRow = { key: string; label: string; counts: number[]; costs: Costs | null };
export type Funnel = {
  counts: number[];
  /** Percent of the step before; the first is null. */
  rates: (number | null)[];
  /** Index of the step that loses the largest share, or null without enough leads. */
  biggestDrop: number | null;
  weeks: FunnelRow[];
  ads: FunnelRow[];
  /** Null when the costs cannot be split that way, or when nothing was entered. */
  costs: Costs | null;
  costNote: string | null;
  lost: { reason: string; label: string; count: number }[];
  lostTotal: number;
  trust: TrustNumbers;
  reviews: ReviewNumbers;
};

/** Of the patients who are back home: who was asked for a review, and who posted one. */
export type ReviewNumbers = { home: number; asked: number; posted: number };

function reviewNumbers(leads: readonly FunnelLead[]): ReviewNumbers {
  const home = leads.filter((lead) => lead.isBackHome);
  return {
    home: home.length,
    asked: home.filter((lead) => lead.wasAskedForReview).length,
    posted: home.filter((lead) => lead.hasPostedReview).length,
  };
}

export function reviewLine({ home, asked, posted }: ReviewNumbers): string {
  if (!home) return "Reviews: no patient of this period is back home yet.";
  return `Reviews posted: ${posted} of ${home} ${home === 1 ? "patient" : "patients"} back home. Asked for a review: ${asked}.`;
}

/** Of the leads with a quotation: who got a trust pack, and how many of each said yes. */
export type TrustNumbers = {
  quoted: number;
  sent: number;
  yesWith: number;
  yesWithout: number;
};

const QUOTED = 3;
const YES = 4;
function trustNumbers(leads: readonly FunnelLead[]): TrustNumbers {
  const quoted = leads.filter((lead) => lead.step >= QUOTED);
  const sent = quoted.filter((lead) => lead.hasTrustPack);
  const yes = (of: readonly FunnelLead[]) => of.filter((lead) => lead.step >= YES).length;
  return {
    quoted: quoted.length,
    sent: sent.length,
    yesWith: yes(sent),
    yesWithout: yes(quoted) - yes(sent),
  };
}

export function trustLine({ quoted, sent, yesWith, yesWithout }: TrustNumbers): string {
  if (!quoted) return "No quotation was sent yet.";
  return `Trust pack sent: ${sent} of ${quoted} patients with a quotation. Said yes: ${yesWith} of ${sent} with it, ${yesWithout} of ${quoted - sent} without it.`;
}

const countSteps = (leads: readonly FunnelLead[]) =>
  FUNNEL_STEPS.map((_, step) => leads.filter((lead) => lead.step >= step).length);

/** Under this many leads in a step, its percentage says little. */
export const ENOUGH_LEADS = 5;

export function dropOf(counts: readonly number[]): {
  rates: (number | null)[];
  biggestDrop: number | null;
} {
  const rates = counts.map((count, i) =>
    i === 0 || !counts[i - 1] ? null : Math.round((100 * count) / counts[i - 1]),
  );
  let biggestDrop: number | null = null;
  for (let i = 1; i < counts.length; i += 1) {
    if (counts[i - 1] < ENOUGH_LEADS || counts[i] === counts[i - 1]) continue;
    const share = counts[i] / counts[i - 1];
    if (biggestDrop === null || share < counts[biggestDrop] / counts[biggestDrop - 1]) {
      biggestDrop = i;
    }
  }
  return { rates, biggestDrop };
}

/** Money brought this lead: the ad itself, or the opinion page that an ad opened. */
const isPaid = (lead: FunnelLead) =>
  lead.source === "ad" || (lead.source === OPINION_SOURCE && Boolean(lead.adId ?? lead.campaign));

function costsOf(spend: number, leads: readonly FunnelLead[]): Costs | null {
  if (!spend) return null;
  const counts = countSteps(leads);
  const each = (step: number) => (counts[step] ? spend / counts[step] : null);
  return { spend, perLead: each(0), perReport: each(1), perBooked: each(4) };
}

/** A lead with the name and campaign that the admin gave its ad. */
export function withAdInfo(lead: FunnelLead, ads: readonly AdInfo[]): FunnelLead {
  const known = lead.adId ? ads.find((ad) => ad.adId === lead.adId) : undefined;
  return known
    ? { ...lead, adName: known.name ?? lead.adName, campaign: known.campaign ?? lead.campaign }
    : lead;
}

export function buildFunnel(input: {
  leads: readonly FunnelLead[];
  spend: readonly Spend[];
  ads: readonly AdInfo[];
  filter: FunnelFilter;
}): Funnel {
  const { filter } = input;
  const inPeriod = (date: string) => date >= filter.from && date <= filter.to;
  const everyLead = input.leads
    .map((lead) => withAdInfo(lead, input.ads))
    .filter((lead) => inPeriod(indiaDate(lead.createdAt)));
  const campaignOf = (adId: string) =>
    input.ads.find((ad) => ad.adId === adId)?.campaign ??
    everyLead.find((lead) => lead.adId === adId)?.campaign ??
    null;
  const [kind, ...rest] = (filter.ad ?? "").split(":");
  const chosen = rest.join(":");

  const leads = everyLead.filter(
    (lead) =>
      (!filter.country || lead.country === filter.country) &&
      (!filter.coordinator || (lead.coordinatorId ?? NO_COORDINATOR) === filter.coordinator) &&
      (!filter.ad ||
        (kind === "ad"
          ? lead.adId === chosen
          : kind === "campaign"
            ? lead.campaign === chosen
            : lead.source === chosen)),
  );
  const spend = input.spend.filter(
    (s) =>
      inPeriod(s.date) &&
      (!filter.ad ||
        (kind === "ad"
          ? s.target === "ad" && s.key === chosen
          : kind === "campaign"
            ? s.target === "campaign"
              ? s.key === chosen
              : campaignOf(s.key) === chosen
            : chosen === "ad")),
  );
  const total = (rows: readonly Spend[]) => rows.reduce((sum, s) => sum + s.amount, 0);
  // An ad's cost belongs to everyone it reached, not to one country or coordinator.
  const isSplit = Boolean(filter.country || filter.coordinator);
  const costs = (rows: readonly Spend[], of: readonly FunnelLead[]) =>
    isSplit ? null : costsOf(total(rows), of.filter(isPaid));
  const counts = countSteps(leads);

  const weeks: FunnelRow[] = [];
  for (let week = weekStart(filter.to); week >= weekStart(filter.from); week = addDays(week, -7)) {
    const isInWeek = (date: string) => weekStart(date) === week;
    const own = leads.filter((lead) => isInWeek(indiaDate(lead.createdAt)));
    weeks.push({
      key: week,
      label: `${shortDate(week)} to ${shortDate(addDays(week, 6))}`,
      counts: countSteps(own),
      costs: costs(
        spend.filter((s) => isInWeek(s.date)),
        own,
      ),
    });
  }

  const adName = (adId: string) =>
    leads.find((lead) => lead.adId === adId && lead.adName)?.adName ??
    input.ads.find((ad) => ad.adId === adId)?.name ??
    `Ad ${adId}`;
  const adIds = new Set([
    ...leads.flatMap((lead) => lead.adId ?? []),
    ...spend.flatMap((s) => (s.target === "ad" ? s.key : [])),
  ]);
  const row = (key: string, label: string, of: FunnelLead[], rows: Spend[]): FunnelRow => ({
    key,
    label,
    counts: countSteps(of),
    costs: costs(rows, of),
  });
  const adRows = [
    ...[...new Set(spend.flatMap((s) => (s.target === "campaign" ? s.key : [])))].map((name) =>
      row(
        `campaign:${name}`,
        `Campaign: ${name}`,
        leads.filter((lead) => lead.campaign === name),
        spend.filter((s) =>
          s.target === "campaign" ? s.key === name : campaignOf(s.key) === name,
        ),
      ),
    ),
    ...[...adIds].map((adId) =>
      row(
        `ad:${adId}`,
        adName(adId),
        leads.filter((lead) => lead.adId === adId),
        spend.filter((s) => s.target === "ad" && s.key === adId),
      ),
    ),
    row(
      "no-ad-id",
      "Ad, not known which",
      leads.filter((lead) => lead.source === "ad" && !lead.adId),
      [],
    ),
  ].filter((r) => r.counts[0] || r.costs);
  adRows.sort((a, b) => b.counts[0] - a.counts[0]);
  const others = ([OPINION_SOURCE, "organic", "website", "referral"] as const)
    .map((source) =>
      row(
        `source:${source}`,
        SOURCE_LABELS[source],
        leads.filter((lead) => lead.source === source),
        [],
      ),
    )
    .filter((r) => r.counts[0]);

  const lostLeads = leads.filter((lead) => lead.isLost);
  const reasons = new Map<string, number>();
  for (const lead of lostLeads) {
    const reason = lead.lostReason ?? "not_written";
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  const all = costs(spend, leads);
  return {
    counts,
    ...dropOf(counts),
    weeks,
    ads: [...adRows, ...others],
    costs: all,
    costNote: isSplit
      ? "Costs are not shown for one country or one coordinator, because ad money is not split that way."
      : all
        ? null
        : "No ad spend is entered for this period.",
    lost: [...reasons]
      .map(([reason, count]) => ({
        reason,
        label: reason === "not_written" ? "No reason written down" : lostReasonLabel(reason),
        count,
      }))
      .sort((a, b) => b.count - a.count),
    lostTotal: lostLeads.length,
    trust: trustNumbers(leads),
    reviews: reviewNumbers(leads),
  };
}

export const CURRENCIES = ["INR", "AED", "OMR", "SAR", "USD"] as const;
export type AdCurrency = (typeof CURRENCIES)[number];
export function readCurrency(value: unknown): AdCurrency {
  return CURRENCIES.find((c) => c === value) ?? "INR";
}

export function money(amount: number | null, currency: AdCurrency): string {
  if (amount === null) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    currencyDisplay: currency === "INR" ? "narrowSymbol" : "code",
    maximumFractionDigits: amount >= 100 ? 0 : 2,
    minimumFractionDigits: 0,
  }).format(amount);
}

/* ---------- the Monday email ---------- */

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type WeeklyInput = {
  week: { from: string; to: string };
  thisWeek: Funnel;
  before: Funnel;
  /** The last 30 days: long enough for leads to get further. */
  month: Funnel;
  currency: AdCurrency;
  appUrl: string;
};

export function renderWeeklyFunnel(input: WeeklyInput): {
  subject: string;
  text: string;
  html: string;
} {
  const { thisWeek, before, month, currency } = input;
  const period = `${shortDate(input.week.from)} to ${shortDate(input.week.to)}`;
  const link = `${input.appUrl}/funnel`;
  const steps = FUNNEL_STEPS.map((label, i) => ({
    label,
    week: thisWeek.counts[i],
    before: before.counts[i],
    month: month.counts[i],
    rate: month.rates[i],
    isDrop: month.biggestDrop === i,
  }));
  const drop = month.biggestDrop;
  const dropLine =
    drop === null
      ? "Not enough leads yet to say where most are lost."
      : `Biggest drop in the last 30 days: from "${FUNNEL_STEPS[drop - 1]}" to "${FUNNEL_STEPS[drop]}" (${month.rates[drop]}% go on).`;
  const costLine = (name: string, costs: Costs | null) =>
    costs
      ? `${name}: spent ${money(costs.spend, currency)}, per ad lead ${money(costs.perLead, currency)}, per report ${money(costs.perReport, currency)}, per booked patient ${money(costs.perBooked, currency)}`
      : `${name}: no ad spend entered`;
  const costs = [costLine("Last week", thisWeek.costs), costLine("Last 30 days", month.costs)];
  const lost = month.lost.slice(0, 5).map((l) => `${l.label}: ${l.count}`);
  const text = [
    `RiayahCare funnel, ${period}`,
    "",
    "Leads that came in, and how far they are by now (last week / week before / last 30 days):",
    ...steps.map(
      (s) =>
        `- ${s.label}: ${s.week} / ${s.before} / ${s.month}${s.rate === null ? "" : ` (${s.rate}%)`}`,
    ),
    "",
    dropLine,
    trustLine(month.trust),
    reviewLine(month.reviews),
    "",
    "Ad costs",
    ...costs.map((l) => `- ${l}`),
    "",
    "Why leads were lost (last 30 days)",
    ...(lost.length ? lost.map((l) => `- ${l}`) : ["- none"]),
    "",
    `Open the funnel: ${link}`,
  ].join("\n");
  const cell = "padding:8px 10px;border-bottom:1px solid #dbe6e0;font-size:15px;";
  const number = `${cell}text-align:right;white-space:nowrap;`;
  const heading = "font-size:16px;margin:24px 0 8px;";
  const list = (items: string[]) =>
    `<ul style="margin:0;padding-left:20px;font-size:15px;line-height:1.7;">${items
      .map((i) => `<li>${escapeHtml(i)}</li>`)
      .join("")}</ul>`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;padding:16px;background:#ffffff;font-family:Arial,sans-serif;color:#14332e;"><div style="max-width:620px;margin:0 auto;">
<h1 style="font-size:20px;margin:0 0 4px;">Funnel, ${period}</h1>
<p style="margin:0 0 16px;font-size:14px;color:#4c655f;">Leads that came in, and how far they are by now.</p>
<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;">
<tr>${["", "Last week", "Before", "30 days", ""].map((h) => `<th style="${number}font-size:13px;color:#4c655f;font-weight:normal;">${h}</th>`).join("")}</tr>
${steps
  .map(
    (s) =>
      `<tr${s.isDrop ? ' style="background:#fbeecb;"' : ""}><td style="${cell}">${s.label}${s.isDrop ? "<br><b>Biggest drop</b>" : ""}</td><td style="${number}"><b>${s.week}</b></td><td style="${number}">${s.before}</td><td style="${number}">${s.month}</td><td style="${number}">${s.rate === null ? "" : `${s.rate}%`}</td></tr>`,
  )
  .join("\n")}
</table>
<p style="font-size:15px;line-height:1.6;">${escapeHtml(dropLine)}<br>${escapeHtml(trustLine(month.trust))}<br>${escapeHtml(reviewLine(month.reviews))}</p>
<h2 style="${heading}">Ad costs</h2>${list(costs)}
<h2 style="${heading}">Why leads were lost (last 30 days)</h2>${lost.length ? list(lost) : "<p>None.</p>"}
<p style="margin:24px 0;"><a href="${escapeHtml(link)}" style="display:inline-block;background:#0e5f56;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-size:15px;">Open the funnel</a></p>
</div></body></html>`;
  return {
    subject: `RiayahCare funnel, ${period}: ${thisWeek.counts[0]} ${thisWeek.counts[0] === 1 ? "lead" : "leads"}`,
    text,
    html,
  };
}
