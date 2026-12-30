/** The review library. Only for admins, because of the names. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isMissingSchemaError } from "./hospital-profile";
import { requireAdmin } from "./require-admin";
import type { Library } from "./review-library.server";
import type { MonthSummary } from "./review-summary";
import { NEEDS_REVIEWS_MIGRATION } from "./reviews";

type Done = { message: string };
const uuid = z.string().uuid();

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_REVIEWS_MIGRATION);
  if (error instanceof Error) throw error;
  throw new Error("That did not work. Try again.");
}

export const getReviewLibrary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Library | null> => {
    await requireAdmin(context);
    const { loadLibrary } = await import("./review-library.server");
    return loadLibrary(context.supabase as unknown as SupabaseClient).catch(fail);
  });

const line = (max: number) => z.string().trim().max(max);
export const saveReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: uuid.nullable(),
        feedbackId: uuid.nullable(),
        kind: z.enum(["text", "google", "video"]),
        treatment: line(200),
        country: line(60),
        countryAr: line(60),
        hospitalId: uuid.nullable(),
        language: z.enum(["ar", "en", "other"]),
        textAr: line(2000),
        textEn: line(2000),
        link: line(500).refine(
          (url) => !url || (url.startsWith("https://") && URL.canParse(url)),
          "The link has to start with https://",
        ),
        consent: z.enum(["message", "form", "phone"]).nullable(),
        consentNote: line(500),
        nameAgreed: z.boolean(),
        personName: line(100),
        isApproved: z.boolean(),
      })
      .refine((r) => r.kind !== "video" || r.link, "Add the link of the video.")
      .refine((r) => r.kind === "video" || r.textAr || r.textEn, "Write the words of the review.")
      .refine((r) => !r.consent || r.consentNote, "Add a short note about the consent.")
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const { saveLibraryReview } = await import("./review-library.server");
    return { message: await saveLibraryReview(await adminDb(), data, staffId).catch(fail) };
  });

export const removeReview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    await requireAdmin(context);
    const { error } = await (await adminDb()).from("patient_reviews").delete().eq("id", data.id);
    if (error) fail(error);
    return { message: "Removed from the library. Nothing new may use it." };
  });

export const getReviewSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ month: z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<MonthSummary> => {
    await requireAdmin(context);
    const { loadMonthSummary } = await import("./review-library.server");
    return loadMonthSummary(context.supabase as unknown as SupabaseClient, data.month).catch(fail);
  });
