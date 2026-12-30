/**
 * The daily handover on the server: builds one for each coordinator from the timeline and
 * the Command Center after 19:00 India time, and emails it once. No AI. Never logs names.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadComing } from "./arrival.server";
import { slotLabel } from "./calls";
import { journeyStep } from "./case-journey";
import { buildTimelineEvents } from "./case-workspace";
import { loadCommandCenter } from "./command-center.server";
import { indiaDayRange, isAfterIndiaHour, isOpenLead } from "./command-center";
import { tidyPatientName } from "./email/hospital-email";
import { WITH_PATIENT } from "./email/patient-email";
import {
  HANDOVER_HOUR,
  eventLines,
  messageLine,
  renderHandover,
  sortPatients,
  type HandoverBody,
  type HandoverPatient,
} from "./handover";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate, indiaDayStart } from "./india-week";
import { stageLabel } from "./lead-stages";
import { leadDisplayId } from "./phone-country";
import { COACH_ACTION } from "./reply-coach";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;
const HOUR_MS = 3_600_000;
const MAX_TRIES = 3;
/** Patients without a coordinator, and the email with everyone's. */
const NOBODY = "nobody";
const EVERYONE = "admin";

type Query = PromiseLike<{ data: unknown; error: unknown }>;
async function rows(query: Query): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}
/** The same, for a table that a later migration adds. */
async function optional(query: Query): Promise<Row[]> {
  const { data, error } = await query;
  if (error && !isMissingSchemaError(error)) throw error;
  return error ? [] : ((data ?? []) as Row[]);
}

/** What waits for a person, by table: the status of something open, and its words. */
const DRAFTS: [table: string, status: string, label: string][] = [
  ["agent_drafts", "waiting", "A follow-up draft waits for approval"],
  ["call_offers", "draft", "A message with call times waits for approval"],
  ["doctor_calls", "draft", "A doctor call request waits for approval"],
  ["trust_packs", "draft", "A trust pack waits for approval"],
  ["satisfaction_pulses", "draft", "A question for a rating waits for approval"],
  ["review_requests", "draft", "A review request waits for approval"],
  ["discharge_translations", "draft", "The discharge summary in Arabic waits for a check"],
  ["retention_messages", "draft", "A reminder or an offer for the family waits for approval"],
  ["health_followups", "suggested", "A follow-up from a hospital paper waits to be confirmed"],
];

type Section = { staffId: string | null; patients: HandoverPatient[] };

/** The active patients of each coordinator, with what happened, waits and is urgent. */
export async function composeHandover(admin: SupabaseClient, now: Date): Promise<Section[]> {
  const today = indiaDate(now);
  const tomorrow = addDays(today, 1);
  const since = new Date(Date.parse(indiaDayStart(today)) - (24 - HANDOVER_HOUR) * HOUR_MS);
  const sinceIso = since.toISOString();
  const range = [indiaDayStart(tomorrow), indiaDayStart(addDays(tomorrow, 1))] as const;
  const callsOf = (table: string, status: string) =>
    optional(
      admin
        .from(table)
        .select("case_id, starts_at")
        .eq("status", status)
        .gte("starts_at", range[0])
        .lt("starts_at", range[1])
        .limit(200),
    );

  const [center, cases, audit, chat, automatic, requests] = await Promise.all([
    loadCommandCenter(admin, admin, now),
    rows(
      admin
        .from("cases")
        .select(
          "id, case_number, status, workflow_stage, coordinator_id, persons!cases_person_id_fkey ( first_name, last_name )",
        )
        .eq("is_demo", false)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(1000),
    ),
    rows(
      admin
        .from("ai_intake_audit")
        .select("id, case_id, action, human_change, output, input_source, changed_by, created_at")
        .gte("created_at", sinceIso)
        .not("case_id", "is", null)
        .order("created_at", { ascending: false })
        .limit(1000),
    ),
    rows(
      admin
        .from("communications")
        .select("case_id, direction")
        .or(WITH_PATIENT)
        .is("deleted_at", null)
        .gte("occurred_at", sinceIso)
        .limit(1000),
    ),
    rows(
      admin
        .from("lead_messages")
        .select("lead_id, direction")
        .eq("direction", "inbound")
        .gte("received_at", sinceIso)
        .limit(1000),
    ),
    rows(
      admin
        .from("hospital_case_emails")
        .select("id, case_id, hospital_name, to_email, status, sent_at, replied_at")
        .or(`sent_at.gte.${sinceIso},replied_at.gte.${sinceIso}`)
        .limit(500),
    ),
  ]);
  const [drafts, calls, doctorCalls, dates, visits, coming] = await Promise.all([
    Promise.all(
      DRAFTS.map(async ([table, status, label]) =>
        (await optional(admin.from(table).select("case_id").eq("status", status).limit(500))).map(
          (r) => ({ caseId: r.case_id as string, label }),
        ),
      ),
    ).then((lists) => lists.flat()),
    callsOf("calls", "booked"),
    callsOf("doctor_calls", "confirmed"),
    optional(admin.from("discharge_checks").select("case_id, item").eq("on_date", tomorrow)),
    optional(admin.from("arrival_plans").select("case_id").eq("visit_on", tomorrow)),
    loadComing(admin, now),
  ]);

  const events = buildTimelineEvents({
    // Reading a suggestion is no news.
    audit: audit
      .filter(
        (r) => !(r.action === COACH_ACTION && (r.human_change as Row | null)?.event === "shown"),
      )
      .map((r) => ({
        id: r.id as string,
        action: r.action as string,
        human_change: r.human_change,
        output: r.output,
        input_source: text(r.input_source),
        changed_by: text(r.changed_by),
        created_at: r.created_at as string,
        case_id: r.case_id as string,
      })),
    requests: requests.map((r) => ({
      id: r.id as string,
      caseId: r.case_id as string,
      hospitalName: r.hospital_name as string,
      toEmail: r.to_email as string,
      status: r.status as string,
      sentAt: r.sent_at as string,
      repliedAt: text(r.replied_at),
    })),
  }).filter((e) => Date.parse(e.at) >= since.getTime());

  const clock = (iso: unknown) => slotLabel(iso as string, "Asia/Kolkata").en;
  const sections = new Map<string, Section>();
  for (const row of cases) {
    const stage = row.workflow_stage as string;
    if (!isOpenLead(row.status as string, stage)) continue;
    const id = row.id as string;
    const mine = <T extends Row>(list: T[]) => list.filter((r) => r.case_id === id);
    const actions = center.actions.filter((a) => a.caseId === id);
    const flight = coming.find((c) => c.caseId === id && c.flightOn === tomorrow);
    const incoming =
      mine(chat).filter((m) => m.direction === "incoming").length +
      automatic.filter((m) => m.lead_id === id).length;
    const messages = messageLine(
      incoming,
      mine(chat).filter((m) => m.direction === "outgoing").length,
    );
    const missing = flight?.checks.filter((c) => !c.isDone).map((c) => c.missing) ?? [];
    const person = one(row.persons);
    const first = text(person?.first_name);
    const patient: HandoverPatient = {
      caseId: id,
      leadId: leadDisplayId(text(row.case_number), id),
      name:
        tidyPatientName(
          [first && !/^unknown$/i.test(first) ? first : null, text(person?.last_name)]
            .filter(Boolean)
            .join(" "),
        ) ?? "Unnamed enquiry",
      stage: stageLabel(stage),
      happened: [
        ...(messages ? [messages] : []),
        ...eventLines(events.filter((e) => e.caseId === id).reverse()),
      ],
      pending: [
        // The arrival of tomorrow is under "urgent".
        ...actions
          .filter((a) => a.severity > 0 && a.reason !== "arrival_missing")
          .map((a) => a.text),
        ...new Set(drafts.filter((d) => d.caseId === id).map((d) => d.label)),
      ],
      tomorrow: [
        ...actions.filter((a) => a.severity === 0).map((a) => a.text),
        ...(flight
          ? [
              `Arrives tomorrow${flight.plan.flightNumber ? ` with ${flight.plan.flightNumber}` : ""}. ${
                missing.length ? `Missing: ${missing.join(", ")}` : "Everything is ready"
              }`,
            ]
          : []),
        ...mine(visits).map(() => "First hospital visit"),
        ...mine(calls).map((c) => `Call with the patient: ${clock(c.starts_at)} India time`),
        ...mine(doctorCalls).map((c) => `Doctor video call: ${clock(c.starts_at)} India time`),
        ...mine(dates).map((d) =>
          d.item === "fit_to_fly" ? "Flies home" : "Follow-up visit at the hospital",
        ),
      ],
      next: journeyStep(stage).todo,
    };
    const key = text(row.coordinator_id) ?? NOBODY;
    const section = sections.get(key) ?? { staffId: text(row.coordinator_id), patients: [] };
    section.patients.push(patient);
    sections.set(key, section);
  }
  return [...sections.values()].map((s) => ({ ...s, patients: sortPatients(s.patients) }));
}

const NO_COORDINATOR = "No coordinator yet";

/**
 * Builds the handover of today once after 19:00 India time. One that an admin made earlier
 * the same day is made again. Returns whether this run built it.
 */
async function build(admin: SupabaseClient, now: Date, isForced: boolean): Promise<boolean> {
  const forDate = indiaDate(now);
  const due = new Date(Date.parse(indiaDayStart(forDate)) + HANDOVER_HOUR * HOUR_MS).toISOString();
  const [known] = await rows(
    admin
      .from("handovers")
      .select("id, created_at")
      .eq("for_date", forDate)
      .eq("staff_key", EVERYONE),
  );
  if (known && !isForced && Date.parse(known.created_at as string) >= Date.parse(due)) return false;
  const sections = await composeHandover(admin, now);
  const ids = sections.flatMap((s) => s.staffId ?? []);
  const staff = ids.length
    ? await rows(admin.from("users").select("id, full_name").in("id", ids))
    : [];
  const at = new Date().toISOString();
  // Only one of two runs at the same time goes on from here.
  if (known) {
    const claimed = await rows(
      admin
        .from("handovers")
        .update({ created_at: at, email_status: "waiting", email_attempts: 0, emailed_at: null })
        .eq("id", known.id)
        .eq("created_at", known.created_at)
        .select("id"),
    );
    if (!claimed.length) return false;
  } else {
    const { error } = await admin
      .from("handovers")
      .insert({ for_date: forDate, staff_key: EVERYONE, body: { patients: [] }, created_at: at });
    if ((error as { code?: string } | null)?.code === "23505") return false;
    if (error) throw error;
  }
  if (sections.length) {
    await rows(
      admin
        .from("handovers")
        .upsert(
          sections.map((s) => ({
            for_date: forDate,
            staff_key: s.staffId ?? NOBODY,
            staff_id: s.staffId,
            staff_name: s.staffId
              ? (text(staff.find((u) => u.id === s.staffId)?.full_name) ?? "Staff")
              : NO_COORDINATOR,
            body: { patients: s.patients } satisfies HandoverBody,
            // Patients of nobody are in the admin's email.
            email_status: s.staffId ? "waiting" : "skipped",
            email_attempts: 0,
            emailed_at: null,
            created_at: at,
          })),
          { onConflict: "for_date,staff_key" },
        )
        .select("id"),
    );
  }
  // Somebody who had patients in an earlier one of today, and has none now.
  await rows(
    admin.from("handovers").delete().eq("for_date", forDate).lt("created_at", at).select("id"),
  );
  return true;
}

/** Emails what waits: each staff member's own, and everyone's to the admin. */
async function emailHandovers(admin: SupabaseClient, now: Date): Promise<number> {
  const { emailSendingConfigured, sendEmail } = await import("./email/resend.server");
  const { appUrl, dailyBriefRecipients } = await import("./daily-brief.server");
  if (!emailSendingConfigured()) return 0;
  const forDate = indiaDate(now);
  const all = await rows(
    admin
      .from("handovers")
      .select("id, staff_key, staff_id, staff_name, body, email_status, email_attempts")
      .eq("for_date", forDate)
      .order("staff_name"),
  );
  const waiting = all.filter((h) => h.email_status === "waiting");
  if (!waiting.length) return 0;
  const staffIds = waiting.flatMap((h) => text(h.staff_id) ?? []);
  const staff = staffIds.length
    ? await rows(admin.from("users").select("id, email, is_active, deleted_at").in("id", staffIds))
    : [];
  const admins = dailyBriefRecipients();
  const section = (h: Row) => ({
    staffName: text(h.staff_name) ?? "Staff",
    patients: (h.body as HandoverBody).patients,
  });
  let sent = 0;
  for (const h of waiting) {
    const isEveryone = h.staff_key === EVERYONE;
    const person = staff.find((u) => u.id === h.staff_id);
    const own = person?.is_active !== false && !person?.deleted_at ? text(person?.email) : null;
    // An admin has their own patients in the email with everyone's.
    const isAdminToo = own && admins.some((a) => a.toLowerCase() === own.toLowerCase());
    const to = isEveryone ? admins : own && !isAdminToo ? [own] : [];
    const attempts = Number(h.email_attempts) + 1;
    // Marked first, so that two runs at the same time never send it twice.
    const claimed = await rows(
      admin
        .from("handovers")
        .update({
          email_status: to.length ? "sent" : "skipped",
          email_attempts: attempts,
          emailed_at: to.length ? new Date().toISOString() : null,
        })
        .eq("id", h.id)
        .eq("email_status", "waiting")
        .select("id"),
    );
    if (!claimed.length || !to.length) continue;
    const sections = isEveryone
      ? all.filter((r) => r.staff_key !== EVERYONE).map(section)
      : [section(h)];
    const result = await sendEmail({
      to,
      ...renderHandover({ forDate, sections, appUrl: appUrl() }),
    });
    if (result.ok) sent += 1;
    else {
      console.error("[handover] an email was not sent.");
      await rows(
        admin
          .from("handovers")
          .update({
            email_status: attempts < MAX_TRIES ? "waiting" : "failed",
            emailed_at: null,
          })
          .eq("id", h.id)
          .select("id"),
      );
    }
  }
  return sent;
}

/** The cron step after 19:00 India time; with `force` the admin's "Make it now". */
export async function runHandoverJob(
  admin: SupabaseClient,
  options: { now?: Date; force?: boolean } = {},
): Promise<{ isBuilt: boolean; emailed: number } | null> {
  const now = options.now ?? new Date();
  if (!options.force && !isAfterIndiaHour(now, HANDOVER_HOUR)) return null;
  const probe = await admin.from("handovers").select("id").limit(1);
  if (probe.error) {
    if (isMissingSchemaError(probe.error) && !options.force) return null;
    throw probe.error;
  }
  const isBuilt = await build(admin, now, options.force === true);
  return { isBuilt, emailed: await emailHandovers(admin, now) };
}

/* ---------- the page ---------- */

export type HandoverPage = {
  /** The days with a handover, newest first. */
  dates: string[];
  date: string | null;
  sections: { key: string; staffName: string; madeAt: string; patients: HandoverPatient[] }[];
};

/** `db` is the reader's own: staff get their row, admins everyone's. Null before 0027. */
export async function loadHandover(
  db: SupabaseClient,
  asked: string | null,
  now = new Date(),
): Promise<HandoverPage | null> {
  const found = await db
    .from("handovers")
    .select("for_date")
    .neq("staff_key", EVERYONE)
    .gte("for_date", addDays(indiaDayRange(now).date, -30))
    .order("for_date", { ascending: false })
    .limit(1000);
  if (found.error) {
    if (isMissingSchemaError(found.error)) return null;
    throw found.error;
  }
  const dates = [...new Set(((found.data ?? []) as Row[]).map((r) => r.for_date as string))];
  const date = asked && dates.includes(asked) ? asked : (dates[0] ?? null);
  if (!date) return { dates, date, sections: [] };
  const list = await rows(
    db
      .from("handovers")
      .select("staff_key, staff_name, body, created_at")
      .eq("for_date", date)
      .neq("staff_key", EVERYONE)
      .order("staff_name"),
  );
  return {
    dates,
    date,
    sections: list.map((h) => ({
      key: h.staff_key as string,
      staffName: text(h.staff_name) ?? "Staff",
      madeAt: h.created_at as string,
      patients: (h.body as HandoverBody).patients,
    })),
  };
}
