import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  callEventText,
  confirmationText,
  isCallText,
  isFree,
  offerButtons,
  offerStillFits,
  offerText,
  pickSlots,
  placeOfPhone,
  readButton,
  readCallSettings,
  readChoice,
  reminderText,
  slotLabel,
  type CallHours,
} from "./calls";
import { decrypt, encrypt, eventId, isState, makeState } from "./google-calendar.server";

const every = (from: string, to: string): CallHours => Array(7).fill({ from, to });
// Monday 28 December 2026, 10:00 in India.
const now = new Date("2026-12-28T04:30:00Z");
const settings = { hours: every("10:00", "18:00"), minutes: 15 };
const pick = (extra: object = {}) =>
  pickSlots({ settings, busy: [], zone: "Asia/Muscat", now, ...extra });

describe("call times", () => {
  it("offers three times inside the hours, two hours ahead, and well apart", () => {
    const slots = pick();
    assert.deepEqual(slots, [
      "2026-12-28T06:30:00.000Z",
      "2026-12-28T09:30:00.000Z",
      // 18:00 is the end of the hours, so the third one is on the next day.
      "2026-12-29T04:30:00.000Z",
    ]);
  });

  it("does not offer busy times", () => {
    const busy = [{ from: "2026-12-28T06:00:00Z", to: "2026-12-28T07:10:00Z" }];
    assert.equal(pick({ busy })[0], "2026-12-28T07:15:00.000Z");
    assert.equal(isFree("2026-12-28T07:10:00Z", 15, busy), true);
    assert.equal(isFree("2026-12-28T05:46:00Z", 15, busy), false);
  });

  it("never calls a patient before 08:00 or after 21:00 local time", () => {
    // 08:00 in India is 06:30 in Oman and 05:30 in Riyadh.
    for (const zone of ["Asia/Muscat", "Asia/Riyadh"]) {
      const slots = pick({ zone, settings: { hours: every("08:00", "11:00"), minutes: 15 } });
      assert.equal(slots.length, 3);
      for (const at of slots) {
        const hour = Number(
          new Date(at).toLocaleString("en-GB", { hour: "2-digit", timeZone: zone }),
        );
        assert.ok(hour >= 8 && hour < 21, `${zone} ${at}`);
      }
    }
  });

  it("offers closer times when there is little time, and none without hours", () => {
    const hours: CallHours = [null, { from: "10:00", to: "10:45" }, null, null, null, null, null];
    assert.deepEqual(pick({ settings: { hours, minutes: 15 } }), [
      "2026-12-29T04:30:00.000Z",
      "2026-12-29T04:45:00.000Z",
      "2026-12-29T05:00:00.000Z",
    ]);
    assert.equal(readCallSettings({ hours: Array(7).fill(null), minutes: 15 }), null);
    assert.equal(readCallSettings({ hours: [{ from: "18:00", to: "10:00" }] }), null);
    assert.equal(readCallSettings(null), null);
  });

  it("knows the time zone from the phone code", () => {
    assert.equal(placeOfPhone("+968 9000 0001").zone, "Asia/Muscat");
    assert.equal(placeOfPhone("971500000001").zone, "Asia/Dubai");
    assert.equal(placeOfPhone("00966500000001").zone, "Asia/Riyadh");
    assert.equal(placeOfPhone("+96550000001").zone, "Asia/Kuwait");
    // A country with several time zones, and no number: honest India time.
    assert.equal(placeOfPhone("+12025550123").zone, "Asia/Kolkata");
    assert.equal(placeOfPhone(null).zone, "Asia/Kolkata");
  });
});

describe("call messages", () => {
  const slots = pick();
  const oman = placeOfPhone("+96890000001");

  it("shows the patient's own time in Arabic and English", () => {
    const label = slotLabel(slots[0], oman.zone);
    // 12:00 in India is 10:30 in Oman.
    assert.equal(label.en, "Monday 28 December, 10:30 am");
    assert.match(label.ar, /الاثنين.*28.*ديسمبر.*10:30 صباحًا/);
    const text = offerText(slots, oman, 15);
    assert.match(text.ar, /بتوقيت عُمان/);
    assert.match(text.ar, /1 أو 2 أو 3/);
    assert.match(text.en, /1\) Monday 28 December, 10:30 am/);
    assert.ok(text.ar.length < 1000);
    assert.match(confirmationText(slots[0], oman).ar, /تم تأكيد المكالمة/);
  });

  it("knows its own messages", () => {
    assert.equal(isCallText(offerText(slots, oman, 15).ar), true);
    assert.equal(isCallText(confirmationText(slots[0], oman).ar), true);
    assert.equal(isCallText(reminderText(slots[0], oman).ar), true);
    assert.equal(isCallText("مرحبا، كيف نساعدكم؟"), false);
  });

  it("refuses an edited message without its times", () => {
    const { ar } = offerText(slots, oman, 15);
    assert.equal(offerStillFits(`${ar}\nشكرا`, slots, oman), true);
    assert.equal(offerStillFits(ar.replace("10:30", "11:30"), slots, oman), false);
  });

  it("makes buttons that WhatsApp accepts, and reads them back", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const buttons = offerButtons(id, slots, oman);
    assert.equal(new Set(buttons.map((b) => b.title)).size, 3);
    for (const b of buttons) assert.ok(b.title.length <= 20 && b.title.length > 3);
    assert.deepEqual(readButton(buttons[1].id), { offerId: id, choice: 2 });
    assert.equal(readButton("something else"), null);
  });

  it("reads a clear choice only", () => {
    for (const [said, choice] of [
      ["1", 1],
      ["٢", 2],
      ["3️⃣", 3],
      ["رقم 2", 2],
      ["الأول", 1],
      ["الثاني لو سمحت", 2],
      ["Option 3 please", 3],
      [" 2. ", 2],
    ] as const) {
      assert.equal(readChoice(said, 3), choice, said);
    }
    for (const said of [
      "2 days?",
      "how much?",
      "الاثنين",
      "1 or 2",
      "4",
      "12",
      "",
      null,
      "no",
      "2 أطفال",
    ]) {
      assert.equal(readChoice(said, 3), null, String(said));
    }
    assert.equal(readChoice("3", 2), null);
  });

  it("writes the timeline", () => {
    const entry = callEventText({ event: "outcome", outcome: "thinking", at: slots[0] });
    assert.match(entry.title, /Still thinking/);
    assert.match(entry.detail ?? "", /12:00 pm, India time/);
  });
});

describe("the Google connection", () => {
  it("keeps the key encrypted", () => {
    const stored = encrypt("made-up-key", "secret");
    assert.ok(!stored.includes("made-up-key"));
    assert.equal(decrypt(stored, "secret"), "made-up-key");
    assert.throws(() => decrypt(stored, "another secret"));
  });

  it("accepts only the state it gave this user, for ten minutes", () => {
    const state = makeState("user-1", "secret", 1000);
    assert.equal(isState(state, "user-1", "secret", 2000), true);
    assert.equal(isState(state, "user-2", "secret", 2000), false);
    assert.equal(isState(state, "user-1", "other", 2000), false);
    assert.equal(isState(state, "user-1", "secret", 1000 + 11 * 60_000), false);
    assert.equal(isState("nonsense", "user-1", "secret", 2000), false);
  });

  it("gives an event an id that Google allows", () => {
    assert.match(eventId("00000000-0000-4000-8000-00000000000F"), /^[a-v0-9]{5,}$/);
  });
});
