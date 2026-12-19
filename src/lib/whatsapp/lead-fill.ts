/**
 * Pure rules for filling a lead from AI-read information.
 *
 * - A person/case field is written only when it is empty.
 * - When a stored value differs from the AI value, the stored value is kept and
 *   both are recorded as conflicting facts for staff to review.
 * - Everything extracted is also recorded as an evidence-tracked fact.
 */

import type { ReportExtraction } from "@/lib/intake/ai-schemas";

export type CurrentLead = {
  person: {
    first_name: string;
    last_name: string | null;
    gender: string | null;
    nationality: string | null;
    country_of_residence: string | null;
    city: string | null;
  };
  case: {
    diagnosis: string | null;
    disease: string | null;
    specialty: string | null;
  };
};

export type PersonColumn = "name" | "gender" | "nationality" | "country_of_residence" | "city";
export type CaseColumn = "diagnosis" | "disease" | "specialty";

export type LeadFill =
  | { table: "persons"; column: PersonColumn; value: string }
  | { table: "cases"; column: CaseColumn; value: string };

export type LeadFact = { fieldKey: string; fieldGroup: string; value: string };

export type LeadConflict = {
  fieldKey: string;
  fieldGroup: string;
  existingValue: string;
  newValue: string;
};

export type LeadFillPlan = { fills: LeadFill[]; conflicts: LeadConflict[]; facts: LeadFact[] };

/** Names the intake uses when it does not know the patient's name yet. */
const PLACEHOLDER_NAMES = new Set(["unknown", "unnamed", "unnamed enquiry"]);

export function normaliseValue(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function isEmptyValue(value: string | null | undefined): boolean {
  return normaliseValue(value) === "";
}

export function sameValue(left: string | null | undefined, right: string | null | undefined) {
  return normaliseValue(left) === normaliseValue(right);
}

function fullName(person: CurrentLead["person"]): string | null {
  const name = [person.first_name, person.last_name].filter(Boolean).join(" ").trim();
  return name && !PLACEHOLDER_NAMES.has(normaliseValue(name)) ? name : null;
}

/** Splits a full name into first and last name for the persons table. */
export function splitFullName(value: string): { first: string; last: string | null } {
  const parts = value.trim().replace(/\s+/g, " ").split(" ");
  return { first: parts[0], last: parts.length > 1 ? parts.slice(1).join(" ") : null };
}

export function planLeadFill(current: CurrentLead, extraction: ReportExtraction): LeadFillPlan {
  const plan: LeadFillPlan = { fills: [], conflicts: [], facts: [] };

  const consider = (
    fieldKey: string,
    fieldGroup: string,
    value: string | null,
    existing: string | null,
    fill: LeadFill | null,
  ) => {
    if (isEmptyValue(value)) return;
    const newValue = (value as string).trim();
    plan.facts.push({ fieldKey, fieldGroup, value: newValue });
    if (!fill) return;
    if (isEmptyValue(existing)) {
      plan.fills.push(fill);
    } else if (!sameValue(existing, newValue)) {
      plan.conflicts.push({
        fieldKey,
        fieldGroup,
        existingValue: (existing as string).trim(),
        newValue,
      });
    }
  };

  const p = current.person;
  const name = extraction.patient_name;
  consider(
    "patient_name",
    "identity",
    name,
    fullName(p),
    name ? { table: "persons", column: "name", value: name.trim() } : null,
  );
  const personColumns = ["gender", "nationality", "country_of_residence", "city"] as const;
  for (const column of personColumns) {
    const value = extraction[column];
    consider(
      column,
      "identity",
      value,
      p[column],
      value ? { table: "persons", column, value: value.trim() } : null,
    );
  }

  const c = current.case;
  const diagnosis = extraction.diagnosis;
  consider(
    "diagnosis",
    "clinical",
    diagnosis,
    c.diagnosis,
    diagnosis ? { table: "cases", column: "diagnosis", value: diagnosis.trim() } : null,
  );
  // `disease` is the short condition shown in the lead list; fill it quietly when empty.
  if (diagnosis && isEmptyValue(c.disease)) {
    plan.fills.push({ table: "cases", column: "disease", value: diagnosis.trim() });
  }
  const specialty = extraction.specialty;
  consider(
    "specialty",
    "clinical",
    specialty,
    c.specialty,
    specialty ? { table: "cases", column: "specialty", value: specialty.trim() } : null,
  );

  // Fact-only information (no CRM column to fill).
  consider("age", "identity", extraction.age === null ? null : String(extraction.age), null, null);
  consider("phone_in_report", "identity", extraction.phone_in_report, null, null);
  consider("condition_summary", "clinical", extraction.condition_summary, null, null);
  consider("report_date", "document", extraction.report_date, null, null);
  consider("hospital_or_lab", "document", extraction.hospital_or_lab, null, null);
  if (extraction.key_findings.length > 0) {
    consider("key_findings", "clinical", extraction.key_findings.join("; "), null, null);
  }

  return plan;
}

/** Maps the report urgency onto the CRM's triage priority scale. */
export function urgencyToPriority(
  urgency: ReportExtraction["urgency"],
): "low" | "medium" | "high" | "critical" {
  return urgency === "moderate" ? "medium" : urgency;
}

/** Text worth reading with AI: long enough to hold real information. */
export const MIN_TEXT_FOR_AI = 40;

export function isTextWorthReading(text: string | null | undefined): boolean {
  return (text ?? "").trim().length >= MIN_TEXT_FOR_AI;
}
