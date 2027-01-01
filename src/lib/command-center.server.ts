/**
 * Loads everything the Command Center and the daily brief show, in one go.
 * `db` reads leads and messages (the signed-in user's client on the page, so
 * row-level security applies; the service role in the cron job); `requestsDb`
 * reads hospital requests and is the service role in both cases, used only
 * after the leads have been read. No financial columns are read here.
 */

import { ARRIVAL_ACTION } from "./arrival";
import { loadArrivalGaps } from "./arrival.server";
import { DISCHARGE_ACTION, DISCHARGE_ITEM_ACTION } from "./discharge";
import { NIGHT_ACTION } from "./night-alert";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AGENT_ACTION } from "@/lib/agent-timeline";
import { CALL_ACTION } from "@/lib/calls";
import { DOCTOR_CALL_ACTION } from "@/lib/doctor-calls";
import { COMPLAINT_ACTION } from "@/lib/complaints";
import { loadComplaints } from "@/lib/complaints.server";
import { REVIEW_ACTION } from "@/lib/reviews";
import { LOW_RATING, MOMENT_LABEL, PULSE_ACTION, type PulseMoment } from "@/lib/pulse";
import { SERVICE_ACTION } from "@/lib/services";
import { TRUST_PACK_ACTION } from "@/lib/trust-pack";
import { tidyPatientName } from "@/lib/email/hospital-email";
import { SOCIAL_PROVIDERS } from "@/lib/social/channels";
import { WITH_PATIENT } from "@/lib/email/patient-email";
import { isMissingSchemaError } from "@/lib/hospital-profile";
import { COACH_ACTION } from "@/lib/reply-coach";
import { leadDisplayId } from "@/lib/phone-country";
import { buildTimelineEvents, type TimelineEvent } from "@/lib/case-workspace";
import {
  indiaDayRange,
  isOpenLead,
  needsActionItems,
  pipelineCounts,
  todayProgress,
  type ActionItem,
  type CcCase,
  type CcMessage,
  type DayCounts,
  type PipelineCount,
  type TodayProgress,
} from "@/lib/command-center";

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export type ActivityEvent = TimelineEvent & { leadId: string | null; name: string | null };

export type LatestDailyBrief = {
  briefDate: string;
  bodyText: string;
  createdAt: string;
  emailedAt: string | null;
  emailError: string | null;
};

export type CommandCenterData = {
  generatedAt: string;
  today: { date: string; counts: DayCounts };
  yesterday: { date: string; counts: DayCounts };
  actions: ActionItem[];
  /** How much of today's work is done, counted in patients. */
  progress: TodayProgress;
  pipeline: PipelineCount[];
  activity: ActivityEvent[];
  latestBrief: LatestDailyBrief | null;
  /** False until migration 0015 (daily_briefs) is applied. */
  briefsReady: boolean;
};

/** Runs `.in()` queries in chunks so long id lists stay within URL limits. */
async function inChunks(ids: string[], run: (chunk: string[]) => Promise<Row[]>): Promise<Row[]> {
  const out: Row[] = [];
  for (let i = 0; i < ids.length; i += 150) out.push(...(await run(ids.slice(i, i + 150))));
  return out;
}

async function countRows(query: PromiseLike<{ count: number | null; error: unknown }>) {
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

export async function loadCommandCenter(
  db: SupabaseClient,
  requestsDb: SupabaseClient,
  now = new Date(),
): Promise<CommandCenterData> {
  const { data: caseRows, error } = await db
    .from("cases")
    .select(
      "id, case_number, status, workflow_stage, lead_source, created_at, coordinator_id, disease, diagnosis, persons!cases_person_id_fkey ( first_name, last_name, whatsapp_number, primary_phone )",
    )
    .eq("is_demo", false)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (error) throw error;

  const cases: CcCase[] = ((caseRows ?? []) as Row[]).map((c) => {
    const person = (Array.isArray(c.persons) ? c.persons[0] : c.persons) as Row | null;
    const first = str(person?.first_name);
    const name = tidyPatientName(
      [first && !/^unknown$/i.test(first) ? first : null, str(person?.last_name)]
        .filter(Boolean)
        .join(" "),
    );
    return {
      caseId: c.id as string,
      leadId: leadDisplayId(str(c.case_number), c.id as string),
      name: name ?? "Unnamed enquiry",
      condition: str(c.diagnosis) ?? str(c.disease),
      workflowStage: c.workflow_stage as string,
      status: c.status as string,
      createdAt: c.created_at as string,
      coordinatorId: str(c.coordinator_id),
      whatsapp: str(person?.whatsapp_number) ?? str(person?.primary_phone),
      source: str(c.lead_source),
    };
  });
  const caseById = new Map(cases.map((c) => [c.caseId, c]));
  const openIds = cases.filter((c) => isOpenLead(c.status, c.workflowStage)).map((c) => c.caseId);

  const todayRange = indiaDayRange(now);
  const [whatsapp, leadMessages, reportRows, requestRows, auditRows, staffRows] = await Promise.all(
    [
      inChunks(openIds, async (ids) => {
        const { data, error: e } = await db
          .from("communications")
          .select("case_id, direction, occurred_at")
          .or(WITH_PATIENT)
          .in("case_id", ids)
          .is("deleted_at", null)
          .order("occurred_at", { ascending: false })
          .limit(5000);
        if (e) throw e;
        return (data ?? []) as Row[];
      }),
      inChunks(openIds, async (ids) => {
        const { data, error: e } = await db
          .from("lead_messages")
          .select("lead_id, direction, received_at")
          .in("lead_id", ids)
          .limit(5000);
        if (e) throw e;
        return (data ?? []) as Row[];
      }),
      inChunks(openIds, async (ids) => {
        const { data, error: e } = await db
          .from("document_extractions")
          .select("case_id, created_at")
          .eq("detected_document_type", "medical_report")
          .eq("status", "completed")
          .in("case_id", ids)
          .limit(5000);
        if (e) throw e;
        return (data ?? []) as Row[];
      }),
      (async () => {
        const { data, error: e } = await requestsDb
          .from("hospital_case_emails")
          .select(
            "id, case_id, hospital_name, to_email, status, sent_at, replied_at, reminder_count",
          )
          .order("sent_at", { ascending: false })
          .limit(2000);
        if (e) throw e;
        // Only requests for leads this reader can see.
        return ((data ?? []) as Row[]).filter((r) => caseById.has(r.case_id as string));
      })(),
      (async () => {
        const { data, error: e } = await db
          .from("ai_intake_audit")
          .select("id, case_id, action, human_change, output, input_source, changed_by, created_at")
          .order("created_at", { ascending: false })
          .limit(60);
        if (e) throw e;
        return ((data ?? []) as Row[]).filter(
          (r) =>
            (!r.case_id || caseById.has(r.case_id as string)) &&
            // Looking at suggestions is on the lead's own timeline, not news for everyone.
            !(r.action === COACH_ACTION && (r.human_change as Row | null)?.event === "shown"),
        );
      })(),
      (async () => {
        const { data, error: e } = await db
          .from("ai_intake_audit")
          .select("case_id")
          .in("action", [
            "stage_change",
            "marked_lost",
            "reopened",
            "coordinator_assigned",
            AGENT_ACTION,
            CALL_ACTION,
            DOCTOR_CALL_ACTION,
            TRUST_PACK_ACTION,
            PULSE_ACTION,
            REVIEW_ACTION,
            COMPLAINT_ACTION,
            SERVICE_ACTION,
            ARRIVAL_ACTION,
            NIGHT_ACTION,
            DISCHARGE_ACTION,
            DISCHARGE_ITEM_ACTION,
          ])
          .not("changed_by", "is", null)
          .gte("created_at", todayRange.start)
          .limit(1000);
        if (e) throw e;
        return ((data ?? []) as Row[]).filter((r) => caseById.has(r.case_id as string));
      })(),
    ],
  );

  const messages: CcMessage[] = [
    ...whatsapp.map((m) => ({
      caseId: m.case_id as string,
      direction: m.direction as string,
      occurredAt: m.occurred_at as string,
    })),
    ...leadMessages.map((m) => ({
      caseId: m.lead_id as string,
      direction: m.direction as string,
      occurredAt: m.received_at as string,
    })),
  ];
  const requests = requestRows.map((r) => ({
    id: r.id as string,
    caseId: r.case_id as string,
    hospitalName: r.hospital_name as string,
    toEmail: r.to_email as string,
    status: r.status as string,
    sentAt: r.sent_at as string,
    repliedAt: str(r.replied_at),
    reminderCount: Number(r.reminder_count ?? 0),
  }));
  // Open alerts of the Reply coach; the table arrives with migration 0021.
  const { data: alertRows, error: alertError } = await db
    .from("urgent_alerts")
    .select("case_id, words, message_at")
    .is("handled_at", null)
    .limit(200);
  if (alertError && !isMissingSchemaError(alertError)) throw alertError;
  // Low ratings; the table arrives with migration 0024.
  const { data: lowRows, error: lowError } = await db
    .from("satisfaction_pulses")
    .select("case_id, moment, rating, rated_at")
    .lte("rating", LOW_RATING)
    .is("handled_at", null)
    .limit(200);
  if (lowError && !isMissingSchemaError(lowError)) throw lowError;
  // Unhappy patients; the table arrives with migration 0026. They cover their low ratings.
  const complaints = await loadComplaints(db, null);
  const unhappy = new Set(complaints.map((c) => c.caseId));
  // Arrivals of today and tomorrow; their table arrives with migration 0027.
  const arrivals = await loadArrivalGaps(db, now);
  const actions = needsActionItems({
    now,
    arrivals,
    complaints,
    lowRatings: ((lowRows ?? []) as Row[])
      .filter((r) => !unhappy.has(r.case_id as string))
      .map((r) => ({
        caseId: r.case_id as string,
        rating: r.rating as number,
        moment: MOMENT_LABEL[r.moment as PulseMoment],
        ratedAt: r.rated_at as string,
      })),
    alerts: ((alertRows ?? []) as Row[]).map((a) => ({
      caseId: a.case_id as string,
      words: a.words as string[],
      messageAt: a.message_at as string,
    })),
    cases,
    messages,
    requests,
    reports: reportRows.map((r) => ({
      caseId: r.case_id as string,
      createdAt: r.created_at as string,
    })),
  });

  // What staff did today. Automatic replies are only in lead_messages, so they do not count.
  const isToday = (iso: string) => new Date(iso).getTime() >= new Date(todayRange.start).getTime();
  const handledToday = [
    ...whatsapp.filter((m) => m.direction === "outgoing" && isToday(m.occurred_at as string)),
    ...requestRows.filter((r) => r.status !== "failed" && isToday(r.sent_at as string)),
    ...staffRows,
  ].map((r) => r.case_id as string);

  // Day counts (India calendar days).
  const dayCounts = async (range: { start: string; end: string }): Promise<DayCounts> => {
    const inRange = (iso: string) => iso >= range.start && iso < range.end;
    const [incoming, voice, reports, replies] = await Promise.all([
      countRows(
        db
          .from("communications")
          .select("id", { count: "exact", head: true })
          .or(
            `channel.eq.whatsapp,and(channel.eq.note,provider.in.(${SOCIAL_PROVIDERS.join(",")}))`,
          )
          .eq("direction", "incoming")
          .gte("occurred_at", range.start)
          .lt("occurred_at", range.end),
      ),
      countRows(
        db
          .from("communications")
          .select("id", { count: "exact", head: true })
          .eq("direction", "incoming")
          .like("body", "Voice note transcript:%")
          .gte("occurred_at", range.start)
          .lt("occurred_at", range.end),
      ),
      countRows(
        db
          .from("document_extractions")
          .select("id", { count: "exact", head: true })
          .eq("detected_document_type", "medical_report")
          .gte("created_at", range.start)
          .lt("created_at", range.end),
      ),
      countRows(
        db
          .from("communications")
          .select("id", { count: "exact", head: true })
          .eq("provider", "resend_inbound")
          .gte("occurred_at", range.start)
          .lt("occurred_at", range.end),
      ),
    ]);
    return {
      newLeads: cases.filter((c) => inRange(new Date(c.createdAt).toISOString())).length,
      incomingMessages: Math.max(0, incoming - voice),
      voiceNotes: voice,
      reportsRead: reports,
      hospitalEmailsSent: requests.filter(
        (r) => r.status !== "failed" && inRange(new Date(r.sentAt).toISOString()),
      ).length,
      hospitalReplies: replies,
    };
  };
  const yesterdayRange = indiaDayRange(now, 1);
  const [todayCounts, yesterdayCounts] = await Promise.all([
    dayCounts(todayRange),
    dayCounts(yesterdayRange),
  ]);

  // Live activity: the same events as each lead's workspace timeline.
  const staffIds = [
    ...new Set(auditRows.map((r) => str(r.changed_by)).filter(Boolean)),
  ] as string[];
  const staffNames = new Map<string, string>();
  if (staffIds.length) {
    const { data: staff } = await db.from("users").select("id, full_name").in("id", staffIds);
    for (const s of (staff ?? []) as Row[])
      staffNames.set(s.id as string, (s.full_name as string) ?? "");
  }
  const activity = buildTimelineEvents({
    audit: auditRows.map((r) => ({
      id: r.id as string,
      action: r.action as string,
      human_change: r.human_change,
      output: r.output,
      input_source: str(r.input_source),
      changed_by: str(r.changed_by),
      created_at: r.created_at as string,
      case_id: str(r.case_id),
    })),
    requests: requests.slice(0, 40),
    staffNames,
  })
    .slice(0, 20)
    .map((e) => {
      const c = e.caseId ? caseById.get(e.caseId) : undefined;
      return { ...e, leadId: c?.leadId ?? null, name: c?.name ?? null };
    });

  // Latest daily brief (the table arrives with migration 0015).
  let latestBrief: LatestDailyBrief | null = null;
  let briefsReady = true;
  const { data: briefRow, error: briefError } = await db
    .from("daily_briefs")
    .select("brief_date, body_text, created_at, emailed_at, email_error")
    .order("brief_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (briefError) {
    if (!isMissingSchemaError(briefError)) throw briefError;
    briefsReady = false;
  } else if (briefRow) {
    const b = briefRow as Row;
    latestBrief = {
      briefDate: b.brief_date as string,
      bodyText: b.body_text as string,
      createdAt: b.created_at as string,
      emailedAt: str(b.emailed_at),
      emailError: str(b.email_error),
    };
  }

  return {
    generatedAt: now.toISOString(),
    today: { date: todayRange.date, counts: todayCounts },
    yesterday: { date: yesterdayRange.date, counts: yesterdayCounts },
    actions,
    progress: todayProgress(actions, handledToday),
    pipeline: pipelineCounts(cases),
    activity,
    latestBrief,
    briefsReady,
  };
}
