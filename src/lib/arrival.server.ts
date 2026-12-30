/**
 * The arrival day on the server: the plan staff write, the automatic email to the hospital
 * the day before the flight, and the message with the driver that staff approve. Never logs
 * names, numbers or messages.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ARRIVAL_ACTION,
  EMPTY_PLAN,
  arrivalActionText,
  arrivalChecks,
  arrivalKey,
  hospitalArrivalText,
  isInformDue,
  isArrivalDue,
  patientArrivalText,
  type ArrivalCheck,
  type ArrivalPlan,
} from "./arrival";
import { loadLead } from "./calls.server";
import { findCaseHospital } from "./case-hospital.server";
import { isOpenLead } from "./command-center";
import { decideDraft, type DraftDecision, type DraftStaff } from "./drafts.server";
import { isMissingSchemaError } from "./hospital-profile";
import { indiaDate, indiaDayStart } from "./india-week";
import { stageIndex } from "./lead-stages";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

async function logArrival(
  admin: SupabaseClient,
  caseId: string,
  change: { event: string; hospital?: string; detail?: string; method?: string },
  staffId: string | null,
): Promise<void> {
  const { error } = await admin.from("ai_intake_audit").insert({
    case_id: caseId,
    action: ARRIVAL_ACTION,
    human_change: change,
    changed_by: staffId,
  });
  if (error) console.error("[arrival] a timeline entry could not be saved.");
}

const readPlan = (row: Row | undefined): ArrivalPlan =>
  row
    ? {
        driverName: text(row.driver_name),
        driverPhone: text(row.driver_phone),
        car: text(row.car),
        meetingPoint: text(row.meeting_point),
        flightNumber: text(row.flight_number),
        visitOn: text(row.visit_on),
        hospitalId: text(row.hospital_id),
        isSimReady: row.sim_ready === true,
        informedKey: text(row.informed_key),
      }
    : EMPTY_PLAN;

const isBeforeArrival = (stage: unknown) => stageIndex(text(stage)) < stageIndex("arrival");

export type ComingPatient = {
  caseId: string;
  flightOn: string;
  plan: ArrivalPlan;
  checks: ArrivalCheck[];
};

/** Open leads with a flight today or later that have not arrived, soonest first. */
export async function loadComing(db: SupabaseClient, now: Date): Promise<ComingPatient[]> {
  const probe = await db.from("arrival_plans").select("id").limit(1);
  if (probe.error) {
    if (isMissingSchemaError(probe.error)) return [];
    throw probe.error;
  }
  const tickets = await rows(
    db
      .from("documents")
      .select("case_id, document_date, cases!inner ( status, workflow_stage, is_demo, deleted_at )")
      .eq("document_type", "flight_ticket")
      .is("deleted_at", null)
      .gte("document_date", indiaDate(now))
      .limit(500),
  );
  const flights = new Map<string, string>();
  for (const ticket of tickets) {
    const lead = one(ticket.cases);
    if (!lead || lead.is_demo === true || lead.deleted_at) continue;
    const stage = lead.workflow_stage as string;
    if (!isOpenLead(lead.status as string, stage) || !isBeforeArrival(stage)) continue;
    const [id, date] = [ticket.case_id as string, ticket.document_date as string];
    if (date > (flights.get(id) ?? "")) flights.set(id, date);
  }
  const ids = [...flights.keys()];
  if (!ids.length) return [];
  const [plans, stays] = await Promise.all([
    rows(db.from("arrival_plans").select("*").in("case_id", ids)),
    rows(
      db
        .from("travel_checklist")
        .select("case_id")
        .in("case_id", ids)
        .eq("item", "accommodation_booked")
        .eq("done", true),
    ),
  ]);
  return ids
    .map((caseId) => {
      const plan = readPlan(plans.find((p) => p.case_id === caseId));
      return {
        caseId,
        flightOn: flights.get(caseId)!,
        plan,
        checks: arrivalChecks(
          plan,
          stays.some((s) => s.case_id === caseId),
        ),
      };
    })
    .sort((a, b) => a.flightOn.localeCompare(b.flightOn));
}

/** What the Command Center shows: arrivals today or tomorrow with something missing. */
export async function loadArrivalGaps(
  db: SupabaseClient,
  now: Date,
): Promise<{ caseId: string; text: string; since: string; isToday: boolean }[]> {
  return (await loadComing(db, now)).flatMap(({ caseId, flightOn, checks }) => {
    const gap = isArrivalDue(flightOn, now) ? arrivalActionText(flightOn, checks, now) : null;
    return gap
      ? [
          {
            caseId,
            text: gap,
            since: indiaDayStart(indiaDate(now)),
            isToday: flightOn === indiaDate(now),
          },
        ]
      : [];
  });
}

/** The messages of steps 5 and 6 that wait for a person, for the Command Center. */
export type CareDraft = { id: string; caseId: string; leadId: string; name: string; what: string };

export async function loadCareDrafts(
  db: SupabaseClient,
  admin: SupabaseClient,
  now = new Date(),
): Promise<CareDraft[]> {
  const coming = (await loadComing(db, now)).filter((c) => patientArrivalText(c.flightOn, c.plan));
  const [arrivals, summaries] = await Promise.all([
    coming.length
      ? rows(
          db
            .from("arrival_plans")
            .select("id, case_id")
            .eq("status", "draft")
            .in(
              "case_id",
              coming.map((c) => c.caseId),
            ),
        )
      : [],
    db
      .from("discharge_translations")
      .select("id, case_id, status, documents!inner ( deleted_at )")
      .in("status", ["draft", "failed"])
      .is("documents.deleted_at", null)
      .order("created_at")
      .limit(50),
  ]);
  if ("error" in summaries && summaries.error) {
    if (isMissingSchemaError(summaries.error)) return [];
    throw summaries.error;
  }
  const waiting = [
    ...arrivals.map((r) => ({ ...r, what: "Driver details for the patient" })),
    ...((summaries.data ?? []) as Row[]).map((r) => ({
      ...r,
      what:
        r.status === "failed"
          ? "Discharge summary: the AI could not read it"
          : "Discharge summary in Arabic to check",
    })),
  ] as (Row & { what: string })[];
  const { loadRetentionDrafts } = await import("./retention.server");
  const more = await loadRetentionDrafts(db, admin);
  const found = await Promise.all(
    waiting.map(async (r) => {
      const lead = await loadLead(admin, r.case_id as string);
      return {
        id: r.id as string,
        caseId: lead.caseId,
        leadId: lead.leadId,
        name: lead.name,
        what: r.what,
      };
    }),
  );
  return [...found, ...more];
}

/* ---------- the card ---------- */

export type ArrivalCard = {
  flightOn: string;
  isDue: boolean;
  plan: ArrivalPlan;
  checks: ArrivalCheck[];
  hospitalName: string | null;
  canEmailHospital: boolean;
  choices: { id: string; name: string }[];
  informedAt: string | null;
  informedHospital: string | null;
  /** The hospital knows other details than these; an update goes out by itself. */
  isChanged: boolean;
  message: {
    id: string;
    text: { ar: string; en: string };
    status: "draft" | "sent" | "skipped";
    isUnsure: boolean;
  } | null;
};

/** Null without a flight ticket, after the arrival, and before migration 0027. */
export async function loadArrivalCard(
  db: SupabaseClient,
  admin: SupabaseClient,
  caseId: string,
  now = new Date(),
): Promise<ArrivalCard | null> {
  const probe = await db.from("arrival_plans").select("*").eq("case_id", caseId);
  if (probe.error) {
    if (isMissingSchemaError(probe.error)) return null;
    throw probe.error;
  }
  const row = ((probe.data ?? []) as Row[])[0];
  const [[lead], tickets, stay] = await Promise.all([
    rows(db.from("cases").select("workflow_stage").eq("id", caseId)),
    rows(
      db
        .from("documents")
        .select("document_date")
        .eq("case_id", caseId)
        .eq("document_type", "flight_ticket")
        .is("deleted_at", null)
        .order("document_date", { ascending: false })
        .limit(1),
    ),
    rows(
      db
        .from("travel_checklist")
        .select("done")
        .eq("case_id", caseId)
        .eq("item", "accommodation_booked")
        .eq("done", true),
    ),
  ]);
  const flightOn = text(tickets[0]?.document_date);
  if (!flightOn || !isBeforeArrival(lead?.workflow_stage)) return null;
  const plan = readPlan(row);
  const { hospital, choices } = await findCaseHospital(admin, caseId, plan.hospitalId);
  const words = patientArrivalText(flightOn, plan);
  return {
    flightOn,
    isDue: isArrivalDue(flightOn, now),
    plan,
    checks: arrivalChecks(plan, stay.length > 0),
    hospitalName: hospital?.name ?? null,
    canEmailHospital: Boolean(hospital?.request),
    choices: choices.map(({ id, name }) => ({ id, name })),
    informedAt: text(row?.informed_at),
    informedHospital: text(row?.informed_hospital),
    isChanged: plan.informedKey !== null && plan.informedKey !== arrivalKey(flightOn, plan),
    message:
      row && words
        ? {
            id: row.id as string,
            text: { ar: text(row.text_ar) ?? words.ar, en: words.en },
            status: row.status as "draft" | "sent" | "skipped",
            isUnsure: Boolean(row.busy_since),
          }
        : null,
  };
}

/* ---------- what staff do ---------- */

export type ArrivalInput = Omit<ArrivalPlan, "informedKey">;

/** Saves the plan. With other driver details, the message has to be approved again. */
export async function saveArrival(
  admin: SupabaseClient,
  input: { caseId: string; staffId: string; plan: ArrivalInput },
): Promise<{ hasDriver: boolean }> {
  const { caseId, staffId, plan } = input;
  const [before] = await rows(admin.from("arrival_plans").select("*").eq("case_id", caseId));
  const old = readPlan(before);
  const isNewMessage = (["driverName", "driverPhone", "car", "meetingPoint"] as const).some(
    (key) => old[key] !== plan[key],
  );
  const { error } = await admin.from("arrival_plans").upsert(
    {
      case_id: caseId,
      driver_name: plan.driverName,
      driver_phone: plan.driverPhone,
      car: plan.car,
      meeting_point: plan.meetingPoint,
      flight_number: plan.flightNumber,
      visit_on: plan.visitOn,
      hospital_id: plan.hospitalId,
      sim_ready: plan.isSimReady,
      updated_by: staffId,
      updated_at: new Date().toISOString(),
      ...(isNewMessage ? { status: "draft", text_ar: null, busy_since: null } : {}),
    },
    { onConflict: "case_id" },
  );
  if (error) throw error;
  const hasDriver = Boolean(plan.driverName && plan.driverPhone && plan.car);
  await logArrival(
    admin,
    caseId,
    {
      event: "saved",
      detail: [
        hasDriver ? `Driver: ${plan.driverName}, ${plan.car}` : null,
        plan.flightNumber ? `Flight ${plan.flightNumber}` : null,
        plan.isSimReady ? "SIM ready" : null,
      ]
        .filter(Boolean)
        .join("; "),
    },
    staffId,
  );
  return { hasDriver };
}

export async function decideArrival(
  admin: SupabaseClient,
  input: { id: string; caseId: string; decision: DraftDecision; staff: DraftStaff },
): Promise<string> {
  const { message, event } = await decideDraft(admin, "arrival_plans", input);
  await logArrival(admin, input.caseId, event, input.staff.staffId);
  return message;
}

/** For a hospital that staff called themselves. */
export async function markInformed(
  admin: SupabaseClient,
  input: { caseId: string; flightOn: string; staffId: string },
): Promise<string> {
  const [row] = await rows(admin.from("arrival_plans").select("*").eq("case_id", input.caseId));
  const { error } = await admin.from("arrival_plans").upsert(
    {
      case_id: input.caseId,
      informed_key: arrivalKey(input.flightOn, readPlan(row)),
      informed_at: new Date().toISOString(),
      informed_hospital: null,
    },
    { onConflict: "case_id" },
  );
  if (error) throw error;
  await logArrival(admin, input.caseId, { event: "informed_by_hand" }, input.staffId);
  return "Written down.";
}

/* ---------- the timed job ---------- */

/** Emails the hospitals of the patients who fly tomorrow or today, each once. */
export async function runArrivalJob(
  admin: SupabaseClient,
  now = new Date(),
): Promise<{ informed: number }> {
  const due = (await loadComing(admin, now)).filter((c) => isInformDue(c.flightOn, c.plan, now));
  let informed = 0;
  for (const { caseId, flightOn, plan } of due.slice(0, 10)) {
    try {
      if (await informHospital(admin, { caseId, flightOn, plan })) informed += 1;
    } catch {
      console.error("[arrival] a hospital could not be informed; it is tried again.");
    }
  }
  return { informed };
}

async function informHospital(
  admin: SupabaseClient,
  input: { caseId: string; flightOn: string; plan: ArrivalPlan },
): Promise<boolean> {
  const { caseId, flightOn, plan } = input;
  const { hospital } = await findCaseHospital(admin, caseId, plan.hospitalId);
  // Not clear which hospital, or no thread: the Command Center says "hospital not informed".
  if (!hospital?.request) return false;
  const { emailSendingConfigured, senderDisplayName } = await import("./email/resend.server");
  if (!emailSendingConfigured()) return false;
  const lead = await loadLead(admin, caseId);
  await rows(
    admin
      .from("arrival_plans")
      .upsert({ case_id: caseId }, { onConflict: "case_id", ignoreDuplicates: true })
      .select("id"),
  );
  // Marked first, so that two runs at the same time never send it twice.
  const mark = (from: string | null, to: Row) => {
    const change = admin.from("arrival_plans").update(to).eq("case_id", caseId);
    return rows(
      (from === null ? change.is("informed_key", null) : change.eq("informed_key", from)).select(
        "id",
      ),
    );
  };
  const key = arrivalKey(flightOn, plan);
  const [before] = await rows(
    admin.from("arrival_plans").select("informed_at, informed_hospital").eq("case_id", caseId),
  );
  const claimed = await mark(plan.informedKey, {
    informed_key: key,
    informed_at: new Date().toISOString(),
    informed_hospital: hospital.name,
  });
  if (!claimed.length) return false;
  const { sendInHospitalThread } = await import("./email/hospital-thread.server");
  try {
    await sendInHospitalThread(admin, {
      request: hospital.request,
      caseId,
      personId: lead.personId,
      staffId: null,
      text: hospitalArrivalText({
        hospitalName: hospital.name,
        leadId: lead.leadId,
        patientName: lead.name === "Patient without a name" ? null : lead.name,
        flightOn,
        plan,
        senderName: senderDisplayName(),
      }),
      note: `Arrival details sent to ${hospital.name} (${hospital.request.toEmail}).`,
    });
  } catch (error) {
    await mark(key, { informed_key: plan.informedKey, ...before });
    throw error;
  }
  await logArrival(
    admin,
    caseId,
    { event: "informed", hospital: hospital.name, detail: "Automatic, by email" },
    null,
  );
  return true;
}
