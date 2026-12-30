/**
 * The protocol for a serious complication on the server: the checklist, the message to the
 * family that staff approve, the emails to the owner, and the incident records. Never logs
 * names, numbers or messages.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { LEAD_COLUMNS, loadLead, readLead } from "./calls.server";
import { findCaseHospital } from "./case-hospital.server";
import {
  STEP_KEYS,
  UPDATE_HOURS,
  embassiesFor,
  familyText,
  isReminderDue,
  nextUpdateAt,
  readEmbassies,
  type Embassy,
  type ProtocolStep,
} from "./complication";
import { escapeHtml } from "./email/hospital-email";
import { isMissingSchemaError } from "./hospital-profile";
import { isInIndia, spokenAlert } from "./night-alert";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

/** Null before migration 0029. */
async function ready<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
}

export type ProtocolCard = {
  /** The patient is in India, so a protocol may be started. */
  canStart: boolean;
  open: {
    id: string;
    startedAt: string;
    startedBy: string | null;
    reason: string | null;
    steps: Partial<
      Record<
        ProtocolStep,
        { state: "done" | "not_needed"; at: string; by: string | null; note: string | null }
      >
    >;
    updates: { id: string; at: string; body: string; saidBy: string | null; by: string | null }[];
    nextUpdateAt: string;
    message: {
      id: string;
      text: string;
      english: string;
      status: string;
      isUnsure: boolean;
    } | null;
    hospital: {
      name: string;
      emergencyPhone: string | null;
      phone: string | null;
      desk: string | null;
    } | null;
    embassy: { country: string | null; contacts: Embassy[] };
    /** Files that were added to the lead since it started. */
    newDocuments: number;
  } | null;
  closed: { id: string; startedAt: string; closedAt: string; summary: string }[];
};

export async function loadProtocol(
  db: SupabaseClient,
  admin: SupabaseClient,
  caseId: string,
): Promise<ProtocolCard | null> {
  return ready(async () => {
    const [protocols, [lead]] = await Promise.all([
      rows(
        db
          .from("complication_protocols")
          .select("*")
          .eq("case_id", caseId)
          .order("started_at", { ascending: false }),
      ),
      rows(
        db
          .from("cases")
          .select(
            "workflow_stage, persons!cases_person_id_fkey ( nationality, country_of_residence, whatsapp_number, primary_phone )",
          )
          .eq("id", caseId),
      ),
    ]);
    const row = protocols.find((p) => !p.closed_at);
    return {
      canStart: isInIndia(text(lead?.workflow_stage)),
      open: row ? await loadOpen(db, admin, caseId, row, one(lead?.persons)) : null,
      closed: protocols
        .filter((p) => p.closed_at)
        .map((p) => ({
          id: p.id as string,
          startedAt: p.started_at as string,
          closedAt: p.closed_at as string,
          summary: p.summary as string,
        })),
    };
  });
}

async function loadOpen(
  db: SupabaseClient,
  admin: SupabaseClient,
  caseId: string,
  row: Row,
  person: Row | null | undefined,
): Promise<ProtocolCard["open"]> {
  const id = row.id as string;
  const [steps, updates, messages, plans, settings, documents] = await Promise.all([
    rows(db.from("protocol_steps").select("*").eq("protocol_id", id)),
    rows(
      db
        .from("protocol_updates")
        .select("*")
        .eq("protocol_id", id)
        .order("created_at", { ascending: false }),
    ),
    rows(db.from("protocol_messages").select("*").eq("protocol_id", id)),
    rows(admin.from("arrival_plans").select("hospital_id").eq("case_id", caseId)),
    rows(admin.from("app_settings").select("value").eq("key", "embassies")),
    rows(
      db
        .from("documents")
        .select("id")
        .eq("case_id", caseId)
        .is("deleted_at", null)
        .gte("created_at", row.started_at as string),
    ),
  ]);
  const staffIds = [
    row.started_by,
    ...steps.map((s) => s.done_by),
    ...updates.map((u) => u.created_by),
  ];
  const [{ hospital }, staff] = await Promise.all([
    findCaseHospital(admin, caseId, text(plans[0]?.hospital_id)),
    rows(
      admin
        .from("users")
        .select("id, full_name")
        .in("id", [...new Set(staffIds.filter(Boolean))]),
    ),
  ]);
  const [profile] = hospital
    ? await rows(
        admin.from("hospitals").select("international_desk_contact").eq("id", hospital.id),
      ).catch(() => [])
    : [];
  const nameOf = (staffId: unknown) => text(staff.find((s) => s.id === staffId)?.full_name) ?? null;
  const startedAt = row.started_at as string;
  const message = messages[0];
  return {
    id,
    startedAt,
    startedBy: nameOf(row.started_by),
    reason: text(row.reason),
    steps: Object.fromEntries(
      steps.map((s) => [
        s.step,
        {
          state: s.state as "done" | "not_needed",
          at: s.done_at as string,
          by: nameOf(s.done_by),
          note: text(s.note),
        },
      ]),
    ),
    updates: updates.map((u) => ({
      id: u.id as string,
      at: u.created_at as string,
      body: u.body as string,
      saidBy: text(u.said_by),
      by: nameOf(u.created_by),
    })),
    nextUpdateAt: nextUpdateAt(
      startedAt,
      updates.map((u) => u.created_at as string),
    ),
    message: message
      ? {
          id: message.id as string,
          text: message.text_ar as string,
          english: message.text_en as string,
          status: message.status as string,
          isUnsure: message.status === "draft" && Boolean(message.busy_since),
        }
      : null,
    hospital: hospital && {
      name: hospital.name,
      emergencyPhone: hospital.emergencyPhone,
      phone: hospital.phone,
      desk: text(profile?.international_desk_contact),
    },
    embassy: embassiesFor(readEmbassies(settings[0]?.value), {
      nationality: text(person?.nationality),
      residence: text(person?.country_of_residence),
      phone: text(person?.whatsapp_number) ?? text(person?.primary_phone),
    }),
    newDocuments: documents.length,
  };
}

/* ---------- the owner ---------- */

async function emailOwner(subject: string, lines: string[], leadId: string): Promise<boolean> {
  const { emailSendingConfigured, sendEmail } = await import("./email/resend.server");
  const { appUrl, dailyBriefRecipients } = await import("./daily-brief.server");
  const to = dailyBriefRecipients();
  if (!emailSendingConfigured() || !to.length) return false;
  const link = `${appUrl()}/case-workspace/${encodeURIComponent(leadId)}`;
  const sent = await sendEmail({
    to,
    subject,
    text: [...lines, link].join("\n\n"),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:24px;color:#1f2937;max-width:560px;border-left:4px solid #b91c1c;padding-left:14px">${lines.map((l) => `<p dir="auto">${escapeHtml(l)}</p>`).join("")}<p><a href="${escapeHtml(link)}">Open the protocol</a></p></div>`,
  });
  return sent.ok;
}

const hospitalWords = async (admin: SupabaseClient, caseId: string): Promise<string> => {
  const { hospitalLine } = await import("./night-alert");
  const [plan] = await rows(
    admin.from("arrival_plans").select("hospital_id").eq("case_id", caseId),
  );
  return hospitalLine((await findCaseHospital(admin, caseId, text(plan?.hospital_id))).hospital);
};

export async function startProtocol(
  db: SupabaseClient,
  admin: SupabaseClient,
  input: { caseId: string; from: "staff" | "alert"; reason: string },
): Promise<string> {
  const lead = await loadLead(admin, input.caseId);
  const words = familyText(text(lead.person?.first_name));
  const { error } = await db.rpc("start_protocol", {
    p_case_id: input.caseId,
    p_from: input.from,
    p_reason: input.reason,
    p_text_ar: words.ar,
    p_text_en: words.en,
  });
  if (error) throw error;
  const isSent = await emailOwner(
    `Serious complication: ${lead.leadId}`,
    [
      `The protocol for a serious complication was started for ${lead.name} (${lead.leadId}).`,
      ...(input.reason ? [`What was said: ${input.reason}`] : []),
      await hospitalWords(admin, input.caseId).catch(() => "Hospital: look in the workspace."),
    ],
    lead.leadId,
  ).catch(() => false);
  return isSent
    ? "Protocol started. The owner got an email. Now call the owner."
    : "Protocol started. Now call the owner.";
}

/** Rings the owner's phone, as the night alert does. */
export async function ringOwner(db: SupabaseClient, admin: SupabaseClient, id: string) {
  const [row] = await rows(
    db.from("complication_protocols").select("case_id").eq("id", id).is("closed_at", null),
  );
  if (!row) throw new Error("This protocol is closed.");
  const { callOwner } = await import("./phone-call.server");
  const { leadId } = await loadLead(admin, row.case_id as string);
  if (!(await callOwner(spokenAlert(leadId, "look at the lead")))) {
    throw new Error("RiayahOS cannot ring the phone yet. Call the owner yourself.");
  }
  return "The owner's phone rings now. Tick the step when you have spoken.";
}

/** Every 15 minutes: an email when nothing from the hospital was written down for 6 hours. */
export async function runProtocolJob(
  admin: SupabaseClient,
  now = new Date(),
): Promise<{ reminded: number }> {
  const open = await ready(() =>
    rows(
      admin
        .from("complication_protocols")
        .select(
          "id, case_id, started_at, reminded_at, protocol_updates ( created_at ), cases ( is_demo )",
        )
        .is("closed_at", null)
        .limit(100),
    ),
  );
  let reminded = 0;
  for (const row of open ?? []) {
    const updates = ((row.protocol_updates ?? []) as Row[]).map((u) => u.created_at as string);
    const state = {
      startedAt: row.started_at as string,
      updates,
      remindedAt: text(row.reminded_at),
    };
    if (one(row.cases)?.is_demo === true || !isReminderDue(state, now)) continue;
    // Marked first: two runs at the same time never send it twice.
    const mark = admin
      .from("complication_protocols")
      .update({ reminded_at: now.toISOString() })
      .eq("id", row.id as string);
    const claimed = await rows(
      (state.remindedAt
        ? mark.eq("reminded_at", state.remindedAt)
        : mark.is("reminded_at", null)
      ).select("id"),
    );
    if (!claimed.length) continue;
    const lead = await loadLead(admin, row.case_id as string);
    const isSent = await emailOwner(
      `No news from the hospital for ${UPDATE_HOURS} hours: ${lead.leadId}`,
      [
        `Nothing from the hospital was written down for ${lead.name} (${lead.leadId}) in the last ${UPDATE_HOURS} hours. Call the hospital and write down what they say.`,
        await hospitalWords(admin, lead.caseId).catch(() => "Hospital: look in the workspace."),
      ],
      lead.leadId,
    );
    if (isSent) reminded += 1;
    else {
      await admin
        .from("complication_protocols")
        .update({ reminded_at: state.remindedAt })
        .eq("id", row.id as string);
    }
  }
  return { reminded };
}

/* ---------- lists ---------- */

export type OpenProtocol = {
  id: string;
  leadId: string;
  name: string;
  startedAt: string;
  nextUpdateAt: string;
  stepsLeft: number;
};

export async function loadOpenProtocols(
  db: SupabaseClient,
  admin: SupabaseClient,
): Promise<OpenProtocol[]> {
  const open = await ready(() =>
    rows(
      db
        .from("complication_protocols")
        .select("id, case_id, started_at, protocol_updates ( created_at ), protocol_steps ( step )")
        .is("closed_at", null)
        .order("started_at")
        .limit(50),
    ),
  );
  return Promise.all(
    (open ?? []).map(async (row): Promise<OpenProtocol> => {
      const lead = await loadLead(admin, row.case_id as string);
      const startedAt = row.started_at as string;
      return {
        id: row.id as string,
        leadId: lead.leadId,
        name: lead.name,
        startedAt,
        nextUpdateAt: nextUpdateAt(
          startedAt,
          ((row.protocol_updates ?? []) as Row[]).map((u) => u.created_at as string),
        ),
        stepsLeft: STEP_KEYS.length - ((row.protocol_steps ?? []) as Row[]).length,
      };
    }),
  );
}

export type Incident = {
  id: string;
  leadId: string;
  name: string;
  month: string;
  startedAt: string;
  closedAt: string;
  summary: string;
  ownerMinutes: number | null;
  doctorMinutes: number | null;
  familyMinutes: number | null;
  updateCount: number;
  longestGapMinutes: number;
  missing: ProtocolStep[];
  reviewNote: string | null;
  reviewedAt: string | null;
};

/** For the admin's monthly review, newest first. Null before migration 0029. */
export async function loadIncidents(admin: SupabaseClient): Promise<Incident[] | null> {
  const found = await ready(() =>
    rows(
      admin
        .from("incident_records")
        .select(`*, cases ( ${LEAD_COLUMNS} )`)
        .order("started_at", { ascending: false })
        .limit(500),
    ),
  );
  const minutes = (v: unknown) => (v === null ? null : Number(v));
  return (
    found?.map((row): Incident => {
      const lead = readLead(one(row.cases)!);
      return {
        id: row.protocol_id as string,
        leadId: lead.leadId,
        name: lead.name,
        month: (row.month as string).slice(0, 7),
        startedAt: row.started_at as string,
        closedAt: row.closed_at as string,
        summary: row.summary as string,
        ownerMinutes: minutes(row.owner_minutes),
        doctorMinutes: minutes(row.doctor_minutes),
        familyMinutes: minutes(row.family_minutes),
        updateCount: Number(row.update_count),
        longestGapMinutes: Number(row.longest_gap_minutes),
        missing: row.missing_steps as ProtocolStep[],
        reviewNote: text(row.review_note),
        reviewedAt: text(row.reviewed_at),
      };
    }) ?? null
  );
}
