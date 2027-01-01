/**
 * Writes the internal AI case brief from ALL evidence on a lead (see
 * case-brief.ts). Server-only; callers check access before passing the
 * service-role client. The brief is internal and never sent to the patient.
 */

import { chatChannel } from "@/lib/social/channels";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { ReportExtraction } from "@/lib/intake/ai-schemas";
import { ageFromBirthDate, tidyPatientName } from "@/lib/email/hospital-email";
import { VOICE_PREFIX, parseVoiceNote } from "@/lib/case-workspace";
import { caseEvidenceText, cleanMissingInfo, evidenceCount, type CaseEvidence } from "./case-brief";

type Admin = SupabaseClient<Database>;
type Row = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const strList = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : [];

/** Everything known about a case, for the brief. */
export async function loadCaseEvidence(admin: Admin, caseId: string): Promise<CaseEvidence> {
  const { data: caseRow, error } = await admin
    .from("cases")
    .select(
      "id, diagnosis, disease, specialty, persons!cases_person_id_fkey ( first_name, last_name, nationality, country_of_residence, city, date_of_birth, gender, email, whatsapp_number, primary_phone )",
    )
    .eq("id", caseId)
    .single();
  if (error || !caseRow) throw new Error("Lead not found.");
  const person = (
    Array.isArray(caseRow.persons) ? caseRow.persons[0] : caseRow.persons
  ) as Row | null;

  const [extractions, comms, leadMessages] = await Promise.all([
    admin
      .from("document_extractions")
      .select("processor_key, status, detected_document_type, extraction, created_at")
      .eq("case_id", caseId)
      .eq("status", "completed")
      .order("created_at", { ascending: false })
      .limit(50),
    admin
      .from("communications")
      .select("channel, provider, direction, body, occurred_at")
      .eq("case_id", caseId)
      .eq("direction", "incoming")
      .is("deleted_at", null)
      .order("occurred_at", { ascending: false })
      .limit(200),
    admin
      .from("lead_messages")
      .select("direction, text, received_at")
      .eq("lead_id", caseId)
      .order("received_at", { ascending: false })
      .limit(50),
  ]);

  const reports = ((extractions.data ?? []) as Row[])
    .filter(
      (r) =>
        r.detected_document_type === "medical_report" ||
        r.processor_key !== "whatsapp_report_reader",
    )
    .map((r) => (r.extraction ?? {}) as Row)
    .filter((x) => x.contains_medical_information !== false)
    .map((x) => ({
      date: str(x.report_date),
      hospitalOrLab: str(x.hospital_or_lab),
      diagnosis: str(x.diagnosis),
      summary: str(x.condition_summary) ?? str(x.summary),
      findings: strList(x.key_findings),
    }))
    .filter((r) => r.diagnosis || r.summary || r.findings.length);

  const voiceNotes: CaseEvidence["voiceNotes"] = [];
  const messages: CaseEvidence["messages"] = [];
  for (const c of (comms.data ?? []) as Row[]) {
    const body = str(c.body);
    if (!body) continue;
    if (body.startsWith(VOICE_PREFIX)) {
      const v = parseVoiceNote(body);
      if (v.transcript || v.english) voiceNotes.push({ at: c.occurred_at as string, ...v });
    } else if (chatChannel(c.channel, c.provider)) {
      messages.push({ at: c.occurred_at as string, text: body });
    }
  }
  for (const m of (leadMessages.data ?? []) as Row[]) {
    const text = str(m.text);
    if (text && m.direction !== "outgoing" && m.direction !== "outbound") {
      messages.push({ at: m.received_at as string, text });
    }
  }
  messages.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

  const firstName = str(person?.first_name);
  const name = tidyPatientName(
    [firstName && !/^unknown$/i.test(firstName) ? firstName : null, str(person?.last_name)]
      .filter(Boolean)
      .join(" "),
  );
  return {
    person: {
      name,
      nationality: str(person?.nationality),
      countryOfResidence: str(person?.country_of_residence),
      city: str(person?.city),
      age: ageFromBirthDate(str(person?.date_of_birth)),
      gender: str(person?.gender),
      email: str(person?.email),
      phoneKnown: Boolean(str(person?.whatsapp_number) ?? str(person?.primary_phone)),
    },
    condition: str(caseRow.diagnosis) ?? str(caseRow.disease),
    specialty: str(caseRow.specialty),
    reports,
    voiceNotes,
    messages,
  };
}

/** Inserts a brief row from an AI reading. Returns the new brief's id. */
export async function insertCaseBrief(
  admin: Admin,
  caseId: string,
  x: ReportExtraction,
  residenceKnown: boolean,
): Promise<string> {
  const { data, error } = await admin
    .from("lead_ai_briefs")
    .insert({
      lead_id: caseId,
      seriousness: x.urgency,
      seriousness_reason: x.urgency_reason || "No reason given.",
      temperature: x.temperature,
      score: x.score,
      summary:
        x.condition_summary ??
        x.diagnosis ??
        "No medical summary could be read from this case yet.",
      key_findings: x.key_findings,
      likely_specialty: x.specialty ?? "",
      suggested_hospitals: [],
      possible_treatments: x.possible_treatments,
      missing_info: x.missing_info,
      talking_points: x.talking_points,
      questions_to_ask: x.questions_to_ask,
      red_flags: x.red_flags,
      residence_confirmed: residenceKnown || !!x.country_of_residence,
      language: x.language,
      generated_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export type CaseBriefResult =
  | { ok: true; briefId: string; extraction: ReportExtraction; model: string }
  | { ok: false; message: string };

/**
 * Writes a new brief from all evidence on the case. When the case has only one
 * piece of evidence and its fresh reading is passed in, that reading is used
 * as is (no second AI call).
 */
export async function regenerateCaseBrief(
  admin: Admin,
  caseId: string,
  options: { fresh?: { extraction: ReportExtraction; model: string } } = {},
): Promise<CaseBriefResult> {
  const evidence = await loadCaseEvidence(admin, caseId);
  const count = evidenceCount(evidence);
  if (count === 0 && !options.fresh) {
    return { ok: false, message: "This lead has no messages, voice notes or reports to read yet." };
  }

  let result: { data: ReportExtraction; model: string } | null = null;
  if (options.fresh && count <= 1) {
    result = { data: options.fresh.extraction, model: options.fresh.model };
  } else {
    const { aiAvailable, aiUnavailableNote, extractCaseBrief } = await import("./ai.server");
    if (!aiAvailable()) return { ok: false, message: aiUnavailableNote() };
    result = await extractCaseBrief(caseEvidenceText(evidence)).catch(() => null);
    if (!result)
      return { ok: false, message: "The AI could not write a brief right now. Try again later." };
  }

  const extraction: ReportExtraction = {
    ...result.data,
    missing_info: cleanMissingInfo(result.data.missing_info, evidence),
  };
  // With a report on file, staff should always see the usual treatment options.
  if (evidence.reports.length && !extraction.possible_treatments.length) {
    const { suggestTreatmentOptions } = await import("./ai.server");
    const reportText = evidence.reports
      .map((r) => [r.diagnosis, r.summary, ...r.findings].filter(Boolean).join("\n"))
      .join("\n\n");
    const options = await suggestTreatmentOptions(reportText).catch(() => null);
    if (options?.options.length) extraction.possible_treatments = options.options;
  }

  const briefId = await insertCaseBrief(
    admin,
    caseId,
    extraction,
    Boolean(evidence.person.countryOfResidence),
  );
  return { ok: true, briefId, extraction, model: result.model };
}
