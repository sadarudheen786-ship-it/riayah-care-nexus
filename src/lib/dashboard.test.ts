import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyCase, countPipeline, followUpBucket, initialsFor, roleLabel } from "./dashboard";

describe("dashboard case classification", () => {
  it("treats pre-decision stages as leads", () => {
    assert.equal(classifyCase("new", "lead_captured"), "lead");
    assert.equal(classifyCase("quotation_sent", "quotation_sent"), "lead");
    assert.equal(classifyCase("awaiting_decision", "patient_decision"), "lead");
  });

  it("treats confirmed-and-later stages as active cases", () => {
    assert.equal(classifyCase("confirmed", "confirmed"), "active_case");
    assert.equal(classifyCase("in_treatment", "surgery"), "active_case");
  });

  it("treats lost, cancelled, completed and closed as closed", () => {
    assert.equal(classifyCase("lost", "lead_captured"), "closed");
    assert.equal(classifyCase("cancelled", "surgery"), "closed");
    assert.equal(classifyCase("completed", "follow_up"), "closed");
    assert.equal(classifyCase("post_treatment", "closed"), "closed");
  });

  it("counts open cases per pipeline group and skips closed ones", () => {
    const result = countPipeline([
      { status: "new", workflowStage: "lead_captured" },
      { status: "new", workflowStage: "reports_received" },
      { status: "lost", workflowStage: "lead_captured" },
      { status: "in_treatment", workflowStage: "surgery" },
    ]);
    const byKey = Object.fromEntries(result.map((r) => [r.key, r.count]));
    assert.equal(byKey.new, 2);
    assert.equal(byKey.treatment, 1);
    assert.equal(byKey.proposal, 0);
    assert.equal(result.length, 8);
  });
});

describe("follow-up due buckets", () => {
  const now = new Date("2026-12-18T10:00:00Z");
  const dayEnd = new Date("2026-12-18T23:59:59Z");

  it("splits by overdue, due today and upcoming", () => {
    assert.equal(followUpBucket("2026-12-18T09:00:00Z", now, dayEnd), "overdue");
    assert.equal(followUpBucket("2026-12-17T12:00:00Z", now, dayEnd), "overdue");
    assert.equal(followUpBucket("2026-12-18T15:00:00Z", now, dayEnd), "today");
    assert.equal(followUpBucket("2026-12-19T08:00:00Z", now, dayEnd), "upcoming");
  });
});

describe("profile display helpers", () => {
  it("builds initials", () => {
    assert.equal(initialsFor("Sara Al Ali"), "SA");
    assert.equal(initialsFor("anjali"), "A");
    assert.equal(initialsFor(""), "?");
    assert.equal(initialsFor(null), "?");
  });

  it("formats role labels", () => {
    assert.equal(roleLabel("medical_reviewer"), "Medical reviewer");
    assert.equal(roleLabel("admin"), "Admin");
  });
});
