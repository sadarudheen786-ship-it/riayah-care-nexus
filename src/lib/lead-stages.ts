/**
 * Lead journey stages for moving a lead through the CRM: the order of the
 * workflow stages, the label staff see, the case status each stage implies, and
 * the reasons a lead can be marked lost.
 *
 * "Medical review" means the patient's report has been sent to a hospital and the
 * hospital's plan has not come back yet. The AI case brief is internal only and
 * does not count as medical review. Client-safe (no server imports), so the
 * Leads page and the server functions share one definition.
 */

import type { Database } from "@/integrations/supabase/types";

export type WorkflowStage = Database["public"]["Enums"]["workflow_stage"];
export type CaseStatus = Database["public"]["Enums"]["case_status"];

/** Every workflow stage in journey order. */
export const STAGE_ORDER: readonly WorkflowStage[] = [
  "lead_captured",
  "reports_requested",
  "reports_received",
  "medical_review",
  "hospital_shortlist",
  "hospital_opinion_requested",
  "hospital_opinion_received",
  "quotation_prepared",
  "quotation_sent",
  "patient_decision",
  "confirmed",
  "visa_processing",
  "travel_booking",
  "arrival",
  "op_consultation",
  "admission",
  "surgery",
  "icu",
  "recovery",
  "discharge",
  "follow_up",
  "closed",
];

/** The stages staff can pick in the "Move to stage" list, with plain labels. */
export const STAGE_CHOICES: ReadonlyArray<{ value: WorkflowStage; label: string }> = [
  { value: "lead_captured", label: "New lead" },
  { value: "reports_requested", label: "Reports requested" },
  { value: "reports_received", label: "Reports received" },
  { value: "medical_review", label: "Medical review (report sent to hospital)" },
  { value: "hospital_opinion_received", label: "Hospital plan received" },
  { value: "quotation_sent", label: "Quotation sent" },
  { value: "patient_decision", label: "Patient deciding" },
  { value: "confirmed", label: "Confirmed" },
  { value: "visa_processing", label: "Visa in process" },
  { value: "travel_booking", label: "Travel booked" },
  { value: "arrival", label: "Arrived in India" },
  { value: "op_consultation", label: "Consultation done" },
  { value: "admission", label: "Admitted" },
  { value: "surgery", label: "Surgery / treatment" },
  { value: "discharge", label: "Discharged" },
  { value: "follow_up", label: "Aftercare follow-up" },
  { value: "closed", label: "Journey completed" },
];

export function stageLabel(stage: string | null | undefined): string {
  const choice = STAGE_CHOICES.find((c) => c.value === stage);
  if (choice) return choice.label;
  return stage ? stage.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "New lead";
}

/** Position of a stage in the journey (unknown stages count as the start). */
export function stageIndex(stage: string | null | undefined): number {
  const index = STAGE_ORDER.indexOf(stage as WorkflowStage);
  return index === -1 ? 0 : index;
}

/** True when moving from `current` to `next` goes forward in the journey. */
export function isForwardMove(current: string | null | undefined, next: WorkflowStage): boolean {
  return stageIndex(next) > stageIndex(current);
}

/** The case status that matches a workflow stage. */
export function statusForStage(stage: WorkflowStage): CaseStatus {
  switch (stage) {
    case "lead_captured":
      return "new";
    case "reports_requested":
      return "awaiting_reports";
    // Medical review means the report is with the hospital and their plan has not come yet.
    case "medical_review":
    case "hospital_shortlist":
    case "hospital_opinion_requested":
      return "awaiting_hospital_opinion";
    case "quotation_sent":
      return "quotation_sent";
    case "patient_decision":
      return "awaiting_decision";
    case "confirmed":
      return "confirmed";
    case "visa_processing":
    case "travel_booking":
      return "travel_planning";
    case "arrival":
    case "op_consultation":
    case "admission":
    case "surgery":
    case "icu":
    case "recovery":
      return "in_treatment";
    case "discharge":
    case "follow_up":
      return "post_treatment";
    case "closed":
      return "completed";
    default:
      return "in_review";
  }
}

/** Why a lead was lost. "not_patient" is for personal or business chats. */
export const LOST_REASONS = [
  { value: "price", label: "Price" },
  { value: "other_country", label: "Chose another country" },
  { value: "other_facilitator", label: "Chose another facilitator" },
  { value: "family_no", label: "Family said no" },
  { value: "fear", label: "Fear of treatment" },
  { value: "timing", label: "Timing" },
  { value: "no_reply", label: "No reply" },
  { value: "not_patient", label: "Not a real patient" },
  { value: "other", label: "Other" },
] as const;

/** Reasons that could be chosen before; leads marked lost then still have them. */
const EARLIER_REASONS: Record<string, string> = {
  other_provider: "Chose another hospital, country or agent",
  treated_locally: "Getting treatment at home",
  not_suitable: "Not medically suitable / no treatment needed",
  postponed: "Postponed indefinitely",
};

/** "Other" says nothing by itself, so it needs a few words. */
export function lostNoteMissing(reason: string, note: string | null | undefined): boolean {
  return reason === "other" && (note ?? "").trim().length < 3;
}

export type LostReason = (typeof LOST_REASONS)[number]["value"];

export function lostReasonLabel(reason: string | null | undefined): string {
  return (
    LOST_REASONS.find((r) => r.value === reason)?.label ?? EARLIER_REASONS[reason ?? ""] ?? "Other"
  );
}
