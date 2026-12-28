import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { placeOfPhone } from "./calls";
import {
  doctorSlots,
  emailStillFits,
  findMeetingUrl,
  fromIndiaClock,
  patientCallText,
  patientTextFits,
  readHospitalTime,
  requestEmailText,
  safeMeetingUrl,
  toIndiaClock,
} from "./doctor-calls";

const NOW = new Date("2026-12-28T06:00:00Z"); // Monday
const slots = ["2026-12-29T11:00", "2026-12-30T16:00", "2026-12-31T12:30"].map(
  (clock) => fromIndiaClock(clock) as string,
);
const read = (reply: string) => {
  const at = readHospitalTime(reply, slots, NOW);
  return at && toIndiaClock(at);
};

describe("the request to the hospital", () => {
  it("offers three days without a Sunday, by day for the patient", () => {
    const friday = new Date("2027-01-01T06:00:00Z");
    assert.deepEqual(
      doctorSlots(friday, "Asia/Muscat").map((at) => toIndiaClock(at).slice(0, 10)),
      ["2027-01-02", "2027-01-04", "2027-01-05"],
    );
    for (const at of doctorSlots(NOW, "Europe/London"))
      assert.ok(Date.parse(at) % 86_400_000 >= 8 * 3_600_000);
  });

  it("names the times, and notices when one was changed by hand", () => {
    const email = requestEmailText({
      hospitalName: "Sample Hospital",
      leadId: "RC-1",
      patientName: null,
      doctorName: null,
      slots,
      senderName: "Team",
    });
    assert.ok(emailStillFits(email, slots));
    assert.ok(!emailStillFits(email.replace("1) ", "1) not "), slots));
    assert.equal(fromIndiaClock("tomorrow"), null);
  });
});

describe("the hospital's answer", () => {
  it("reads one clear time", () => {
    const cases: [string, string][] = [
      ["Dr. is available on 30 December at 4:00 pm IST.", "2026-12-30T16:00"],
      ["Confirmed: 02/01/2027, 10.30 am", "2027-01-02T10:30"],
      ["Tomorrow 4:30 to 4:40 pm works", "2026-12-29T16:30"],
      ["Option 2 suits the doctor", "2026-12-30T16:00"],
      ["The second slot is fine, thank you", "2026-12-30T16:00"],
      ["Thursday is fine", "2026-12-31T12:30"],
      ["11 am please", "2026-12-29T11:00"],
    ];
    for (const [reply, at] of cases) assert.equal(read(reply), at, reply);
  });

  it("leaves everything else to a person", () => {
    for (const reply of [
      "We will check with the doctor and get back to you.",
      "Option 1 or 2",
      "Slots 1, 3 are both fine",
      "The first or second slot",
      "30 December or 31 December at 4 pm",
      "30 December at 4 pm Dubai time",
      "Option 2 is not possible",
      "Option 1, on 31 December",
      "1 December 2026 at 4 pm",
    ]) {
      assert.equal(read(reply), null, reply);
    }
  });

  it("finds a meeting link, and no other link", () => {
    assert.equal(
      findMeetingUrl("See https://hospital.example.com or https://us02web.zoom.us/j/123?pwd=a."),
      "https://us02web.zoom.us/j/123?pwd=a",
    );
    assert.equal(findMeetingUrl("https://zoom.us.evil.example/j/1"), null);
    assert.equal(findMeetingUrl("http://zoom.us/j/1"), null);
    assert.equal(safeMeetingUrl("javascript:alert(1)"), null);
  });
});

describe("the message to the patient", () => {
  it("has the patient's own time and the link, and keeps both when edited", () => {
    const place = placeOfPhone("+96890000000");
    const url = "https://meet.google.com/abc-defg-hij";
    const words = {
      at: slots[1],
      place,
      url,
      doctor: { ar: null, en: null },
      hospital: { ar: "مستشفى تجريبي", en: "Sample Hospital" },
    };
    const { ar, en } = patientCallText(words);
    assert.match(en, /2:30.*Oman/);
    assert.ok(ar.includes(url));
    assert.ok(patientTextFits(`${ar}\nشكرا`, words.at, place, url));
    assert.ok(!patientTextFits(ar.replace(url, "https://example.com"), words.at, place, url));
  });
});
