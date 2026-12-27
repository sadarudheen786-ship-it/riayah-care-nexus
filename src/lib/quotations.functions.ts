/**
 * Patient quotations (migration 0016). Everything goes through the signed-in
 * user's own client, so row-level security decides: staff only.
 * Patient names and conditions are never logged.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { canManageLeads } from "./auth-access";
import { isMissingSchemaError } from "./hospital-profile";
import { leadDisplayId } from "./phone-country";
import { loadQuotationHospital } from "./quotation-hospital";
import { draftForLead } from "./quotation-lead";
import { loadPhotos } from "./quotation-photos";
import {
  doctorPhotoPaths,
  missingItems,
  newDraftHospital,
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
  /** Filled in from a hospital's reply, and still to be checked. */
  isUnchecked: boolean;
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
          isUnchecked: document.review?.needed === true,
          updatedAt: row.updated_at as string,
        };
      }),
    };
  });

/** The lead's newest quotation that is filled in but not checked by staff yet. */
async function uncheckedQuotation(db: SupabaseClient, caseId: string) {
  const { data, error } = await db
    .from("patient_quotations")
    .select("id, quotation_number, document")
    .eq("case_id", caseId)
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error) fail(error);
  const row = ((data ?? []) as Row[])[0];
  const draft = row ? quotationDraftSchema.safeParse(row.document).data : null;
  return draft?.review.needed && draft.hospitals.length
    ? { id: row.id as string, number: row.quotation_number as string }
    : null;
}

export const getUncheckedQuotation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: z.string().uuid() }).parse(input))
  .handler(({ data, context }) =>
    uncheckedQuotation(context.supabase as unknown as SupabaseClient, data.caseId),
  );

export const createQuotation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }): Promise<{ id: string; isPrepared: boolean }> => {
    const db = context.supabase as unknown as SupabaseClient;
    const prepared = await uncheckedQuotation(db, data.caseId);
    if (prepared) return { id: prepared.id, isPrepared: true };
    const [document, staff] = await Promise.all([
      draftForLead(db, data.caseId),
      db.from("users").select("id").eq("auth_user_id", context.userId).maybeSingle(),
    ]);
    const { data: created, error } = await db
      .from("patient_quotations")
      .insert({ case_id: data.caseId, document, created_by: staff.data?.id ?? null })
      .select("id")
      .single();
    if (error) fail(error);
    return { id: (created as Row).id as string, isPrepared: false };
  });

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
      photos: await loadPhotos(
        db,
        [...new Set(draft.hospitals.map((h) => h.id))],
        doctorPhotoPaths(draft),
      ),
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
      .select("updated_at, case_id")
      .maybeSingle();
    if (error) fail(error);
    if (!saved) {
      throw new Error("A colleague changed this quotation. Reload the page to see their version.");
    }
    if (!missingItems(data.draft).length) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { recordCheckedQuotation } = await import("./doctor-opinions.server");
      await recordCheckedQuotation(
        supabaseAdmin as unknown as SupabaseClient,
        (saved as Row).case_id as string,
        data.draft,
      );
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
      const { profile, earlier } = await loadQuotationHospital(db, data.hospitalId);
      const photoPath = earlier?.doctor.photoPath;
      const photos = await loadPhotos(db, [data.hospitalId], photoPath ? [photoPath] : []);
      return { hospital: newDraftHospital(profile, earlier), photos };
    },
  );

const MAX_DOCTOR_PHOTO_BYTES = 2_000_000;

/**
 * Stores a doctor's photo for a quotation. The document keeps its path once the
 * quotation is saved, and later quotations with the same doctor use it again, so
 * a replaced photo is not deleted.
 */
export const uploadDoctorPhoto = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        quotationId: z.string().uuid(),
        hospitalId: z.string().uuid(),
        base64: z
          .string()
          .min(10)
          .max(Math.ceil((MAX_DOCTOR_PHOTO_BYTES * 4) / 3) + 8),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<{ path: string; url: string }> => {
    // The bucket itself is for admins, so first check that this person may edit quotations.
    const { data: roles, error: roleError } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    if (roleError) throw roleError;
    if (!canManageLeads((roles ?? []).map((r) => r.role as string))) {
      throw new Error("You may not add photos.");
    }
    const db = context.supabase as unknown as SupabaseClient;
    const [quotation, hospital] = await Promise.all([
      db.from("patient_quotations").select("id").eq("id", data.quotationId).maybeSingle(),
      db.from("hospitals").select("id").eq("id", data.hospitalId).maybeSingle(),
    ]);
    if (quotation.error) fail(quotation.error);
    if (hospital.error) throw hospital.error;
    if (!quotation.data || !hospital.data) throw new Error("Quotation not found.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { storeDoctorPhoto } = await import("./doctor-photo.server");
    return storeDoctorPhoto(
      supabaseAdmin as unknown as SupabaseClient,
      data.hospitalId,
      data.base64,
    );
  });
