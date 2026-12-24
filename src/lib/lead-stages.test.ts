import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  STAGE_CHOICES,
  STAGE_ORDER,
  isForwardMove,
  lostReasonLabel,
  stageIndex,
  stageLabel,
  statusForStage,
} from "./lead-stages";

describe("lead stages", () => {
  it("lists every choice in journey order", () => {
    const positions = STAGE_CHOICES.map((choice) => STAGE_ORDER.indexOf(choice.value));
    assert.ok(positions.every((position) => position >= 0));
    assert.deepEqual(
      positions,
      [...positions].sort((a, b) => a - b),
    );
  });

  it("knows which moves go forward", () => {
    assert.equal(isForwardMove("lead_captured", "medical_review"), true);
    assert.equal(isForwardMove("quotation_sent", "medical_review"), false);
    assert.equal(isForwardMove("medical_review", "medical_review"), false);
    assert.equal(isForwardMove(null, "reports_received"), true);
    assert.equal(stageIndex("unknown_stage"), 0);
  });

  it("maps stages to case statuses", () => {
    assert.equal(statusForStage("lead_captured"), "new");
    assert.equal(statusForStage("reports_received"), "in_review");
    assert.equal(statusForStage("medical_review"), "awaiting_hospital_opinion");
    assert.equal(statusForStage("patient_decision"), "awaiting_decision");
    assert.equal(statusForStage("travel_booking"), "travel_planning");
    assert.equal(statusForStage("surgery"), "in_treatment");
    assert.equal(statusForStage("closed"), "completed");
  });

  it("gives plain labels", () => {
    assert.equal(stageLabel("medical_review"), "Medical review (report sent to hospital)");
    assert.equal(stageLabel("hospital_opinion_received"), "Hospital plan received");
    assert.equal(stageLabel("icu"), "Icu");
    assert.equal(stageLabel(null), "New lead");
    assert.equal(lostReasonLabel("not_patient"), "Not a patient (personal or business chat)");
    assert.equal(lostReasonLabel("nonsense"), "Other");
  });
});
