import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { followUpText } from "./agents";
import {
  approvalProblem,
  buildInsights,
  hasGap,
  median,
  movedForward,
  replyMinutes,
  withoutPerson,
  type Conversation,
  type Reading,
} from "./insights";
import { checkReading, numberedChat } from "./insights.server";
import type { Line } from "./reply-coach.server";

const now = new Date("2026-12-28T06:00:00Z");
const day = (n: number, hour = 6) =>
  new Date(now.getTime() - n * 86_400_000 + (hour - 6) * 3_600_000).toISOString();
const reading = (worry: Reading["worries"][number]["topic"], replyAt?: string): Reading => ({
  area: "bones",
  questions: [{ topic: "cost", example: "What is the price?", reply: null }],
  worries: [
    {
      topic: worry,
      reply: replyAt
        ? { key: `c:${replyAt}`, at: replyAt, ar: "نساعدكم", en: "We help you" }
        : null,
    },
  ],
});
const lead = (extra: Partial<Conversation> = {}): Conversation => ({
  leadId: "RC-TEST0001",
  firstName: "Sample",
  country: "Oman",
  stage: "quotation_sent",
  step: 3,
  isLost: false,
  lostReason: null,
  source: "Organic (no ad)",
  chat: [
    { isFromPatient: true, at: day(10, 6) },
    { isFromPatient: false, at: day(10, 8) },
  ],
  forwardAt: [],
  reading: reading("price"),
  ...extra,
});

describe("patient insights", () => {
  it("takes names and numbers out before the AI sees them", () => {
    const names = ["Salim", "Test-Name", "سالم"];
    const clean = withoutPerson("I am SALIM, passport AB1234567, call +968 9000 0001", names);
    assert.ok(!/salim|1234567|9000 ?0001/i.test(clean), clean);
    assert.equal(withoutPerson("أنا سالم من مسقط", names), "أنا [name] من مسقط");
    // Part of a longer word stays.
    assert.equal(withoutPerson("salimah", ["Salim"]), "salimah");
    const chat = [{ key: "c:1", at: day(1), isFromPatient: true, text: "Salim here" }] as Line[];
    assert.equal(numberedChat(chat, names), "1 PATIENT: [name] here");
  });

  it("believes only replies that we really sent after the patient wrote", () => {
    const chat = [
      { key: "c:0", at: day(3), isFromPatient: false, text: "Welcome" },
      { key: "c:1", at: day(3, 7), isFromPatient: true, text: "Too expensive" },
      {
        key: "c:2",
        at: day(3, 8),
        isFromPatient: false,
        text: "The hospital can explain the plan",
      },
    ] as Line[];
    const check = (reply: number) =>
      checkReading(
        {
          area: "heart",
          questions: [],
          worries: [
            { topic: "price", reply, reply_ar: "المستشفى يشرح الخطة", reply_en: "Invented" },
          ],
        },
        chat,
        [],
      ).worries[0].reply;
    assert.equal(check(1), null);
    assert.equal(check(2), null);
    assert.equal(check(9), null);
    // Our own words are kept as they were sent.
    assert.deepEqual(check(3), {
      key: "c:2",
      at: day(3, 8),
      ar: "المستشفى يشرح الخطة",
      en: "The hospital can explain the plan",
    });
  });

  it("measures how fast we answer", () => {
    assert.deepEqual(replyMinutes(lead().chat), [120]);
    assert.equal(median([5, 1, 9]), 5);
    assert.equal(median([1, 3]), 2);
    assert.equal(median([]), null);
  });

  it("counts a step forward only after the reply and within two weeks", () => {
    assert.equal(movedForward({ forwardAt: [day(5)] }, day(9)), true);
    assert.equal(movedForward({ forwardAt: [day(12)] }, day(9)), false);
    assert.equal(movedForward({ forwardAt: [day(1)] }, day(20)), false);
  });

  it("counts topics, worries, stops and patterns", () => {
    const all = [
      lead({ reading: reading("price", day(10)), forwardAt: [day(8)], step: 4 }),
      lead({ reading: reading("price", day(10)) }),
      lead({ chat: [{ isFromPatient: true, at: day(5) }], country: "UAE", reading: null }),
      ...Array.from({ length: 8 }, () => lead({ reading: reading("treatment") })),
    ];
    const result = buildInsights(all, now);
    assert.equal(result.conversations, 11);
    assert.equal(result.read, 10);
    assert.equal(result.booked, 1);
    assert.deepEqual(
      result.worries.map((w) => [w.topic, w.count, w.answered, w.forward]),
      [
        ["treatment", 8, 0, 0],
        ["price", 2, 2, 1],
      ],
    );
    assert.equal(result.questions[0].count, 10);
    assert.deepEqual(result.questions[0].examples, ["What is the price?"]);
    // Neither the booked patient nor the one who waits for us has stopped.
    assert.equal(result.stops[0].count, 9);
    assert.deepEqual(
      result.countries.map((c) => [c.name, c.count, c.isEarly]),
      [
        ["Oman", 10, false],
        ["UAE", 1, true],
      ],
    );
    assert.equal(result.fixes.length, 3);
    assert.equal(new Set(result.fixes.map((f) => f.title)).size, 3);
  });

  it("gives three fixes even with no conversations", () => {
    const result = buildInsights([], now);
    assert.equal(result.fixes.length, 3);
    assert.equal(result.timing.booked.first, null);
  });

  it("approves only texts that are safe for another patient", () => {
    assert.equal(approvalProblem("نحن معكم", "We are with you"), null);
    assert.match(approvalProblem("نحن معكم", "") ?? "", /empty/);
    assert.match(approvalProblem("أهلا [name]", "Hello [name]") ?? "", /brackets/);
    assert.match(approvalProblem("اتصل", "Call +968 9000 0001") ?? "", /phone/);
    assert.equal(hasGap("within [how many] days"), true);
  });

  it("puts an approved reply only into the middle follow-up", () => {
    const text = (day: number) =>
      followUpText({
        name: { ar: "", en: "Sample" },
        day,
        days: [1, 3, 7],
        isOpened: true,
        answers: [],
        example: { ar: "مثال معتمد", en: "An approved example" },
      }).en;
    assert.doesNotMatch(text(1), /approved example/);
    assert.match(text(3), /approved example/);
    assert.doesNotMatch(text(7), /approved example/);
  });
});
