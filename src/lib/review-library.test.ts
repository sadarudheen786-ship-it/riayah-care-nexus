import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contentProblem } from "./content";
import {
  filterReviews,
  libraryProblem,
  mayShowLink,
  postReviewProblem,
  reviewCopy,
  reviewPost,
  reviewWho,
  type LibraryReview,
} from "./review-library";
import { summariseMonth } from "./review-summary";

const review: LibraryReview = {
  id: "r1",
  kind: "text",
  treatment: "Knee replacement",
  country: "Oman",
  countryAr: "عُمان",
  hospitalId: "h1",
  hospital: "Test Hospital",
  language: "ar",
  textAr: "شكراً على المتابعة والاهتمام",
  textEn: "Thank you for the care and the follow-up",
  link: "",
  consent: "message",
  consentNote: "WhatsApp, 3 December",
  nameAgreed: false,
  personName: "",
  isApproved: true,
  leadId: null,
};
const named = { ...review, nameAgreed: true, personName: "Test Patient" };

describe("the review library", () => {
  it("shows a name only with a recorded consent to it", () => {
    assert.equal(reviewWho(review).en, "Patient from Oman, Knee replacement");
    assert.match(reviewWho(named).en, /^Test Patient/);
    assert.match(reviewWho({ ...named, consent: null }).en, /^Patient from Oman/);
    assert.match(reviewWho({ ...named, nameAgreed: false }).en, /^Patient from Oman/);
    assert.ok(!reviewCopy({ ...named, nameAgreed: false }).includes("Test Patient"));
  });

  it("shows a video or a profile only with the consent to the face", () => {
    const video = { ...review, kind: "video" as const, link: "https://example.com/v" };
    assert.equal(mayShowLink(video), false);
    assert.ok(!reviewCopy(video).includes("https://"));
    assert.equal(mayShowLink({ ...video, nameAgreed: true }), true);
    assert.match(libraryProblem(video) ?? "", /face/);
  });

  it("approves nothing without a consent and its note, or with a name in the text", () => {
    assert.equal(libraryProblem(review), null);
    assert.match(libraryProblem({ ...review, consent: null }) ?? "", /agreed/);
    assert.match(libraryProblem({ ...review, consentNote: " " }) ?? "", /note/);
    const withName = { ...review, textEn: "Salim says thank you" };
    assert.match(libraryProblem(withName, ["Salim"]) ?? "", /name/);
    assert.equal(libraryProblem({ ...withName, nameAgreed: true }, ["Salim"]), null);
    assert.match(libraryProblem({ ...review, textEn: "Call +968 9000 0001" }) ?? "", /phone/);
  });

  it("filters by treatment, country and hospital", () => {
    const other = { ...review, id: "r2", country: "Kuwait", hospitalId: "h2" };
    const none = { treatment: "", country: "", hospital: "" };
    const ids = (filter: object) =>
      filterReviews([review, other], { ...none, ...filter }).map((r) => r.id);
    assert.deepEqual(ids({}), ["r1", "r2"]);
    assert.deepEqual(ids({ country: "Kuwait" }), ["r2"]);
    assert.deepEqual(ids({ hospital: "h1", treatment: "knee replacement" }), ["r1"]);
  });
});

describe("a review in a post", () => {
  const words = reviewPost(review);
  it("passes the rules of the content calendar", () => {
    assert.equal(contentProblem({ ...words, hashtags: [], scenes: [], sticker: null }), null);
    assert.equal(postReviewProblem(words, review), null);
  });
  it("is refused when changed, removed or not from the library", () => {
    const changed = { ...words, captionAr: words.captionAr.replace("شكراً", "رائع") };
    assert.match(postReviewProblem(changed, review) ?? "", /not the same/);
    assert.match(postReviewProblem(words, undefined) ?? "", /any more/);
    assert.match(postReviewProblem(words, { ...review, isApproved: false }) ?? "", /any more/);
    assert.match(postReviewProblem(words, null) ?? "", /not picked/);
    assert.equal(postReviewProblem({ captionAr: "سؤال", captionEn: "A question" }, null), null);
  });
});

describe("the month in short", () => {
  it("counts each patient once for a topic, without names", () => {
    const month = summariseMonth([
      { text: "The doctor was excellent. The doctor is kind", rating: 5, names: ["Salim"] },
      { text: "Salim here: great doctor but the driver was late", rating: 4, names: ["Salim"] },
      { text: "السايق تأخر علينا", rating: 2, names: [] },
    ]);
    assert.equal(month.heard, 3);
    assert.equal(month.average, 3.7);
    assert.deepEqual([month.praise[0].topic, month.praise[0].count], ["Doctors", 2]);
    const travel = month.complaints.find((c) => c.topic === "Travel and pickup");
    assert.equal(travel?.count, 2);
    assert.ok(!JSON.stringify(month).includes("Salim"));
  });
  it("is empty without answers", () => {
    assert.deepEqual(summariseMonth([]), { heard: 0, average: null, praise: [], complaints: [] });
  });
});
