import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  complicationEventText,
  duration,
  embassiesFor,
  familyText,
  isReminderDue,
  nextUpdateAt,
  readEmbassies,
  type Embassy,
} from "./complication";

/* Made-up data only. */
const START = "2027-01-05T00:00:00.000Z";
const at = (hour: number) => new Date(Date.parse(START) + hour * 3_600_000);

describe("news from the hospital every 6 hours", () => {
  it("counts from the start, then from the last news", () => {
    assert.equal(nextUpdateAt(START, []), at(6).toISOString());
    assert.equal(
      nextUpdateAt(START, [at(4).toISOString(), at(2).toISOString()]),
      at(10).toISOString(),
    );
  });

  it("reminds when it is late, and not again for 6 hours", () => {
    const p = { startedAt: START, updates: [], remindedAt: null };
    assert.equal(isReminderDue(p, at(5.9)), false);
    assert.equal(isReminderDue(p, at(6)), true);
    const reminded = { ...p, remindedAt: at(6).toISOString() };
    assert.equal(isReminderDue(reminded, at(11)), false);
    assert.equal(isReminderDue(reminded, at(12)), true);
    const answered = { ...reminded, updates: [at(7).toISOString()] };
    assert.equal(isReminderDue(answered, at(12)), false);
    assert.equal(isReminderDue(answered, at(13)), true);
  });

  it("writes a time in words", () => {
    assert.equal(duration(125), "2 h 5 min");
    assert.equal(duration(360), "6 h");
    assert.equal(duration(0), "0 min");
  });
});

describe("the message to the family", () => {
  it("says no diagnosis and promises nothing", () => {
    for (const name of ["Test", null]) {
      const { ar, en } = familyText(name);
      assert.doesNotMatch(`${ar}${en}`, /null|undefined/);
      assert.doesNotMatch(en, /will be (fine|well)|recover|stable|do not worry/i);
      assert.match(en, /treating doctor/);
    }
  });
});

describe("the embassy of the patient's country", () => {
  const embassy = (country: string): Embassy => ({
    country,
    name: `Embassy of ${country}`,
    phone: "000",
    email: "",
    note: "",
  });
  const list = ["Oman", "UAE", "Atlantis"].map(embassy);
  const find = (nationality: string | null, residence: string | null, phone: string | null) =>
    embassiesFor(list, { nationality, residence, phone }).contacts.map((e) => e.country);

  it("finds it by nationality, also when written another way", () => {
    assert.deepEqual(find("Omani", null, null), ["Oman"]);
    assert.deepEqual(find("United Arab Emirates", null, null), ["UAE"]);
    assert.deepEqual(find("atlantis", null, null), ["Atlantis"]);
  });

  it("finds none for a country without a contact", () => {
    assert.deepEqual(find("Germany", null, null), []);
    assert.deepEqual(find(null, null, null), []);
  });

  it("reads only a proper list", () => {
    assert.equal(readEmbassies({ list }).length, 3);
    assert.deepEqual(readEmbassies({ list: [{ country: "" }] }), []);
    assert.deepEqual(readEmbassies(null), []);
  });
});

describe("the timeline", () => {
  it("says what happened", () => {
    const title = (change: Record<string, unknown>) => complicationEventText(change).title;
    assert.match(title({ event: "started", from: "alert" }), /started from an alert/);
    assert.match(title({ event: "step", step: "owner_called", state: "done" }), /owner called$/);
    assert.match(title({ event: "step", step: "owner_called", state: "open" }), /taken back/);
    assert.match(
      title({ event: "step", step: "embassy_contacted", state: "not_needed" }),
      /not needed/,
    );
    assert.equal(complicationEventText({ event: "closed", detail: "x" }).detail, "x");
  });
});
