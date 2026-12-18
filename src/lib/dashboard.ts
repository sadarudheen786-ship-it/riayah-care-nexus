/**
 * Pure helpers for the Dashboard. No database access here, so the rules can be
 * unit-tested and reused by server functions.
 */

/** Workflow stages that are still part of the lead / pre-decision phase. */
export const LEAD_WORKFLOW_STAGES = [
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
] as const;

/** Case statuses that mean nobody needs to work on the case any more. */
export const CLOSED_CASE_STATUSES = ["completed", "cancelled", "lost"] as const;

export type CasePhase = "lead" | "active_case" | "closed";

export function classifyCase(status: string, workflowStage: string): CasePhase {
  if ((CLOSED_CASE_STATUSES as readonly string[]).includes(status)) return "closed";
  if (workflowStage === "closed") return "closed";
  if ((LEAD_WORKFLOW_STAGES as readonly string[]).includes(workflowStage)) return "lead";
  return "active_case";
}

/** Journey groups shown on the Dashboard pipeline, in order. */
export const PIPELINE_GROUPS = [
  {
    key: "new",
    label: "New & reports",
    stages: ["lead_captured", "reports_requested", "reports_received"],
  },
  { key: "review", label: "Medical review", stages: ["medical_review", "hospital_shortlist"] },
  {
    key: "opinion",
    label: "Hospital opinion",
    stages: ["hospital_opinion_requested", "hospital_opinion_received"],
  },
  { key: "proposal", label: "Proposal", stages: ["quotation_prepared", "quotation_sent"] },
  { key: "decision", label: "Patient decision", stages: ["patient_decision"] },
  {
    key: "travel",
    label: "Confirmed & travel",
    stages: ["confirmed", "visa_processing", "travel_booking", "arrival"],
  },
  {
    key: "treatment",
    label: "In treatment",
    stages: ["op_consultation", "admission", "surgery", "icu", "recovery", "discharge"],
  },
  { key: "aftercare", label: "Aftercare", stages: ["follow_up"] },
] as const;

export type PipelineGroupKey = (typeof PIPELINE_GROUPS)[number]["key"];

/** Count open (not closed) cases per pipeline group. */
export function countPipeline(
  cases: ReadonlyArray<{ status: string; workflowStage: string }>,
): Array<{ key: PipelineGroupKey; label: string; count: number }> {
  const counts = new Map<string, number>();
  for (const c of cases) {
    if (classifyCase(c.status, c.workflowStage) === "closed") continue;
    const group = PIPELINE_GROUPS.find((g) =>
      (g.stages as readonly string[]).includes(c.workflowStage),
    );
    if (!group) continue;
    counts.set(group.key, (counts.get(group.key) ?? 0) + 1);
  }
  return PIPELINE_GROUPS.map((g) => ({
    key: g.key,
    label: g.label,
    count: counts.get(g.key) ?? 0,
  }));
}

export type FollowUpBucket = "overdue" | "today" | "upcoming";

/**
 * Place a due time relative to "now" and the end of the viewer's day.
 * `dayEnd` comes from the browser so "today" matches the user's time zone.
 */
export function followUpBucket(dueAt: string, now: Date, dayEnd: Date): FollowUpBucket {
  const due = new Date(dueAt).getTime();
  if (due < now.getTime()) return "overdue";
  if (due <= dayEnd.getTime()) return "today";
  return "upcoming";
}

/** Initials for an avatar, e.g. "Sara Al Ali" → "SA". */
export function initialsFor(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/** Human-readable role label, e.g. "medical_reviewer" → "Medical reviewer". */
export function roleLabel(role: string): string {
  const text = role.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
