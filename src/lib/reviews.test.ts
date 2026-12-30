import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REVIEW_KINDS, isReviewLink, readReviewSettings, reviewText } from "./reviews";

describe("asking for a review", () => {
  const settings = readReviewSettings({ googleUrl: "https://g.page/r/test/review" });

  it("waits 4 days unless an admin sets something else", () => {
    assert.equal(settings.days, 4);
    assert.equal(readReviewSettings({ days: 9 }).days, 9);
    assert.equal(readReviewSettings({ days: 900 }).days, 4);
  });

  it("takes real Google and Facebook links only", () => {
    assert.ok(isReviewLink("https://search.google.com/local/writereview?placeid=x", "google"));
    assert.ok(isReviewLink("https://www.facebook.com/test/reviews", "facebook"));
    for (const url of ["http://g.page/x", "https://google.com.bad.example/x", "g.page/x", ""]) {
      assert.equal(isReviewLink(url, "google"), false, url);
    }
  });

  it("has the link, asks for an honest opinion and offers nothing for it", () => {
    for (const kind of REVIEW_KINDS) {
      const { ar, en } = reviewText(kind, settings);
      assert.ok(ar.includes(settings.googleUrl) && en.includes(settings.googleUrl), kind);
      assert.match(en, /honest/);
      assert.doesNotMatch(en, /discount|gift|free|5 stars|five stars/i);
    }
  });
});
