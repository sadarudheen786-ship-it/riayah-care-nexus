/**
 * Pure helpers for the Case Workspace: where a lead is on the journey, what to
 * do next, how to read voice-note and hospital-reply messages, and how audit
 * rows read on the timeline. Client-safe: the page and the server share them.
 */

import { STAGE_CHOICES, STAGE_ORDER, lostReasonLabel, stageIndex, stageLabel } from "./lead-stages";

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
};

export type NextAction = { title: string; detail: string; also: string[] };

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

/** The one thing staff should do next on this lead, from its stage and what has happened. */
export function nextBestAction(s: NextActionSignals): NextAction {
  const lost = s.status === "lost" || s.status === "cancelled";
  const also: string[] = [];
  if (!lost && s.workflowStage !== "closed" && !s.hasCoordinator) {
    also.push("Assign a coordinator so someone owns this lead.");
  }
  const action = (title: string, detail: string): NextAction => ({ title, detail, also });

  if (lost) {
    return {
      title: "Lead closed as lost",
      detail: "Reopen it from the Leads page if the patient comes back.",
      also: [],
    };
  }
  const stage = s.workflowStage;
  if (stage === "lead_captured" || stage === "reports_requested") {
    return s.hasReports
      ? action(
          "Review the reports and send the case to a hospital",
          "Check the AI brief and the reports, then use Send to hospital.",
        )
      : action(
          stage === "lead_captured"
            ? "Contact the patient and ask for medical reports"
            : "Follow up with the patient for the medical reports",
          "Reports let a hospital give an opinion and a cost estimate.",
        );
  }
  if (stage === "reports_received") {
    return action(
      "Send the case to a hospital for an opinion",
      "Check the AI brief first, then use Send to hospital.",
    );
  }
  if (WITH_HOSPITAL.has(stage)) {
    if (s.hospitalReplied) {
      return action(
        "A hospital has replied: read the plan",
        'Then move the lead to "Hospital plan received".',
      );
    }
    if (s.hospitalWaiting) {
      return action(
        "Waiting for the hospital's plan",
        "Remind the hospital if there is no reply within 24 hours.",
      );
    }
    return action("Send the case to a hospital", "No hospital request has been sent yet.");
  }
  if (stage === "hospital_opinion_received" || stage === "quotation_prepared") {
    return action(
      "Prepare and send the quotation to the patient",
      "Use the hospital's plan and cost.",
    );
  }
  if (stage === "quotation_sent" || stage === "patient_decision") {
    return action(
      "Follow up with the patient on their decision",
      "Answer questions about the plan, cost and travel.",
    );
  }
  if (stage === "confirmed") {
    return action("Start visa and travel arrangements", "Collect passport copies and dates.");
  }
  if (stage === "visa_processing" || stage === "travel_booking") {
    return action(
      "Confirm travel and arrival with the hospital",
      "Share flight details and arrange airport pickup.",
    );
  }
  if (IN_TREATMENT.has(stage)) {
    return action("Support the patient during treatment", "Keep the family updated.");
  }
  if (stage === "discharge" || stage === "follow_up") {
    return action("Arrange aftercare follow-up", "Check recovery and next appointments.");
  }
  if (stage === "closed") {
    return { title: "Journey completed", detail: "Nothing more to do on this lead.", also: [] };
  }
  return action(`Continue from "${stageLabel(stage)}"`, "Move the lead on when the step is done.");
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
};

export type MatchedReply = { id: string; occurredAt: string; text: string };

/**
 * Puts each hospital reply email under the request it answers: the latest
 * request sent before the reply to the same address (or, failing that, named
 * in the reply's "Reply from <hospital>" header line).
 */
export function matchHospitalReplies(
  requests: readonly HospitalRequestLike[],
  replies: readonly InboundEmailLike[],
): Record<string, MatchedReply[]> {
  const out: Record<string, MatchedReply[]> = {};
  for (const reply of replies) {
    const body = reply.body ?? "";
    const from = reply.fromAddress?.trim().toLowerCase() ?? "";
    const at = new Date(reply.occurredAt).getTime();
    const sentBefore = requests.filter((r) => new Date(r.sentAt).getTime() <= at);
    const byAddress = sentBefore.filter((r) => from && r.toEmail.trim().toLowerCase() === from);
    const byName = sentBefore.filter((r) => body.startsWith(`Reply from ${r.hospitalName}`));
    const candidates = byAddress.length ? byAddress : byName;
    if (!candidates.length) continue;
    const request = candidates.reduce((a, b) =>
      new Date(b.sentAt).getTime() > new Date(a.sentAt).getTime() ? b : a,
    );
    const text = body.replace(/^Reply (?:from [^\n]*|received[^\n]*)\n+/, "").trim();
    (out[request.id] ??= []).push({ id: reply.id, occurredAt: reply.occurredAt, text });
  }
  for (const list of Object.values(out)) {
    list.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());
  }
  return out;
}

export type AuditRowLike = {
  action: string;
  human_change: unknown;
  output?: unknown;
  input_source?: string | null;
};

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
    default:
      return {
        title: row.action.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()),
        detail: null,
        byAi: false,
      };
  }
}
