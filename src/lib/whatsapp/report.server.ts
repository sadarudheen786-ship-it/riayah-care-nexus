/**
 * Applies one AI reading (report, photo, voice transcript or long message) to a
 * lead: fills only empty person/case fields, records every value as an
 * evidence-tracked fact (conflicts keep both versions), stores the extraction,
 * appends an internal AI brief and a triage recommendation. Nothing here is ever
 * sent to the patient.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import type { ReportExtraction } from "@/lib/intake/ai-schemas";
import { recordFacts, recordTriage } from "@/lib/intake/pipeline.server";
import type { EvidenceSource } from "@/lib/intake/types";
import { isForwardMove, statusForStage } from "@/lib/lead-stages";
import { planLeadFill, splitFullName, urgencyToPriority, type LeadFill } from "./lead-fill";

type Admin = SupabaseClient<Database>;

function toJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value ?? null)) as Json;
}

/** Writes one field only if it is still empty (guards against concurrent fills). */
async function applyFill(admin: Admin, personId: string, caseId: string, fill: LeadFill) {
  if (fill.table === "persons") {
    if (fill.column === "name") {
      const { first, last } = splitFullName(fill.value);
      await admin
        .from("persons")
        .update({ first_name: first, last_name: last })
        .eq("id", personId)
        .in("first_name", ["Unknown", "unknown", ""])
        .is("last_name", null);
      return;
    }
    const personPatch: Database["public"]["Tables"]["persons"]["Update"] = {
      [fill.column]: fill.value,
    };
    await admin.from("persons").update(personPatch).eq("id", personId).is(fill.column, null);
    return;
  }
  const casePatch: Database["public"]["Tables"]["cases"]["Update"] = { [fill.column]: fill.value };
  await admin.from("cases").update(casePatch).eq("id", caseId).is(fill.column, null);
}

export type ApplyReportParams = {
  caseId: string;
  extraction: ReportExtraction;
  model: string;
  source: EvidenceSource;
  documentId?: string | null;
  attachmentId?: string | null;
  communicationId?: string | null;
  transcript?: string | null;
};

export type ApplyReportResult = {
  filled: number;
  conflicts: number;
  facts: number;
  briefRecorded: boolean;
};

export async function applyReportExtraction(
  admin: Admin,
  params: ApplyReportParams,
): Promise<ApplyReportResult> {
  const { extraction } = params;
  const { data: caseRow, error: caseError } = await admin
    .from("cases")
    .select(
      `id, person_id, diagnosis, disease, specialty, workflow_stage, status,
       persons!cases_person_id_fkey ( first_name, last_name, gender, nationality, country_of_residence, city )`,
    )
    .eq("id", params.caseId)
    .single();
  if (caseError) throw caseError;
  const person = caseRow.persons as unknown as {
    first_name: string;
    last_name: string | null;
    gender: string | null;
    nationality: string | null;
    country_of_residence: string | null;
    city: string | null;
  } | null;
  if (!person) throw new Error("Lead has no patient record.");
  const personId = caseRow.person_id;

  const plan =
    extraction.contains_medical_information || params.source !== "medical_report"
      ? planLeadFill(
          {
            person,
            case: {
              diagnosis: caseRow.diagnosis,
              disease: caseRow.disease,
              specialty: caseRow.specialty,
            },
          },
          extraction,
        )
      : { fills: [], conflicts: [], facts: [] };

  for (const fill of plan.fills) await applyFill(admin, personId, params.caseId, fill);

  // Record the stored side of each conflict as a fact first (unless it is already one),
  // so recordFacts flags both versions as conflicting and staff see them side by side.
  let conflicts = 0;
  if (plan.conflicts.length > 0) {
    const { data: knownFacts } = await admin
      .from("extracted_facts")
      .select("field_key, value_text")
      .eq("case_id", params.caseId)
      .in(
        "field_key",
        plan.conflicts.map((conflict) => conflict.fieldKey),
      )
      .in("status", ["proposed", "confirmed", "conflicted"]);
    const existingFacts = plan.conflicts.filter(
      (conflict) =>
        !(knownFacts ?? []).some(
          (fact) =>
            fact.field_key === conflict.fieldKey &&
            (fact.value_text ?? "").trim().toLowerCase() ===
              conflict.existingValue.trim().toLowerCase(),
        ),
    );
    if (existingFacts.length > 0) {
      await recordFacts(admin, {
        personId,
        caseId: params.caseId,
        intakeEventId: null,
        source: "existing_record",
        facts: existingFacts.map((conflict) => ({
          fieldKey: conflict.fieldKey,
          fieldGroup: conflict.fieldGroup,
          value: conflict.existingValue,
        })),
      });
    }
  }

  const recorded = await recordFacts(admin, {
    personId,
    caseId: params.caseId,
    intakeEventId: null,
    communicationId: params.communicationId ?? null,
    documentId: params.documentId ?? null,
    source: params.source,
    facts: plan.facts.map((fact) => ({
      fieldKey: fact.fieldKey,
      fieldGroup: fact.fieldGroup,
      value: fact.value,
    })),
  });
  conflicts += recorded.conflicts;

  await admin.from("document_extractions").insert({
    document_id: params.documentId ?? null,
    case_id: params.caseId,
    person_id: personId,
    processor_key: "whatsapp_report_reader",
    status: "completed",
    extraction: toJson({ ...extraction, source_attachment_id: params.attachmentId ?? null }),
    detected_document_type: params.source,
    model: params.model,
    raw_text: params.transcript ?? null,
  });

  // A brief is useful for any genuine enquiry; skip it only for files with no medical content.
  const briefRecorded =
    extraction.contains_medical_information || params.source !== "medical_report";
  if (briefRecorded) {
    const generatedAt = new Date().toISOString();
    const { error: briefError } = await admin.from("lead_ai_briefs").insert({
      lead_id: params.caseId,
      seriousness: extraction.urgency,
      seriousness_reason: extraction.urgency_reason || "No reason given.",
      temperature: extraction.temperature,
      score: extraction.score,
      summary:
        extraction.condition_summary ??
        extraction.diagnosis ??
        "No medical summary could be read from this message.",
      key_findings: extraction.key_findings,
      likely_specialty: extraction.specialty ?? "",
      suggested_hospitals: [],
      possible_treatments: extraction.possible_treatments,
      missing_info: extraction.missing_info,
      talking_points: extraction.talking_points,
      questions_to_ask: extraction.questions_to_ask,
      red_flags: extraction.red_flags,
      residence_confirmed: !!extraction.country_of_residence,
      language: extraction.language,
      generated_at: generatedAt,
    });
    if (briefError) throw briefError;

    // A priority a person set by hand always wins over the AI's recommendation.
    const { data: currentTriage } = await admin
      .from("ai_triage_assessments")
      .select("decided_by_type")
      .eq("case_id", params.caseId)
      .eq("is_current", true)
      .maybeSingle();
    const humanDecided = currentTriage?.decided_by_type === "human";
    const aiPriority = urgencyToPriority(extraction.urgency);

    // Keep a person's decision current: an AI re-read must not supersede it.
    if (!humanDecided) {
      await recordTriage(admin, {
        caseId: params.caseId,
        personId,
        intakeEventId: null,
        priority: aiPriority,
        reason: extraction.urgency_reason || null,
        evidence: extraction.key_findings.map((summary) => ({ summary, source: params.source })),
        informationUsed: { source: params.source, attachment_id: params.attachmentId ?? null },
        confidence: null,
        model: params.model,
        changeReason: "AI read new information from WhatsApp",
      });

      // The lead list shows the case's priority, so keep it in step with the AI.
      await admin.from("cases").update({ urgency: aiPriority }).eq("id", params.caseId);
    }
  }

  // A report with medical content means the reports are in. (Medical review starts only
  // when the report is sent to a hospital.) Only move forward, and never reopen a lead
  // someone marked lost.
  const lostOrClosed = caseRow.status === "lost" || caseRow.status === "cancelled";
  if (
    extraction.contains_medical_information &&
    !lostOrClosed &&
    isForwardMove(caseRow.workflow_stage, "reports_received")
  ) {
    await admin
      .from("cases")
      .update({ workflow_stage: "reports_received", status: statusForStage("reports_received") })
      .eq("id", params.caseId);
  }

  await admin.from("ai_intake_audit").insert({
    case_id: params.caseId,
    person_id: personId,
    action: "whatsapp_report_read",
    input_source: params.source,
    input_reference: toJson({
      attachment_id: params.attachmentId ?? null,
      document_id: params.documentId ?? null,
      communication_id: params.communicationId ?? null,
    }),
    model: params.model,
    output: toJson({
      fields_filled: plan.fills.map((fill) => `${fill.table}.${fill.column}`),
      conflicts: plan.conflicts.map((conflict) => conflict.fieldKey),
      facts: plan.facts.map((fact) => fact.fieldKey),
    }),
  });

  return {
    filled: plan.fills.length,
    conflicts: Math.max(conflicts, plan.conflicts.length),
    facts: plan.facts.length,
    briefRecorded,
  };
}
