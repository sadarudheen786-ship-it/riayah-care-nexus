/**
 * The count cards and the lists behind them. Each lead is given its filters once,
 * by `leadFilters`; a card's number and its list both come from that, so they
 * are always the same leads. Client-safe.
 */

import { WITH_HOSPITAL, indiaDayRange, isOpenLead } from "./command-center";
import { classifyCase } from "./dashboard";
import { stageIndex } from "./lead-stages";

/** The filters of /leads?filter=…, and the list's heading for each. */
export const LEAD_FILTERS = {
  all: "All leads",
  new_today: "New today",
  uncontacted: "Uncontacted",
  reports_pending: "Reports pending",
  with_hospital: "Waiting for a hospital",
  medical_review: "Medical review",
  opinion_pending: "Opinion pending",
  plan_received: "Hospital plan received",
  quotation_sent: "Quotation sent",
  converted: "Converted",
  lost: "Lost",
  unassigned: "No coordinator",
  duplicates: "Possible duplicates",
  conflicts: "Conflicting information",
  active_leads: "Active leads",
  active_cases: "Active cases",
} as const;
export type LeadFilter = keyof typeof LEAD_FILTERS;

export function readLeadFilter(value: unknown): LeadFilter | null {
  return typeof value === "string" && Object.hasOwn(LEAD_FILTERS, value)
    ? (value as LeadFilter)
    : null;
}

export type LeadFacts = {
  status: string;
  workflowStage: string;
  createdAt: string;
  coordinatorId: string | null;
  /** A message to the patient exists. */
  isContacted: boolean;
  /** A medical report from the patient is there (see isReportDocument, isReportReading). */
  hasReport: boolean;
  /** With a hospital for more than 24 hours without a plan. */
  opinionOverdue: boolean;
  isPossibleDuplicate: boolean;
  hasConflicts: boolean;
};

/**
 * Whether a stored file, or an AI reading, is a medical report: the same rule as the
 * proof for "Reports received" in migration 0019. Every WhatsApp photo is first filed
 * as a report; those count once the AI read one in it.
 */
export const isReportDocument = (file: {
  document_type: string;
  uploaded_by: string | null;
  notes: string | null;
}) =>
  file.document_type === "medical_report" &&
  (file.uploaded_by !== null || file.notes !== "Received on WhatsApp.");

/** For a completed reading. */
export const isReportReading = (reading: {
  processor_key: string;
  detected_document_type: string | null;
  is_medical: string | null;
}) =>
  reading.processor_key !== "whatsapp_report_reader" ||
  (reading.detected_document_type === "medical_report" && reading.is_medical === "true");

export const isLostStatus = (status: string) => status === "lost" || status === "cancelled";

/**
 * Every filter this lead belongs to. A card about a step counts only open leads at
 * that step: what an earlier step lacks (no report, no message) is no longer a job
 * once the lead is past it.
 */
export function leadFilters(lead: LeadFacts, now = new Date()): LeadFilter[] {
  const isLost = isLostStatus(lead.status);
  const phase = classifyCase(lead.status, lead.workflowStage);
  const isOpen = isOpenLead(lead.status, lead.workflowStage);
  const isWithHospital = isOpen && WITH_HOSPITAL.has(lead.workflowStage);
  const at = (...stages: string[]) => isOpen && stages.includes(lead.workflowStage);
  const today = indiaDayRange(now);
  const created = new Date(lead.createdAt).toISOString();
  const rules: Record<LeadFilter, boolean> = {
    all: true,
    new_today: created >= today.start && created < today.end,
    uncontacted: at("lead_captured") && !lead.isContacted,
    reports_pending: at("lead_captured", "reports_requested") && !lead.hasReport,
    with_hospital: isWithHospital,
    medical_review: isWithHospital && !lead.opinionOverdue,
    opinion_pending: isWithHospital && lead.opinionOverdue,
    plan_received: at("hospital_opinion_received", "quotation_prepared"),
    quotation_sent: at("quotation_sent", "patient_decision"),
    converted: !isLost && stageIndex(lead.workflowStage) >= stageIndex("confirmed"),
    lost: isLost,
    // The same leads as "… leads have no coordinator" in the daily brief.
    unassigned: isOpen && !lead.coordinatorId,
    duplicates: lead.isPossibleDuplicate,
    conflicts: lead.hasConflicts,
    active_leads: phase === "lead",
    active_cases: phase === "active_case",
  };
  return (Object.keys(rules) as LeadFilter[]).filter((filter) => rules[filter]);
}

type Filtered = { filters: readonly LeadFilter[]; waitingSince: string | null };

/** The number on each card. */
export function leadCounts(leads: readonly Pick<Filtered, "filters">[]) {
  const counts = Object.fromEntries(
    Object.keys(LEAD_FILTERS).map((filter) => [filter, 0]),
  ) as Record<LeadFilter, number>;
  for (const lead of leads) for (const filter of lead.filters) counts[filter] += 1;
  return counts;
}

/** The rows behind a card: patients who wait for a reply first, the longest wait on top. */
export function leadsFor<T extends Filtered>(leads: readonly T[], filter: LeadFilter): T[] {
  const since = (lead: T) => (lead.waitingSince ? new Date(lead.waitingSince).getTime() : Infinity);
  return leads
    .filter((lead) => lead.filters.includes(filter))
    .map((lead, index) => ({ lead, index }))
    .sort((a, b) => {
      const [x, y] = [since(a.lead), since(b.lead)];
      return x === y ? a.index - b.index : x - y;
    })
    .map(({ lead }) => lead);
}

function duration(from: string, now: Date): string {
  const hours = Math.floor((now.getTime() - new Date(from).getTime()) / 3_600_000);
  if (hours < 1) return "less than an hour";
  if (hours < 48) return hours === 1 ? "1 hour" : `${hours} hours`;
  return `${Math.floor(hours / 24)} days`;
}

/** What the lead is waiting for, and how long. */
export function waitingText(
  lead: {
    status: string;
    workflowStage: string;
    createdAt: string;
    waitingSince: string | null;
    sentToHospitalAt: string | null;
    lastContactAt: string | null;
  },
  now = new Date(),
): { text: string; isLate: boolean } {
  if (lead.waitingSince && isOpenLead(lead.status, lead.workflowStage)) {
    return { text: `No reply for ${duration(lead.waitingSince, now)}`, isLate: true };
  }
  if (WITH_HOSPITAL.has(lead.workflowStage) && lead.sentToHospitalAt && lead.status !== "lost") {
    return { text: `With the hospital for ${duration(lead.sentToHospitalAt, now)}`, isLate: false };
  }
  if (lead.lastContactAt) {
    return { text: `Last message ${duration(lead.lastContactAt, now)} ago`, isLate: false };
  }
  return { text: `No message yet, came ${duration(lead.createdAt, now)} ago`, isLate: true };
}
