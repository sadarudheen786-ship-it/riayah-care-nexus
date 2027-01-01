/**
 * Pure helpers for the Case Workspace: where a lead is on the journey, what to
 * do next, how to read voice-note and hospital-reply messages, and how audit
 * rows read on the timeline. Client-safe: the page and the server share them.
 */

import { ARRIVAL_ACTION, arrivalEventText } from "./arrival";
import { RETENTION_ACTION, retentionEventText } from "./retention";
import { CALL_ACTION, callEventText } from "./calls";
import { COMPLICATION_ACTION, complicationEventText } from "./complication";
import { CONSENT_ACTION, consentEventText } from "./consent";
import { COMPLAINT_ACTION, complaintEventText } from "./complaints";
import {
  DISCHARGE_ACTION,
  DISCHARGE_ITEM_ACTION,
  dischargeEventText,
  dischargeItemText,
} from "./discharge";
import { NIGHT_ACTION, nightEventText } from "./night-alert";
import { PULSE_ACTION, pulseEventText } from "./pulse";
import { REVIEW_ACTION, reviewEventText } from "./reviews";
import { EXCEPTION_ACTION, exceptionEventText } from "./quotation-check";
import { SERVICE_ACTION, serviceEventText } from "./services";
import { DOCTOR_CALL_ACTION, doctorCallEventText } from "./doctor-calls";
import { TRUST_PACK_ACTION, trustPackEventText } from "./trust-pack";
import { SOURCE_LABELS, isLeadSource } from "./lead-origin";
import { COACH_ACTION, coachEventText } from "./reply-coach";
import { AGENT_ACTION, agentEventText } from "./agent-timeline";
import { documentLabel, isChatKind, travelItemLabel } from "./case-journey";
import { socialChannel, type PatientChannel } from "./social/channels";
import { stripQuotedReply } from "./email/inbound";
import {
  STAGE_CHOICES,
  STAGE_ORDER,
  lostReasonLabel,
  stageIndex,
  stageLabel,
  type WorkflowStage,
} from "./lead-stages";

/** The journey steps the lifecycle tracker shows (the stages staff can choose). */
export const LIFECYCLE_STEPS = STAGE_CHOICES.map((c) => ({ value: c.value, label: c.label }));

/**
 * Index into LIFECYCLE_STEPS for a workflow stage. Stages not in the list
 * (e.g. hospital_shortlist) count as the furthest listed step before them.
 */
export function lifecycleIndex(stage: string | null | undefined): number {
  const position = stageIndex(stage);
  let index = 0;
  LIFECYCLE_STEPS.forEach((step, i) => {
    if (STAGE_ORDER.indexOf(step.value) <= position) index = i;
  });
  return index;
}

/** How much of the journey is behind the patient: 0 for a new lead, 100 once it is completed. */
export function journeyPercent(stage: string | null | undefined): number {
  return Math.round((lifecycleIndex(stage) / (LIFECYCLE_STEPS.length - 1)) * 100);
}

/** The journey in six parts; `first` and `last` are positions in LIFECYCLE_STEPS. */
export const JOURNEY_CHAPTERS = [
  { label: "Enquiry", from: "lead_captured" },
  { label: "Medical plan", from: "medical_review" },
  { label: "Quotation", from: "quotation_sent" },
  { label: "Travel", from: "visa_processing" },
  { label: "Treatment", from: "op_consultation" },
  { label: "Aftercare", from: "follow_up" },
].map((chapter, i, all) => ({
  label: chapter.label,
  first: lifecycleIndex(chapter.from),
  last: i + 1 < all.length ? lifecycleIndex(all[i + 1].from) - 1 : LIFECYCLE_STEPS.length - 1,
}));

/**
 * What a list or the daily brief can ask staff to do about a lead. The workspace
 * shows the same action ready with ?action=…; it never does it by itself.
 */
export const LEAD_ACTIONS = ["reply", "assign", "hospital", "remind", "move", "arrival"] as const;
export type LeadActionKind = (typeof LEAD_ACTIONS)[number];
export type LeadAction = { kind: LeadActionKind; label: string };

/** The action as a button, e.g. "Move to Hospital plan received". */
export function leadAction(kind: LeadActionKind, workflowStage: string): LeadAction {
  const next = nextStageChoice(workflowStage);
  const labels: Record<LeadActionKind, string> = {
    reply: "Reply to the patient",
    assign: "Assign coordinator",
    hospital: "Send to hospital",
    remind: "Send hospital reminder",
    move: next ? `Move to ${stageLabel(next)}` : "Open workspace",
    arrival: "Fill in the arrival plan",
  };
  return { kind, label: labels[kind] };
}

/** The next stage staff can pick after `stage` (null at the end of the journey). */
export function nextStageChoice(stage: string | null | undefined): WorkflowStage | null {
  const position = stageIndex(stage);
  return STAGE_CHOICES.find((c) => stageIndex(c.value) > position)?.value ?? null;
}

/** "Patient waiting for a reply (3h)." */
export function waitingHint(hours: number): string {
  const waited = hours < 1 ? "under 1h" : hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
  return `Patient waiting for a reply (${waited}).`;
}

/** Hours since the first incoming chat message after our last outgoing one; null if none. */
export function patientWaitingHours(
  messages: ReadonlyArray<{ kind: string; direction: string; occurredAt: string }>,
  now = new Date(),
): number | null {
  const chat = messages
    .filter((m) => isChatKind(m.kind))
    .sort((a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime());
  const outgoing = (d: string) => d === "outgoing" || d === "outbound";
  let lastOut = -1;
  chat.forEach((m, i) => {
    if (outgoing(m.direction)) lastOut = i;
  });
  const waiting = chat.slice(lastOut + 1).find((m) => !outgoing(m.direction));
  if (!waiting) return null;
  return Math.max(
    0,
    Math.floor((now.getTime() - new Date(waiting.occurredAt).getTime()) / 3_600_000),
  );
}

/** A wa.me link for the patient's WhatsApp (or phone) number; null when there is no usable number. */
export function whatsappChatUrl(number: string | null | undefined): string | null {
  const digits = (number ?? "").replace(/\D/g, "").replace(/^00/, "");
  return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}

export type ConversationKind = PatientChannel | "voice" | "email" | "other";

export const VOICE_PREFIX = "Voice note transcript:";

export function conversationKind(
  channel: string | null | undefined,
  body: string | null | undefined,
  provider?: string | null,
): ConversationKind {
  // Without its words yet, a voice note has only its channel.
  if (channel === "voice_note" || (body ?? "").startsWith(VOICE_PREFIX)) return "voice";
  if (channel === "email") return "email";
  const social = socialChannel(provider);
  if (social) return social;
  if (channel === "whatsapp" || channel === "instagram" || channel === "facebook") return channel;
  return "other";
}

export type VoiceNoteText = {
  transcript: string;
  english: string | null;
  summary: string | null;
  unclear: string | null;
};

/** Splits a stored voice-note message into transcript, English translation and summary. */
export function parseVoiceNote(body: string): VoiceNoteText {
  const text = body.startsWith(VOICE_PREFIX) ? body.slice(VOICE_PREFIX.length) : body;
  const section = (label: string) => {
    const match = text.match(
      new RegExp(
        `\\n\\s*${label}:\\s*([\\s\\S]*?)(?=\\n\\s*(?:English|Summary|Unclear \\(listen to the audio\\)):|$)`,
      ),
    );
    return match ? match[1].trim() || null : null;
  };
  const transcript = text
    .split(/\n\s*(?:English|Summary|Unclear \(listen to the audio\)):/)[0]
    .trim();
  return {
    transcript,
    english: section("English"),
    summary: section("Summary"),
    unclear: section("Unclear \\(listen to the audio\\)"),
  };
}

export type HospitalRequestLike = {
  id: string;
  hospitalName: string;
  toEmail: string;
  sentAt: string;
};

export type InboundEmailLike = {
  id: string;
  fromAddress: string | null;
  body: string | null;
  occurredAt: string;
  /** The request the reply was matched to when it arrived (newer replies). */
  requestId?: string | null;
};

export type MatchedReply = { id: string; occurredAt: string; text: string };

const REPLY_HEADER = /^Reply (?:from [^\n]*|received[^\n]*)\n+/;
const ATTACHMENTS_LINE = /\n*(Attachments \(in your Riayah[Cc]are inbox\):[^\n]*)\s*$/;

/**
 * A stored hospital reply, ready to show: without the quoted "On … wrote:" tail
 * (replies saved before that was cut keep it in the database) and, unless
 * keepHeader, without the "Reply from …:" line. The attachments note is kept.
 */
export function cleanStoredReply(body: string | null | undefined, keepHeader = false): string {
  let text = (body ?? "").replace(/\r\n/g, "\n");
  const header = text.match(REPLY_HEADER)?.[0] ?? "";
  text = text.slice(header.length);
  const attachments = text.match(ATTACHMENTS_LINE)?.[1] ?? null;
  if (attachments) text = text.replace(ATTACHMENTS_LINE, "");
  const cleaned = stripQuotedReply(text) || "(No text in the email; see attachments.)";
  return [keepHeader && header ? header.trim() : null, cleaned, attachments]
    .filter(Boolean)
    .join("\n\n");
}

/** The hospital request id a reply was matched to on arrival (communications.provider_payload). */
export function replyRequestId(payload: unknown): string | null {
  const id = (payload as { hospital_case_email_id?: unknown } | null)?.hospital_case_email_id;
  return typeof id === "string" && id ? id : null;
}

/**
 * Puts each hospital reply under the request it answers: the request recorded
 * when the reply arrived; for older replies without one, the latest request
 * sent before the reply to exactly the sender's address.
 */
export function matchHospitalReplies(
  requests: readonly HospitalRequestLike[],
  replies: readonly InboundEmailLike[],
): Record<string, MatchedReply[]> {
  const out: Record<string, MatchedReply[]> = {};
  const byId = new Map(requests.map((r) => [r.id, r]));
  for (const reply of replies) {
    let request = reply.requestId ? byId.get(reply.requestId) : undefined;
    if (!request && !reply.requestId) {
      const from = reply.fromAddress?.trim().toLowerCase() ?? "";
      const at = new Date(reply.occurredAt).getTime();
      const candidates = requests.filter(
        (r) =>
          from && r.toEmail.trim().toLowerCase() === from && new Date(r.sentAt).getTime() <= at,
      );
      request = candidates.length
        ? candidates.reduce((a, b) =>
            new Date(b.sentAt).getTime() > new Date(a.sentAt).getTime() ? b : a,
          )
        : undefined;
    }
    if (!request) continue;
    (out[request.id] ??= []).push({
      id: reply.id,
      occurredAt: reply.occurredAt,
      text: cleanStoredReply(reply.body),
    });
  }
  for (const list of Object.values(out)) {
    list.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
  }
  return out;
}

/** The newest hospital reply across all requests, for "A hospital has replied: read the plan". */
export function latestHospitalReply(
  requests: ReadonlyArray<{ id: string; hospitalName: string }>,
  repliesByRequest: Record<string, readonly MatchedReply[]>,
): (MatchedReply & { hospitalName: string }) | null {
  let latest: (MatchedReply & { hospitalName: string }) | null = null;
  for (const r of requests) {
    for (const reply of repliesByRequest[r.id] ?? []) {
      if (!latest || new Date(reply.occurredAt).getTime() > new Date(latest.occurredAt).getTime()) {
        latest = { ...reply, hospitalName: r.hospitalName };
      }
    }
  }
  return latest;
}

export type AuditRowLike = {
  action: string;
  human_change: unknown;
  output?: unknown;
  input_source?: string | null;
};

const FIELD_LABEL: Record<string, string> = {
  patient_name: "name",
  phone_number: "phone",
  whatsapp_number: "WhatsApp number",
  country: "country",
  city: "city",
  language: "language",
  age: "age",
  gender: "gender",
  condition: "condition",
  treatment_requested: "treatment requested",
  symptoms: "symptoms",
  current_issue: "current issue",
  previous_treatment: "previous treatment",
  preferred_hospital: "preferred hospital",
  preferred_doctor: "preferred doctor",
  preferred_treatment_location: "preferred location",
  expected_timeframe: "timeframe",
  stated_urgency: "urgency",
  other_information: "other details",
};

const RECEIVED_LABEL: Record<string, string> = {
  voice_transcript: "Voice note received",
  patient_message: "Message received",
  lead_form: "Form enquiry received",
  manual_entry: "Entered by staff",
};

/** "Condition updated", "Condition, symptoms and age updated", "Name, age, city and 2 more updated". */
export function fieldsUpdatedTitle(fields: readonly string[]): string | null {
  const labels = [...new Set(fields.map((f) => FIELD_LABEL[f] ?? f.replace(/_/g, " ")))];
  if (!labels.length) return null;
  const shown = labels.length > 4 ? [...labels.slice(0, 3), `${labels.length - 3} more`] : labels;
  const list =
    shown.length === 1
      ? shown[0]
      : `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} updated`;
}

const AI_SOURCE_LABEL: Record<string, string> = {
  medical_report: "a medical report",
  voice_transcript: "a voice note",
  patient_message: "a message",
  existing_record: "an earlier report",
};

const PROOF_LABEL: Record<string, string> = {
  communications: "a message",
  document_extractions: "an AI reading of a report",
  case_hospital_ids: "a hospital UHID",
  case_feedback: "the patient's feedback",
};

/** How an ai_intake_audit row reads on the timeline. "by" is the staff member's name. */
export function auditEventText(
  row: AuditRowLike,
  by: string | null = null,
): {
  title: string;
  detail: string | null;
  byAi: boolean;
  /** Which agent did it. */
  agent?: string | null;
} {
  const change = (row.human_change ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  switch (row.action) {
    case "stage_change": {
      const from = change.from ? `From ${stageLabel(str(change.from))}` : null;
      const moved = `Moved to ${stageLabel(str(change.to))}`;
      if (change.without_proof === true) {
        const missing = Array.isArray(change.missing) ? change.missing.join("; ") : null;
        return {
          title: `Moved without proof by ${by ?? "an admin"}: ${str(change.reason) ?? ""}`,
          detail: [moved, from, missing ? `Missing: ${missing}` : null].filter(Boolean).join(" · "),
          byAi: false,
        };
      }
      return {
        title: `Moved ${change.moved_back === true ? "back " : ""}to ${stageLabel(str(change.to))}`,
        detail:
          [
            from,
            change.automatic === true ? "Automatic: the proof is there" : null,
            str(change.reason) ?? str(change.note),
          ]
            .filter(Boolean)
            .join(" · ") || null,
        byAi: false,
      };
    }
    case "document_uploaded":
    case "document_deleted": {
      const label = documentLabel(str(change.document_type));
      const date = str(change.document_date);
      return {
        title: `${label} ${row.action === "document_deleted" ? "deleted" : "uploaded"}`,
        detail:
          [str(change.title), date ? `Date ${date}` : null].filter(Boolean).join(" · ") || null,
        byAi: false,
      };
    }
    case "proof_deleted":
      return {
        title: `Proof deleted: ${PROOF_LABEL[str(change.kind) ?? ""] ?? "a record"}`,
        detail: str(change.uhid),
        byAi: false,
      };
    case "travel_item":
      return {
        title: `${travelItemLabel(str(change.item))}: ${change.done === true ? "done" : "not done"}`,
        detail: null,
        byAi: false,
      };
    case "confirmation_marked":
      return {
        title:
          change.confirmed === false
            ? "Confirmation mark removed from a patient message"
            : "Patient message marked as confirmation",
        detail: null,
        byAi: false,
      };
    case "hospital_id_saved":
      return {
        title: `${str(change.hospital) ?? "Hospital"} UHID: ${str(change.uhid) ?? "—"}`,
        detail:
          [
            str(change.ip_number) ? `IP: ${str(change.ip_number)}` : null,
            str(change.previous_uhid) && change.previous_uhid !== change.uhid
              ? `Before: ${str(change.previous_uhid)}`
              : null,
          ]
            .filter(Boolean)
            .join(" · ") || null,
        byAi: false,
      };
    case "quotation_shared":
      return {
        title: `Quotation ${str(change.number) ?? ""} sent to the patient`,
        detail: change.method === "link" ? "As a link" : "As a PDF",
        byAi: false,
      };
    case "quotation_opened":
      return {
        title: `The patient opened quotation ${str(change.number) ?? ""}`,
        detail: null,
        byAi: false,
      };
    case "feedback_recorded":
      return {
        title: "Patient feedback written down",
        detail: typeof change.rating === "number" ? `${change.rating} of 5` : null,
        byAi: false,
      };
    case "coordinator_assigned":
      return {
        title: str(change.to_name) ? `Assigned to ${str(change.to_name)}` : "Coordinator removed",
        detail: null,
        byAi: false,
      };
    case AGENT_ACTION: {
      const { by: agent, ...text } = agentEventText(change, by);
      return text.byAi ? { ...text, agent } : text;
    }
    case COACH_ACTION:
      return coachEventText(change);
    case "marked_lost":
      return {
        title: `Marked lost: ${str(change.reason_label) ?? lostReasonLabel(str(change.reason))}`,
        detail: str(change.note),
        byAi: false,
      };
    case ARRIVAL_ACTION:
      return arrivalEventText(change);
    case DISCHARGE_ACTION:
      return dischargeEventText(change);
    case DISCHARGE_ITEM_ACTION:
      return dischargeItemText(change);
    case RETENTION_ACTION:
      return retentionEventText(change);
    case COMPLICATION_ACTION:
      return complicationEventText(change);
    case NIGHT_ACTION:
      return nightEventText(change);
    case CALL_ACTION:
      return callEventText(change);
    case DOCTOR_CALL_ACTION:
      return doctorCallEventText(change);
    case TRUST_PACK_ACTION:
      return trustPackEventText(change);
    case CONSENT_ACTION:
      return consentEventText(change);
    case EXCEPTION_ACTION:
      return exceptionEventText(change);
    case PULSE_ACTION:
      return pulseEventText(change);
    case REVIEW_ACTION:
      return reviewEventText(change);
    case COMPLAINT_ACTION:
      return complaintEventText(change);
    case SERVICE_ACTION:
      return serviceEventText(change);
    case "source_set":
      return {
        title: isLeadSource(change.source)
          ? `Source set to ${SOURCE_LABELS[change.source]}`
          : "Source set back to automatic",
        detail: null,
        byAi: false,
      };
    case "reopened":
      return { title: "Lead reopened", detail: null, byAi: false };
    case "leads_joined":
      return {
        title: str(change.from) ? `Joined with ${str(change.from)}` : "Joined with another lead",
        detail: "The messages and files of both leads are here",
        byAi: false,
      };
    case "priority_override":
      return { title: "Priority changed by staff", detail: str(change.reason), byAi: false };
    case "whatsapp_report_read":
      return {
        title: `AI read ${AI_SOURCE_LABEL[row.input_source ?? ""] ?? "an incoming file"}`,
        detail: null,
        byAi: true,
      };
    case "document_extracted":
      return { title: "AI read an uploaded document", detail: null, byAi: true };
    case "brief_regenerated":
      return { title: "AI brief rewritten from all evidence", detail: null, byAi: false };
    case "lead_created":
    case "lead_updated": {
      const output = (row.output ?? {}) as Record<string, unknown>;
      const fields = Array.isArray(output.extracted_fields)
        ? (output.extracted_fields as Array<{ field?: unknown }>)
            .map((f) => (typeof f?.field === "string" ? f.field : null))
            .filter((f): f is string => !!f)
        : [];
      const assigned = Boolean(str(output.coordinator_assigned));
      if (row.action === "lead_created") {
        return {
          title: "Lead created",
          detail:
            [
              fieldsUpdatedTitle(fields)?.replace(/ updated$/, " captured"),
              assigned ? "Coordinator assigned" : null,
            ]
              .filter(Boolean)
              .join(" · ") || null,
          byAi: false,
        };
      }
      const updated = fieldsUpdatedTitle(fields);
      return {
        title:
          updated ??
          (assigned
            ? "Coordinator assigned"
            : (RECEIVED_LABEL[row.input_source ?? ""] ?? "Message received")),
        detail: updated && assigned ? "Coordinator assigned" : null,
        byAi: false,
      };
    }
    default:
      return {
        title: row.action.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
        detail: null,
        byAi: false,
      };
  }
}

export type TimelineAuditRow = {
  id: string;
  action: string;
  human_change: unknown;
  output?: unknown;
  input_source?: string | null;
  changed_by?: string | null;
  created_at: string;
  case_id?: string | null;
};

export type TimelineRequest = {
  id: string;
  caseId?: string | null;
  hospitalName: string;
  toEmail: string;
  status: string;
  sentAt: string;
  repliedAt: string | null;
};

export type TimelineEvent = {
  id: string;
  at: string;
  title: string;
  detail: string | null;
  by: string | null;
  byAi: boolean;
  caseId: string | null;
};

/**
 * Timeline events from audit rows and hospital requests, newest first. Each
 * lead's "Lead created" appears once (its earliest row). Used by the Case
 * Workspace (one lead) and the Command Center (all leads).
 */
export function buildTimelineEvents(params: {
  audit: readonly TimelineAuditRow[];
  requests: readonly TimelineRequest[];
  staffNames?: ReadonlyMap<string, string>;
}): TimelineEvent[] {
  const firstCreated = new Map<string, TimelineAuditRow>();
  for (const row of params.audit) {
    if (row.action !== "lead_created") continue;
    const key = row.case_id ?? "";
    const seen = firstCreated.get(key);
    if (!seen || new Date(row.created_at).getTime() < new Date(seen.created_at).getTime()) {
      firstCreated.set(key, row);
    }
  }
  const events: TimelineEvent[] = [];
  for (const row of params.audit) {
    if (row.action === "lead_created" && firstCreated.get(row.case_id ?? "") !== row) continue;
    const staff = params.staffNames?.get(row.changed_by ?? "") ?? null;
    const text = auditEventText(row, staff);
    events.push({
      id: `a:${row.id}`,
      at: row.created_at,
      title: text.title,
      detail: text.detail,
      by: text.byAi ? (text.agent ?? "AI") : staff,
      byAi: text.byAi,
      caseId: row.case_id ?? null,
    });
  }
  for (const r of params.requests) {
    events.push({
      id: `h:${r.id}`,
      at: r.sentAt,
      title:
        r.status === "failed" ? `Email to ${r.hospitalName} failed` : `Sent to ${r.hospitalName}`,
      detail: r.toEmail,
      by: null,
      byAi: false,
      caseId: r.caseId ?? null,
    });
    if (r.repliedAt) {
      events.push({
        id: `hr:${r.id}`,
        at: r.repliedAt,
        title: `${r.hospitalName} replied`,
        detail: null,
        by: null,
        byAi: false,
        caseId: r.caseId ?? null,
      });
    }
  }
  return events.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}
