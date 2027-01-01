import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CallSettings } from "./calls";
import {
  CALL_WISH_BUTTON,
  FIRST_REPLY_TEXTS,
  SUGGESTED_TEXTS,
  composeReply,
  durationText,
  firstReplies,
  firstReplyProblem,
  officeState,
  readFirstReply,
  wantsCall,
  weekAverages,
} from "./first-reply";
import { WHATSAPP_REPLIES } from "./whatsapp-replies";

// Monday to Friday, 10:00 to 18:00 India time.
const day = { from: "10:00", to: "18:00" };
const calls: CallSettings = { hours: [day, day, day, day, day, null, null], minutes: 15 };
const settings = { isOn: true, texts: SUGGESTED_TEXTS };
const OPEN = new Date("2026-12-28T06:00:00Z"); // Monday 11:30 in India
const NIGHT = new Date("2026-12-28T16:00:00Z"); // Monday 21:30
const base = {
  kind: "welcome" as const,
  language: "ar" as const,
  settings,
  calls,
  isFirst: true,
  phone: "+96890000000",
  now: OPEN,
};

describe("the first reply", () => {
  it("has suggested texts that may be approved, without prices or promises", () => {
    for (const name of FIRST_REPLY_TEXTS) {
      for (const language of ["ar", "en"] as const) {
        assert.equal(firstReplyProblem(name, SUGGESTED_TEXTS[name][language]), null, name);
      }
    }
    assert.match(firstReplyProblem("welcome", "It costs 5000 USD") ?? "", /cannot be sent/);
    assert.match(firstReplyProblem("call_closed", "We are away") ?? "", /Keep \{time\}/);
  });

  it("knows the call hours in India time, over the weekend too", () => {
    assert.deepEqual(officeState(calls, OPEN), { isOpen: true });
    assert.deepEqual(officeState(calls, NIGHT), {
      isOpen: false,
      opensAt: "2026-12-29T04:30:00.000Z",
    });
    assert.deepEqual(officeState(calls, new Date("2027-01-01T13:00:00Z")), {
      isOpen: false,
      opensAt: "2027-01-04T04:30:00.000Z",
    });
  });

  it("offers a call, and at night says when we are back in the patient's time", () => {
    const open = composeReply(base);
    assert.ok(open.text.endsWith(SUGGESTED_TEXTS.call_open.ar));
    assert.equal(open.buttons[0].id, CALL_WISH_BUTTON);
    const night = composeReply({ ...base, language: "en", now: NIGHT });
    assert.match(night.text, /Tue.*Oman/s);
    assert.doesNotMatch(night.text, /\{time\}/);
  });

  it("offers no call without call hours, and keeps the old texts until approval", () => {
    assert.deepEqual(composeReply({ ...base, calls: null }), {
      text: SUGGESTED_TEXTS.welcome.ar,
      buttons: [],
    });
    assert.equal(composeReply({ ...base, settings: null }).text, WHATSAPP_REPLIES.welcome.ar);
    assert.equal(readFirstReply({ isOn: true }), null);
    assert.equal(readFirstReply({ isOn: true, texts: { welcome: { ar: "x" } } }), null);
    assert.deepEqual(readFirstReply(settings), settings);
  });

  it("never asks for consent, also when a text for it was approved before", () => {
    const old = { ...settings, consent: { ar: "هل توافقون؟", en: "Do you agree?" } };
    assert.deepEqual(readFirstReply(old), settings);
    for (const language of ["ar", "en"] as const) {
      for (const kind of ["welcome", "report_received"] as const) {
        const reply = composeReply({ ...base, kind, language, settings: readFirstReply(old) });
        assert.doesNotMatch(reply.text, /توافق|موافق|agree|consent/i);
        assert.deepEqual(
          reply.buttons.map((b) => b.id),
          [CALL_WISH_BUTTON],
        );
        assert.ok(reply.text.length <= 1024);
      }
    }
  });

  it("sees a wish for a call only when it is the whole message", () => {
    assert.ok(wantsCall(null, CALL_WISH_BUTTON));
    for (const text of ["مكالمة", "أريد مكالمة", "Call", "call me!"])
      assert.ok(wantsCall(text, null));
    for (const text of ["call the hospital for me", "وصلتكم مكالمة أمس؟", null]) {
      assert.ok(!wantsCall(text, null));
    }
  });
});

describe("how fast leads get a reply", () => {
  const lead = (caseId: string) => ({ caseId, leadId: caseId, name: "Test" });
  const m = (caseId: string, at: string, isFromPatient: boolean, isAutomatic = false) => ({
    caseId,
    at: `2026-12-28T${at}Z`,
    isFromPatient,
    isAutomatic,
  });
  const leads = firstReplies(["a", "b", "c"].map(lead), [
    m("a", "08:00:05", false, true),
    m("a", "08:00:00", true),
    m("a", "08:30:00", false),
    m("b", "09:00:00", true),
    m("c", "07:00:00", false),
    m("c", "07:05:00", true),
  ]);

  it("tells the automatic reply from a person's, and leaves out leads we wrote to", () => {
    assert.deepEqual(
      leads.map((l) => [l.caseId, l.firstMs, l.personMs]),
      [
        ["b", null, null],
        ["a", 5000, 1_800_000],
      ],
    );
    const { thisWeek, lastWeek } = weekAverages(leads, OPEN);
    assert.deepEqual(thisWeek, { leads: 2, waiting: 1, firstMs: 5000, personMs: 1_800_000 });
    assert.equal(lastWeek.leads, 0);
  });

  it("writes times shortly", () => {
    assert.deepEqual([4000, 720_000, 11_100_000, 180_000_000].map(durationText), [
      "4 sec",
      "12 min",
      "3 h 5 min",
      "2 days",
    ]);
  });
});
