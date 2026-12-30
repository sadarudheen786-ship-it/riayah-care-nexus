/** Reads the funnel's numbers, and sends them by email every Monday. Admins only. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./all-rows";
import {
  buildFunnel,
  countryName,
  readCurrency,
  renderWeeklyFunnel,
  stepReached,
  type AdCurrency,
  type AdInfo,
  type FunnelLead,
  type Spend,
} from "./funnel";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate, indiaDayStart, isMondayFrom, weekStart } from "./india-week";
import { leadOrigin } from "./lead-origin";
import { stageIndex } from "./lead-stages";
import { countryFromPhone } from "./phone-country";

type Row = Record<string, unknown>;
type Page = (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

/** The same for a table or column that a later migration adds: empty until then. */
async function optional(page: Page): Promise<Row[]> {
  try {
    return await allRows(page);
  } catch (error) {
    if (isMissingSchemaError(error)) return [];
    throw error;
  }
}

/** Every lead that came in between two days in India, both included. */
export async function loadFunnelLeads(
  db: SupabaseClient,
  period: { from: string; to: string },
): Promise<Array<FunnelLead & { caseId: string; stage: string }>> {
  const start = indiaDayStart(period.from);
  const end = indiaDayStart(addDays(period.to, 1));
  /** Rows of another table, of the leads of this period. */
  const ofLeads = (table: string, columns: string) =>
    db
      .from(table)
      .select(`${columns}, cases!inner ( id )`)
      .gte("cases.created_at", start)
      .lt("cases.created_at", end);
  const [cases, sources, asked, quoted, yes, lost, set, trust, asks, posts] = await Promise.all([
    allRows((from, to) =>
      db
        .from("cases")
        .select(
          "id, created_at, workflow_stage, status, lead_source, coordinator_id, persons!cases_person_id_fkey ( country_of_residence, whatsapp_number, primary_phone )",
        )
        .eq("is_demo", false)
        .is("deleted_at", null)
        .gte("created_at", start)
        .lt("created_at", end)
        .order("id")
        .range(from, to),
    ),
    allRows((from, to) =>
      ofLeads("lead_attribution", "*").eq("is_first_touch", true).order("id").range(from, to),
    ),
    allRows((from, to) =>
      ofLeads("hospital_case_emails", "case_id")
        .neq("status", "failed")
        .order("id")
        .range(from, to),
    ),
    optional((from, to) =>
      ofLeads("patient_quotation_sends", "case_id").order("id").range(from, to),
    ),
    optional((from, to) =>
      ofLeads("communications", "case_id").is("is_confirmation", true).order("id").range(from, to),
    ),
    allRows((from, to) =>
      ofLeads("ai_intake_audit", "case_id, human_change, created_at")
        .eq("action", "marked_lost")
        .order("created_at")
        .range(from, to),
    ),
    optional((from, to) =>
      db
        .from("cases")
        .select("id, source_set")
        .not("source_set", "is", null)
        .gte("created_at", start)
        .lt("created_at", end)
        .order("id")
        .range(from, to),
    ),
    optional((from, to) =>
      ofLeads("trust_packs", "case_id").eq("status", "sent").order("id").range(from, to),
    ),
    optional((from, to) =>
      ofLeads("review_requests", "case_id").eq("status", "sent").order("id").range(from, to),
    ),
    optional((from, to) =>
      ofLeads("case_reviews", "case_id")
        .not("posted_at", "is", null)
        .order("case_id")
        .range(from, to),
    ),
  ]);
  const firstTouch = new Map(sources.map((s) => [s.case_id, s]));
  const has = (found: Row[]) => new Set(found.map((r) => r.case_id));
  const [atHospital, withQuotation, withYes] = [has(asked), has(quoted), has(yes)];
  const [withTrustPack, wasAsked, hasPosted] = [has(trust), has(asks), has(posts)];
  // The newest comes last, so it stays.
  const reasons = new Map(lost.map((l) => [l.case_id, text((l.human_change as Row)?.reason)]));
  const bySet = new Map(set.map((s) => [s.id, s.source_set]));
  return cases.map((c) => {
    const person = one(c.persons);
    const origin = leadOrigin(
      { sourceSet: bySet.get(c.id), leadSource: c.lead_source },
      firstTouch.get(c.id),
    );
    const isLost = c.status === "lost" || c.status === "cancelled";
    return {
      caseId: c.id as string,
      stage: c.workflow_stage as string,
      createdAt: c.created_at as string,
      step: stepReached(c.workflow_stage as string, {
        isAtHospital: atHospital.has(c.id),
        hasQuotation: withQuotation.has(c.id),
        hasYes: withYes.has(c.id),
      }),
      hasTrustPack: withTrustPack.has(c.id),
      isBackHome: stageIndex(c.workflow_stage as string) >= stageIndex("follow_up"),
      wasAskedForReview: wasAsked.has(c.id),
      hasPostedReview: hasPosted.has(c.id),
      source: origin.source,
      adId: origin.adId,
      adName: origin.adName,
      campaign: origin.campaign,
      country: countryName(
        text(person?.country_of_residence) ??
          countryFromPhone(text(person?.whatsapp_number) ?? text(person?.primary_phone)),
      ),
      coordinatorId: text(c.coordinator_id),
      isLost,
      lostReason: isLost ? (reasons.get(c.id) ?? null) : null,
    };
  });
}

export type AdMoney = { isReady: boolean; ads: AdInfo[]; spend: Spend[]; currency: AdCurrency };

/** The ads' names and what was spent; empty before migration 0022. */
export async function loadAdMoney(
  db: SupabaseClient,
  period: { from: string; to: string },
): Promise<AdMoney> {
  try {
    const [ads, spend, setting] = await Promise.all([
      allRows((from, to) =>
        db.from("ads").select("ad_id, name, campaign").order("ad_id").range(from, to),
      ),
      allRows((from, to) =>
        db
          .from("ad_spend")
          .select("spent_on, target, target_key, amount")
          .gte("spent_on", period.from)
          .lte("spent_on", period.to)
          .order("id")
          .range(from, to),
      ),
      allRows((from, to) =>
        db.from("app_settings").select("value").eq("key", "ads").range(from, to),
      ),
    ]);
    return {
      isReady: true,
      ads: ads.map((a) => ({
        adId: a.ad_id as string,
        name: text(a.name),
        campaign: text(a.campaign),
      })),
      spend: spend.map((s) => ({
        date: s.spent_on as string,
        target: s.target as Spend["target"],
        key: s.target_key as string,
        amount: Number(s.amount),
      })),
      currency: readCurrency((setting[0]?.value as Row | undefined)?.currency),
    };
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
    return { isReady: false, ads: [], spend: [], currency: "INR" };
  }
}

/* ---------- the Monday email ---------- */

/** With the insights: Monday 07:00 India time. */
export const WEEKLY_HOUR = 7;
const MAX_TRIES = 3;

export async function sendWeeklyFunnel(admin: SupabaseClient, now = new Date()): Promise<string> {
  const { emailSendingConfigured, sendEmail } = await import("./email/resend.server");
  const { appUrl, dailyBriefRecipients } = await import("./daily-brief.server");
  const recipients = dailyBriefRecipients();
  if (!emailSendingConfigured() || !recipients.length) throw new Error("Email is not set up.");
  const monday = weekStart(indiaDate(now));
  const week = { from: addDays(monday, -7), to: addDays(monday, -1) };
  const before = { from: addDays(monday, -14), to: addDays(monday, -8) };
  const month = { from: addDays(week.to, -29), to: week.to };
  const [leads, ads] = await Promise.all([
    loadFunnelLeads(admin, month),
    loadAdMoney(admin, month),
  ]);
  const funnel = (filter: { from: string; to: string }) =>
    buildFunnel({ leads, spend: ads.spend, ads: ads.ads, filter });
  const email = renderWeeklyFunnel({
    week,
    thisWeek: funnel(week),
    before: funnel(before),
    month: funnel(month),
    currency: ads.currency,
    appUrl: appUrl(),
  });
  const sent = await sendEmail({ to: recipients, ...email });
  if (!sent.ok) throw new Error(sent.message);
  return `Sent to ${recipients.join(", ")}.`;
}

/** The cron step: once a week, tried again when the email could not go out. */
export async function runWeeklyFunnelJob(
  admin: SupabaseClient,
  now = new Date(),
): Promise<"skipped" | "sent" | "failed"> {
  if (!isMondayFrom(now, WEEKLY_HOUR)) return "skipped";
  const week = indiaDate(now);
  const table = () => admin.from("weekly_reports");
  const { data, error } = await table().select("status, attempts").eq("week_start", week);
  if (error) {
    if (isMissingSchemaError(error)) return "skipped";
    throw error;
  }
  const row = ((data ?? []) as Row[])[0];
  if (row && (row.status !== "failed" || Number(row.attempts) >= MAX_TRIES)) return "skipped";
  // Claimed first, so that two runs never send it twice.
  const claim = { status: "sending", updated_at: now.toISOString() };
  const { data: claimed, error: claimError } = row
    ? await table()
        .update({ ...claim, attempts: Number(row.attempts) + 1 })
        .eq("week_start", week)
        .eq("status", "failed")
        .select("week_start")
    : await table()
        .upsert(
          { week_start: week, ...claim },
          { onConflict: "week_start", ignoreDuplicates: true },
        )
        .select("week_start");
  if (claimError) throw claimError;
  if (!claimed?.length) return "skipped";
  let status: "sent" | "failed" = "sent";
  let note: string | null = null;
  try {
    await sendWeeklyFunnel(admin, now);
  } catch (e) {
    status = "failed";
    note = e instanceof Error ? e.message.slice(0, 300) : "It did not work.";
  }
  await table().update({ status, note }).eq("week_start", week);
  return status;
}
