/** The agents' rules. Made-up data only. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentEventText } from "./agent-timeline";
import {
  chooseContent,
  followUpText,
  hasHospitalReply,
  isQuietHour,
  isReminderDue,
  nextFollowUp,
  readFollowUpDays,
  sensitiveTopic,
  silentSince,
  stopReason,
  textProblem,
  type FaqAnswer,
  type FollowUpRecord,
} from "./agents";

/** A time in India, on a made-up day. */
const india = (clock: string, day = "2026-03-10") => new Date(`${day}T${clock}:00+05:30`);
const DAYS = [1, 3, 7];

describe("Hospital chaser", () => {
  it("is quiet from 21:00 to 08:00 India time", () => {
    assert.deepEqual(
      ["07:59", "08:00", "20:59", "21:00", "00:30"].map((clock) => isQuietHour(india(clock))),
      [true, false, false, true, true],
    );
  });

  it("reminds once, after 24 hours, and never by itself after 48", () => {
    const due = (sentAt: Date, now: Date, reminderCount = 0) =>
      isReminderDue({ sentAt: sentAt.toISOString(), reminderCount }, now);
    const noon = india("12:00");
    assert.equal(due(india("12:01", "2026-03-09"), noon), false);
    assert.equal(due(india("12:00", "2026-03-09"), noon), true);
    assert.equal(due(india("12:00", "2026-03-09"), noon, 1), false);
    assert.equal(due(india("12:00", "2026-03-08"), noon), false);
    // Due at night: it waits for the morning.
    assert.equal(due(india("21:30", "2026-03-09"), india("21:45")), false);
    assert.equal(due(india("21:30", "2026-03-09"), india("08:00", "2026-03-11")), true);
  });

  it("stops at a reply, also at one that matches no hospital", () => {
    const request = { id: "r1", sentAt: "2026-03-09T06:00:00Z" };
    const reply = (requestId: string | null, occurredAt = "2026-03-09T09:00:00Z") => [
      { requestId, occurredAt },
    ];
    assert.equal(hasHospitalReply(request, []), false);
    assert.equal(hasHospitalReply(request, reply("r1")), true);
    assert.equal(hasHospitalReply(request, reply(null)), true);
    assert.equal(hasHospitalReply(request, reply("r2")), false);
    assert.equal(hasHospitalReply(request, reply(null, "2026-03-01T09:00:00Z")), false);
  });
});

describe("Follow-up agent: when", () => {
  const since = "2026-03-01T06:00:00Z";
  const after = (days: number) => new Date(new Date(since).getTime() + days * 86_400_000);
  const record = (stepDay: number, over: Partial<FollowUpRecord> = {}): FollowUpRecord => ({
    id: `d${stepDay}`,
    kind: "message",
    stepDay,
    roundAt: since,
    status: "sent",
    decidedAt: after(stepDay).toISOString(),
    ...over,
  });
  const next = (days: number, records: FollowUpRecord[] = []) =>
    nextFollowUp({ now: after(days), days: DAYS, since, records });

  it("prepares one message at 1, 3 and 7 days", () => {
    assert.equal(next(0.9), null);
    assert.deepEqual(next(1), { kind: "follow_up", day: 1 });
    assert.equal(next(1.1, [record(1, { status: "waiting", decidedAt: null })]), null);
    assert.equal(next(2.9, [record(1)]), null);
    assert.deepEqual(next(3, [record(1)]), { kind: "follow_up", day: 3 });
    assert.deepEqual(next(7, [record(1), record(3)]), { kind: "follow_up", day: 7 });
    // Days that were missed are not made up for.
    assert.deepEqual(next(30), { kind: "follow_up", day: 7 });
  });

  it("has the first message ready while WhatsApp still allows a free reply", () => {
    const hours = (n: number) => new Date(new Date(since).getTime() + n * 3_600_000);
    const at = (n: number, lastWhatsApp: string | null, over = {}) =>
      nextFollowUp({ now: hours(n), days: DAYS, since, records: [], lastWhatsApp, ...over });
    const first = { kind: "follow_up", day: 1 };
    assert.equal(at(19.9, since), null);
    assert.deepEqual(at(20, since), first);
    // Once is enough, and nothing is early without a WhatsApp message or a day 1 follow-up.
    assert.equal(at(21, since, { records: [record(1)] }), null);
    assert.equal(at(24.5, since, { records: [record(1)] }), null);
    assert.equal(at(20, null), null);
    assert.equal(at(20, since, { days: [2, 4] }), null);
    // The quotation went out after the message: it gets 8 hours first.
    const wrote = (before: number) => hours(-before).toISOString();
    assert.equal(at(7, wrote(14)), null);
    assert.deepEqual(at(8, wrote(14)), first);
    // The 24 hours are over: the usual first day counts.
    assert.equal(at(8, wrote(16)), null);
  });

  it("asks for a decision after the last day, once, and then stays silent", () => {
    const done = [record(1), record(3), record(7)];
    assert.equal(next(7.5, done), null);
    assert.deepEqual(next(8, done), { kind: "decision", day: 7 });
    assert.equal(next(9, [record(7, { status: "waiting", decidedAt: null })]), null);
    assert.equal(next(20, [...done, record(7, { kind: "decision", status: "done" })]), null);
    // Sent late: the patient first gets a day to answer.
    assert.equal(next(10, [record(7, { decidedAt: after(9.5).toISOString() })]), null);
  });

  it("starts again after a new message or a new quotation", () => {
    assert.deepEqual(next(1, [record(1, { roundAt: "2026-02-01T06:00:00Z" })]), {
      kind: "follow_up",
      day: 1,
    });
    assert.equal(silentSince("2026-02-01T00:00:00Z", since), since);
    assert.equal(silentSince("2026-03-02T00:00:00Z", since), "2026-03-02T00:00:00Z");
    assert.equal(silentSince(null, since), since);
  });

  it("stops when the patient replies, the lead moves or is lost, or a quotation goes out", () => {
    const draft = { roundAt: since };
    const lead = { status: "awaiting_decision", workflowStage: "patient_decision" };
    const later = after(2).toISOString();
    assert.equal(stopReason(draft, lead, since), null);
    assert.equal(stopReason(draft, lead, later), "patient_replied");
    assert.equal(stopReason(draft, { ...lead, workflowStage: "confirmed" }, null), "stage_moved");
    assert.equal(stopReason(draft, { ...lead, status: "lost" }, null), "stage_moved");
    assert.equal(stopReason(draft, lead, null, later), "new_quotation");
  });

  it("reads the days as typed", () => {
    assert.deepEqual(readFollowUpDays("7, 1 3,3"), [1, 3, 7]);
    for (const bad of ["", "0, 2", "1.5", "one", "61", "1,2,3,4,5,6"]) {
      assert.equal(readFollowUpDays(bad), null, bad);
    }
  });
});

describe("Follow-up agent: what", () => {
  const faq = (over: Partial<FaqAnswer> = {}): FaqAnswer => ({
    id: "f1",
    questionEn: "Will someone meet us at the airport?",
    questionAr: "هل فيه أحد يستقبلنا في المطار؟",
    answerEn: "Yes, we arrange it.",
    answerAr: "نعم، نرتب لكم الاستقبال.",
    isChecked: true,
    ...over,
  });
  const read = (
    topic: "none" | "answered" | "faq" | "medical" | "price" | "other",
    answers: number[] = [],
  ) => ({
    topic,
    answers,
    question: "Made-up question?",
  });

  it("answers only from checked answers, and leaves the rest to a person", () => {
    assert.deepEqual(chooseContent(read("none"), []), {
      kind: "message",
      answers: [],
      question: null,
    });
    const answered = chooseContent(read("faq", [1]), [faq()]);
    assert.ok(answered.kind === "message" && answered.answers[0].id === "f1");
    assert.equal(chooseContent(read("faq", [1]), [faq({ isChecked: false })]).kind, "task");
    // Numbers that are not in the list, or too many.
    assert.equal(chooseContent(read("faq", [9, 0, -1]), [faq()]).kind, "task");
    assert.equal(chooseContent(read("faq"), [faq()]).kind, "task");
    for (const topic of ["medical", "price", "other"] as const) {
      assert.equal(chooseContent(read(topic, [1]), [faq()]).kind, "task");
    }
  });

  it("knows medical and price questions by their words", () => {
    for (const q of ["كم السعر؟", "بكم العملية", "Can I get a discount?", "how much is it"]) {
      assert.equal(sensitiveTopic(q), "price", q);
    }
    for (const q of ["عندي ألم في الركبة", "Is the surgery risky?", "Which medicine?"]) {
      assert.equal(sensitiveTopic(q), "medical", q);
    }
    for (const q of ["هل عندكم مترجم؟", "Where will we stay?", "شكرًا لكم"]) {
      assert.equal(sensitiveTopic(q), null, q);
    }
  });

  it("writes a short signed message in both languages, without a price or a promise", () => {
    for (const day of DAYS) {
      for (const isOpened of [true, false, null]) {
        const message = followUpText({
          name: { ar: "مريض تجريبي", en: "Test Patient" },
          day,
          days: DAYS,
          isOpened,
          answers: [faq()],
        });
        assert.match(message.ar, /^السلام عليكم مريض تجريبي،/);
        assert.match(message.ar, /نرتب لكم الاستقبال/);
        assert.match(message.ar, /فريق رعاية$/);
        assert.match(message.en, /Yes, we arrange it/);
        assert.ok(message.ar.length < 500);
        assert.equal(textProblem(`${message.ar}\n${message.en}`), null);
      }
    }
    const text = (isOpened: boolean) =>
      followUpText({ name: { ar: "", en: "" }, day: 1, days: DAYS, isOpened, answers: [] });
    assert.notEqual(text(true).ar, text(false).ar);
    assert.match(text(true).en, /^Hello, how/);
  });

  it("refuses a text with a price, a promise or medical information", () => {
    assert.match(textProblem("It costs 500 OMR") ?? "", /price/);
    assert.match(textProblem("السعر ٥٠٠ ريال") ?? "", /price/);
    assert.match(textProblem("We guarantee it") ?? "", /promises/);
    assert.match(textProblem("نضمن لكم الشفاء") ?? "", /promises/);
    assert.match(textProblem("Take the medicine twice") ?? "", /medical/);
    assert.equal(textProblem("For the patient and up to 3 companions."), null);
  });
});

describe("agents on the timeline", () => {
  it("says which agent did what, and who approved it", () => {
    const base = { agent: "follow_up", day: 3, text: "Hello" };
    assert.deepEqual(agentEventText({ ...base, event: "drafted" }, null), {
      title: "Follow-up agent drafted a day 3 message",
      detail: "Hello",
      by: "Follow-up agent",
      byAi: true,
    });
    const sent = agentEventText({ ...base, event: "sent", edited: true }, "Test Staff");
    assert.equal(sent.title, "Follow-up agent: day 3 message approved and sent");
    assert.equal(sent.by, "Test Staff");
    assert.match(sent.detail ?? "", /changed before sending/);
    const byAgent = { agent: "hospital_chaser", event: "reminded", hospital: "Example Hospital" };
    assert.match(
      agentEventText(byAgent, null).title,
      /^Hospital chaser sent a reminder to Example/,
    );
    const byStaff = { event: "reminded", hospital: "Example Hospital" };
    assert.equal(agentEventText(byStaff, "Test Staff").title, "Reminder sent to Example Hospital");
  });
});
