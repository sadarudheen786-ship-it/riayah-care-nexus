/** Ratings and promised services: the pure rules. Made-up data only. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SERVICES } from "@/components/quotation/quotation-text";
import { needsActionItems } from "./command-center";
import { PULSE_MOMENTS, average, pulseText, readRating } from "./pulse";
import { SERVICE_KEYS, monthlyScores, serviceItems, servicePromise } from "./services";

describe("ratings", () => {
  it("reads a rating only when it surely is one", () => {
    const ratings: Array<[string, number]> = [
      ["4", 4],
      ["٥", 5],
      ["4/5", 4],
      ["٣ من ٥", 3],
      ["5 شكرا", 5],
      ["⭐⭐⭐⭐", 4],
      ["خمسة", 5],
      ["2, السائق تأخر", 2],
      ["1. Nobody came to the airport", 1],
      ["5 👍", 5],
    ];
    for (const [text, rating] of ratings) assert.equal(readRating(text), rating, text);
    for (const text of [
      "6",
      "0",
      "10",
      "45",
      "3 days more?",
      "3-4",
      "2 , 4",
      "الحمد لله",
      "",
      null,
    ]) {
      assert.equal(readRating(text), null, String(text));
    }
  });

  it("asks in words that the database knows, without the AI", () => {
    for (const moment of PULSE_MOMENTS) {
      assert.match(pulseText(moment).ar, /من 1 إلى 5/);
      assert.ok(pulseText(moment).en.includes("from 1 to 5"));
    }
    assert.equal(average([5, 4, 4]), 4.3);
    assert.equal(average([]), null);
  });

  it("puts a low rating on top, also after the journey", () => {
    const items = needsActionItems({
      now: new Date("2026-12-28T10:00:00Z"),
      cases: [
        {
          caseId: "a",
          leadId: "RC-1",
          name: "Test",
          condition: null,
          status: "closed",
          workflowStage: "closed",
          coordinatorId: null,
          createdAt: "2026-12-01T00:00:00Z",
        } as never,
      ],
      messages: [],
      requests: [],
      reports: [],
      lowRatings: [
        { caseId: "a", rating: 2, moment: "Discharge", ratedAt: "2026-12-28T09:00:00Z" },
      ],
    });
    assert.deepEqual(
      items.map((i) => [i.reason, i.severity]),
      [["low_rating", 0]],
    );
    assert.match(items[0].text, /2 of 5: Discharge/);
  });
});

describe("promised services", () => {
  it("follows the services of the quotation, one for one", () => {
    assert.deepEqual(
      SERVICES.map((s) => s.icons[0]),
      [...SERVICE_KEYS],
    );
    for (const key of SERVICE_KEYS) assert.ok(servicePromise(key).length > 5);
  });

  it("counts proof and ticks", () => {
    const tick = { service: "translator", note: "Monday", by: "Test Staff", at: "2026-12-28" };
    const items = serviceItems(["visa"], [tick]);
    assert.deepEqual(
      items.filter((s) => s.isDone).map((s) => [s.key, s.isProven]),
      [
        ["translator", false],
        ["visa", true],
      ],
    );
  });

  it("averages completed journeys by month in India", () => {
    const score = (delivered: number, completedAt: string | null) => ({
      caseId: "a",
      leadId: "RC-1",
      name: "Test",
      stageLabel: "",
      delivered,
      missing: [],
      completedAt,
    });
    assert.deepEqual(
      monthlyScores([
        score(11, "2026-11-30T20:00:00Z"), // 1 December in India
        score(0, "2026-12-15T00:00:00Z"),
        score(11, "2026-11-10T00:00:00Z"),
        score(3, null),
      ]),
      [
        { month: "2026-12", patients: 2, percent: 50 },
        { month: "2026-11", patients: 1, percent: 100 },
      ],
    );
  });
});
