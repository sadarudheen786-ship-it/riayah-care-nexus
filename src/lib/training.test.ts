import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { STAGE_CHOICES } from "./lead-stages";
import {
  APPROVE_RULES,
  QUIZ_SIZE,
  buildLessons,
  conditionType,
  fingerprintOf,
  makeQuiz,
  practiceCase,
  readProofRules,
  scoreOf,
} from "./training";

/** The rule of the newest migration, as the database would give it. */
const file = readFileSync("drizzle/migrations/0027_patient_care.sql", "utf8");
const proofRules = file.slice(
  file.indexOf("CREATE OR REPLACE FUNCTION private.missing_proof"),
  file.indexOf("-- 7. The handover"),
);
const source = { proofRules, firstReply: null, emergency: null };
const lessons = buildLessons(source);

describe("training lessons", () => {
  it("cover the 17 steps once each, in order", () => {
    assert.deepEqual(
      lessons.flatMap((l) => l.steps.map((s) => s.label)),
      STAGE_CHOICES.map((c) => c.label),
    );
  });
  it("read the proof of each step from the database's own rule", () => {
    const rules = readProofRules(proofRules);
    assert.deepEqual(rules.get(4), [
      "the patient's consent to share the reports",
      "the reports sent to a hospital",
    ]);
    assert.deepEqual(rules.get(7), []);
    assert.deepEqual(rules.get(16), [
      "the discharge checklist finished",
      "a follow-up message sent since the discharge",
    ]);
    assert.deepEqual(rules.get(17), [
      "the final bill uploaded, or the patient's feedback written down",
    ]);
    assert.equal(rules.size, 16);
    assert.equal(readProofRules(null).size, 0);
  });
  it("need a review exactly when what they describe changes", async () => {
    const prints = (all: typeof lessons) => Promise.all(all.map(fingerprintOf));
    const before = await prints(lessons);
    assert.deepEqual(await prints(buildLessons(source)), before);
    const changed = await prints(
      buildLessons({
        ...source,
        proofRules: proofRules.replace("the flight ticket uploaded", "two flight tickets"),
      }),
    );
    assert.deepEqual(
      lessons.filter((_, i) => before[i] !== changed[i]).map((l) => l.key),
      ["arrival"],
    );
  });
});

describe("training quiz", () => {
  it("has five clear questions for every lesson and always the same for a seed", () => {
    for (const lesson of lessons) {
      for (const seed of ["a", "b", "c", "d"]) {
        const quiz = makeQuiz(lesson, lessons, seed);
        assert.equal(quiz.length, QUIZ_SIZE, lesson.key);
        assert.equal(new Set(quiz.map((q) => q.ask)).size, QUIZ_SIZE);
        for (const q of quiz) {
          assert.equal(q.options.length, 4, q.ask);
          assert.equal(new Set(q.options).size, 4, q.ask);
          assert.ok(q.right >= 0);
        }
        assert.deepEqual(makeQuiz(lesson, lessons, seed), quiz);
        assert.equal(
          scoreOf(
            quiz,
            quiz.map((q) => q.right),
          ),
          5,
        );
        assert.equal(
          scoreOf(
            quiz,
            quiz.map((q) => (q.right + 1) % 4),
          ),
          0,
        );
      }
    }
    assert.ok(APPROVE_RULES.length >= QUIZ_SIZE);
  });
});

describe("practice cases", () => {
  it("name a type of condition, never the words of the case", () => {
    assert.equal(
      conditionType("Knee pain of Salim Testname, born 1970"),
      "Bones, joints and spine",
    );
    assert.equal(conditionType(null, "ورم في الكبد"), "Cancer");
    assert.equal(conditionType("something else"), null);
  });
  it("carry nothing of the patient but country, type, hospital and a step", () => {
    const facts = {
      id: "00000000-0000-4000-8000-000000000099",
      country: "Oman",
      condition: "Heart",
      hospital: "Test Hospital",
      stage: "closed",
    };
    const made = practiceCase(facts, lessons);
    assert.deepEqual(practiceCase(facts, lessons), made);
    assert.doesNotMatch(JSON.stringify(made), /0000-4000|99"/);
    assert.match(made.name, /Example$/);
    assert.match(made.phone, /^\+000 /);
    assert.equal(made.options.length, 4);
    // Only steps the patient got to.
    const early = practiceCase({ ...facts, stage: "reports_requested" }, lessons);
    assert.ok(["New lead", "Reports requested"].includes(early.stage));
    assert.equal(early.hospital, null);
  });
});
