/**
 * Sends a lead's case to hospital international desks by email and chases
 * them: the Hospital chaser sends one polite reminder once a request has had no
 * reply for HOSPITAL_REMINDER_HOURS (default 24), never at night. Server-only; callers check access
 * before using the service-role client passed in.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { bytesToBase64 } from "@/lib/intake/bytes";
import { INTAKE_BUCKET, untypedDb } from "@/lib/whatsapp/attachments.server";
import { leadDisplayId } from "@/lib/phone-country";
import { stageIndex } from "@/lib/lead-stages";
import {
  ageFromBirthDate,
  buildHospitalOpinionEmail,
  buildHospitalReminderEmail,
  summarizeReports,
  tidyPatientName,
  withExtension,
  type ReportExtractionLike,
} from "@/lib/email/hospital-email";
import {
  sendEmail,
  hospitalReplyTo,
  senderDisplayName,
  senderMailbox,
  type EmailAttachment,
} from "@/lib/email/resend.server";
import { requestThreadToken } from "@/lib/email/inbound";
import { AGENT_ACTION } from "@/lib/agent-timeline";
import { hasHospitalReply, isReminderDue } from "@/lib/agents";
import { replyRequestId } from "@/lib/case-workspace";
import { requireConsent } from "@/lib/consent.server";
import { resolveOpinionEmails } from "@/lib/hospital-contacts.server";

type Admin = SupabaseClient<Database>;

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;

export type HospitalEmailRow = {
  id: string;
  case_id: string;
  hospital_id: string | null;
  hospital_name: string;
  to_email: string;
  subject: string;
  status: "sent" | "failed" | "replied" | "cancelled";
  error_message: string | null;
  sent_at: string;
  reminder_count: number;
  last_reminder_at: string | null;
  replied_at: string | null;
};

function reminderHours(): number {
  const value = Number(process.env["HOSPITAL_REMINDER_HOURS"]);
  return Number.isFinite(value) && value > 0 ? value : 24;
}

async function caseEmailContext(admin: Admin, caseId: string) {
  const { data: caseRow, error } = await admin
    .from("cases")
    .select(
      "id, case_number, person_id, workflow_stage, status, diagnosis, specialty, persons ( first_name, last_name, gender, date_of_birth, nationality, country_of_residence )",
    )
    .eq("id", caseId)
    .single();
  if (error || !caseRow) throw new Error("Lead not found.");

  const { data: brief } = await admin
    .from("lead_ai_briefs")
    .select("summary, key_findings, likely_specialty")
    .eq("lead_id", caseId)
    .order("generated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const person = (Array.isArray(caseRow.persons) ? caseRow.persons[0] : caseRow.persons) as {
    first_name: string | null;
    last_name: string | null;
    gender: string | null;
    date_of_birth: string | null;
    nationality: string | null;
    country_of_residence: string | null;
  } | null;

  // The AI readings of the patient's medical reports (not messages or voice notes).
  const { data: extractions } = await admin
    .from("document_extractions")
    .select("extraction, created_at")
    .eq("case_id", caseId)
    .eq("detected_document_type", "medical_report")
    .order("created_at", { ascending: false })
    .limit(8);
  const reports = summarizeReports(
    (extractions ?? []).map((row) => (row.extraction ?? {}) as ReportExtractionLike),
  );

  return { caseRow, brief, person, reports };
}

async function caseAttachments(admin: Admin, caseId: string) {
  const { data } = await untypedDb(admin)
    .from("lead_intake_attachments")
    .select("file_name, mime_type, storage_path, size_bytes, attachment_type, download_status")
    .eq("lead_id", caseId)
    .eq("download_status", "stored")
    .order("created_at", { ascending: true });
  const rows = (
    (data ?? []) as Array<{
      file_name: string;
      mime_type: string;
      storage_path: string;
      size_bytes: number;
      attachment_type: string;
    }>
  ).filter((r) => !["voice_note", "audio", "video"].includes(r.attachment_type));

  const files: EmailAttachment[] = [];
  const names: string[] = [];
  let total = 0;
  for (const row of rows.slice(0, MAX_ATTACHMENTS)) {
    const { data: blob } = await admin.storage.from(INTAKE_BUCKET).download(row.storage_path);
    if (!blob) continue;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (total + bytes.byteLength > MAX_ATTACHMENT_BYTES) break;
    total += bytes.byteLength;
    const filename = withExtension(row.file_name, row.mime_type);
    files.push({ filename, content: bytesToBase64(bytes) });
    names.push(filename);
  }
  return { files, names };
}

export async function sendHospitalOpinionRequests(
  admin: Admin,
  params: { caseId: string; hospitalIds: string[]; note: string | null; staffId: string | null },
): Promise<{ sent: string[]; failed: Array<{ hospital: string; message: string }> }> {
  await requireConsent(untypedDb(admin), params.caseId);
  const { data: hospitals, error } = await admin
    .from("hospitals")
    .select("id, name, email")
    .in("id", params.hospitalIds)
    .is("deleted_at", null);
  if (error) throw error;
  // The hospital's "opinion" contact first, then its own email field.
  const opinionEmails = await resolveOpinionEmails(untypedDb(admin), hospitals ?? []);
  const targets = (hospitals ?? []).flatMap((h) => {
    const to = opinionEmails.get(h.id);
    return to ? [{ id: h.id, name: h.name, to }] : [];
  });
  if (!targets.length) throw new Error("None of the chosen hospitals has an email address yet.");

  const { caseRow, brief, person, reports } = await caseEmailContext(admin, params.caseId);
  const { files, names } = await caseAttachments(admin, params.caseId);
  const leadId = leadDisplayId(caseRow.case_number, caseRow.id);
  const patientName = tidyPatientName(
    [person?.first_name, person?.last_name].filter((p) => p && p.trim()).join(" "),
  );
  const senderName = senderDisplayName();

  const sent: string[] = [];
  const failed: Array<{ hospital: string; message: string }> = [];

  for (const hospital of targets) {
    const email = buildHospitalOpinionEmail({
      leadId,
      hospitalName: hospital.name,
      patientName,
      age: ageFromBirthDate(person?.date_of_birth ?? null),
      gender: person?.gender ?? null,
      nationality: person?.nationality ?? null,
      countryOfResidence: person?.country_of_residence ?? null,
      specialty: caseRow.specialty ?? brief?.likely_specialty ?? null,
      // Medical reports only: never the brief, which can come from messages or voice notes.
      // What the reports say comes first; the lead's Diagnosis field (which can be
      // filled from messages) is used only when no report reading names a condition.
      condition: reports.diagnosis ?? reports.lines[0] ?? caseRow.diagnosis ?? null,
      keyFindings: reports.findings,
      reportSummaries: reports.lines,
      attachmentNames: names,
      coordinatorNote: params.note,
      senderName,
    });
    const to = hospital.to;
    // The request id is chosen first so the email can carry it in References;
    // the hospital's reply then names this request (see inbound.ts).
    const requestId = crypto.randomUUID();
    const result = await sendEmail({
      to: [to],
      bcc: [senderMailbox()],
      replyTo: hospitalReplyTo(),
      subject: email.subject,
      html: email.html,
      text: email.text,
      attachments: files,
      headers: { References: requestThreadToken(requestId) },
    });

    await untypedDb(admin)
      .from("hospital_case_emails")
      .insert({
        id: requestId,
        case_id: caseRow.id,
        hospital_id: hospital.id,
        hospital_name: hospital.name,
        to_email: to,
        subject: email.subject,
        provider_message_id: result.ok ? result.id : null,
        status: result.ok ? "sent" : "failed",
        error_message: result.ok ? null : result.message,
        sent_by: params.staffId,
      });

    if (!result.ok) {
      failed.push({ hospital: hospital.name, message: result.message });
      continue;
    }
    sent.push(hospital.name);
    await admin.from("communications").insert({
      case_id: caseRow.id,
      person_id: caseRow.person_id,
      channel: "email",
      direction: "outgoing",
      subject: email.subject,
      body: `Sent to ${hospital.name} (${to}) with ${names.length} report file(s).\n\n${email.text}`,
      to_identifier: to,
      from_identifier: senderMailbox(),
      provider: "resend",
      external_message_id: result.id,
      occurred_at: new Date().toISOString(),
      created_by: params.staffId,
    });
  }

  // First request to a hospital moves the lead to "Medical review" (sent to hospital).
  // With migration 0019 the database has done this already, or refuses it.
  const isEarlier = stageIndex(caseRow.workflow_stage) < stageIndex("medical_review");
  const moved =
    sent.length && isEarlier
      ? await admin
          .from("cases")
          .update({ workflow_stage: "medical_review", status: "awaiting_hospital_opinion" })
          .eq("id", caseRow.id)
          .eq("workflow_stage", caseRow.workflow_stage)
          .select("id")
      : null;
  if (moved?.data?.length) {
    await admin.from("ai_intake_audit").insert({
      case_id: caseRow.id,
      person_id: caseRow.person_id,
      action: "stage_change",
      human_change: {
        from: caseRow.workflow_stage,
        to: "medical_review",
        previous_status: caseRow.status,
        status: "awaiting_hospital_opinion",
        note: `Sent to ${sent.join(", ")} by email`,
      },
      changed_by: params.staffId,
    });
  }

  return { sent, failed };
}

/** Sends one reminder for a request: the Hospital chaser, or staff when `staffId` is given. */
export async function sendHospitalReminder(
  admin: Admin,
  row: HospitalEmailRow,
  by: { staffId: string | null } | "hospital_chaser",
): Promise<boolean> {
  const staffId = by === "hospital_chaser" ? null : by.staffId;
  const { data: caseRow } = await admin
    .from("cases")
    .select("id, case_number, person_id")
    .eq("id", row.case_id)
    .single();
  if (!caseRow) return false;

  // Record the reminder before sending, and only while the request is still waiting
  // and nobody else has just reminded it. If anything fails after the email goes out,
  // the next cron run can then never remind the same hospital again.
  const { data: claimed } = await untypedDb(admin)
    .from("hospital_case_emails")
    .update({ reminder_count: row.reminder_count + 1, last_reminder_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("status", "sent")
    .eq("reminder_count", row.reminder_count)
    .select("id");
  if (!claimed?.length) return false;

  const reminder = buildHospitalReminderEmail({
    originalSubject: row.subject,
    hospitalName: row.hospital_name,
    leadId: leadDisplayId(caseRow.case_number, caseRow.id),
    senderName: senderDisplayName(),
  });
  const result = await sendEmail({
    to: [row.to_email],
    bcc: [senderMailbox()],
    replyTo: hospitalReplyTo(),
    subject: reminder.subject,
    html: reminder.html,
    text: reminder.text,
    // Threads the reminder onto the request, so a reply to it names the request too.
    headers: {
      "In-Reply-To": requestThreadToken(row.id),
      References: requestThreadToken(row.id),
    },
  });
  if (!result.ok) {
    // Not sent: undo the record so the reminder can be tried again.
    await untypedDb(admin)
      .from("hospital_case_emails")
      .update({ reminder_count: row.reminder_count, last_reminder_at: row.last_reminder_at })
      .eq("id", row.id)
      .eq("reminder_count", row.reminder_count + 1);
    return false;
  }
  await admin.from("communications").insert({
    case_id: caseRow.id,
    person_id: caseRow.person_id,
    channel: "email",
    direction: "outgoing",
    subject: reminder.subject,
    body: `Reminder sent to ${row.hospital_name} (${row.to_email}).`,
    to_identifier: row.to_email,
    from_identifier: senderMailbox(),
    provider: "resend",
    external_message_id: result.id,
    occurred_at: new Date().toISOString(),
    created_by: staffId,
  });
  await admin.from("ai_intake_audit").insert({
    case_id: caseRow.id,
    person_id: caseRow.person_id,
    action: AGENT_ACTION,
    human_change: {
      event: "reminded",
      hospital: row.hospital_name,
      ...(by === "hospital_chaser" ? { agent: by } : {}),
    },
    changed_by: staffId,
  });
  return true;
}

/** Reminders per cron run, so that one run stays small. */
const REMINDERS_PER_RUN = 10;

/**
 * The Hospital chaser (cron): one reminder per unanswered request, skipping leads that
 * have already moved past waiting for the hospital and requests with a reply in the CRM.
 */
export async function runHospitalChaser(
  admin: Admin,
  now = new Date(),
): Promise<{ reminded: number }> {
  const db = untypedDb(admin);
  const hours = reminderHours();
  const isDue = (row: HospitalEmailRow) =>
    isReminderDue({ sentAt: row.sent_at, reminderCount: row.reminder_count }, now, hours);
  const { data, error } = await db
    .from("hospital_case_emails")
    .select("*, cases ( workflow_stage, status )")
    .eq("status", "sent")
    .eq("reminder_count", 0)
    .lt("sent_at", new Date(now.getTime() - hours * 3600_000).toISOString())
    .order("sent_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  const due = (
    (data ?? []) as Array<
      HospitalEmailRow & { cases: { workflow_stage: string; status: string } | null }
    >
  ).filter(
    (row) =>
      isDue(row) &&
      stageIndex(row.cases?.workflow_stage) <= stageIndex("hospital_opinion_requested") &&
      row.cases?.status !== "lost" &&
      row.cases?.status !== "cancelled",
  );
  if (!due.length) return { reminded: 0 };

  // Before migration 0020 there is no switch: the reminders then work as they always did.
  const { isAgentOn } = await import("@/lib/agents.server");
  if (!(await isAgentOn(db, "hospital_chaser", true))) return { reminded: 0 };

  const { data: replyRows, error: replyError } = await db
    .from("communications")
    .select("case_id, occurred_at, provider_payload")
    .eq("provider", "resend_inbound")
    .is("deleted_at", null)
    .in("case_id", [...new Set(due.map((row) => row.case_id))])
    .limit(1000);
  if (replyError) throw replyError;
  const replies = (
    (replyRows ?? []) as Array<{ case_id: string; occurred_at: string; provider_payload: unknown }>
  ).map((r) => ({
    caseId: r.case_id,
    occurredAt: r.occurred_at,
    requestId: replyRequestId(r.provider_payload),
  }));
  let reminded = 0;
  for (const row of due) {
    if (reminded >= REMINDERS_PER_RUN) break;
    const own = replies.filter((r) => r.caseId === row.case_id);
    if (hasHospitalReply({ id: row.id, sentAt: row.sent_at }, own)) continue;
    if (await sendHospitalReminder(admin, row, "hospital_chaser")) reminded += 1;
  }
  return { reminded };
}
