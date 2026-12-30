/** Reads the numbers of the weekly review, sends it and keeps it. Admins only. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./all-rows";
import { isOpenLead } from "./command-center";
import { WITH_PATIENT } from "./email/patient-email";
import { loadOverdueMoney } from "./finance.server";
import { loadFunnelLeads } from "./funnel.server";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate, indiaDayStart, weekStart } from "./india-week";
import { isInIndia } from "./night-alert";
import { onceAWeek } from "./once-a-week.server";
import { LOW_RATING } from "./pulse";
import {
  REVIEW_HOUR,
  WEEKS_BEFORE,
  buildWeeklyReview,
  renderWeeklyReview,
  type ReviewEvent,
  type Snapshot,
  type WeeklyReview,
} from "./weekly-review";

type Row = Record<string, unknown>;

/** Empty while the migration of that table is not applied. */
async function optional(page: Parameters<typeof allRows>[0]): Promise<Row[]> {
  try {
    return await allRows(page);
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
}

/** The review of the week that ended before `now`. */
export async function composeWeeklyReview(
  admin: SupabaseClient,
  now = new Date(),
): Promise<WeeklyReview> {
  const week = addDays(weekStart(indiaDate(now)), -7);
  const from = addDays(week, -7 * WEEKS_BEFORE);
  const start = indiaDayStart(from);
  const end = indiaDayStart(addDays(week, 7));
  /** What happened to real leads in the five weeks. */
  const inWeeks = (table: string, columns: string, at: string, key = "id") =>
    optional((a, b) =>
      admin
        .from(table)
        .select(`${columns}, ${at}, cases!inner ( is_demo )`)
        .eq("cases.is_demo", false)
        .gte(at, start)
        .lt(at, end)
        .order(key)
        .range(a, b),
    );
  const [leads, answers, moves, complaints, ratings, posts, protocols, open, unsolved, running] =
    await Promise.all([
      loadFunnelLeads(admin, { from, to: addDays(week, 6) }),
      allRows((a, b) =>
        admin
          .from("communications")
          .select("case_id, occurred_at, cases!inner ( created_at )")
          .or(WITH_PATIENT)
          .eq("direction", "outgoing")
          .is("deleted_at", null)
          .gte("cases.created_at", start)
          .lt("cases.created_at", end)
          .order("occurred_at")
          .order("id")
          .range(a, b),
      ),
      optional((a, b) =>
        admin
          .from("ai_intake_audit")
          .select("case_id, human_change, created_at, cases!inner ( is_demo )")
          .eq("action", "stage_change")
          .eq("cases.is_demo", false)
          .gte("created_at", start)
          .lt("created_at", end)
          .order("id")
          .range(a, b),
      ),
      inWeeks("complaint_alerts", "case_id", "message_at"),
      inWeeks("satisfaction_pulses", "case_id, rating", "rated_at"),
      inWeeks("case_reviews", "case_id", "posted_at", "case_id"),
      inWeeks("complication_protocols", "case_id", "started_at"),
      allRows((a, b) =>
        admin
          .from("cases")
          .select("id, status, workflow_stage")
          .eq("is_demo", false)
          .is("deleted_at", null)
          .not("status", "in", "(lost,cancelled,completed)")
          .order("id")
          .range(a, b),
      ),
      optional((a, b) =>
        admin
          .from("complaint_alerts")
          .select("case_id")
          .is("handled_at", null)
          .order("id")
          .range(a, b),
      ),
      optional((a, b) =>
        admin
          .from("complication_protocols")
          .select("id")
          .is("closed_at", null)
          .order("id")
          .range(a, b),
      ),
    ]);
  const [overdue, saved] = await Promise.all([
    loadOverdueMoney(admin, now),
    optional((a, b) =>
      admin
        .from("weekly_reviews")
        .select("week_start, report")
        .gte("week_start", addDays(from, 7))
        .order("week_start")
        .range(a, b),
    ),
  ]);

  const firstAnswer = new Map<string, string>();
  for (const a of answers) {
    const id = a.case_id as string;
    if (!firstAnswer.has(id)) firstAnswer.set(id, a.occurred_at as string);
  }
  const events = (rows: Row[], kind: ReviewEvent["kind"], at: string) =>
    rows.map((r): ReviewEvent => ({ kind, caseId: r.case_id as string, at: r[at] as string }));
  const movedTo = (stage: string) =>
    moves.filter((m) => {
      const change = m.human_change as Row | null;
      return change?.to === stage && change.moved_back !== true;
    });
  const openCases = open.filter((c) => isOpenLead(c.status as string, c.workflow_stage as string));
  const snapshot: Snapshot = {
    inIndia: openCases.filter((c) => isInIndia(c.workflow_stage as string)).length,
    openLeads: openCases.length,
    openComplaints: new Set(unsolved.map((c) => c.case_id)).size,
    openProtocols: running.length,
    overdueCommissions: overdue?.commissions.length ?? 0,
    overdueInvoices: overdue?.invoices.length ?? 0,
    overdueInr: overdue?.inr ?? null,
  };
  return buildWeeklyReview({
    week,
    leads: leads.map((lead) => {
      const answered = firstAnswer.get(lead.caseId);
      return {
        ...lead,
        replyMinutes: answered
          ? Math.max(0, (Date.parse(answered) - Date.parse(lead.createdAt)) / 60_000)
          : null,
      };
    }),
    events: [
      ...events(movedTo("confirmed"), "booked", "created_at"),
      ...events(movedTo("arrival"), "arrived", "created_at"),
      ...events(complaints, "complaint", "message_at"),
      ...events(
        ratings.filter((r) => Number(r.rating) <= LOW_RATING),
        "low_rating",
        "rated_at",
      ),
      ...events(posts, "posted", "posted_at"),
      ...events(protocols, "protocol", "started_at"),
    ],
    ratings: ratings.map((r) => ({ at: r.rated_at as string, rating: Number(r.rating) })),
    snapshot,
    // A review is saved under the Monday it was sent, one week after its own week began.
    earlier: new Map(
      saved.flatMap((s) => {
        const report = s.report as WeeklyReview | null;
        return report ? [[report.week, report.snapshot] as const] : [];
      }),
    ),
  });
}

/** Saves it first, so that it is on the page even when the email cannot go out. */
export async function sendWeeklyReview(admin: SupabaseClient, now = new Date()): Promise<string> {
  const review = await composeWeeklyReview(admin, now);
  const { error } = await admin
    .from("weekly_reviews")
    .update({ report: review })
    .eq("week_start", weekStart(indiaDate(now)));
  if (error) throw error;
  const { emailSendingConfigured, sendEmail } = await import("./email/resend.server");
  const { appUrl, dailyBriefRecipients } = await import("./daily-brief.server");
  const to = dailyBriefRecipients();
  if (!emailSendingConfigured() || !to.length) throw new Error("Email is not set up.");
  const sent = await sendEmail({ to, ...renderWeeklyReview(review, appUrl()) });
  if (!sent.ok) throw new Error(sent.message);
  return `Sent to ${to.join(", ")}.`;
}

/** The cron step: every Monday from 08:00 India time, once. */
export const runWeeklyReviewJob = (admin: SupabaseClient, now = new Date()) =>
  onceAWeek(admin, { table: "weekly_reviews", hour: REVIEW_HOUR, now }, () =>
    sendWeeklyReview(admin, now),
  );

export type SavedReview = { sentOn: string; note: string | null; report: WeeklyReview };

/** The newest first. Null before migration 0030. */
export async function loadWeeklyReviews(admin: SupabaseClient): Promise<SavedReview[] | null> {
  const { data, error } = await admin
    .from("weekly_reviews")
    .select("week_start, note, report")
    .not("report", "is", null)
    .order("week_start", { ascending: false })
    .limit(52);
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  return ((data ?? []) as Row[]).map((r) => ({
    sentOn: r.week_start as string,
    note: (r.note as string | null) ?? null,
    report: r.report as WeeklyReview,
  }));
}
