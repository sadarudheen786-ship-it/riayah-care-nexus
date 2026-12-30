/** Lessons, quizzes and scores. Staff see their own scores, admins everyone's. */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireAdmin } from "./require-admin";
import { requireStaff } from "./require-staff";
import { NEEDS_TRAINING_MIGRATION, QUIZ_SIZE, makeQuiz } from "./training";
import type { TrainingPage } from "./training.server";

const lessonKey = z.string().regex(/^[a-z_]{1,40}$/);
const fingerprint = z.string().regex(/^[0-9a-f]{16}$/);

async function adminDb(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

export const getTraining = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TrainingPage> => {
    const me = await requireStaff(context);
    const { loadTraining } = await import("./training.server");
    return loadTraining(await adminDb(), me);
  });

export type Quiz = {
  seed: string;
  fingerprint: string;
  questions: { ask: string; options: string[] }[];
};

export const startQuiz = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ lesson: lessonKey }).parse(input))
  .handler(async ({ data, context }): Promise<Quiz> => {
    await requireStaff(context);
    const { loadLessons } = await import("./training.server");
    const lessons = await loadLessons(await adminDb());
    const lesson = lessons.find((l) => l.key === data.lesson);
    if (!lesson) throw new Error("This lesson is no longer there.");
    const seed = crypto.randomUUID();
    return {
      seed,
      fingerprint: lesson.fingerprint,
      // The right answers stay here until the quiz is handed in.
      questions: makeQuiz(lesson, lessons, seed).map(({ ask, options }) => ({ ask, options })),
    };
  });

export const finishQuiz = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        lesson: lessonKey,
        fingerprint,
        seed: z.string().uuid(),
        answers: z.array(z.number().int().min(0).max(3)).length(QUIZ_SIZE),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<{ score: number; right: number[] }> => {
    const { staffId } = await requireStaff(context);
    if (!staffId) throw new Error("Your login has no staff profile yet. Ask the admin.");
    const { saveScore } = await import("./training.server");
    return saveScore(await adminDb(), staffId, data);
  });

/** The admin read the changed lesson. `fingerprint` is the version that was on the screen. */
export const markLessonReviewed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ lesson: lessonKey, fingerprint }).parse(input))
  .handler(async ({ data, context }): Promise<{ message: string }> => {
    const staffId = await requireAdmin(context);
    const { isMissingSchemaError } = await import("./hospital-profile");
    const { error } = await (await adminDb()).from("training_checks").upsert(
      {
        lesson: data.lesson,
        fingerprint: data.fingerprint,
        checked_by: staffId,
        checked_at: new Date().toISOString(),
      },
      { onConflict: "lesson" },
    );
    if (isMissingSchemaError(error)) throw new Error(NEEDS_TRAINING_MIGRATION);
    if (error) throw new Error("That did not work. Try again.");
    return { message: "Marked as reviewed." };
  });
