import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildFunnel,
  countryName,
  dropOf,
  stepReached,
  reviewLine,
  trustLine,
  type FunnelLead,
} from "./funnel";
import { indiaDate, isMondayFrom, weekStart } from "./india-week";
import { leadOrigin } from "./lead-origin";
import { LOST_REASONS, lostNoteMissing } from "./lead-stages";

const none = { isAtHospital: false, hasQuotation: false, hasYes: false };
const lead = (step: number, extra: Partial<FunnelLead> = {}): FunnelLead => ({
  createdAt: "2026-12-22T08:00:00Z",
  step,
  source: "ad",
  adId: "ad-1",
  adName: "Knee",
  campaign: null,
  country: "Oman",
  coordinatorId: null,
  isLost: false,
  lostReason: null,
  ...extra,
});
const filter = { from: "2026-12-01", to: "2026-12-31" };
const ads = [{ adId: "ad-1", name: "Knee ad", campaign: "Winter" }];
const spend = [
  { date: "2026-12-22", target: "ad" as const, key: "ad-1", amount: 60 },
  { date: "2026-12-23", target: "campaign" as const, key: "Winter", amount: 40 },
  { date: "2026-11-01", target: "ad" as const, key: "ad-1", amount: 999 },
];

describe("the trust pack in the funnel", () => {
  it("compares the quotations with and without a pack", () => {
    const leads = [
      lead(4, { hasTrustPack: true }),
      lead(3, { hasTrustPack: true }),
      lead(3),
      lead(0),
    ];
    const { trust } = buildFunnel({ leads, spend: [], ads, filter });
    assert.deepEqual(trust, { quoted: 3, sent: 2, yesWith: 1, yesWithout: 0 });
    assert.match(trustLine(trust), /2 of 3 patients.*1 of 2 with it, 0 of 1 without/);
  });
});

describe("the ad tracker", () => {
  it("knows the source from the first message, unless staff set it", () => {
    const ad = { ad_id: "ad-1", ad_name: "Knee", source_type: "ad" };
    assert.equal(leadOrigin({ sourceSet: null, leadSource: "whatsapp" }, ad).adId, "ad-1");
    assert.equal(leadOrigin({ sourceSet: null, leadSource: "whatsapp" }, null).source, "organic");
    assert.equal(leadOrigin({ sourceSet: null, leadSource: "website" }, null).source, "website");
    // A click on a normal post is not an ad.
    const post = { ad_id: null, source_type: "post" };
    assert.equal(leadOrigin({ sourceSet: null, leadSource: "whatsapp" }, post).source, "organic");
    const set = leadOrigin({ sourceSet: "referral", leadSource: "whatsapp" }, ad);
    assert.deepEqual([set.source, set.isSetByStaff, set.adId], ["referral", true, null]);
    const bad = { referrer_url: "javascript:alert(1)" };
    assert.equal(leadOrigin({ sourceSet: null, leadSource: "whatsapp" }, bad).url, null);
  });

  it("has nine lost reasons, and wants a note for the last", () => {
    assert.equal(LOST_REASONS.length, 9);
    assert.equal(lostNoteMissing("other", " "), true);
    assert.equal(lostNoteMissing("other", "moved away"), false);
    assert.equal(lostNoteMissing("price", null), false);
  });
});

describe("the conversion funnel", () => {
  it("counts a step from the stage or from its proof", () => {
    assert.equal(stepReached("lead_captured", none), 0);
    assert.equal(stepReached("reports_received", none), 1);
    assert.equal(stepReached("lead_captured", { ...none, hasQuotation: true }), 3);
    assert.equal(stepReached("arrival", none), 5);
  });

  it("finds the biggest drop, but not in tiny numbers", () => {
    assert.deepEqual(dropOf([20, 10, 9, 3, 1, 0]), {
      rates: [null, 50, 90, 33, 33, 0],
      biggestDrop: 3,
    });
    assert.equal(dropOf([3, 1, 0, 0, 0, 0]).biggestDrop, null);
  });

  it("works out the costs from the ads only", () => {
    const leads = [lead(4), lead(1), lead(0), lead(0), lead(5, { source: "organic", adId: null })];
    const all = buildFunnel({ leads, spend, ads, filter });
    assert.deepEqual(all.counts, [5, 3, 2, 2, 2, 1]);
    assert.deepEqual(all.costs, { spend: 100, perLead: 25, perReport: 50, perBooked: 100 });
    // A country has no costs of its own.
    assert.equal(
      buildFunnel({ leads, spend, ads, filter: { ...filter, country: "Oman" } }).costs,
      null,
    );
    const one = buildFunnel({ leads, spend, ads, filter: { ...filter, ad: "ad:ad-1" } });
    assert.deepEqual([one.counts[0], one.costs?.spend], [4, 60]);
  });

  it("filters, and counts the lost reasons", () => {
    const leads = [
      lead(1, { isLost: true, lostReason: "price" }),
      lead(1, { isLost: true, lostReason: "price", country: "UAE" }),
      lead(1, { createdAt: "2026-10-01T08:00:00Z" }),
    ];
    const all = buildFunnel({ leads, spend: [], ads, filter });
    assert.deepEqual([all.counts[0], all.lost[0].count, all.costs], [2, 2, null]);
    const uae = buildFunnel({ leads, spend: [], ads, filter: { ...filter, country: "UAE" } });
    assert.equal(uae.counts[0], 1);
    assert.equal(countryName("united arab emirates"), "UAE");
  });

  it("knows Monday 07:00 in India", () => {
    assert.equal(isMondayFrom(new Date("2026-12-28T01:29:00Z"), 7), false);
    assert.equal(isMondayFrom(new Date("2026-12-28T01:30:00Z"), 7), true);
    assert.equal(isMondayFrom(new Date("2026-12-29T01:30:00Z"), 7), false);
    // Late on Sunday in UTC it is Monday already in India.
    assert.equal(indiaDate("2026-12-27T19:00:00Z"), "2026-12-28");
    assert.equal(weekStart("2027-01-03"), "2026-12-28");
  });
});

describe("the reviews in the funnel", () => {
  it("counts only patients who are back home", () => {
    const leads = [
      lead(6, { isBackHome: true, wasAskedForReview: true, hasPostedReview: true }),
      lead(6, { isBackHome: true }),
      lead(2, { hasPostedReview: true }),
    ];
    const { reviews } = buildFunnel({ leads, spend: [], ads, filter });
    assert.deepEqual(reviews, { home: 2, asked: 1, posted: 1 });
    assert.match(reviewLine(reviews), /Reviews posted: 1 of 2 patients back home/);
    assert.match(reviewLine({ home: 0, asked: 0, posted: 0 }), /no patient/);
  });
});
