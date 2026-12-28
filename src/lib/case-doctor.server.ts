/** Who treats a patient at a hospital, as staff wrote it in the quotation or the Doctors list. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchemaError } from "./hospital-profile";
import { quotationDraftSchema, type DraftHospital } from "./quotation-draft";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

export type CaseDoctor = {
  name: { ar: string | null; en: string };
  specialty: { ar: string | null; en: string | null };
  years: number | null;
  languages: { ar: string | null; en: string | null };
};

/** From the Doctors module: the doctor who answered for this lead at each hospital. */
export async function loadCaseDoctors(
  db: SupabaseClient,
  caseId: string,
): Promise<Map<string, CaseDoctor>> {
  const { data, error } = await db
    .from("doctor_opinions")
    .select(
      "hospital_id, doctors ( full_name, specialty, years_experience, languages, deleted_at )",
    )
    .eq("case_id", caseId);
  if (error) {
    if (isMissingSchemaError(error)) return new Map();
    throw error;
  }
  const found = new Map<string, CaseDoctor>();
  for (const row of (data ?? []) as Row[]) {
    const doctor = one(row.doctors);
    const name = text(doctor?.full_name);
    if (!doctor || !name || doctor.deleted_at) continue;
    const languages = Array.isArray(doctor.languages) ? (doctor.languages as string[]) : [];
    found.set(row.hospital_id as string, {
      name: { ar: null, en: name },
      specialty: { ar: null, en: text(doctor.specialty) },
      years: Number(doctor.years_experience) || null,
      languages: { ar: null, en: languages.join(", ") || null },
    });
  }
  return found;
}

/** The Doctors module, with the Arabic words that staff checked in the quotation. */
export function withQuotationWords(
  known: CaseDoctor | undefined,
  hospital: DraftHospital | undefined,
): CaseDoctor | null {
  const written = hospital?.doctor;
  const name = text(written?.name.en) ?? text(written?.name.ar) ?? known?.name.en;
  if (!name) return null;
  return {
    name: { ar: text(written?.name.ar), en: name },
    specialty: {
      ar: text(written?.specialty.ar),
      en: text(written?.specialty.en) ?? known?.specialty.en ?? null,
    },
    years: written?.yearsOfExperience || known?.years || null,
    languages: {
      ar: text(written?.languages.ar),
      en: text(written?.languages.en) ?? known?.languages.en ?? null,
    },
  };
}

/** The lead's newest quotation, or a certain one. */
export async function loadQuotationDraft(db: SupabaseClient, caseId: string, id?: string) {
  let query = db.from("patient_quotations").select("id, document").eq("case_id", caseId);
  if (id) query = query.eq("id", id);
  const { data, error } = await query.order("updated_at", { ascending: false }).limit(1);
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  const row = ((data ?? []) as Row[])[0];
  const draft = row ? quotationDraftSchema.safeParse(row.document) : null;
  return row && draft?.success ? { id: row.id as string, draft: draft.data } : null;
}
