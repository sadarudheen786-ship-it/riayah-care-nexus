/**
 * Patient quotations (migration 0016). Everything goes through the signed-in
 * user's own client, so row-level security decides: staff only.
 * Patient names and conditions are never logged.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { tidyPatientName } from "./email/hospital-email";
import { isMissingSchemaError } from "./hospital-profile";
import { HOSPITAL_PHOTO_BUCKET } from "./hospitals.functions";
import { countryFromPhone, leadDisplayId } from "./phone-country";
import {
  newDraft,
  newDraftHospital,
  parseHospitalWording,
  quotationDraftSchema,
  type DraftHospital,
  type HospitalPhotos,
  type QuotationDraft,
} from "./quotation-draft";

const NEEDS_MIGRATION = "Apply migration 0016 (patient quotations) in Supabase first.";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_MIGRATION);
  throw error;
}

export type QuotationSummary = {
  id: string;
  number: string;
  leadId: string;
  patientName: string;
  hospitals: string[];
  updatedAt: string;
};

export const listQuotations = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ready: boolean; items: QuotationSummary[] }> => {
    const db = context.supabase as unknown as SupabaseClient;
    const { data, error } = await db
      .from("patient_quotations")
      .select("id, quotation_number, document, updated_at, case_id, cases ( case_number )")
      .order("updated_at", { ascending: false })
      .limit(200);
    if (error) {
      if (isMissingSchemaError(error)) return { ready: false, items: [] };
      throw error;
    }
    return {
      ready: true,
      items: ((data ?? []) as Row[]).map((row) => {
        const document = row.document as QuotationDraft;
        return {
          id: row.id as string,
          number: row.quotation_number as string,
          leadId: leadDisplayId(text(one(row.cases)?.case_number), row.case_id as string),
          patientName: document.patient.name.en,
          hospitals: document.hospitals.map((h) => h.name.en),
          updatedAt: row.updated_at as string,
        };
      }),
    };
  });

export const createQuotation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ id: string }> => {
    const db = context.supabase as unknown as SupabaseClient;
    const [lead, staff] = await Promise.all([
      db
        .from("cases")
        .select(
          `id, disease, diagnosis, persons!cases_person_id_fkey ( first_name, last_name,
            country_of_residence, primary_phone, whatsapp_number )`,
        )
        .eq("id", data.caseId)
        .is("deleted_at", null)
        .maybeSingle(),
      db.from("users").select("id").eq("auth_user_id", context.userId).maybeSingle(),
    ]);
    if (lead.error) throw lead.error;
    if (!lead.data) throw new Error("Lead not found.");
    const row = lead.data as Row;
    const person = one(row.persons);
    const document = newDraft({
      name: tidyPatientName(
        [text(person?.first_name), text(person?.last_name)].filter(Boolean).join(" "),
      ),
      country:
        text(person?.country_of_residence) ??
        countryFromPhone(text(person?.whatsapp_number) ?? text(person?.primary_phone)),
      condition: text(row.diagnosis) ?? text(row.disease),
    });
    const { data: created, error } = await db
      .from("patient_quotations")
      .insert({ case_id: data.caseId, document, created_by: staff.data?.id ?? null })
      .select("id")
      .single();
    if (error) fail(error);
    return { id: (created as Row).id as string };
  });

/** Short-lived links to the hospitals' own photos; the bucket's staff-read policy applies. */
async function loadPhotos(db: SupabaseClient, hospitalIds: string[]): Promise<HospitalPhotos> {
  const photos: HospitalPhotos = {};
  if (!hospitalIds.length) return photos;
  const { data, error } = await db.from("hospitals").select("*").in("id", hospitalIds);
  if (error) throw error;
  await Promise.all(
    ((data ?? []) as Row[]).map(async (row) => {
      const path = text(row.photo_path);
      if (!path) return;
      const { data: signed } = await db.storage
        .from(HOSPITAL_PHOTO_BUCKET)
        .createSignedUrl(path, 4 * 60 * 60);
      if (signed?.signedUrl) {
        photos[row.id as string] = { url: signed.signedUrl, credit: text(row.photo_credit) };
      }
    }),
  );
  return photos;
}

export type StoredQuotation = {
  id: string;
  number: string;
  leadId: string;
  updatedAt: string;
  draft: QuotationDraft;
  photos: HospitalPhotos;
};

export const getQuotation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<StoredQuotation> => {
    const db = context.supabase as unknown as SupabaseClient;
    const { data: found, error } = await db
      .from("patient_quotations")
      .select("id, quotation_number, document, updated_at, case_id, cases ( case_number )")
      .eq("id", data.id)
      .maybeSingle();
    if (error) fail(error);
    if (!found) throw new Error("Quotation not found.");
    const row = found as Row;
    const draft = quotationDraftSchema.parse(row.document);
    return {
      id: row.id as string,
      number: row.quotation_number as string,
      leadId: leadDisplayId(text(one(row.cases)?.case_number), row.case_id as string),
      updatedAt: row.updated_at as string,
      draft,
      photos: await loadPhotos(db, [...new Set(draft.hospitals.map((h) => h.id))]),
    };
  });

export const saveQuotation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        /** The version the user started from, so nobody overwrites a colleague's change. */
        updatedAt: z.string().max(40),
        draft: quotationDraftSchema,
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<{ updatedAt: string }> => {
    const db = context.supabase as unknown as SupabaseClient;
    const { data: saved, error } = await db
      .from("patient_quotations")
      .update({ document: data.draft })
      .eq("id", data.id)
      .eq("updated_at", data.updatedAt)
      .select("updated_at")
      .maybeSingle();
    if (error) fail(error);
    if (!saved) {
      throw new Error("A colleague changed this quotation. Reload the page to see their version.");
    }
    return { updatedAt: (saved as Row).updated_at as string };
  });

/** A hospital ready to add to a quotation, filled from its profile and its last quotation. */
export const getQuotationHospital = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ hospitalId: z.string().uuid() }).parse(input))
  .handler(
    async ({ data, context }): Promise<{ hospital: DraftHospital; photos: HospitalPhotos }> => {
      const db = context.supabase as unknown as SupabaseClient;
      const [profile, last, photos] = await Promise.all([
        db
          .from("hospitals")
          .select("*")
          .eq("id", data.hospitalId)
          .is("deleted_at", null)
          .maybeSingle(),
        db
          .from("patient_quotations")
          .select("document")
          .contains("document", { hospitals: [{ id: data.hospitalId }] })
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        loadPhotos(db, [data.hospitalId]),
      ]);
      if (profile.error) throw profile.error;
      if (last.error) fail(last.error);
      if (!profile.data) throw new Error("Hospital not found.");
      const row = profile.data as Row;
      const earlier = quotationDraftSchema
        .safeParse((last.data as Row | null)?.document)
        .data?.hospitals.find((h) => h.id === data.hospitalId);
      return {
        hospital: newDraftHospital(
          {
            id: data.hospitalId,
            name: row.name as string,
            city: text(row.city),
            country: text(row.country) ?? "India",
            accreditations: Array.isArray(row.accreditations)
              ? row.accreditations.filter((a): a is string => typeof a === "string")
              : [],
            wording: parseHospitalWording(row.quotation_details),
          },
          earlier ?? null,
        ),
        photos,
      };
    },
  );
