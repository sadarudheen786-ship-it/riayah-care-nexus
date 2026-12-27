/**
 * The Doctors pages and similar past cases (migration 0018). Read with the
 * signed-in user's own client, so row-level security decides: staff only.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { expectation, similarOpinions, type PastOpinion, type Span } from "./doctor-opinions";
import { isMissingSchemaError } from "./hospital-profile";
import { leadDisplayId } from "./phone-country";
import { loadPhotos } from "./quotation-photos";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;
const span = (low: unknown, high: unknown): Span | null =>
  low === null || high === null ? null : { low: Number(low), high: Number(high) };
const conditionOf = (lead: Row | null | undefined) =>
  [...new Set([text(lead?.diagnosis), text(lead?.disease)].filter(Boolean))].join(" · ");

/** Null while migration 0018 is not applied. */
async function loadOpinions(
  db: SupabaseClient,
  doctorId?: string,
): Promise<Array<PastOpinion & { caseId: string }> | null> {
  let query = db
    .from("doctor_opinions")
    .select(
      `*, cases!inner ( case_number, disease, diagnosis, deleted_at ), doctors ( id, full_name ),
        hospitals ( name )`,
    )
    .is("cases.deleted_at", null);
  if (doctorId) query = query.eq("doctor_id", doctorId);
  const { data, error } = await query.order("answered_at", { ascending: false }).limit(1000);
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  return ((data ?? []) as Row[]).map((row) => {
    const lead = one(row.cases);
    const doctor = one(row.doctors);
    const cost = span(row.cost_low, row.cost_high);
    return {
      id: row.id as string,
      caseId: row.case_id as string,
      leadId: leadDisplayId(text(lead?.case_number), row.case_id as string),
      condition: conditionOf(lead),
      doctor: doctor ? { id: doctor.id as string, name: doctor.full_name as string } : null,
      hospital: text(one(row.hospitals)?.name) ?? "Hospital",
      plan: text(row.treatment_plan),
      cost: cost && { ...cost, currency: text(row.cost_currency) ?? "" },
      hospitalDays: span(row.hospital_days_low, row.hospital_days_high),
      indiaDays: span(row.india_days_low, row.india_days_high),
      questions: Array.isArray(row.questions) ? (row.questions as string[]) : [],
      isChecked: row.is_checked === true,
      answeredAt: row.answered_at as string,
    };
  });
}

export type DoctorProfile = {
  id: string;
  name: string;
  specialty: string | null;
  years: number | null;
  languages: string[];
  hospitalId: string | null;
  hospital: string | null;
  photoUrl: string | null;
};

async function loadDoctors(db: SupabaseClient, ids: string[]): Promise<DoctorProfile[]> {
  if (!ids.length) return [];
  const { data, error } = await db
    .from("doctors")
    .select("*, hospitals ( name )")
    .in("id", ids)
    .is("deleted_at", null);
  if (error) throw error;
  const rows = (data ?? []) as Row[];
  const photos = await loadPhotos(
    db,
    [],
    rows.flatMap((row) => text(row.photo_path) ?? []),
  );
  return rows.map((row) => ({
    id: row.id as string,
    name: row.full_name as string,
    specialty: text(row.specialty),
    years: typeof row.years_experience === "number" ? row.years_experience : null,
    languages: Array.isArray(row.languages) ? (row.languages as string[]) : [],
    hospitalId: text(row.hospital_id),
    hospital: text(one(row.hospitals)?.name),
    photoUrl: photos[text(row.photo_path) ?? ""]?.url ?? null,
  }));
}

export type DoctorSummary = DoctorProfile & {
  patients: number;
  withQuestions: number;
  conditions: string[];
  lastAnswerAt: string;
};

export const listDoctors = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ready: boolean; doctors: DoctorSummary[] }> => {
    const db = context.supabase as unknown as SupabaseClient;
    const opinions = await loadOpinions(db);
    if (!opinions) return { ready: false, doctors: [] };
    const profiles = await loadDoctors(db, [
      ...new Set(opinions.flatMap((o) => o.doctor?.id ?? [])),
    ]);
    const doctors = profiles.map((profile) => {
      // Newest first.
      const own = opinions.filter((o) => o.doctor?.id === profile.id);
      return {
        ...profile,
        patients: own.length,
        withQuestions: own.filter((o) => o.questions.length).length,
        conditions: [...new Set(own.map((o) => o.condition).filter(Boolean))],
        lastAnswerAt: own[0].answeredAt,
      };
    });
    return {
      ready: true,
      doctors: doctors.sort((a, b) => b.lastAnswerAt.localeCompare(a.lastAnswerAt)),
    };
  });

export type DoctorPage = {
  profile: DoctorProfile;
  opinions: PastOpinion[];
  /** Leads sent to the doctor's hospital, whichever doctor it chose. */
  hospitalLeads: { sent: number; answered: number };
};

export const getDoctor = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<DoctorPage> => {
    const db = context.supabase as unknown as SupabaseClient;
    const [[profile], opinions] = await Promise.all([
      loadDoctors(db, [data.id]),
      loadOpinions(db, data.id),
    ]);
    if (!profile) throw new Error("Doctor not found.");
    const { data: emails, error } = await db
      .from("hospital_case_emails")
      .select("case_id, status")
      .eq("hospital_id", profile.hospitalId ?? data.id)
      .in("status", ["sent", "replied"])
      .limit(1000);
    if (error) throw error;
    const rows = (emails ?? []) as Array<{ case_id: string; status: string }>;
    const leads = (list: typeof rows) => new Set(list.map((row) => row.case_id)).size;
    return {
      profile,
      opinions: opinions ?? [],
      hospitalLeads: {
        sent: leads(rows),
        answered: leads(rows.filter((row) => row.status === "replied")),
      },
    };
  });

export type SimilarCases = {
  condition: string;
  opinions: PastOpinion[];
  expected: ReturnType<typeof expectation>;
};

export const getSimilarCases = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<SimilarCases> => {
    const db = context.supabase as unknown as SupabaseClient;
    const [lead, past] = await Promise.all([
      db.from("cases").select("disease, diagnosis").eq("id", data.caseId).maybeSingle(),
      loadOpinions(db),
    ]);
    if (lead.error) throw lead.error;
    const condition = conditionOf(lead.data as Row | null);
    const opinions = similarOpinions(
      condition,
      (past ?? []).filter((o) => o.caseId !== data.caseId),
    );
    return { condition, opinions, expected: expectation(opinions) };
  });
