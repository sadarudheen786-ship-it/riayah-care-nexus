/**
 * The patient's journey as the Case Workspace shows it: what to do at each stage,
 * which files can be uploaded there, and the travel checklist. The rules for moving
 * a lead (which proof each stage needs) are in the database, migration 0019, so
 * nothing here decides whether a move is allowed. Client-safe.
 */

import { STAGE_CHOICES, stageIndex, type WorkflowStage } from "./lead-stages";
import { PATIENT_CHANNELS } from "./social/channels";

export const NEEDS_JOURNEY_MIGRATION =
  "Apply migration 0019 (case journey and proof) in Supabase first.";

/** Files staff upload to a lead. The values are the database's document types. */
export const CASE_DOCUMENTS = {
  medical_report: "Medical report",
  hospital_opinion: "Hospital estimate",
  passport: "Passport copy",
  visa_invitation_letter: "Visa invitation letter",
  flight_ticket: "Flight ticket",
  opd_note: "OPD note",
  hospital_update: "Hospital update",
  admission_record: "Admission record",
  discharge_summary: "Discharge summary",
  final_bill: "Final bill",
  report_copies: "Report copies",
  fit_to_fly_certificate: "Fit-to-fly certificate",
  medical_leave_letter: "Medical leave letter",
  companion_letter: "Companion letter",
} as const;
export type CaseDocumentType = keyof typeof CASE_DOCUMENTS;
export const CASE_DOCUMENT_TYPES = Object.keys(CASE_DOCUMENTS) as CaseDocumentType[];

export function documentLabel(type: string | null | undefined): string {
  if (type && type in CASE_DOCUMENTS) return CASE_DOCUMENTS[type as CaseDocumentType];
  return type ? type.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "Document";
}

export const MAX_CASE_FILE_BYTES = 10_000_000;

/** The travel checklist, in order. "upload" items are ticked by the upload itself. */
export const TRAVEL_ITEMS: ReadonlyArray<{
  item: string;
  label: string;
  upload?: CaseDocumentType;
}> = [
  { item: "passport_received", label: "Passport copy received", upload: "passport" },
  { item: "visa_letter_requested", label: "Visa invitation letter requested" },
  {
    item: "visa_letter_uploaded",
    label: "Visa invitation letter uploaded",
    upload: "visa_invitation_letter",
  },
  { item: "flight_ticket_uploaded", label: "Flight ticket uploaded", upload: "flight_ticket" },
  { item: "pickup_arranged", label: "Airport pickup arranged" },
  { item: "accommodation_booked", label: "Accommodation booked" },
  { item: "pickup_confirmed", label: "Patient picked up at the airport" },
];

export function travelItemLabel(item: string | null | undefined): string {
  return TRAVEL_ITEMS.find((t) => t.item === item)?.label ?? "Travel checklist";
}

/** The parts of the "Current step" card, besides the text and the uploads. */
export type StepPart =
  | "reply"
  | "reports"
  | "hospitals"
  | "hospital_reply"
  | "quotation"
  | "confirmation"
  | "travel"
  | "hospital_ids"
  | "feedback";

export type JourneyStep = { todo: string; parts: StepPart[]; uploads: CaseDocumentType[] };

const STEPS: Partial<Record<WorkflowStage, JourneyStep>> = {
  lead_captured: {
    todo: "Reply to the patient and ask for the medical reports.",
    parts: ["reply"],
    uploads: [],
  },
  reports_requested: {
    todo: "Wait for the medical reports. Ask again if they do not come.",
    parts: ["reply", "reports"],
    uploads: ["medical_report"],
  },
  reports_received: {
    todo: "Check the reports, then send them to a hospital.",
    parts: ["reports", "hospitals"],
    uploads: ["medical_report"],
  },
  medical_review: {
    todo: "Wait for the hospital's plan. Remind the hospital if it does not answer.",
    parts: ["hospitals"],
    uploads: ["hospital_opinion"],
  },
  hospital_opinion_received: {
    todo: "Read the hospital's plan. Check the quotation and send it to the patient.",
    parts: ["hospital_reply", "quotation"],
    uploads: ["hospital_opinion"],
  },
  quotation_sent: {
    todo: "The quotation is with the patient. Answer the questions about it.",
    parts: ["quotation", "reply"],
    uploads: [],
  },
  patient_decision: {
    todo: "Help the patient decide. When the patient says yes, mark that message and upload the passport.",
    parts: ["quotation", "reply", "confirmation"],
    uploads: ["passport"],
  },
  confirmed: {
    todo: "Ask the hospital for the visa invitation letter and upload it.",
    parts: ["travel"],
    uploads: [],
  },
  visa_processing: {
    todo: "Help with the visa, then upload the flight ticket.",
    parts: ["travel"],
    uploads: [],
  },
  travel_booking: {
    todo: "Arrange the pickup and the stay. Confirm the pickup on the day of arrival.",
    parts: ["travel", "hospital_ids"],
    uploads: [],
  },
  arrival: {
    todo: "Take the patient to the first consultation, then upload the OPD note.",
    parts: ["travel", "hospital_ids"],
    uploads: ["opd_note", "hospital_update"],
  },
  op_consultation: {
    todo: "When the hospital admits the patient, type the IP number or upload the admission record.",
    parts: ["hospital_ids"],
    uploads: ["admission_record"],
  },
  admission: {
    todo: "Upload the hospital's update when the treatment is done or has started.",
    parts: [],
    uploads: ["hospital_update"],
  },
  surgery: {
    todo: "Support the patient. Upload the discharge summary when the patient leaves the hospital.",
    parts: [],
    uploads: ["discharge_summary"],
  },
  discharge: {
    todo: "Finish the discharge checklist and send a follow-up message: how is the recovery?",
    parts: ["reply"],
    uploads: [],
  },
  follow_up: {
    todo: "Upload the final bill or write down the patient's feedback, then complete the journey.",
    parts: ["reply", "feedback"],
    uploads: ["final_bill"],
  },
  closed: { todo: "Nothing more to do on this lead.", parts: [], uploads: [] },
};

/** The last stage of the list that is not after the given one: "icu" is shown as surgery. */
export function listedStage(stage: string | null | undefined): WorkflowStage {
  const position = stageIndex(stage);
  return STAGE_CHOICES.filter((c) => stageIndex(c.value) <= position).at(-1)!.value;
}

export function journeyStep(stage: string | null | undefined): JourneyStep {
  return STEPS[listedStage(stage)]!;
}

/** What the database says about the lead's next step. Null until migration 0019 is applied. */
export type Journey = {
  since: string;
  next: WorkflowStage | null;
  /** What is still missing for the next stage, in words. */
  missing: string[];
};

/** How many leads one call may ask about (getLeadJourneys). */
export const JOURNEYS_PER_CALL = 20;

/* ---------- the WhatsApp reply window ---------- */

const REPLY_WINDOW_MS = 24 * 60 * 60_000;
/** The chats with the patient: emails and notes are not one. */
export const isChatKind = (kind: string) =>
  kind === "voice" || (PATIENT_CHANNELS as readonly string[]).includes(kind);

/**
 * Meta lets a business write freely (WhatsApp, Instagram, Facebook) for 24 hours after the patient's last
 * message. Returns the end of that time, or null when it is over (or never began).
 */
export function replyWindowEnd(
  messages: ReadonlyArray<{ kind: string; direction: string; occurredAt: string }>,
  now = new Date(),
): string | null {
  const last = Math.max(
    ...messages
      .filter((m) => isChatKind(m.kind) && m.direction !== "outgoing" && m.direction !== "outbound")
      .map((m) => new Date(m.occurredAt).getTime()),
  );
  const end = last + REPLY_WINDOW_MS;
  return Number.isFinite(end) && end > now.getTime() ? new Date(end).toISOString() : null;
}

/** A UHID or IP number the AI read, only when it looks like one. */
export function readPatientId(value: string | null | undefined): string | null {
  const id = (value ?? "").trim().replace(/^(uhid|mrn|mr\s*no|ip\s*no)\b[\s.:#-]*/i, "");
  // Our own Lead IDs, names and sentences are not hospital numbers.
  if (!/\d{3}/.test(id) || id.length > 30 || /^(rc|q-rc)-/i.test(id)) return null;
  return /^[A-Za-z0-9][A-Za-z0-9\-/. ]*$/.test(id) ? id : null;
}
