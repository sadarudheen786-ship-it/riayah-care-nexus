import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { complaintWords } from "./complaint-words";
import { complaintWhy, joinComplaints } from "./complaints";

describe("strong complaint words", () => {
  const found: [string, string][] = [
    ["I am very disappointed with everything", "disappointed"],
    ["This was a bad service", "bad service"],
    ["The driver was very rude", "bad service"],
    ["You cheated me", "cheated"],
    ["I want to make a complaint", "complaint"],
    ["I want a refund", "refund"],
    ["Give me my money back", "refund"],
    ["I will not recommend you to anyone", "will not recommend"],
    ["I will post this on Google", "talks of posting it"],
    ["لن أنصح أحد فيكم", "will not recommend"],
    ["ما أنصح فيكم أبداً", "will not recommend"],
    ["الخدمة سيئة جداً", "bad service"],
    ["تعاملكم سيء", "bad service"],
    ["سيء", "bad service"],
    ["هذا نصب", "cheated"],
    ["أنتم نصابين", "cheated"],
    ["عندي شكوى", "complaint"],
    ["بقدم شكوى عليكم", "complaint"],
    ["أبي فلوسي", "refund"],
    ["أريد استرجاع المبلغ", "refund"],
    ["خيبتوا أملي", "disappointed"],
  ];
  for (const [text, word] of found) {
    it(`finds "${word}" in: ${text}`, () => assert.ok(complaintWords(text).includes(word)));
  }

  const quiet = [
    "Thank you, the service was excellent",
    "I have no complaint, everything was good",
    "ما عندنا شكوى، الحمد لله",
    "Chief complaint: knee pain for two years",
    "The patient complains of back pain",
    "الشكوى الرئيسية ألم في الركبة",
    "حالته سيئة من أمس",
    "نومي سيء بسبب الألم",
    "Is this a scam? How do I know?",
    "كيف أعرف إن هذا مو نصب؟",
    "What is your refund policy?",
    "The doctor said he does not recommend surgery",
    "الدكتور ما أنصح بالعملية",
    "منصب جديد في العمل",
    "وش تنصحون؟",
    "",
  ];
  for (const text of quiet) {
    it(`stays quiet for: ${text || "nothing"}`, () => assert.deepEqual(complaintWords(text), []));
  }
});

describe("one warning for a patient", () => {
  it("joins the messages, with the lowest rating and the newest words", () => {
    const joined = joinComplaints([
      {
        reasons: ["words"],
        words: ["refund"],
        rating: null,
        message: "new",
        at: "2026-12-02T10:00:00Z",
      },
      { reasons: ["rating"], words: [], rating: 2, message: "old", at: "2026-12-01T10:00:00Z" },
    ]);
    assert.equal(joined?.message, "new");
    assert.equal(joined?.until, "2026-12-02T10:00:00Z");
    assert.equal(complaintWhy(joined!), "gave 2 of 5; mentions: refund");
    assert.equal(joinComplaints([]), null);
  });
});
