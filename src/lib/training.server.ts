/** Reads what the lessons are made from, the scores, and the past cases for practice. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { allRows } from "./all-rows";
import { findCaseHospital } from "./case-hospital.server";
import { countryName, UNKNOWN_COUNTRY } from "./funnel";
import { isMissingSchemaError } from "./hospital-profile";
import { countryFromPhone } from "./phone-country";
import {
  NEEDS_TRAINING_MIGRATION,
  buildLessons,
  conditionType,
  fingerprintOf,
  makeQuiz,
  practiceCase,
  scoreOf,
  type Lesson,
  type PracticeCase,
} from "./training";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

export type LessonNow = Lesson & { fingerprint: string };

export async function loadLessons(admin: SupabaseClient): Promise<LessonNow[]> {
  const [settings, rules] = await Promise.all([
    admin.from("app_settings").select("key, value").in("key", ["first_reply", "emergency"]),
    admin.rpc("proof_rules"),
  ]);
  if (settings.error) throw new Error("The lessons could not be read.");
  if (rules.error && !isMissingSchemaError(rules.error)) {
    throw new Error("The lessons could not be read.");
  }
  const valueOf = (key: string) =>
    ((settings.data ?? []) as Row[]).find((s) => s.key === key)?.value ?? null;
  const lessons = buildLessons({
    proofRules: rules.error ? null : text(rules.data),
    firstReply: valueOf("first_reply"),
    emergency: valueOf("emergency"),
  });
  return Promise.all(
    lessons.map(async (lesson) => ({ ...lesson, fingerprint: await fingerprintOf(lesson) })),
  );
}

export type LessonState = LessonNow & {
  /** It changed since the admin last looked at it. */
  needsReview: boolean;
  /** My best score about the lesson as it is now; null: no quiz yet. */
  best: number | null;
  /** I did a quiz, but the lesson has changed since. */
  isOutdated: boolean;
};
export type Progress = {
  name: string;
  /** By lesson: the best score about the lesson as it is now, or null. */
  scores: Record<string, number | null>;
  lastAt: string | null;
};
export type TrainingPage = {
  isAdmin: boolean;
  isReady: boolean;
  lessons: LessonState[];
  practice: PracticeCase[];
  /** Admin only. */
  team: Progress[] | null;
};

const bestOf = (scores: Row[], lesson: LessonNow): number | null => {
  const own = scores.filter((s) => s.lesson === lesson.key && s.fingerprint === lesson.fingerprint);
  return own.length ? Math.max(...own.map((s) => Number(s.score))) : null;
};

export async function loadTraining(
  admin: SupabaseClient,
  me: { isAdmin: boolean; staffId: string | null },
): Promise<TrainingPage> {
  const lessons = await loadLessons(admin);
  const practice = await loadPractice(admin, lessons);
  const plain = (l: LessonNow): LessonState => ({
    ...l,
    needsReview: false,
    best: null,
    isOutdated: false,
  });
  let checks: Row[];
  let scores: Row[];
  try {
    [checks, scores] = await Promise.all([
      allRows((from, to) =>
        admin.from("training_checks").select("lesson, fingerprint").order("lesson").range(from, to),
      ),
      allRows((from, to) => {
        const query = admin
          .from("training_scores")
          .select("staff_id, lesson, fingerprint, score, taken_at");
        return (me.isAdmin ? query : query.eq("staff_id", me.staffId ?? crypto.randomUUID()))
          .order("taken_at", { ascending: false })
          .order("id")
          .range(from, to);
      }),
    ]);
  } catch (error) {
    if (!isMissingSchemaError(error)) throw new Error("The scores could not be read.");
    return {
      isAdmin: me.isAdmin,
      isReady: false,
      lessons: lessons.map(plain),
      practice,
      team: null,
    };
  }
  // The version that is there first is the one to compare with.
  const fresh = lessons.filter((l) => !checks.some((c) => c.lesson === l.key));
  if (fresh.length) {
    await admin.from("training_checks").upsert(
      fresh.map((l) => ({ lesson: l.key, fingerprint: l.fingerprint })),
      { onConflict: "lesson", ignoreDuplicates: true },
    );
  }
  const mine = scores.filter((s) => s.staff_id === me.staffId);
  return {
    isAdmin: me.isAdmin,
    isReady: true,
    lessons: lessons.map((l) => {
      const check = checks.find((c) => c.lesson === l.key);
      const best = bestOf(mine, l);
      return {
        ...l,
        needsReview: check !== undefined && check.fingerprint !== l.fingerprint,
        best,
        isOutdated: best === null && mine.some((s) => s.lesson === l.key),
      };
    }),
    practice,
    team: me.isAdmin ? await loadTeam(admin, lessons, scores) : null,
  };
}

async function loadTeam(
  admin: SupabaseClient,
  lessons: LessonNow[],
  scores: Row[],
): Promise<Progress[]> {
  const people = await allRows((from, to) =>
    admin
      .from("users")
      .select("id, full_name, email")
      .is("deleted_at", null)
      .order("full_name")
      .order("id")
      .range(from, to),
  );
  return people.map((p) => {
    const own = scores.filter((s) => s.staff_id === p.id);
    return {
      name: text(p.full_name) ?? text(p.email) ?? "No name",
      scores: Object.fromEntries(lessons.map((l) => [l.key, bestOf(own, l)])),
      lastAt: text(own[0]?.taken_at),
    };
  });
}

export async function saveScore(
  admin: SupabaseClient,
  staffId: string,
  input: { lesson: string; fingerprint: string; seed: string; answers: number[] },
): Promise<{ score: number; right: number[] }> {
  const lessons = await loadLessons(admin);
  const lesson = lessons.find((l) => l.key === input.lesson);
  if (!lesson || lesson.fingerprint !== input.fingerprint) {
    throw new Error("This lesson has just changed. Read it again and start a new quiz.");
  }
  const questions = makeQuiz(lesson, lessons, input.seed);
  const score = scoreOf(questions, input.answers);
  const { error } = await admin.from("training_scores").insert({
    staff_id: staffId,
    lesson: lesson.key,
    fingerprint: lesson.fingerprint,
    seed: input.seed,
    score,
  });
  if (error?.code === "23505") throw new Error("This quiz was already counted. Start a new one.");
  if (isMissingSchemaError(error)) throw new Error(NEEDS_TRAINING_MIGRATION);
  if (error) throw new Error("The score could not be saved. Try again.");
  return { score, right: questions.map((q) => q.right) };
}

const PRACTICE_CASES = 6;

/** Of a past case only four things are read: country, type of condition, hospital and step. */
async function loadPractice(admin: SupabaseClient, lessons: Lesson[]): Promise<PracticeCase[]> {
  const { data, error } = await admin
    .from("cases")
    .select(
      "id, disease, diagnosis, specialty, workflow_stage, persons!cases_person_id_fkey ( country_of_residence, whatsapp_number, primary_phone )",
    )
    .in("workflow_stage", ["discharge", "follow_up", "closed"])
    .eq("is_demo", false)
    .is("deleted_at", null)
    .order("stage_changed_at", { ascending: false })
    .limit(60);
  if (error) throw new Error("The practice cases could not be read.");
  const known = ((data ?? []) as Row[])
    .map((row) => ({
      row,
      condition: conditionType(text(row.specialty), text(row.disease), text(row.diagnosis)),
    }))
    .filter((c): c is { row: Row; condition: string } => c.condition !== null)
    .slice(0, PRACTICE_CASES);
  const cases = await Promise.all(
    known.map(async ({ row, condition }) => {
      const person = one(row.persons);
      const country = countryName(
        text(person?.country_of_residence) ??
          countryFromPhone(text(person?.whatsapp_number) ?? text(person?.primary_phone)),
      );
      const { hospital } = await findCaseHospital(admin, row.id as string, null);
      return practiceCase(
        {
          id: row.id as string,
          country: country === UNKNOWN_COUNTRY ? null : country,
          condition,
          hospital: hospital?.name ?? null,
          stage: row.workflow_stage as string,
        },
        lessons,
      );
    }),
  );
  // Not in the order of time, which would tell something about the dates.
  return cases.sort((a, b) => a.phone.localeCompare(b.phone));
}
