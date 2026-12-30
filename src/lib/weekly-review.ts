/**
 * The weekly review for the owner: last week against the week before and the four weeks
 * before it, and three suggested decisions. Pure code, no AI: every suggestion comes from a
 * number that is shown with it, and nothing changes by itself. Admins only, because of the
 * money. The numbers are read in weekly-review.server.ts.
 */

import { duration } from "./complication";
import { inr } from "./finance";
import {
  ENOUGH_LEADS,
  FUNNEL_STEPS,
  UNKNOWN_COUNTRY,
  buildFunnel,
  dropOf,
  type FunnelLead,
} from "./funnel";
import { addDays, indiaDate, shortDate } from "./india-week";
import { LEAD_SOURCES, SOURCE_LABELS } from "./lead-origin";

export const REVIEW_HOUR = 8;
export const WEEKS_BEFORE = 4;
export const NEEDS_INTELLIGENCE_MIGRATION =
  "This starts once migration 0030 (0030_intelligence.sql) is applied in Supabase.";

export type ReviewLead = FunnelLead & {
  caseId: string;
  /** From the first message until a person answered; null while nobody did. */
  replyMinutes: number | null;
};
export type ReviewEvent = {
  kind: "booked" | "arrived" | "complaint" | "low_rating" | "posted" | "protocol";
  caseId: string;
  at: string;
};
/** How it is at the moment of the review. Earlier weeks come from the saved reviews. */
export type Snapshot = {
  inIndia: number;
  openLeads: number;
  openComplaints: number;
  openProtocols: number;
  overdueCommissions: number;
  overdueInvoices: number;
  /** Null when an exchange rate is missing. */
  overdueInr: number | null;
};
export type ReviewInput = {
  /** Monday of the week that ended. */
  week: string;
  leads: readonly ReviewLead[];
  events: readonly ReviewEvent[];
  ratings: readonly { at: string; rating: number }[];
  snapshot: Snapshot;
  /** By the Monday of their week. */
  earlier: ReadonlyMap<string, Snapshot>;
};

export type RowKind = "count" | "percent" | "minutes" | "rating" | "inr";
export type ReviewRow = {
  label: string;
  kind: RowKind;
  now: number | null;
  before: number | null;
  average: number | null;
};
export type ReviewGroup = { title: string; note?: string; rows: ReviewRow[] };
export type Decision = { text: string; because: string };
export type WeeklyReview = {
  week: string;
  groups: ReviewGroup[];
  decisions: Decision[];
  snapshot: Snapshot;
};

function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
const mean = (values: readonly number[]) =>
  values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null;

type Period = { from: string; to: string };
const weekOf = (monday: string): Period => ({ from: monday, to: addDays(monday, 6) });
const isIn = (period: Period, at: string) => {
  const date = indiaDate(at);
  return date >= period.from && date <= period.to;
};
const funnelOf = (leads: readonly FunnelLead[], period: Period) =>
  buildFunnel({ leads, spend: [], ads: [], filter: period });

export function buildWeeklyReview(input: ReviewInput): WeeklyReview {
  const now = weekOf(input.week);
  const before = weekOf(addDays(input.week, -7));
  const four: Period = {
    from: addDays(input.week, -7 * WEEKS_BEFORE),
    to: addDays(input.week, -1),
  };
  const periods = [now, before, four] as const;

  const row = (label: string, kind: RowKind, value: (p: Period) => number | null): ReviewRow => {
    const [a, b, c] = periods.map(value);
    // A count is the sum of the four weeks; anything else is already an average.
    return { label, kind, now: a, before: b, average: kind === "count" ? c! / WEEKS_BEFORE : c };
  };
  const leadsIn = (p: Period) => input.leads.filter((l) => isIn(p, l.createdAt));
  const count = (label: string, of: (l: ReviewLead) => boolean) =>
    row(label, "count", (p) => leadsIn(p).filter(of).length);
  /** Patients, not messages: two complaints of one patient are one. */
  const happened = (label: string, kind: ReviewEvent["kind"]) =>
    row(
      label,
      "count",
      (p) =>
        new Set(input.events.filter((e) => e.kind === kind && isIn(p, e.at)).map((e) => e.caseId))
          .size,
    );
  const saved = [1, 2, 3, 4].map((n) => input.earlier.get(addDays(input.week, -7 * n)) ?? null);
  const atTheMoment = (label: string, key: keyof Snapshot, kind: RowKind = "count"): ReviewRow => ({
    label,
    kind,
    now: input.snapshot[key],
    before: saved[0]?.[key] ?? null,
    average: mean(saved.flatMap((s) => s?.[key] ?? [])),
  });

  const total = (of: (l: ReviewLead) => boolean) => input.leads.filter(of).length;
  const countries = [...new Set(input.leads.map((l) => l.country))]
    .map((country) => ({ country, leads: total((l) => l.country === country) }))
    .sort((a, b) => b.leads - a.leads || a.country.localeCompare(b.country));
  const [shown, others] = [countries.slice(0, 6), countries.slice(6).map((c) => c.country)];

  const groups: ReviewGroup[] = [
    {
      title: "New leads",
      rows: [
        count("All new leads", () => true),
        ...LEAD_SOURCES.filter((s) => total((l) => l.source === s)).map((s) =>
          count(`From: ${SOURCE_LABELS[s]}`, (l) => l.source === s),
        ),
        ...shown.map(({ country }) =>
          count(
            country === UNKNOWN_COUNTRY ? "Country not known" : country,
            (l) => l.country === country,
          ),
        ),
        ...(others.length ? [count("Other countries", (l) => others.includes(l.country))] : []),
      ],
    },
    {
      title: "How far they got",
      note: "Of the leads that came in that week, the share that went on from the step before, as it is now. Newer leads had less time.",
      rows: FUNNEL_STEPS.slice(1).map((label, i) =>
        row(label, "percent", (p) => funnelOf(input.leads, p).rates[i + 1]),
      ),
    },
    {
      title: "First reply",
      note: "From the first message until a person answered, nights included. The automatic welcome does not count.",
      rows: [
        row("Half of the leads were answered within", "minutes", (p) =>
          median(leadsIn(p).flatMap((l) => l.replyMinutes ?? [])),
        ),
        count("Not answered by a person yet", (l) => l.replyMinutes === null && !l.isLost),
      ],
    },
    {
      title: "Patients",
      rows: [
        happened("Bookings (confirmed)", "booked"),
        happened("Arrived in India", "arrived"),
        atTheMoment("In India now", "inIndia"),
      ],
    },
    {
      title: "Complaints and reviews",
      rows: [
        happened("Patients with a complaint", "complaint"),
        atTheMoment("Complaints still open", "openComplaints"),
        happened("Patients who gave 1 to 3 of 5", "low_rating"),
        row("Average rating (of 5)", "rating", (p) =>
          mean(input.ratings.filter((r) => isIn(p, r.at)).map((r) => r.rating)),
        ),
        happened("Reviews posted", "posted"),
      ],
    },
    {
      title: "Money that should be here",
      note: "More than 30 days after the invoice.",
      rows: [
        atTheMoment("Overdue commissions", "overdueCommissions"),
        atTheMoment("Overdue invoices of patients", "overdueInvoices"),
        atTheMoment("Together", "overdueInr", "inr"),
      ],
    },
    {
      title: "Serious complications",
      rows: [
        happened("Protocols opened", "protocol"),
        atTheMoment("Protocols open now", "openProtocols"),
      ],
    },
  ];
  return {
    week: input.week,
    groups,
    decisions: suggestDecisions(input, groups),
    snapshot: input.snapshot,
  };
}

const many = (n: number, singular: string, plural = `${singular}s`) =>
  `${n} ${n === 1 ? singular : plural}`;

const FOR_STEP = [
  "",
  "Ask every new lead for the medical reports on the first day, with one clear message.",
  "Send new reports to a hospital on the day they arrive.",
  "Call the hospitals that have not answered, and ask one more hospital for these patients.",
  "Call every patient who has a quotation and has not answered.",
  "Help the patients who said yes with the visa and the tickets first.",
];

/** Three, the most urgent first. Each one says which number is behind it. */
export function suggestDecisions(input: ReviewInput, groups: readonly ReviewGroup[]): Decision[] {
  const { snapshot, leads } = input;
  const rowOf = (label: string) => groups.flatMap((g) => g.rows).find((r) => r.label === label)!;
  const found: Decision[] = [];
  const add = (text: string, because: string) => found.push({ text, because });

  if (snapshot.openProtocols) {
    add(
      "Talk to the hospital about every open complication before anything else.",
      `${many(snapshot.openProtocols, "complication protocol")} open now.`,
    );
  }
  if (snapshot.openComplaints) {
    const row = rowOf("Patients with a complaint");
    add(
      "Call the unhappy patients yourself this week.",
      `${many(snapshot.openComplaints, "complaint")} still open. New last week: ${row.now}, 4-week average ${formatValue("count", row.average)}.`,
    );
  }
  const overdue = snapshot.overdueCommissions + snapshot.overdueInvoices;
  if (overdue) {
    add(
      "Ask for the overdue payments: check the reminders that wait in Finance.",
      `${many(overdue, "payment")} more than 30 days late${snapshot.overdueInr === null ? "" : `, together ${inr(snapshot.overdueInr)}`}.`,
    );
  }
  const reply = rowOf("Half of the leads were answered within");
  const silent = rowOf("Not answered by a person yet").now ?? 0;
  if ((reply.now ?? 0) > 60 || silent) {
    add(
      "Decide who answers new leads in the evening and at the weekend.",
      [
        reply.now === null
          ? null
          : `Half of last week's leads were answered within ${duration(Math.round(reply.now))}.`,
        silent ? `${many(silent, "lead")} of last week still without an answer.` : null,
      ]
        .filter(Boolean)
        .join(" "),
    );
  }
  const all = rowOf("All new leads");
  if ((all.average ?? 0) >= 3 && all.now! <= all.average! * 0.7) {
    add(
      "Check the ads and the posts: fewer people wrote to us.",
      `${many(all.now!, "new lead")} last week, 4-week average ${formatValue("count", all.average)}.`,
    );
  }
  const reached = FUNNEL_STEPS.map((_, step) => leads.filter((l) => l.step >= step).length);
  const { biggestDrop, rates } = dropOf(reached);
  if (biggestDrop !== null) {
    add(
      FOR_STEP[biggestDrop],
      `In five weeks, ${reached[biggestDrop]} of ${reached[biggestDrop - 1]} went on from "${FUNNEL_STEPS[biggestDrop - 1]}" to "${FUNNEL_STEPS[biggestDrop]}" (${rates[biggestDrop]}%).`,
    );
  }
  const sources = LEAD_SOURCES.map((source) => {
    const own = leads.filter((l) => l.source === source);
    const quoted = own.filter((l) => l.step >= 3).length;
    return { source, leads: own.length, quoted, share: own.length ? quoted / own.length : 0 };
  })
    .filter((s) => s.leads >= ENOUGH_LEADS)
    .sort((a, b) => b.share - a.share);
  if (sources.length > 1 && sources[0].share > sources.at(-1)!.share) {
    const [best, worst] = [sources[0], sources.at(-1)!];
    add(
      `Put more work into "${SOURCE_LABELS[best.source]}" than into "${SOURCE_LABELS[worst.source]}".`,
      `In five weeks, ${best.quoted} of ${best.leads} leads from "${SOURCE_LABELS[best.source]}" got a quotation, and ${worst.quoted} of ${worst.leads} from "${SOURCE_LABELS[worst.source]}".`,
    );
  }
  // These always have a number, so that there are three.
  const byCountry = new Map<string, number>();
  for (const lead of leads) {
    if (lead.country !== UNKNOWN_COUNTRY) {
      byCountry.set(lead.country, (byCountry.get(lead.country) ?? 0) + 1);
    }
  }
  const [top] = [...byCountry].sort((a, b) => b[1] - a[1]);
  if (top) {
    add(
      `Make one of this week's posts for ${top[0]}.`,
      `${top[1]} of ${many(leads.length, "lead")} in five weeks came from there.`,
    );
  } else {
    add(
      "Share the WhatsApp link and the second opinion page once more this week.",
      "0 leads with a known country in five weeks.",
    );
  }
  add(
    "Go through the open leads: move each one on, or mark it as lost with the reason.",
    `${many(snapshot.openLeads, "lead")} open now.`,
  );
  add(
    "Ask the patients who are back home for a review.",
    `${many(rowOf("Reviews posted").now ?? 0, "review")} posted last week.`,
  );
  return found.slice(0, 3);
}

export function formatValue(kind: RowKind, value: number | null): string {
  if (value === null) return "–";
  if (kind === "percent") return `${Math.round(value)}%`;
  if (kind === "minutes") return duration(Math.round(value));
  if (kind === "inr") return inr(value);
  return String(Math.round(value * 10) / 10);
}

export const weekLabel = (monday: string) =>
  `${shortDate(monday)} to ${shortDate(addDays(monday, 6))}`;

/* ---------- the email ---------- */

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const SUGGESTIONS_ONLY = "Suggestions only. Nothing changes by itself.";

export function renderWeeklyReview(
  review: WeeklyReview,
  appUrl: string,
): { subject: string; text: string; html: string } {
  const link = `${appUrl}/weekly-review`;
  const period = weekLabel(review.week);
  const values = (r: ReviewRow) =>
    [r.now, r.before, r.average].map((value) => formatValue(r.kind, value));
  const text = [
    `RiayahCare weekly review, ${period}`,
    "Last week / week before / average of the 4 weeks before",
    ...review.groups.flatMap((g) => [
      "",
      g.title.toUpperCase(),
      ...g.rows.map((r) => `- ${r.label}: ${values(r).join(" / ")}`),
      ...(g.note ? [g.note] : []),
    ]),
    "",
    "3 SUGGESTED DECISIONS",
    ...review.decisions.map((d, i) => `${i + 1}. ${d.text} Why: ${d.because}`),
    SUGGESTIONS_ONLY,
    "",
    `Open the review: ${link}`,
  ].join("\n");
  const cell = "padding:7px 8px;border-bottom:1px solid #dbe6e0;font-size:14px;";
  const number = `${cell}text-align:right;white-space:nowrap;`;
  const small = "font-size:13px;color:#4c655f;";
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head><body style="margin:0;padding:16px;background:#ffffff;font-family:Arial,sans-serif;color:#14332e;"><div style="max-width:640px;margin:0 auto;">
<h1 style="font-size:20px;margin:0 0 16px;">Weekly review, ${period}</h1>
${review.groups
  .map(
    (
      g,
    ) => `<h2 style="font-size:16px;margin:20px 0 4px;">${escapeHtml(g.title)}</h2>${g.note ? `<p style="margin:0 0 4px;${small}">${escapeHtml(g.note)}</p>` : ""}
<table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;">
<tr>${["", "Last week", "Before", "4-week avg"].map((h) => `<th style="${number}${small}font-weight:normal;">${h}</th>`).join("")}</tr>
${g.rows
  .map((r) => {
    const [now, before, average] = values(r);
    return `<tr><td style="${cell}">${escapeHtml(r.label)}</td><td style="${number}"><b>${now}</b></td><td style="${number}">${before}</td><td style="${number}">${average}</td></tr>`;
  })
  .join("\n")}
</table>`,
  )
  .join("\n")}
<h2 style="font-size:16px;margin:24px 0 8px;">3 suggested decisions</h2>
<ol style="margin:0;padding-left:20px;font-size:15px;line-height:1.5;">${review.decisions
    .map(
      (d) =>
        `<li style="margin-bottom:10px;"><b>${escapeHtml(d.text)}</b><br><span style="${small}">${escapeHtml(d.because)}</span></li>`,
    )
    .join("")}</ol>
<p style="${small}">${SUGGESTIONS_ONLY}</p>
<p style="margin:24px 0;"><a href="${escapeHtml(link)}" style="display:inline-block;background:#0e5f56;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-size:15px;">Open the review</a></p>
</div></body></html>`;
  return { subject: `RiayahCare weekly review, ${period}`, text, html };
}
