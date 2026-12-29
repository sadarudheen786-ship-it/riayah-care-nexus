/**
 * Private patient links to quotations (migration 0017). Staff make and turn off
 * links with their own client, so row-level security decides. A patient has no
 * account: getPatientQuotation finds the quotation by the random token alone.
 * Tokens, names and conditions are never logged.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isMissingSchemaError } from "./hospital-profile";
import type { Quotation } from "./quotation";
import {
  doctorPhotoPaths,
  missingItems,
  quotationDraftSchema,
  toQuotation,
} from "./quotation-draft";
import { LINK_TOKEN, patientAccess, whatsappNumber } from "./quotation-link";
import { loadPhotos } from "./quotation-photos";

const NEEDS_MIGRATION = "Apply migration 0017 (patient quotation links) in Supabase first.";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;
const byId = (input: unknown) => z.object({ id: z.string().uuid() }).parse(input);

function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_MIGRATION);
  throw error;
}

async function findToken(db: SupabaseClient, quotationId: string): Promise<string | null> {
  const { data, error } = await db
    .from("patient_quotation_links")
    .select("token")
    .eq("quotation_id", quotationId)
    .maybeSingle();
  if (error) fail(error);
  return text((data as Row | null)?.token);
}

export type QuotationLink = {
  /** False until migration 0017 is applied. */
  ready: boolean;
  token: string | null;
  /** The patient's WhatsApp number with its country code, digits only. */
  phone: string | null;
};

export const getQuotationLink = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator(byId)
  .handler(async ({ data, context }): Promise<QuotationLink> => {
    const db = context.supabase as unknown as SupabaseClient;
    const [link, quotation] = await Promise.all([
      db.from("patient_quotation_links").select("token").eq("quotation_id", data.id).maybeSingle(),
      db
        .from("patient_quotations")
        .select("cases ( persons!cases_person_id_fkey ( primary_phone, whatsapp_number ) )")
        .eq("id", data.id)
        .maybeSingle(),
    ]);
    if (quotation.error) throw quotation.error;
    const person = one(one((quotation.data as Row | null)?.cases)?.persons);
    const phone = whatsappNumber(text(person?.whatsapp_number), text(person?.primary_phone));
    if (link.error) {
      if (isMissingSchemaError(link.error)) return { ready: false, token: null, phone };
      throw link.error;
    }
    return { ready: true, token: text((link.data as Row | null)?.token), phone };
  });

export const createQuotationLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(byId)
  .handler(async ({ data, context }): Promise<{ token: string }> => {
    const db = context.supabase as unknown as SupabaseClient;
    const [quotation, staff] = await Promise.all([
      db.from("patient_quotations").select("document").eq("id", data.id).maybeSingle(),
      db.from("users").select("id").eq("auth_user_id", context.userId).maybeSingle(),
    ]);
    if (quotation.error) fail(quotation.error);
    if (!quotation.data) throw new Error("Quotation not found.");
    const draft = quotationDraftSchema.parse((quotation.data as Row).document);
    if (missingItems(draft).length) throw new Error("Fill in the missing things first.");
    const { requireCheckedQuotation } = await import("./quotation-check.server");
    await requireCheckedQuotation(db, data.id);

    const { data: created, error } = await db
      .from("patient_quotation_links")
      .insert({ quotation_id: data.id, created_by: staff.data?.id ?? null })
      .select("token")
      .single();
    // 23505: a colleague made the link a moment ago. There is one per quotation.
    if (error && error.code !== "23505") fail(error);
    const token = text((created as Row | null)?.token) ?? (await findToken(db, data.id));
    if (!token) throw new Error("Could not make the link. Try again.");
    return { token };
  });

/** The old address stops working for good; a new link gets a new address. */
export const removeQuotationLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(byId)
  .handler(async ({ data, context }): Promise<{ ok: true }> => {
    const db = context.supabase as unknown as SupabaseClient;
    const { error } = await db.from("patient_quotation_links").delete().eq("quotation_id", data.id);
    if (error) fail(error);
    // A role that may not delete gets no error, only an untouched row.
    if (await findToken(db, data.id)) throw new Error("You may not turn off this link.");
    return { ok: true };
  });

export type PatientQuotation =
  { status: "ok"; quotation: Quotation } | { status: "expired" | "updating" | "not_found" };

/** Public. POST, so the token stays out of the request address. */
export const getPatientQuotation = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.object({ token: z.string().max(200), isStaff: z.boolean().default(false) }).parse(input),
  )
  .handler(async ({ data }): Promise<PatientQuotation> => {
    if (!LINK_TOKEN.test(data.token)) return { status: "not_found" };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as unknown as SupabaseClient;
    const { data: link, error } = await db
      .from("patient_quotation_links")
      .select("patient_quotations ( id, quotation_number, document, cases ( deleted_at ) )")
      .eq("token", data.token)
      .maybeSingle();
    // A plain message: this answer goes to someone outside the company.
    if (error) throw new Error("Could not load the quotation.");
    const row = one((link as Row | null)?.patient_quotations);
    const lead = one(row?.cases);
    if (!row || !lead || lead.deleted_at) return { status: "not_found" };

    const parsed = quotationDraftSchema.safeParse(row.document);
    if (!parsed.success) return { status: "updating" };
    const draft = parsed.data;
    const status = patientAccess(draft);
    if (status !== "ok") return { status };
    // The quotation is still useful when the photos cannot be read.
    const photos = await loadPhotos(
      db,
      [...new Set(draft.hospitals.map((h) => h.id))],
      doctorPhotoPaths(draft),
    ).catch(() => ({}));
    // Staff see that the link was opened. The patient's page never depends on it.
    if (!data.isStaff) {
      await db
        .rpc("record_quotation_opened", { p_quotation_id: row.id })
        .then(undefined, () => undefined);
    }
    return {
      status: "ok",
      quotation: toQuotation(draft, row.quotation_number as string, photos),
    };
  });
