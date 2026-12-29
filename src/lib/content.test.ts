import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SLOTS,
  captionToPost,
  chooseTopics,
  cleanHashtags,
  contentActions,
  contentProblem,
  postDay,
  sceneTime,
  type PostWords,
} from "./content";
import { readPost } from "./content.server";

const post = (change: Partial<PostWords> = {}): PostWords => ({
  captionAr:
    "كثير يسألونا: هل الأكل حلال؟ نحرص على وجبات حلال ونرشدكم لمسجد قريب من المستشفى. أرسلوا لنا سؤالكم.",
  captionEn:
    "Many ask us: is the food halal? We make sure you have halal meals. Send us your question.",
  visual: "A table with a halal meal in a hospital room, without any patient's face.",
  hashtags: ["#الهند", "#RiayahCare"],
  scenes: [],
  sticker: null,
  ...change,
});

describe("the content calendar: the week", () => {
  it("plans two reels, two image posts and a story on the three platforms", () => {
    const kinds = SLOTS.map((s) => s.kind).sort();
    assert.deepEqual(kinds, ["image", "image", "reel", "reel", "story"]);
    assert.deepEqual(new Set(SLOTS.map((s) => s.platform)).size, 3);
  });

  it("never suggests a day that is over, and stays in the week", () => {
    assert.equal(postDay("2026-12-28", 1, "2026-12-28"), "2026-12-29");
    assert.equal(postDay("2026-12-28", 1, "2026-12-31"), "2027-01-01");
    assert.equal(postDay("2026-12-28", 5, "2026-12-30"), "2027-01-02");
    assert.equal(postDay("2026-12-28", 1, "2027-01-03"), "2027-01-03");
  });

  it("takes what patients ask most, and not the same as the week before", () => {
    const asked = [
      { topic: "visa", examples: ["How do I get the visa?"] },
      { topic: "other", examples: [] },
      { topic: "food", examples: [] },
      { topic: "not_a_topic", examples: [] },
    ];
    const first = chooseTopics(asked, []);
    assert.deepEqual(
      first.slice(0, 2).map((t) => t.topic),
      ["visa", "food"],
    );
    assert.equal(new Set(first.map((t) => t.topic)).size, 5);
    const next = chooseTopics(
      asked,
      first.map((t) => t.topic),
    );
    assert.ok(next.every((t) => !first.some((f) => f.topic === t.topic)));
  });

  it("shares thirty seconds between the scenes", () => {
    assert.deepEqual(
      [0, 1, 4].map((i) => sceneTime(i, 5)),
      ["0-6 s", "6-12 s", "24-30 s"],
    );
  });
});

describe("the content calendar: what a post may never say", () => {
  it("lets a good post through, also with the free opinion", () => {
    assert.equal(contentProblem(post()), null);
    const free = post({
      captionAr: "عندكم تقرير؟ أرسلوه ونجيب لكم رأي طبي مجاني، عادةً خلال 2-3 أيام عمل.",
      captionEn:
        "Do you have a report? Send it and we bring you a free medical opinion, usually within 2-3 working days.",
    });
    assert.equal(contentProblem(free), null);
  });

  it("stops prices, promises, medical claims, patients and phone numbers", () => {
    const wrong: [Partial<PostWords>, RegExp][] = [
      [{ captionEn: "The surgery costs 3000 USD." }, /price/],
      [{ captionAr: "خصم خاص هذا الأسبوع على العمليات" }, /price/],
      [{ captionEn: "Free surgery for the first ten." }, /./],
      [{ captionEn: "Full recovery is guaranteed." }, /promise/],
      [{ captionEn: "This treatment cures cancer." }, /./],
      [{ captionAr: "نضمن لكم الشفاء التام" }, /promise/],
      [{ captionEn: "If you have fever, take this." }, /medical/],
      [{ captionEn: "Hear the story of one of our patients." }, /patient/],
      [{ captionAr: "قصة نجاح من مسقط" }, /patient/],
      [{ visual: "The patient's face after the surgery." }, /patient/],
      [{ visual: "صورة مريض مع الدكتور" }, /patient/],
      [{ captionEn: "The best hospital in India." }, /best/],
      [{ captionEn: "You get the answer within 24 hours." }, /time/],
      [{ captionEn: "Write to +91 98765 43210 now." }, /phone/],
      [{ captionEn: "Hello [name], welcome." }, /brackets/],
      [{ captionAr: " " }, /empty/],
      [{ scenes: [{ show: "Text", ar: "مضمون", en: "Guaranteed" }] }, /promise/],
      [{ sticker: { ar: "كم سعر العملية؟ 500 ريال؟", en: "Is it 500 riyals?" } }, /price/],
    ];
    for (const [change, reason] of wrong) {
      assert.match(contentProblem(post(change)) ?? "nothing", reason, JSON.stringify(change));
      assert.notEqual(contentProblem(post(change)), null, JSON.stringify(change));
    }
  });

  it("reads the AI's answer strictly", () => {
    const answer = {
      caption_ar: post().captionAr,
      caption_en: post().captionEn,
      visual: post().visual,
      hashtags: ["الهند", "#علاج في الهند"],
      scenes: [],
      sticker_ar: "",
      sticker_en: "",
    };
    const image = readPost(answer, "image");
    assert.ok("words" in image);
    assert.deepEqual(image.words.hashtags, ["#الهند", "#علاج_في_الهند", "#رعاية"]);
    assert.deepEqual(readPost(answer, "reel"), { problem: "the script is not complete" });
    assert.ok("problem" in readPost(answer, "story"));
    assert.ok("problem" in readPost({ ...answer, caption_ar: "English only" }, "image"));
    assert.ok("problem" in readPost({ ...answer, caption_en: "Only 500 USD" }, "image"));
  });
});

describe("the content calendar: who does what", () => {
  it("lets only admins approve", () => {
    assert.deepEqual(contentActions("draft", true), ["approve", "skip"]);
    assert.deepEqual(contentActions("draft", false), []);
    assert.deepEqual(contentActions("approved", false), ["posted"]);
    assert.deepEqual(contentActions("posted", false), []);
    assert.deepEqual(contentActions("skipped", true), ["reopen"]);
  });

  it("copies the caption with its hashtags", () => {
    assert.match(captionToPost(post()), /سؤالكم\.\n\n#الهند #RiayahCare$/);
    assert.deepEqual(cleanHashtags(["#a b", "a b", "", "#c!"]), ["#a_b", "#c"]);
  });
});
