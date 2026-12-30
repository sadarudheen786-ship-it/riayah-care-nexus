/** The weekly review: made-up leads only. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isMondayFrom } from "./india-week";
import {
  REVIEW_HOUR,
  buildWeeklyReview,
  formatValue,
  renderWeeklyReview,
  type ReviewInput,
  type ReviewLead,
  type Snapshot,
} from "./weekly-review";

const WEEK = "2026-12-21";
const calm: Snapshot = {
  inIndia: 0,
  openLeads: 0,
  openComplaints: 0,
  openProtocols: 0,
  overdueCommissions: 0,
  overdueInvoices: 0,
  overdueInr: 0,
};
const lead = (day: string, over: Partial<ReviewLead> = {}): ReviewLead => ({
  caseId: Math.random().toString(),
  createdAt: `${day}T10:00:00+05:30`,
  step: 0,
  source: "organic",
  adId: null,
  adName: null,
  campaign: null,
  country: "Oman",
  coordinatorId: null,
  isLost: false,
  lostReason: null,
  replyMinutes: 10,
  ...over,
});
const review = (over: Partial<ReviewInput> = {}) =>
  buildWeeklyReview({
    week: WEEK,
    leads: [],
    events: [],
    ratings: [],
    snapshot: calm,
    earlier: new Map(),
    ...over,
  });
const row = (r: ReturnType<typeof review>, label: string) => {
  const found = r.groups.flatMap((g) => g.rows).find((x) => x.label === label);
  assert.ok(found, label);
  return [found.now, found.before, found.average];
};

describe("the weekly review", () => {
  it("is due from Monday 08:00 in India", () => {
    assert.equal(isMondayFrom(new Date("2026-12-28T02:29:00Z"), REVIEW_HOUR), false);
    assert.equal(isMondayFrom(new Date("2026-12-28T02:30:00Z"), REVIEW_HOUR), true);
    assert.equal(isMondayFrom(new Date("2026-12-29T02:30:00Z"), REVIEW_HOUR), false);
  });

  it("compares last week with the week before and the four weeks before", () => {
    const r = review({
      leads: [
        lead("2026-12-21", { source: "ad", step: 1 }),
        lead("2026-12-27", { country: "Kuwait" }),
        lead("2026-12-14"),
        lead("2026-12-01"),
        lead("2026-11-23"),
        // Not in the five weeks.
        lead("2026-11-22"),
        lead("2026-12-28"),
      ],
    });
    assert.deepEqual(row(r, "All new leads"), [2, 1, 0.75]);
    assert.deepEqual(row(r, "From: Ad"), [1, 0, 0]);
    assert.deepEqual(row(r, "Kuwait"), [1, 0, 0]);
    assert.deepEqual(row(r, "Reports received"), [50, 0, 0]);
    assert.deepEqual(row(r, "Sent to hospital"), [0, null, null]);
  });

  it("counts patients, and takes earlier weeks of 'now' from the saved reviews", () => {
    const at = "2026-12-23T10:00:00Z";
    const r = review({
      events: [
        { kind: "complaint", caseId: "a", at },
        { kind: "complaint", caseId: "a", at },
        { kind: "booked", caseId: "b", at },
        { kind: "booked", caseId: "c", at: "2026-12-15T10:00:00Z" },
      ],
      ratings: [
        { at, rating: 5 },
        { at, rating: 2 },
      ],
      snapshot: { ...calm, inIndia: 3 },
      earlier: new Map([
        ["2026-12-14", { ...calm, inIndia: 1 }],
        ["2026-12-07", { ...calm, inIndia: 2 }],
      ]),
    });
    assert.deepEqual(row(r, "Patients with a complaint"), [1, 0, 0]);
    assert.deepEqual(row(r, "Bookings (confirmed)"), [1, 1, 0.25]);
    assert.deepEqual(row(r, "Average rating (of 5)"), [3.5, null, null]);
    assert.deepEqual(row(r, "In India now"), [3, 1, 1.5]);
  });

  it("shows how fast a person answered, and who still waits", () => {
    const leads = [5, 90, 200, null].map((replyMinutes) => lead("2026-12-22", { replyMinutes }));
    const r = review({ leads });
    assert.equal(row(r, "Half of the leads were answered within")[0], 90);
    assert.equal(row(r, "Not answered by a person yet")[0], 1);
    assert.match(r.decisions[0].text, /who answers new leads/);
    assert.match(r.decisions[0].because, /1 lead of last week still without an answer/);
  });

  it("always ends with three decisions, each with its number", () => {
    const urgent = review({
      snapshot: {
        ...calm,
        openProtocols: 1,
        openComplaints: 2,
        overdueCommissions: 1,
        overdueInr: 90000,
      },
    }).decisions;
    assert.match(urgent[0].because, /1 complication protocol/);
    assert.match(urgent[1].because, /2 complaints/);
    assert.match(urgent[2].because, /90,000/);
    const drop = Array.from({ length: 10 }, (_, i) => lead("2026-12-22", { step: i < 2 ? 1 : 0 }));
    for (const input of [{}, { leads: drop }, { leads: [lead("2026-12-22")] }]) {
      const { decisions } = review(input);
      assert.equal(decisions.length, 3);
      assert.equal(new Set(decisions.map((d) => d.text)).size, 3);
      for (const d of decisions) assert.match(d.because, /\d/, d.text);
    }
    assert.match(review({ leads: drop }).decisions[0].because, /2 of 10/);
  });

  it("writes the email with every group, and escapes what people typed", () => {
    const email = renderWeeklyReview(
      review({ leads: [lead("2026-12-22", { country: "<b>X" })] }),
      "https://example.com",
    );
    assert.match(email.subject, /21 Dec to 27 Dec/);
    for (const part of ["New leads", "First reply", "Serious complications", "Nothing changes"]) {
      assert.ok(email.html.includes(part), part);
    }
    assert.ok(!email.html.includes("<b>X"));
    assert.match(email.text, /example\.com\/weekly-review/);
    assert.equal(formatValue("minutes", null), "–");
  });
});
