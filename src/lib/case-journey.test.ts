import assert from "node:assert/strict";
import { DISCHARGE_ITEMS } from "./discharge";
import { describe, it } from "node:test";
import {
  CASE_DOCUMENT_TYPES,
  TRAVEL_ITEMS,
  documentLabel,
  journeyStep,
  listedStage,
  readPatientId,
  replyWindowEnd,
} from "./case-journey";
import { STAGE_CHOICES } from "./lead-stages";

// Made-up data only.
describe("journey steps", () => {
  it("says what to do at every stage, and offers only known documents", () => {
    for (const { value } of STAGE_CHOICES) {
      const step = journeyStep(value);
      assert.ok(step.todo, value);
      assert.ok(step.uploads.every((type) => CASE_DOCUMENT_TYPES.includes(type)));
    }
    assert.equal(listedStage("icu"), "surgery");
    assert.equal(listedStage("hospital_shortlist"), "medical_review");
    assert.equal(listedStage(null), "lead_captured");
  });

  it("offers every document that is proof at some step or on the checklist", () => {
    const offered = new Set([
      ...STAGE_CHOICES.flatMap(({ value }) => journeyStep(value).uploads),
      ...TRAVEL_ITEMS.flatMap(({ upload }) => (upload ? [upload] : [])),
      ...Object.values(DISCHARGE_ITEMS).flatMap(({ upload }) => (upload ? [upload] : [])),
    ]);
    assert.deepEqual([...offered].sort(), [...CASE_DOCUMENT_TYPES].sort());
    assert.equal(documentLabel("passport"), "Passport copy");
    assert.equal(documentLabel("voice_note"), "Voice note");
  });
});

describe("WhatsApp reply window", () => {
  const now = new Date("2026-03-10T12:00:00Z");
  const message = (kind: string, direction: string, occurredAt: string) => ({
    kind,
    direction,
    occurredAt,
  });

  it("is open for 24 hours after the patient's last message", () => {
    assert.equal(
      replyWindowEnd(
        [
          message("whatsapp", "incoming", "2026-03-08T00:00:00Z"),
          message("voice", "incoming", "2026-03-09T12:30:00Z"),
        ],
        now,
      ),
      "2026-03-10T12:30:00.000Z",
    );
    assert.equal(
      replyWindowEnd([message("whatsapp", "incoming", "2026-03-09T12:00:00Z")], now),
      null,
    );
  });

  it("is not opened by our own messages or by emails", () => {
    assert.equal(replyWindowEnd([], now), null);
    assert.equal(
      replyWindowEnd(
        [
          message("whatsapp", "outgoing", "2026-03-10T11:00:00Z"),
          message("email", "incoming", "2026-03-10T11:00:00Z"),
        ],
        now,
      ),
      null,
    );
  });
});

describe("hospital numbers the AI read", () => {
  it("keeps numbers in any format, without the label", () => {
    assert.equal(readPatientId("UHID: 300123456"), "300123456");
    assert.equal(readPatientId("MRN-AB/2026/0012"), "AB/2026/0012");
    assert.equal(readPatientId(" 3001-22 "), "3001-22");
  });

  it("refuses our own numbers, words and sentences", () => {
    for (const value of [null, "", "RC-AB12CD34", "Q-RC-2026-0001", "not given", "12"]) {
      assert.equal(readPatientId(value), null, String(value));
    }
    assert.equal(readPatientId("the patient's number is 300123456 as in the letter"), null);
  });
});
