/** Review requests for staff, and the settings for the admin. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isMissingSchemaError } from "./hospital-profile";
import { indiaDate } from "./india-week";
import { fullPhone } from "./opinion";
import { requireAdmin } from "./require-admin";
import {
  MAX_REVIEW_DAYS,
  NEEDS_REVIEWS_MIGRATION,
  isReviewLink,
  readReviewSettings,
  type ReviewSettings,
} from "./reviews";
import type { CaseReview, ReviewItem } from "./reviews.server";

type Done = { message: string };
const uuid = z.string().uuid();
const ofCase = z.object({ caseId: uuid });

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  // 23514: the settings know the key "reviews" only from migration 0026 on.
  if (isMissingSchemaError(error) || (error as { code?: string } | null)?.code === "23514") {
    throw new Error(NEEDS_REVIEWS_MIGRATION);
  }
  if (error instanceof Error) throw error;
  throw new Error("That did not work. Try again.");
}

async function staffFor(context: { supabase: unknown; userId: string }, caseId: string) {
  const { leadForStaff } = await import("./case-journey.server");
  return leadForStaff(context, caseId);
}

export const listReviewDrafts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReviewItem[] | null> => {
    const { loadReviewDrafts } = await import("./reviews.server");
    return loadReviewDrafts(context.supabase as unknown as SupabaseClient, await adminDb()).catch(
      fail,
    );
  });

export const getCaseReview = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => ofCase.parse(input))
  .handler(async ({ data, context }): Promise<CaseReview | null> => {
    await staffFor(context, data.caseId);
    const { loadCaseReview } = await import("./reviews.server");
    return loadCaseReview(
      context.supabase as unknown as SupabaseClient,
      await adminDb(),
      data.caseId,
    ).catch(fail);
  });

const message = z.string().trim().min(1).max(4000);
export const decideReviewDraft = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase
      .extend({
        requestId: uuid,
        decision: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("send"), text: message }),
          z.object({ kind: z.literal("phone"), text: message }),
          z.object({ kind: z.literal("skip") }),
        ]),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staff = await staffFor(context, data.caseId);
    const { decideReviewRequest } = await import("./reviews.server");
    return { message: await decideReviewRequest(await adminDb(), { ...data, staff }).catch(fail) };
  });

export const markReviewPosted = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase
      .extend({
        site: z.enum(["google", "facebook", "other"]).nullable(),
        words: z.string().trim().max(2000),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await staffFor(context, data.caseId);
    const { setReviewPosted } = await import("./reviews.server");
    return { message: await setReviewPosted(await adminDb(), { ...data, staffId }).catch(fail) };
  });

export const setHomeDay = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase
      .extend({
        homeOn: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.")
          .refine((d) => !Number.isNaN(Date.parse(d)), "Choose a date."),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    await staffFor(context, data.caseId);
    if (data.homeOn > indiaDate(new Date())) throw new Error("This date is in the future.");
    const { saveHomeDay } = await import("./reviews.server");
    return { message: await saveHomeDay(await adminDb(), data).catch(fail) };
  });

export const setCompanion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    ofCase
      .extend({ name: z.string().trim().max(100), phone: z.string().trim().max(40) })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { personId } = await staffFor(context, data.caseId);
    const phone = data.phone ? fullPhone(data.phone, "") : null;
    if (data.phone && !phone) {
      throw new Error("Write the full number with the country code, like +968 9000 0000.");
    }
    const { saveCompanion } = await import("./reviews.server");
    return {
      message: await saveCompanion(await adminDb(), { personId, name: data.name, phone }).catch(
        fail,
      ),
    };
  });

/* ---------- settings (admin) ---------- */

export const getReviewSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ isReady: boolean; settings: ReviewSettings }> => {
    await requireAdmin(context);
    const db = context.supabase as unknown as SupabaseClient;
    const [saved, table] = await Promise.all([
      db.from("app_settings").select("value").eq("key", "reviews"),
      db.from("review_requests").select("id").limit(1),
    ]);
    const error = saved.error ?? table.error;
    if (error && !isMissingSchemaError(error)) fail(null);
    const row = ((saved.data ?? []) as { value: unknown }[])[0];
    return { isReady: !error, settings: readReviewSettings(row?.value) };
  });

export const saveReviewSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        googleUrl: z
          .string()
          .trim()
          .max(500)
          .refine(
            (url) => !url || isReviewLink(url, "google"),
            "This is not a Google link. Copy it from “Ask for reviews” in your Google profile.",
          ),
        facebookUrl: z
          .string()
          .trim()
          .max(500)
          .refine((url) => !url || isReviewLink(url, "facebook"), "This is not a Facebook link."),
        days: z.number().int().min(0).max(MAX_REVIEW_DAYS),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const staffId = await requireAdmin(context);
    const db = await adminDb();
    const { error } = await db
      .from("app_settings")
      .upsert(
        { key: "reviews", value: data, updated_by: staffId, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
    if (error) fail(error);
    return {
      message: data.googleUrl
        ? "Saved."
        : "Saved. Without the Google link, no review request is prepared.",
    };
  });
