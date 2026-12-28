import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { needsActionItems } from "./command-center";
import {
  URGENT_REPLY,
  applyCoachRules,
  coachEventText,
  coachProblem,
  quotationNumbers,
  withoutIds,
  type CoachReading,
} from "./reply-coach";
import { urgentEmail } from "./reply-coach.server";
import { urgentWords } from "./urgent-words";

describe("urgent words", () => {
  it("finds them in English, Arabic and Gulf dialect", () => {
    const cases: Array<[string, string]> = [
      ["My father has chest pain now", "chest pain"],
      ["صدري يعورني", "chest pain"],
      ["أبوي عنده ألم في الصدر", "chest pain"],
      ["bleeding after surgery", "bleeding"],
      ["عندها نزيف", "bleeding"],
      ["يطلع دم من الجرح", "bleeding"],
      ["He passed out this morning", "fainting"],
      ["أُغمي عليه", "fainting"],
      ["she can’t breathe", "breathing difficulty"],
      ["وضيق تنفس", "breathing difficulty"],
      ["ما أقدر أتنفس", "breathing difficulty"],
      ["temperature 39.5", "high fever"],
      ["حرارته مرتفعة ٤٠", "high fever"],
      ["أمي جاها جلطة", "stroke or heart attack"],
      ["عنده تشنجات", "seizure"],
    ];
    for (const [text, word] of cases) assert.deepEqual(urgentWords(text), [word], text);
  });

  it("stays quiet when it is denied, long ago or something else", () => {
    for (const text of [
      "no chest pain",
      "ما عندي ألم في الصدر",
      "بدون نزيف",
      "He had a stroke 3 years ago",
      "جلطة قبل سنتين",
      "Is there a risk of bleeding?",
      "knee pain",
      "عندي ضيق في الوقت",
      "شكرا لكم",
      "",
    ])
      assert.deepEqual(urgentWords(text), [], text);
    // Something old and something new in one message still alerts.
    assert.deepEqual(urgentWords("He had surgery 2 years ago, now chest pain"), ["chest pain"]);
  });
});

describe("what the AI may see", () => {
  it("removes passport, ID, phone numbers and emails", () => {
    for (const text of [
      "passport A1234567",
      "جوازي رقم N 9876543",
      "civil id 12345678",
      "784-1990-1234567-1",
      "call +968 9000 4567",
      "رقم الهوية ١٠٢٣٤٥٦٧٨٩",
      "AB123456",
      "me@example.test",
    ]) {
      const shown = withoutIds(text);
      assert.match(shown, /removed\]/, text);
      assert.doesNotMatch(shown, /\d{4}|@/, text);
    }
  });

  it("keeps prices, ages and dates", () => {
    for (const text of [
      "budget 3000 OMR",
      "age 45, 2 kids",
      "born 12-05-1990",
      "10/01/2027",
      "2026-12-28 04:32",
    ])
      assert.equal(withoutIds(text), text);
  });
});

describe("what the coach may say", () => {
  const prices = quotationNumbers(["- Test Hospital: treatment 1,500 OMR (≈ USD 3,900)"]);
  it("allows the quotation's prices and no other", () => {
    for (const ok of [
      "التكلفة ١٬٥٠٠ ريال",
      "It is 1,500 OMR",
      "يوم 10 يناير 2027",
      "within 24 hours",
    ])
      assert.equal(coachProblem(ok, prices), null, ok);
    for (const bad of [
      "2000 OMR",
      "السعر حوالي 1200",
      "ثلاثة آلاف ريال",
      "we can give a discount",
      "بنشيك إذا كان في عرض أفضل",
    ])
      assert.ok(coachProblem(bad, prices), bad);
    assert.ok(coachProblem("1500 OMR", new Set()));
  });

  it("blocks promises, pressure and medical advice", () => {
    for (const bad of [
      "نضمن لكم النتيجة",
      "راح يتشافى أكيد",
      "you will be fully cured",
      "آخر فرصة",
      "you must decide today",
      "خذوا الدواء",
      "تحتاجون عملية",
      "You need surgery",
    ])
      assert.ok(coachProblem(bad, prices), bad);
    for (const honest of [
      "ما حد يقدر يضمن النتيجة",
      "ما في طبيب يقدر يضمن النتيجة",
      "النتيجة لا يمكن ضمانها",
      "The result cannot be guaranteed",
      "No doctor can guarantee a result",
    ])
      assert.equal(coachProblem(honest, prices), null, honest);
    assert.ok(coachProblem("The result is not a worry, we guarantee it", prices));
    assert.equal(coachProblem("نتمنى لكم الشفاء العاجل", prices), null);
    assert.equal(coachProblem(URGENT_REPLY.ar, prices), null);
    assert.equal(coachProblem(URGENT_REPLY.en, prices), null);
  });

  const reading: CoachReading = {
    wants: "To know the price",
    mood: "hesitant",
    readiness: "warm",
    reason: "Asks about costs",
    say: ["The quotation has the price", "Only 900 OMR"],
    avoid: [],
    replies: [
      { style: "warm", ar: "حياكم الله، السعر 1500 ريال", en: "Welcome, the price is 1500 OMR" },
      { style: "short", ar: "السعر 900 ريال", en: "The price is 900 OMR" },
    ],
    isUnsure: false,
    unsureReason: "",
  };
  it("leaves out only what breaks a rule", () => {
    const result = applyCoachRules(reading, prices);
    assert.deepEqual(
      result.replies.map((r) => r.style),
      ["warm"],
    );
    assert.deepEqual(result.say, ["The quotation has the price"]);
    assert.equal(result.avoid.length, 1);
    assert.equal(result.callReason, null);
  });

  it("says call instead of drafting when it is unsure or nothing is left", () => {
    const unsure = applyCoachRules({ ...reading, isUnsure: true, unsureReason: "Angry" }, prices);
    assert.deepEqual([unsure.replies, unsure.callReason], [[], "Angry"]);
    const none = applyCoachRules(reading, new Set());
    assert.equal(none.replies.length, 0);
    assert.ok(none.callReason);
  });
});

describe("the alert and the timeline", () => {
  it("puts urgent words first, also for a closed lead", () => {
    const at = "2026-12-28T08:00:00Z";
    const lead = (caseId: string, workflowStage: string, status: string) => ({
      caseId,
      leadId: `RC-${caseId}`,
      name: "Test Patient",
      condition: null,
      workflowStage,
      status,
      coordinatorId: "x",
      createdAt: at,
      stageChangedAt: at,
    });
    const items = needsActionItems({
      cases: [lead("a", "lead_captured", "new"), lead("b", "lost", "lost")] as never,
      messages: [],
      requests: [],
      reports: [],
      alerts: [{ caseId: "b", words: ["bleeding"], messageAt: at }],
      now: new Date("2026-12-28T09:00:00Z"),
    });
    assert.deepEqual([items[0].caseId, items[0].reason], ["b", "urgent_words"]);
    assert.match(items[0].text, /bleeding/);
  });

  it("keeps the name out of the email's subject and escapes it in the body", () => {
    const email = urgentEmail({
      leadId: "RC-TEST1",
      name: "<b>Test</b>",
      words: ["bleeding"],
      appUrl: "https://app.test",
    });
    assert.doesNotMatch(email.subject, /Test<|<b>/);
    assert.match(email.html, /&lt;b&gt;/);
    assert.match(email.text, /https:\/\/app\.test\/case-workspace\/RC-TEST1\?action=reply/);
  });

  it("says which reply was used and whether it was changed", () => {
    const used = (edited: boolean) => coachEventText({ event: "sent", style: "warm", edited });
    assert.deepEqual(
      [used(true).title, used(true).detail, used(false).detail],
      ["Reply coach: Warm reply used", "Changed before sending", "Sent without changes"],
    );
    assert.equal(coachEventText({ event: "shown", wants: "A price" }).byAi, true);
  });
});
