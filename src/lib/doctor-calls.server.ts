/**
 * Video calls with the hospital's doctor, on the server. The email to the hospital and the
 * message to the patient go out only when a staff member approved them; by itself only the
 * fixed reminder one hour before. Never logs names, numbers or messages.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { placeOfPhone, placeOfZone, slotLabel } from "./calls";
import { LEAD_COLUMNS, REMIND_MS, loadLead, readLead, remindOfCall } from "./calls.server";
import { loadCaseDoctors, loadQuotationDraft, withQuotationWords } from "./case-doctor.server";
import { sendPatientWhatsApp } from "./case-journey.server";
import {
  DOCTOR_CALL_ACTION,
  doctorReminderText,
  doctorSlots,
  emailStillFits,
  findMeetingUrl,
  patientCallText,
  patientTextFits,
  readHospitalTime,
  requestEmailText,
  safeMeetingUrl,
  toIndiaClock,
  type DoctorCallEvent,
  type DoctorCallOutcome,
  type DoctorCallWords,
} from "./doctor-calls";
import { escapeHtml } from "./email/hospital-email";
import { isMissingSchemaError } from "./hospital-profile";
import { stageIndex } from "./lead-stages";
import { parseHospitalWording } from "./quotation-draft";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;
const INDIA = "Asia/Kolkata";
const HOUR_MS = 3_600_000;
const OPEN = ["draft", "asked", "ready", "confirmed"];

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

async function logEvent(
  admin: SupabaseClient,
  caseId: string,
  change: {
    event: DoctorCallEvent;
    hospital?: string;
    at?: string | null;
    note?: string | null;
  } & {
    outcome?: DoctorCallOutcome;
  },
  staffId: string | null = null,
): Promise<void> {
  const { error } = await admin.from("ai_intake_audit").insert({
    case_id: caseId,
    action: DOCTOR_CALL_ACTION,
    human_change: change,
    changed_by: staffId,
  });
  if (error) console.error("[doctor-calls] a timeline entry could not be saved.");
}

type Staff = { personId: string; person: Row | null | undefined; staffId: string };
type Of = { callId: string; caseId: string };

async function loadCall(admin: SupabaseClient, { callId, caseId }: Of): Promise<Row> {
  const [call] = await rows(
    admin.from("doctor_calls").select("*").eq("id", callId).eq("case_id", caseId),
  );
  if (!call) throw new Error("This doctor call is not there any more.");
  return call;
}

/** Changes a call only while it is still in one of these states. */
async function change(
  admin: SupabaseClient,
  callId: string,
  from: string[],
  to: Row,
): Promise<boolean> {
  const saved = await rows(
    admin
      .from("doctor_calls")
      .update({ updated_at: new Date().toISOString(), ...to })
      .eq("id", callId)
      .in("status", from)
      .select("id"),
  );
  return saved.length > 0;
}

/** Longer than sending ever takes: after that, a try was cut short. */
const BUSY_MS = 3 * 60_000;

type DraftTable = "doctor_calls" | "trust_packs" | "satisfaction_pulses" | "review_requests";

/** Only one person at a time sends something, so that it goes out once. */
export async function claim(
  admin: SupabaseClient,
  table: DraftTable,
  id: string,
  statuses: string[],
): Promise<void> {
  const claimed = await rows(
    admin
      .from(table)
      .update({ busy_since: new Date().toISOString() })
      .eq("id", id)
      .in("status", statuses)
      .or(`busy_since.is.null,busy_since.lt.${new Date(Date.now() - BUSY_MS).toISOString()}`)
      .select("id"),
  );
  if (!claimed.length) throw new Error("This was sent already, or is on its way.");
}
export const release = async (admin: SupabaseClient, table: DraftTable, id: string) =>
  void (await admin.from(table).update({ busy_since: null }).eq("id", id));

/* ---------- the email to the hospital ---------- */

/** Prepares the email for staff to approve. With `slots`, for the times that staff chose. */
export async function draftDoctorCall(
  admin: SupabaseClient,
  input: { caseId: string; requestId: string; slots: string[] | null; staffId: string; now?: Date },
): Promise<string> {
  const now = input.now ?? new Date();
  const [[found], [request]] = await Promise.all([
    rows(admin.from("cases").select("workflow_stage, status").eq("id", input.caseId)),
    rows(
      admin
        .from("hospital_case_emails")
        .select("id, hospital_id, hospital_name, status, hospitals ( quotation_details )")
        .eq("id", input.requestId)
        .eq("case_id", input.caseId)
        .in("status", ["sent", "replied"]),
    ),
  ]);
  if (!request) throw new Error("This lead was not sent to that hospital.");
  if (stageIndex(text(found?.workflow_stage)) < stageIndex("hospital_opinion_received")) {
    throw new Error("A doctor call can be asked for once the hospital's plan is there.");
  }
  if (found.status === "lost" || found.status === "cancelled") {
    throw new Error("This lead is closed. Reopen it first.");
  }
  const lead = await loadLead(admin, input.caseId);
  const place = placeOfPhone(lead.phone);
  const slots = [...(input.slots ?? doctorSlots(now, place.zone))].sort();
  if (new Set(slots).size !== 3 || Date.parse(slots[0]) < now.getTime() + 2 * HOUR_MS) {
    throw new Error("Choose three different times, at least two hours from now.");
  }
  const hospitalId = text(request.hospital_id);
  const [doctors, quotation] = await Promise.all([
    loadCaseDoctors(admin, input.caseId),
    loadQuotationDraft(admin, input.caseId),
  ]);
  const doctor = hospitalId
    ? withQuotationWords(
        doctors.get(hospitalId),
        quotation?.draft.hospitals.find((h) => h.id === hospitalId),
      )
    : null;
  const { senderDisplayName } = await import("./email/resend.server");
  const row = {
    case_id: input.caseId,
    request_id: input.requestId,
    hospital_name: request.hospital_name,
    hospital_name_ar: text(parseHospitalWording(one(request.hospitals)?.quotation_details).nameAr),
    doctor_name: doctor?.name.en ?? null,
    doctor_name_ar: doctor?.name.ar ?? null,
    slots,
    time_zone: place.zone,
    email_text: requestEmailText({
      hospitalName: request.hospital_name as string,
      leadId: lead.leadId,
      patientName: lead.name === "Patient without a name" ? null : lead.name,
      doctorName: doctor?.name.en ?? null,
      slots,
      senderName: senderDisplayName(),
    }),
    created_by: input.staffId,
  };
  // Other times take the place of the first draft; an email that was sent stays.
  const { error: closing } = await admin
    .from("doctor_calls")
    .update({ status: "closed" })
    .eq("request_id", input.requestId)
    .eq("status", "draft")
    .is("busy_since", null);
  if (closing) throw closing;
  const { error } = await admin.from("doctor_calls").insert(row);
  if ((error as { code?: string } | null)?.code === "23505") {
    throw new Error("There is an open doctor call with this hospital already.");
  }
  if (error) throw error;
  return "The email is ready. Check it, then approve it.";
}

export async function sendDoctorRequest(
  admin: SupabaseClient,
  input: Of & { text: string; staff: Staff; now?: Date },
): Promise<string> {
  const now = input.now ?? new Date();
  const call = await loadCall(admin, input);
  const slots = (call.slots as string[]).map((at) => new Date(at).toISOString());
  if (!emailStillFits(input.text, slots)) {
    throw new Error("Keep the three lines with the times as they are, or press “Other times”.");
  }
  if (Date.parse(slots[0]) < now.getTime() + HOUR_MS) {
    throw new Error("The first of these times is too close by now. Press “Other times”.");
  }
  const [request] = await rows(
    admin
      .from("hospital_case_emails")
      .select("id, to_email, subject")
      .eq("id", call.request_id as string),
  );
  if (!request) throw new Error("The request to this hospital is not there any more.");
  const [{ sendEmail, hospitalReplyTo, senderMailbox }, { requestThreadToken }] = await Promise.all(
    [import("./email/resend.server"), import("./email/inbound")],
  );
  await claim(admin, "doctor_calls", input.callId, ["draft"]);
  const original = request.subject as string;
  const subject = /^re:/i.test(original) ? original : `Re: ${original}`;
  const token = requestThreadToken(request.id as string);
  const sent = await sendEmail({
    to: [request.to_email as string],
    bcc: [senderMailbox()],
    replyTo: hospitalReplyTo(),
    subject,
    text: input.text,
    html: `<!DOCTYPE html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#111827;font-size:15px;line-height:1.6;">${input.text
      .split(/\n{2,}/)
      .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
      .join("")}</body></html>`,
    // In the thread of the first request, so that the reply comes back to this lead.
    headers: { "In-Reply-To": token, References: token },
  });
  if (!sent.ok) {
    await release(admin, "doctor_calls", input.callId);
    throw new Error(`The email was not sent: ${sent.message}`);
  }
  await change(admin, input.callId, ["draft"], {
    status: "asked",
    busy_since: null,
    email_text: input.text,
    asked_at: now.toISOString(),
    asked_by: input.staff.staffId,
  });
  const { error } = await admin.from("communications").insert({
    case_id: input.caseId,
    person_id: input.staff.personId,
    channel: "email",
    direction: "outgoing",
    subject,
    body: `Doctor video call request sent to ${call.hospital_name} (${request.to_email}).\n\n${input.text}`,
    to_identifier: request.to_email,
    from_identifier: senderMailbox(),
    provider: "resend",
    external_message_id: sent.id,
    occurred_at: now.toISOString(),
    created_by: input.staff.staffId,
  });
  await logEvent(
    admin,
    input.caseId,
    {
      event: "asked",
      hospital: call.hospital_name as string,
      note: slots.map((at) => slotLabel(at, INDIA).en).join("; "),
    },
    input.staff.staffId,
  );
  return error
    ? "Sent, but it could not be saved in the conversation. Do not send it again."
    : `Sent to ${call.hospital_name}.`;
}

/* ---------- the hospital replies ---------- */

/**
 * Notes a hospital's email on the doctor call that waits for it. True when the email is
 * only about the call, so that no quotation is prepared from it: it names a time or a
 * meeting link, or it brings no file.
 */
export async function captureDoctorCallReply(
  admin: SupabaseClient,
  email: {
    caseId: string;
    requestId: string | null;
    senders: string[];
    text: string;
    html: string;
    hasFiles: boolean;
  },
  now = new Date(),
): Promise<boolean> {
  const { data, error } = await admin
    .from("doctor_calls")
    .select("*, hospital_case_emails ( to_email )")
    .eq("case_id", email.caseId)
    .in("status", ["asked", "ready", "confirmed"]);
  if (error) {
    if (isMissingSchemaError(error)) return false;
    throw error;
  }
  const open = (data ?? []) as Row[];
  const senders = email.senders.map((s) => s.toLowerCase());
  const bySender = open.filter((c) =>
    senders.includes(String(one(c.hospital_case_emails)?.to_email).toLowerCase()),
  );
  const call = email.requestId
    ? open.find((c) => c.request_id === email.requestId)
    : bySender.length === 1
      ? bySender[0]
      : undefined;
  if (!call) return false;
  const slots = (call.slots as string[]).map((at) => new Date(at).toISOString());
  const at = readHospitalTime(email.text, slots, now);
  const url = findMeetingUrl(email.text) ?? findMeetingUrl(email.html);
  const news = {
    hospital_words: email.text.slice(0, 2000),
    hospital_replied_at: now.toISOString(),
  };
  const isTold = call.status === "confirmed";
  const saved = await change(admin, call.id as string, [call.status as string], {
    ...news,
    ...(isTold
      ? // What the patient knows stays until a person looked at it.
        { note: "The hospital wrote again after the patient was told. Read it below." }
      : {
          status: "ready",
          starts_at: at ?? call.starts_at,
          meeting_url: url ?? call.meeting_url,
          note: null,
        }),
  });
  if (!saved) return false;
  await logEvent(admin, email.caseId, {
    event: "hospital_replied",
    hospital: call.hospital_name as string,
    at,
    note: at ? null : "The time has to be read by a person",
  });
  return Boolean(at || url) || !email.hasFiles;
}

/* ---------- the message to the patient ---------- */

function wordsOf(call: Row): DoctorCallWords | null {
  const [at, url] = [text(call.starts_at), text(call.meeting_url)];
  if (!at || !url) return null;
  const hospital = call.hospital_name as string;
  const doctor = text(call.doctor_name);
  return {
    at,
    url,
    place: placeOfZone(call.time_zone as string),
    doctor: { ar: text(call.doctor_name_ar) ?? doctor, en: doctor },
    hospital: { ar: text(call.hospital_name_ar) ?? hospital, en: hospital },
  };
}

/** Staff enter or correct the time and the link. The patient's message is made from them. */
export async function setDoctorCallTime(
  admin: SupabaseClient,
  input: Of & { startsAt: string; meetingUrl: string; now?: Date },
): Promise<string> {
  const now = input.now ?? new Date();
  const url = safeMeetingUrl(input.meetingUrl);
  if (!url) throw new Error("Enter the whole meeting link, starting with https://");
  if (Date.parse(input.startsAt) <= now.getTime()) throw new Error("This time is over already.");
  const saved = await change(admin, input.callId, ["asked", "ready", "confirmed"], {
    status: "ready",
    starts_at: input.startsAt,
    meeting_url: url,
    note: null,
    // Another time gets its own reminders.
    patient_reminder: null,
    owner_reminded_at: null,
  });
  if (!saved) throw new Error("This doctor call is not open any more.");
  return "Saved. Check the message to the patient, then approve it.";
}

/** Staff read the hospital's later email: the time that the patient knows still holds. */
export async function keepDoctorCallTime(admin: SupabaseClient, input: Of): Promise<string> {
  await loadCall(admin, input);
  if (!(await change(admin, input.callId, ["confirmed"], { note: null }))) {
    throw new Error("This doctor call is not open any more.");
  }
  return "Good. The patient gets the reminder one hour before.";
}

export async function tellPatient(
  admin: SupabaseClient,
  input: Of & { text: string; how: "send" | "phone"; staff: Staff; now?: Date },
): Promise<string> {
  const now = input.now ?? new Date();
  const call = await loadCall(admin, input);
  const words = wordsOf(call);
  if (!words) throw new Error("Enter the time and the meeting link first.");
  if (Date.parse(words.at) <= now.getTime()) throw new Error("This time is over already.");
  if (!patientTextFits(input.text, words.at, words.place, words.url)) {
    throw new Error("Keep the line with the time and the link as they are.");
  }
  await claim(admin, "doctor_calls", input.callId, ["ready"]);
  let message = "Written down: the patient knows.";
  if (input.how === "send") {
    try {
      message = await sendPatientWhatsApp(admin, {
        caseId: input.caseId,
        ...input.staff,
        text: input.text,
      });
    } catch (error) {
      await release(admin, "doctor_calls", input.callId);
      throw error;
    }
  }
  await change(admin, input.callId, ["ready"], {
    status: "confirmed",
    busy_since: null,
    told_at: now.toISOString(),
    told_by: input.staff.staffId,
  });
  await logEvent(
    admin,
    input.caseId,
    {
      event: input.how === "send" ? "told" : "told_by_phone",
      hospital: call.hospital_name as string,
      at: words.at,
    },
    input.staff.staffId,
  );
  return message;
}

/* ---------- after the call, and closing ---------- */

export async function saveDoctorOutcome(
  admin: SupabaseClient,
  input: Of & { outcome: DoctorCallOutcome; staffId: string; now?: Date },
): Promise<string> {
  const now = input.now ?? new Date();
  const call = await loadCall(admin, input);
  if (!call.starts_at || Date.parse(call.starts_at as string) > now.getTime()) {
    throw new Error("The call has not started yet.");
  }
  const saved = await change(admin, input.callId, ["confirmed", "done"], {
    status: "done",
    outcome: input.outcome,
    outcome_by: input.staffId,
    outcome_at: now.toISOString(),
  });
  if (!saved) throw new Error("This doctor call is not open any more.");
  await logEvent(
    admin,
    input.caseId,
    { event: "outcome", outcome: input.outcome, at: call.starts_at as string },
    input.staffId,
  );
  return "Written down in the Timeline.";
}

export async function closeDoctorCall(
  admin: SupabaseClient,
  input: Of & { staffId: string },
): Promise<string> {
  const call = await loadCall(admin, input);
  if (!(await change(admin, input.callId, OPEN, { status: "closed" }))) {
    throw new Error("This doctor call is closed already.");
  }
  if (call.status === "draft") return "Draft deleted. Nothing was sent.";
  await logEvent(
    admin,
    input.caseId,
    { event: "closed", hospital: call.hospital_name as string },
    input.staffId,
  );
  return call.status === "confirmed"
    ? "Closed. Please tell the patient and the hospital: nothing was sent."
    : "Closed. Please tell the hospital: nothing was sent.";
}

/* ---------- reminders ---------- */

export async function runDoctorCallsJob(
  admin: SupabaseClient,
  now = new Date(),
): Promise<{ reminded: number } | null> {
  const { data, error } = await admin
    .from("doctor_calls")
    .select(`*, cases!doctor_calls_case_id_fkey ( ${LEAD_COLUMNS} )`)
    .eq("status", "confirmed")
    .gte("starts_at", now.toISOString())
    .lte("starts_at", new Date(now.getTime() + REMIND_MS).toISOString())
    .order("starts_at")
    .limit(20);
  if (error) {
    // The table comes with migration 0023.
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  let reminded = 0;
  for (const call of (data ?? []) as Row[]) {
    const words = wordsOf(call);
    if (!words || (call.patient_reminder && call.owner_reminded_at)) continue;
    const { ar } = doctorReminderText(words);
    // The time may be wrong by now, so nothing goes to the patient by itself.
    const hold = call.note
      ? "The patient was not reminded: the hospital wrote again. Read it in the case and confirm the time."
      : null;
    if (hold && call.owner_reminded_at) continue;
    try {
      await remindOfCall(admin, {
        table: "doctor_calls",
        status: "confirmed",
        call,
        text: ar,
        now,
        hold,
        log: (event, note) =>
          logEvent(admin, call.case_id as string, { event, at: words.at, note }),
        video: {
          lines: [
            `Doctor video call: ${words.doctor.en ?? "the treating doctor"}, ${words.hospital.en}`,
            `Meeting link: ${words.url}`,
          ],
          remind: ar,
        },
      });
      reminded += 1;
    } catch {
      console.error("[doctor-calls] a reminder failed.");
    }
  }
  return { reminded };
}

/* ---------- for the pages ---------- */

/** A lead that was lost has nothing left to approve. */
export const isClosed = (lead: Row | null | undefined) =>
  lead?.status === "lost" || lead?.status === "cancelled";

export type DoctorCall = {
  id: string;
  caseId: string;
  requestId: string;
  leadId: string;
  name: string;
  whatsapp: string | null;
  hospital: string;
  doctor: string | null;
  status: "draft" | "asked" | "ready" | "confirmed" | "done";
  /** A try to send was cut short: nobody knows whether it went out. */
  isUnsure: boolean;
  /** The three times on an Indian clock, for the date fields. */
  slots: { clock: string; india: string }[];
  emailText: string;
  hospitalWords: string | null;
  startsClock: string | null;
  india: string | null;
  patientTime: string | null;
  isPlaceKnown: boolean;
  meetingUrl: string | null;
  /** The message to the patient, once there are a time and a link. */
  message: { ar: string; en: string } | null;
  note: string | null;
  reminder: "sent" | "email" | "not_possible" | null;
  hasStarted: boolean;
  outcome: DoctorCallOutcome | null;
};

function readCall(row: Row, now: Date): DoctorCall | null {
  const found = one(row.cases);
  if (!found) return null;
  const lead = readLead(found);
  const words = wordsOf(row);
  const at = text(row.starts_at);
  const place = placeOfZone(row.time_zone as string);
  const busy = text(row.busy_since);
  return {
    id: row.id as string,
    caseId: lead.caseId,
    requestId: row.request_id as string,
    leadId: lead.leadId,
    name: lead.name,
    whatsapp: lead.phone,
    hospital: row.hospital_name as string,
    doctor: text(row.doctor_name),
    status: row.status as DoctorCall["status"],
    isUnsure: Boolean(busy && Date.parse(busy) < now.getTime() - BUSY_MS),
    slots: (row.slots as string[]).map((slot) => ({
      clock: toIndiaClock(slot),
      india: slotLabel(slot, INDIA).en,
    })),
    emailText: row.email_text as string,
    hospitalWords: text(row.hospital_words),
    startsClock: at && toIndiaClock(at),
    india: at && slotLabel(at, INDIA).en,
    patientTime: at && `${slotLabel(at, place.zone).en}, ${place.en}`,
    isPlaceKnown: place.zone !== INDIA,
    meetingUrl: text(row.meeting_url),
    message: words && patientCallText(words),
    note: text(row.note),
    reminder: text(row.patient_reminder) as DoctorCall["reminder"],
    hasStarted: Boolean(at && Date.parse(at) <= now.getTime()),
    outcome: text(row.outcome) as DoctorCallOutcome | null,
  };
}

/** The doctor calls of one lead, or all that wait for staff. Null before migration 0023. */
export async function loadDoctorCalls(
  db: SupabaseClient,
  caseId: string | null,
  now = new Date(),
): Promise<DoctorCall[] | null> {
  let query = db
    .from("doctor_calls")
    .select(`*, cases!doctor_calls_case_id_fkey ( ${LEAD_COLUMNS}, status )`)
    .in("status", caseId ? [...OPEN, "done"] : ["draft", "ready", "confirmed"])
    .order("created_at", { ascending: false })
    .limit(50);
  if (caseId) query = query.eq("case_id", caseId);
  const { data, error } = await query;
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  return ((data ?? []) as Row[])
    .filter((row) => caseId || !isClosed(one(row.cases)))
    .flatMap((row) => readCall(row, now) ?? []);
}
