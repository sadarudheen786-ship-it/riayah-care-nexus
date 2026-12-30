/** The content calendar for the page. Staff read and edit drafts; only admins approve. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { canManageLeads, hasAdminRole } from "./auth-access";
import {
  cleanHashtags,
  contentActions,
  contentProblem,
  type ContentKind,
  type ContentStatus,
  type Platform,
  type PostWords,
} from "./content";
import type { WeekStep } from "./content.server";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate, weekStart } from "./india-week";
import { NEEDS_MARKETING_MIGRATION } from "./opinion";
import { postReviewProblem, reviewPost, reviewWho } from "./review-library";
import { NEEDS_REVIEWS_MIGRATION } from "./reviews";

type Row = Record<string, unknown>;
type Done = { message: string };

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

function fail(error: unknown): never {
  throw new Error(
    isMissingSchemaError(error) ? NEEDS_MARKETING_MIGRATION : "That did not work. Try again.",
  );
}

/** Who asks. A viewer may look at nothing here, like in the database. */
async function requireStaff(context: { supabase: unknown; userId: string }) {
  const db = context.supabase as SupabaseClient;
  const [roles, staff] = await Promise.all([
    db.from("user_roles").select("role").eq("user_id", context.userId),
    db.from("users").select("id").eq("auth_user_id", context.userId).maybeSingle(),
  ]);
  const names = ((roles.data ?? []) as { role: string }[]).map((r) => r.role);
  if (!canManageLeads(names)) throw new Error("Only staff can see and change this.");
  return {
    isAdmin: hasAdminRole(names),
    staffId: (staff.data as { id: string } | null)?.id ?? null,
  };
}

/** Whether each post shows a review as it is in the review library, or none. */
async function reviewCheck(posts: Row[]) {
  const ids = posts.flatMap((row) => (row.review_id as string | null) ?? []);
  const { reviewsById } = await import("./review-library.server");
  const reviews = ids.length ? await reviewsById(await adminDb(), ids).catch(fail) : new Map();
  return (row: Row, words: Pick<PostWords, "captionAr" | "captionEn">) =>
    postReviewProblem(words, row.review_id ? reviews.get(row.review_id as string) : null);
}

const ADMIN_ONLY = "Only the admin can do this.";

export type ContentPost = PostWords & {
  id: string;
  kind: ContentKind;
  platform: Platform;
  postOn: string;
  postTime: string;
  questionAr: string;
  questionEn: string;
  status: ContentStatus;
  /** It shows a review from the review library instead of answering the question. */
  hasReview: boolean;
  /** Why it cannot be approved as it is. */
  problem: string | null;
};
export type ContentWeek = {
  /** False until migration 0025 is applied. */
  isReady: boolean;
  isAdmin: boolean;
  week: string;
  /** The Monday of the week that is running now. */
  thisWeek: string;
  posts: ContentPost[];
  /** Posts that are still being written. */
  left: number;
  note: string | null;
};

const monday = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((date) => !Number.isNaN(Date.parse(date)), "Not a date")
  .transform(weekStart);

export const getContentWeek = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ week: monday.nullable() }).parse(input))
  .handler(async ({ data, context }): Promise<ContentWeek> => {
    const { isAdmin } = await requireStaff(context);
    const db = context.supabase as unknown as SupabaseClient;
    const thisWeek = weekStart(indiaDate(new Date()));
    const week = data.week ?? thisWeek;
    const [posts, state] = await Promise.all([
      db
        .from("content_posts")
        .select("*")
        .eq("week_start", week)
        .order("post_on")
        .order("post_time"),
      db.from("content_weeks").select("todo, note").eq("week_start", week).maybeSingle(),
    ]);
    const error = posts.error ?? state.error;
    const page = { isAdmin, week, thisWeek };
    if (error) {
      if (!isMissingSchemaError(error)) fail(error);
      return { ...page, isReady: false, posts: [], left: 0, note: null };
    }
    const { readPostRow } = await import("./content.server");
    const found = (posts.data ?? []) as Row[];
    const reviewProblem = await reviewCheck(found);
    return {
      ...page,
      isReady: true,
      posts: found.map((row): ContentPost => {
        const words = readPostRow(row);
        return {
          ...words,
          id: row.id as string,
          kind: row.kind as ContentKind,
          platform: row.platform as Platform,
          postOn: row.post_on as string,
          postTime: row.post_time as string,
          questionAr: row.question_ar as string,
          questionEn: row.question_en as string,
          status: row.status as ContentStatus,
          hasReview: Boolean(row.review_id),
          problem: contentProblem(words) ?? reviewProblem(row, words),
        };
      }),
      left: ((state.data as Row | null)?.todo as number[] | undefined)?.length ?? 0,
      note: ((state.data as Row | null)?.note as string | null | undefined) ?? null,
    };
  });

export const makeContentWeek = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ week: monday }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { isAdmin, staffId } = await requireStaff(context);
    if (!isAdmin) throw new Error(ADMIN_ONLY);
    const thisWeek = weekStart(indiaDate(new Date()));
    if (data.week !== thisWeek && data.week !== addDays(thisWeek, 7)) {
      throw new Error("Only this week and next week can be made.");
    }
    const { startWeek } = await import("./content.server");
    const outcome = await startWeek(await adminDb(), data.week, staffId).catch(fail);
    if (outcome === "nothing_left") {
      throw new Error("All five posts of this week are decided. Reopen one to change it.");
    }
    return {
      message:
        outcome === "busy" ? "This week is being written already." : "The posts are being written.",
    };
  });

/** The next post, while an admin has the page open. */
export const continueContentWeek = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ week: monday }).parse(input))
  .handler(async ({ data, context }): Promise<{ outcome: WeekStep }> => {
    if (!(await requireStaff(context)).isAdmin) throw new Error(ADMIN_ONLY);
    const { writeNextPost } = await import("./content.server");
    return {
      outcome: await writeNextPost(await adminDb(), new Date(), data.week).catch(fail),
    };
  });

const line = (max: number) => z.string().trim().max(max);
const both = z.object({ ar: line(200), en: line(200) });
const postInput = z.object({
  id: z.string().uuid(),
  captionAr: line(2200).min(1, "The Arabic caption is empty."),
  captionEn: line(2200).min(1, "The English meaning is empty."),
  visual: line(1000).min(1, "The suggested visual is empty."),
  hashtags: z.string().max(600),
  scenes: z.array(z.object({ show: line(500), ar: line(500), en: line(500) })).max(8),
  sticker: both.nullable(),
  postOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a day."),
  postTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Choose a time."),
});

/** A changed text has to be approved again, so an approved post goes back to draft. */
export const saveContentPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => postInput.parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { staffId } = await requireStaff(context);
    const db = await adminDb();
    const { data: saved, error } = await db
      .from("content_posts")
      .update({
        caption_ar: data.captionAr,
        caption_en: data.captionEn,
        visual: data.visual,
        hashtags: cleanHashtags([data.hashtags.replace(/\s+/g, ",")]),
        scenes: data.scenes,
        sticker_ar: data.sticker?.ar ?? null,
        sticker_en: data.sticker?.en ?? null,
        post_on: data.postOn,
        post_time: data.postTime,
        status: "draft",
        approved_by: null,
        approved_at: null,
        updated_by: staffId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.id)
      .in("status", ["draft", "approved"])
      .select("id");
    if (error) fail(error);
    if (!saved?.length) throw new Error("This post is posted or skipped. Reopen it first.");
    return { message: "Saved as a draft. It has to be approved before it is posted." };
  });

export const decideContentPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        action: z.enum(["approve", "reopen", "skip", "posted"]),
        /** The text the admin read. A change since then has to be read first. */
        captionAr: z.string().max(3000),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { isAdmin, staffId } = await requireStaff(context);
    const db = await adminDb();
    const { data: found, error: finding } = await db
      .from("content_posts")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (finding) fail(finding);
    const row = found as Row | null;
    if (!row) throw new Error("This post is not there any more.");
    const status = row.status as ContentStatus;
    if (!contentActions(status, isAdmin).includes(data.action)) {
      throw new Error(isAdmin ? "This post was changed. Look at it again." : ADMIN_ONLY);
    }
    const now = new Date().toISOString();
    if (data.action === "approve") {
      if (row.caption_ar !== data.captionAr) {
        throw new Error("The text was changed a moment ago. Read it again, then approve it.");
      }
      const { readPostRow } = await import("./content.server");
      const words = readPostRow(row);
      const problem = contentProblem(words) ?? (await reviewCheck([row]))(row, words);
      if (problem) throw new Error(`It cannot be approved, because ${problem}.`);
    }
    const change = {
      approve: { status: "approved", approved_by: staffId, approved_at: now },
      reopen: {
        status: "draft",
        approved_by: null,
        approved_at: null,
        posted_by: null,
        posted_at: null,
      },
      skip: { status: "skipped" },
      posted: { status: "posted", posted_by: staffId, posted_at: now },
    }[data.action];
    const { data: saved, error } = await db
      .from("content_posts")
      .update(change)
      .eq("id", data.id)
      .eq("status", status)
      .eq("updated_at", row.updated_at as string)
      .select("id");
    if (error) fail(error);
    if (!saved?.length) throw new Error("This post was changed a moment ago. Look at it again.");
    return {
      message: {
        approve: "Approved. Copy the caption and post it.",
        reopen: "It is a draft again.",
        skip: "Skipped.",
        posted: "Marked as posted.",
      }[data.action],
    };
  });

export type ReviewChoice = { id: string; who: string; textAr: string; problem: string | null };

/** The reviews of the library, and why a post may not show one. */
export const listReviewsForPost = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ReviewChoice[]> => {
    if (!(await requireStaff(context)).isAdmin) throw new Error(ADMIN_ONLY);
    const { loadLibrary } = await import("./review-library.server");
    const library = await loadLibrary(context.supabase as unknown as SupabaseClient).catch(fail);
    if (!library) throw new Error(NEEDS_REVIEWS_MIGRATION);
    return library.reviews
      .filter((review) => review.isApproved && review.textAr)
      .map((review) => ({
        id: review.id,
        who: reviewWho(review).en,
        textAr: review.textAr,
        problem: review.textEn
          ? contentProblem({ ...reviewPost(review), hashtags: [], scenes: [], sticker: null })
          : "its English meaning is missing in the library",
      }));
  });

/** Puts a review from the library in a draft, with fixed words around it. */
export const showReviewInPost = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ id: z.string().uuid(), reviewId: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { isAdmin, staffId } = await requireStaff(context);
    if (!isAdmin) throw new Error(ADMIN_ONLY);
    const db = await adminDb();
    const { reviewsById } = await import("./review-library.server");
    const review = (await reviewsById(db, [data.reviewId]).catch(fail)).get(data.reviewId);
    if (!review?.isApproved || !review.textAr || !review.textEn) {
      throw new Error("This review cannot be used. Look at it in the review library.");
    }
    const words = reviewPost(review);
    const { data: saved, error } = await db
      .from("content_posts")
      .update({
        review_id: review.id,
        caption_ar: words.captionAr,
        caption_en: words.captionEn,
        visual: words.visual,
        updated_by: staffId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.id)
      .eq("status", "draft")
      // A script or a question sticker does not go with a review.
      .eq("kind", "image")
      .select("id");
    if (error) fail(error);
    if (!saved?.length) throw new Error("Only an image post that is still a draft can do this.");
    return { message: "The review is in the draft. Read it, then approve it." };
  });
