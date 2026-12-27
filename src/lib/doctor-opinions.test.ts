import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  daysText,
  expectation,
  similarity,
  similarOpinions,
  spanText,
  type PastOpinion,
} from "./doctor-opinions";

const past = (part: Partial<PastOpinion>): PastOpinion => ({
  id: "1",
  leadId: "RC-1",
  condition: "Severe osteoarthritis of the right knee",
  doctor: null,
  hospital: "Sample Hospital",
  plan: "Total knee replacement",
  cost: { low: 5000, high: 6000, currency: "USD" },
  hospitalDays: { low: 5, high: 5 },
  indiaDays: { low: 14, high: 21 },
  questions: [],
  isChecked: true,
  answeredAt: "2026-12-01T00:00:00Z",
  ...part,
});

describe("similar conditions", () => {
  it("finds the same illness in other words", () => {
    assert.equal(similarity("knee osteoarthritis", "Severe arthritis, left knee"), 1);
    assert.equal(similarity("Chronic kidney disease", "Renal failure stage 5"), 1);
  });
  it("does not match on general words", () => {
    assert.ok(similarity("Breast cancer stage 2", "Colon cancer stage 2") <= 0.5);
    assert.ok(similarity("Knee arthritis", "Knee ligament tear") <= 0.5);
    assert.ok(similarity("Heart failure", "Heart valve disease") <= 0.5);
    assert.equal(similarity("Severe back pain", "Severe knee pain"), 0);
    assert.equal(similarity("", "Knee pain"), 0);
  });
  it("leaves out answers without a plan or cost, and puts checked ones first", () => {
    const found = similarOpinions("knee osteoarthritis", [
      past({ id: "empty", plan: null, cost: null }),
      past({ id: "ai", isChecked: false, answeredAt: "2026-12-20T00:00:00Z" }),
      past({ id: "checked" }),
      past({ id: "other", condition: "Heart valve disease" }),
    ]);
    assert.deepEqual(
      found.map((o) => o.id),
      ["checked", "ai"],
    );
  });
});

describe("what to expect", () => {
  it("uses checked answers only, with costs in dollars", () => {
    const expected = expectation([
      past({}),
      past({ cost: { low: 1000, high: 1000, currency: "OMR" }, hospitalDays: null }),
      past({ isChecked: false, plan: "Something else", cost: null }),
      past({ cost: { low: 9, high: 9, currency: "???" } }),
    ]);
    assert.equal(expected.count, 3);
    assert.deepEqual(expected.plans, ["Total knee replacement"]);
    assert.deepEqual(expected.costUsd, { low: 2601, high: 6000 });
    assert.deepEqual(expected.hospitalDays, { low: 5, high: 5 });
  });
  it("writes ranges plainly", () => {
    assert.equal(spanText({ low: 5000, high: 6000 }), "5,000–6,000");
    assert.equal(daysText({ low: 1, high: 1 }), "1 day");
  });
});
