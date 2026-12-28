/** Trust packs (staff), and the patient reviews an admin approves for them. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { NEEDS_SALES_MIGRATION } from "./first-reply";
import { isMissingSchemaError } from "./hospital-profile";
import { leadDisplayId } from "./phone-country";
import { requireAdmin } from "./require-admin";
import type { TrustPackItem } from "./trust-pack.server";

type Done = { message: string };
type Row = Record<string, unknown>;
const uuid = z.string().uuid();
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_SALES_MIGRATION);
  if (error instanceof Error) throw error;
  throw new Error("That did not work. Try again.");
}

export const listTrustPacks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid.nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<TrustPackItem[] | null> => {
    const { loadTrustPacks } = await import("./trust-pack.server");
    return loadTrustPacks(context.supabase as unknown as SupabaseClient, data.caseId);
  });

export const prepareTrustPack = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ caseId: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { leadForStaff } = await import("./case-journey.server");
    const { staffId } = await leadForStaff(context, data.caseId);
    const { draftTrustPack } = await import("./trust-pack.server");
    const message = await draftTrustPack(await adminDb(), {
      caseId: data.caseId,
      staffId,
    }).catch(fail);
    return { message };
  });

export const decideTrustPackDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        caseId: uuid,
        packId: uuid,
        decision: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("send"), text: z.string().trim().min(1).max(4000) }),
          z.object({ kind: z.literal("phone"), text: z.string().trim().min(1).max(4000) }),
          z.object({ kind: z.literal("skip") }),
        ]),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { leadForStaff } = await import("./case-journey.server");
    const staff = await leadForStaff(context, data.caseId);
    const { decideTrustPack } = await import("./trust-pack.server");
    return { message: await decideTrustPack(await adminDb(), { ...data, staff }).catch(fail) };
  });

/* ---------- patient reviews (admin) ---------- */

export type ReviewItem = {
  feedbackId: string;
  leadId: string;
  /** What staff wrote down in the case. */
  feedback: string;
  rating: number | null;
  condition: string;
  review: { treatment: string; countryAr: string; textAr: string } | null;
};

export const listPatientReviews = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReviewItem[] | null> => {
    await requireAdmin(context);
    const { data, error } = await (context.supabase as unknown as SupabaseClient)
      .from("case_feedback")
      .select(
        "id, feedback, rating, case_id, cases ( case_number, disease, diagnosis ), patient_reviews ( treatment, country_ar, text_ar )",
      )
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      // PGRST200: the link between the tables is not there before migration 0023.
      if (isMissingSchemaError(error) || error.code === "PGRST200") return null;
      return fail(null);
    }
    return ((data ?? []) as Row[]).map((row) => {
      const lead = one(row.cases);
      const review = one(row.patient_reviews);
      return {
        feedbackId: row.id as string,
        leadId: leadDisplayId(text(lead?.case_number), row.case_id as string),
        feedback: row.feedback as string,
        rating: (row.rating as number | null) ?? null,
        condition: text(lead?.diagnosis) ?? text(lead?.disease) ?? "",
        review: review
          ? {
              treatment: review.treatment as string,
              countryAr: (review.country_ar as string) ?? "",
              textAr: review.text_ar as string,
            }
          : null,
      };
    });
  });

export const approvePatientReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        feedbackId: uuid,
        treatment: z.string().trim().min(2, "Write the treatment in English.").max(200),
        countryAr: z.string().trim().max(60),
        textAr: z.string().trim().min(2, "Write the review in Arabic.").max(400),
        patientAgreed: z.literal(true, {
          errorMap: () => ({ message: "Only with the patient's agreement." }),
        }),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { error } = await (await adminDb()).from("patient_reviews").upsert(
      {
        feedback_id: data.feedbackId,
        treatment: data.treatment,
        country_ar: data.countryAr,
        text_ar: data.textAr,
        patient_agreed: true,
        approved_by: staffId,
        approved_at: new Date().toISOString(),
      },
      { onConflict: "feedback_id" },
    );
    if (error) fail(error);
    return { message: "Approved. Trust packs may show it for the same treatment." };
  });

export const removePatientReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ feedbackId: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    await requireAdmin(context);
    const { error } = await (
      await adminDb()
    )
      .from("patient_reviews")
      .delete()
      .eq("feedback_id", data.feedbackId);
    if (error) fail(error);
    return { message: "Not shown any more. The feedback stays in the case." };
  });
