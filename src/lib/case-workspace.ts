/**
 * Pure helpers for the Case Workspace: where a lead is on the journey, what to
 * do next, how to read voice-note and hospital-reply messages, and how audit
 * rows read on the timeline. Client-safe: the page and the server share them.
 */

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

export type NextActionSignals = {
  workflowStage: string;
  status: string;
  hasReports: boolean;
  hasCoordinator: boolean;
  /** At least one hospital request is still waiting for a reply. */
  hospitalWaiting: boolean;
  /** At least one hospital has replied. */
  hospitalReplied: boolean;
  /** Hours since the patient's first unanswered WhatsApp message; null when nobody is waiting. */
  patientWaitingHours?: number | null;
};

/**
 * Something staff can do in place from a suggestion. Every one runs an existing
 * Leads server function (or opens a link), so permissions and the audit trail
 * are the same as on the Leads page.
 */
export type CaseAction =
  | { kind: "assign"; label: string }
  | { kind: "move"; label: string; stage: WorkflowStage }
  | { kind: "hospitals"; label: string }
  | { kind: "read_reply"; label: string }
  | { kind: "open_whatsapp"; label: string }
  | { kind: "reopen"; label: string };

export const assignAction = (): CaseAction => ({ kind: "assign", label: "Assign a coordinator" });
export const moveAction = (stage: WorkflowStage): CaseAction => ({
  kind: "move",
  stage,
  label: `Move to ${stageLabel(stage)}`,
});
export const hospitalsAction = (label = "Send to hospital"): CaseAction => ({
  kind: "hospitals",
  label,
});
export const whatsappAction = (): CaseAction => ({
  kind: "open_whatsapp",
  label: "Open WhatsApp chat",
});

/** The next stage staff can pick after `stage` (null at the end of the journey). */
export function nextStageChoice(stage: string | null | undefined): WorkflowStage | null {
  const position = stageIndex(stage);
  return STAGE_CHOICES.find((c) => stageIndex(c.value) > position)?.value ?? null;
}

export type NextActionHint = { text: string; actions: CaseAction[] };
export type NextAction = {
  title: string;
  detail: string;
  actions: CaseAction[];
  also: NextActionHint[];
};

const WITH_HOSPITAL = new Set([
  "medical_review",
  "hospital_shortlist",
  "hospital_opinion_requested",
]);
const IN_TREATMENT = new Set([
  "arrival",
  "op_consultation",
  "admission",
  "surgery",
  "icu",
  "recovery",
]);

const waitedFor = (hours: number) =>
  hours < 1 ? "under 1h" : hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;

/** The one thing staff should do next on this lead, from its stage and what has happened. */
export function nextBestAction(s: NextActionSignals): NextAction {
  const lost = s.status === "lost" || s.status === "cancelled";
  const open = !lost && s.workflowStage !== "closed";
  const also: NextActionHint[] = [];
  if (open && s.patientWaitingHours != null) {
    also.push({
      text: `Patient waiting for a reply (${waitedFor(s.patientWaitingHours)}).`,
      actions: [whatsappAction()],
    });
  }
  if (open && !s.hasCoordinator) {
    also.push({
      text: "Assign a coordinator so someone owns this lead.",
      actions: [assignAction()],
    });
  }
  const action = (title: string, detail: string, actions: CaseAction[] = []): NextAction => ({
    title,
    detail,
    actions,
    also,
  });
  const moveOn = (stage: string) => {
    const next = nextStageChoice(stage);
    return next ? [moveAction(next)] : [];
  };

  if (lost) {
    return {
      title: "Lead closed as lost",
      detail: "Reopen it if the patient comes back.",
      actions: [{ kind: "reopen", label: "Reopen lead" }],
      also: [],
    };
  }
  const stage = s.workflowStage;
  if (stage === "lead_captured" || stage === "reports_requested") {
    return s.hasReports
      ? action(
          "Review the reports and send the case to a hospital",
          "Check the AI brief and the reports, then use Send to hospital.",
          [hospitalsAction()],
        )
      : action(
          stage === "lead_captured"
            ? "Contact the patient and ask for medical reports"
            : "Follow up with the patient for the medical reports",
          "Reports let a hospital give an opinion and a cost estimate.",
          [
            whatsappAction(),
            moveAction(stage === "lead_captured" ? "reports_requested" : "reports_received"),
          ],
        );
  }
  if (stage === "reports_received") {
    // Sending to a hospital moves the lead to Medical review by itself.
    return action(
      "Send the case to a hospital for an opinion",
      "Check the AI brief first, then use Send to hospital.",
      [hospitalsAction()],
    );
  }
  if (WITH_HOSPITAL.has(stage)) {
    if (s.hospitalReplied) {
      return action(
        "A hospital has replied: read the plan",
        'Then move the lead to "Hospital plan received".',
        [{ kind: "read_reply", label: "Read the reply" }, moveAction("hospital_opinion_received")],
      );
    }
    if (s.hospitalWaiting) {
      return action(
        "Waiting for the hospital's plan",
        "Remind the hospital if there is no reply within 24 hours.",
        [hospitalsAction("Open hospital requests")],
      );
    }
    return action("Send the case to a hospital", "No hospital request has been sent yet.", [
      hospitalsAction(),
    ]);
  }
  if (stage === "hospital_opinion_received" || stage === "quotation_prepared") {
    return action(
      "Prepare and send the quotation to the patient",
      "Use the hospital's plan and cost.",
      [whatsappAction(), moveAction("quotation_sent")],
    );
  }
  if (stage === "quotation_sent" || stage === "patient_decision") {
    return action(
      "Follow up with the patient on their decision",
      "Answer questions about the plan, cost and travel.",
      [whatsappAction(), moveAction("confirmed")],
    );
  }
  if (stage === "confirmed") {
    return action(
      "Start visa and travel arrangements",
      "Collect passport copies and dates.",
      moveOn(stage),
    );
  }
  if (stage === "visa_processing" || stage === "travel_booking") {
    return action(
      "Confirm travel and arrival with the hospital",
      "Share flight details and arrange airport pickup.",
      moveOn(stage),
    );
  }
  if (IN_TREATMENT.has(stage)) {
    return action(
      "Support the patient during treatment",
      "Keep the family updated.",
      moveOn(stage),
    );
  }
  if (stage === "discharge" || stage === "follow_up") {
    return action(
      "Arrange aftercare follow-up",
      "Check recovery and next appointments.",
      moveOn(stage),
    );
  }
  if (stage === "closed") {
    return {
      title: "Journey completed",
      detail: "Nothing more to do on this lead.",
      actions: [],
      also: [],
    };
  }
  return action(
    `Continue from "${stageLabel(stage)}"`,
    "Move the lead on when the step is done.",
    moveOn(stage),
  );
}

/** Hours since the first incoming WhatsApp message after our last outgoing one; null if none. */
export function patientWaitingHours(
  messages: ReadonlyArray<{ kind: string; direction: string; occurredAt: string }>,
  now = new Date(),
): number | null {
  const chat = messages
    .filter((m) => m.kind === "whatsapp" || m.kind === "voice")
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

export type ConversationKind = "whatsapp" | "voice" | "email" | "other";

export const VOICE_PREFIX = "Voice note transcript:";

export function conversationKind(
  channel: string | null | undefined,
  body: string | null | undefined,
): ConversationKind {
  if ((body ?? "").startsWith(VOICE_PREFIX)) return "voice";
  if (channel === "email") return "email";
  if (channel === "whatsapp") return "whatsapp";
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
const ATTACHMENTS_LINE = /\n*(Attachments \(in your RiayahCare inbox\):[^\n]*)\s*$/;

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

/** How an ai_intake_audit row reads on the timeline. */
export function auditEventText(row: AuditRowLike): {
  title: string;
  detail: string | null;
  byAi: boolean;
} {
  const change = (row.human_change ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  switch (row.action) {
    case "stage_change":
      return {
        title: `Moved to ${stageLabel(str(change.to))}`,
        detail:
          [change.from ? `From ${stageLabel(str(change.from))}` : null, str(change.note)]
            .filter(Boolean)
            .join(" · ") || null,
        byAi: false,
      };
    case "coordinator_assigned":
      return {
        title: str(change.to_name) ? `Assigned to ${str(change.to_name)}` : "Coordinator removed",
        detail: null,
        byAi: false,
      };
    case "marked_lost":
      return {
        title: `Marked lost: ${str(change.reason_label) ?? lostReasonLabel(str(change.reason))}`,
        detail: str(change.note),
        byAi: false,
      };
    case "reopened":
      return { title: "Lead reopened", detail: null, byAi: false };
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
    const text = auditEventText(row);
    events.push({
      id: `a:${row.id}`,
      at: row.created_at,
      title: text.title,
      detail: text.detail,
      by: text.byAi ? "AI" : (params.staffNames?.get(row.changed_by ?? "") ?? null),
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
