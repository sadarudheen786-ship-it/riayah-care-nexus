/** Past patients like this one: made-up conditions only. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { ageBand, likeness, mostAlike, stayDays, stayText } from "./past-cases";

const like = (condition: string, specialty: string | null = null, treatment = "") => ({
  condition,
  specialty,
  treatment,
});

describe("past cases", () => {
  it("needs a similar condition, and the same field when few words are the same", () => {
    const knee = like("Knee osteoarthritis", "Orthopaedics");
    assert.ok(likeness(knee, like("Severe arthritis of the right knee")) > 0.5);
    assert.equal(likeness(knee, like("Knee ligament tear")), 0);
    assert.ok(likeness(knee, like("Knee ligament tear", "orthopaedics ")) > 0);
    assert.equal(likeness(knee, like("Hip fracture", "Orthopaedics")), 0, "not the condition");
    assert.equal(likeness(like(""), like("")), 0);
    const [a, b] = [
      like("Knee ligament tear", null, "Arthroscopic reconstruction"),
      like("Knee instability", null, "arthroscopic reconstruction, physiotherapy"),
    ];
    assert.ok(likeness(a, b) > 0, "the same treatment");
  });

  it("shows five at most, the most alike and then the newest first", () => {
    const past = Array.from({ length: 7 }, (_, i) => ({
      ...like("Kidney stones", i === 3 ? "Urology" : null),
      endedOn: `2026-0${i + 1}-01`,
      id: i,
    }));
    const found = mostAlike(like("Renal stones", "Urology"), past).map((p) => p.id);
    assert.deepEqual(found, [3, 6, 5, 4, 2]);
  });

  it("gives an age band, never the age", () => {
    assert.deepEqual([7, 18, 34, 59, 81, null, 300].map(ageBand), [
      "Under 18",
      "18 to 29",
      "30 to 39",
      "50 to 59",
      "80 or older",
      null,
      null,
    ]);
  });

  it("counts the days in hospital", () => {
    assert.equal(stayText(stayDays("2026-12-01", "2026-12-06")), "5 days");
    assert.equal(stayText(stayDays("2026-12-01", "2026-12-01")), "Same day");
    assert.equal(stayDays("2026-12-06", "2026-12-01"), null);
    assert.equal(stayText(stayDays(null, "2026-12-01")), null);
  });

  it("is read only by the staff panel, so it never reaches a patient or the AI", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" })
      .map((name) => name.replaceAll("\\", "/"))
      .filter((name) => /\.tsx?$/.test(name) && !name.includes("past-cases"));
    const users = files.filter((name) =>
      /["'/]past-cases(\.server|\.functions)?["']/.test(readFileSync(`src/${name}`, "utf8")),
    );
    assert.deepEqual(users, ["components/case-workspace/PastCases.tsx"]);
    const server = readFileSync("src/lib/past-cases.server.ts", "utf8");
    assert.doesNotMatch(server, /case_money|commission|service_fee|"finance"/);
  });
});
