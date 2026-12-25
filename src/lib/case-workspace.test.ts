import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LIFECYCLE_STEPS,
  auditEventText,
  cleanStoredReply,
  conversationKind,
  fieldsUpdatedTitle,
  lifecycleIndex,
  matchHospitalReplies,
  nextBestAction,
  parseVoiceNote,
} from "./case-workspace";

// Made-up fixtures only. No real patient data.
const base = {
  workflowStage: "lead_captured",
  status: "new",
  hasReports: false,
  hasCoordinator: true,
  hospitalWaiting: false,
  hospitalReplied: false,
};

describe("case workspace helpers", () => {
  it("places stages on the lifecycle, including stages not in the list", () => {
    assert.equal(LIFECYCLE_STEPS[lifecycleIndex("lead_captured")].value, "lead_captured");
    assert.equal(LIFECYCLE_STEPS[lifecycleIndex("hospital_shortlist")].value, "medical_review");
    assert.equal(LIFECYCLE_STEPS[lifecycleIndex("icu")].value, "surgery");
    assert.equal(lifecycleIndex("unknown_stage"), 0);
  });

  it("suggests the next action from the stage and what has happened", () => {
    assert.match(nextBestAction(base).title, /ask for medical reports/);
    assert.match(
      nextBestAction({ ...base, hasReports: true }).title,
      /send the case to a hospital/i,
    );
    const waiting = nextBestAction({
      ...base,
      workflowStage: "medical_review",
      hospitalWaiting: true,
    });
    assert.match(waiting.title, /Waiting/);
    const replied = nextBestAction({
      ...base,
      workflowStage: "medical_review",
      hospitalWaiting: true,
      hospitalReplied: true,
    });
    assert.match(replied.title, /replied/);
    assert.match(nextBestAction({ ...base, status: "lost" }).title, /lost/);
    assert.deepEqual(nextBestAction({ ...base, hasCoordinator: false }).also.length, 1);
  });

  it("recognises voice notes and splits translation and summary", () => {
    const body =
      "Voice note transcript: مرحبا\n\nEnglish: Hello, I have knee pain.\n\nSummary: Knee pain for two months.";
    assert.equal(conversationKind("whatsapp", body), "voice");
    assert.equal(conversationKind("email", "Reply from X"), "email");
    const parsed = parseVoiceNote(body);
    assert.equal(parsed.transcript, "مرحبا");
    assert.equal(parsed.english, "Hello, I have knee pain.");
    assert.equal(parsed.summary, "Knee pain for two months.");
    assert.equal(parsed.unclear, null);
    assert.deepEqual(parseVoiceNote("Voice note transcript: hello there"), {
      transcript: "hello there",
      english: null,
      summary: null,
      unclear: null,
    });
  });

  it("puts each reply under the latest request sent to that address before it", () => {
    const requests = [
      {
        id: "r1",
        hospitalName: "Example Hospital",
        toEmail: "desk@example.org",
        sentAt: "2026-01-01T10:00:00Z",
      },
      {
        id: "r2",
        hospitalName: "Example Hospital",
        toEmail: "desk@example.org",
        sentAt: "2026-01-05T10:00:00Z",
      },
      {
        id: "r3",
        hospitalName: "Sample Clinic",
        toEmail: "intl@sample.test",
        sentAt: "2026-01-02T10:00:00Z",
      },
    ];
    const replies = [
      {
        id: "e1",
        fromAddress: "Desk@Example.org",
        body: "Reply from Example Hospital (desk@example.org):\n\nPlan attached.",
        occurredAt: "2026-01-03T09:00:00Z",
      },
      {
        // Matched on arrival: goes to r3 even though the address differs.
        id: "e2",
        fromAddress: "other@sample.test",
        body: "Reply from Sample Clinic (other@sample.test):\n\nWe can treat.",
        occurredAt: "2026-01-04T09:00:00Z",
        requestId: "r3",
      },
      {
        // Old reply without an id, from an address no request went to: not placed.
        id: "e4",
        fromAddress: "someone@sample.test",
        body: "Reply from Sample Clinic (someone@sample.test):\n\nHello",
        occurredAt: "2026-01-04T10:00:00Z",
      },
      {
        id: "e3",
        fromAddress: "nobody@else.test",
        body: "Reply received:\n\nHi",
        occurredAt: "2026-01-06T09:00:00Z",
      },
    ];
    const matched = matchHospitalReplies(requests, replies);
    assert.deepEqual(matched.r1, [
      { id: "e1", occurredAt: "2026-01-03T09:00:00Z", text: "Plan attached." },
    ]);
    assert.equal(matched.r2, undefined);
    assert.deepEqual(
      matched.r3.map((r) => r.text),
      ["We can treat."],
    );
    assert.equal(Object.values(matched).flat().length, 2);
  });

  it("cleans stored replies saved before the quoted-text fix", () => {
    const old =
      "Reply from Example Hospital (desk@example.org):\n\nWe can see the patient next week.\n\nOn Mon, 5 Jan 2026 at 10:00, RiayahCare <care@example.com>\nwrote:\n> Dear team\n> Please review\n\nAttachments (in your RiayahCare inbox): plan.pdf";
    assert.equal(
      cleanStoredReply(old),
      "We can see the patient next week.\n\nAttachments (in your RiayahCare inbox): plan.pdf",
    );
    assert.equal(
      cleanStoredReply(old, true).split("\n")[0],
      "Reply from Example Hospital (desk@example.org):",
    );
    assert.equal(
      cleanStoredReply("Reply received:\n\n> only quoted"),
      "(No text in the email; see attachments.)",
    );
  });

  it("says what changed on intake updates and keeps one Lead created", () => {
    const updated = auditEventText({
      action: "lead_updated",
      human_change: null,
      output: { extracted_fields: [{ field: "condition" }, { field: "symptoms" }] },
    });
    assert.equal(updated.title, "Condition and symptoms updated");
    assert.equal(
      auditEventText({
        action: "lead_updated",
        human_change: null,
        output: { extracted_fields: [], coordinator_assigned: "staff-1" },
      }).title,
      "Coordinator assigned",
    );
    assert.equal(
      auditEventText({
        action: "lead_updated",
        human_change: null,
        input_source: "voice_transcript",
        output: { extracted_fields: [] },
      }).title,
      "Voice note received",
    );
    const created = auditEventText({
      action: "lead_created",
      human_change: null,
      output: { extracted_fields: [{ field: "patient_name" }], coordinator_assigned: "staff-1" },
    });
    assert.equal(created.title, "Lead created");
    assert.equal(created.detail, "Name captured · Coordinator assigned");
    assert.equal(
      fieldsUpdatedTitle(["patient_name", "age", "city", "country", "gender"]),
      "Name, age, city and 2 more updated",
    );
  });

  it("reads audit rows for the timeline", () => {
    assert.equal(
      auditEventText({
        action: "stage_change",
        human_change: { from: "lead_captured", to: "reports_requested" },
      }).title,
      "Moved to Reports requested",
    );
    assert.equal(
      auditEventText({ action: "coordinator_assigned", human_change: { to_name: "Sample Staff" } })
        .title,
      "Assigned to Sample Staff",
    );
    const ai = auditEventText({
      action: "whatsapp_report_read",
      human_change: null,
      input_source: "voice_transcript",
    });
    assert.equal(ai.title, "AI read a voice note");
    assert.equal(ai.byAi, true);
  });
});
