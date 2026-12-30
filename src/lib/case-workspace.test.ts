import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  JOURNEY_CHAPTERS,
  LIFECYCLE_STEPS,
  auditEventText,
  cleanStoredReply,
  conversationKind,
  fieldsUpdatedTitle,
  latestHospitalReply,
  journeyPercent,
  lifecycleIndex,
  matchHospitalReplies,
  nextStageChoice,
  parseVoiceNote,
  patientWaitingHours,
  waitingHint,
  whatsappChatUrl,
} from "./case-workspace";

// Made-up fixtures only. No real patient data.
describe("case workspace helpers", () => {
  it("places stages on the lifecycle, including stages not in the list", () => {
    assert.equal(LIFECYCLE_STEPS[lifecycleIndex("lead_captured")].value, "lead_captured");
    assert.equal(LIFECYCLE_STEPS[lifecycleIndex("hospital_shortlist")].value, "medical_review");
    assert.equal(LIFECYCLE_STEPS[lifecycleIndex("icu")].value, "surgery");
    assert.equal(lifecycleIndex("unknown_stage"), 0);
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
      "Reply from Example Hospital (desk@example.org):\n\nWe can see the patient next week.\n\nOn Mon, 5 Jan 2026 at 10:00, Riayahcare <care@example.com>\nwrote:\n> Dear team\n> Please review\n\nAttachments (in your RiayahCare inbox): plan.pdf";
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

describe("what staff see next", () => {
  it("knows the next stage staff can pick", () => {
    assert.equal(nextStageChoice("lead_captured"), "reports_requested");
    assert.equal(nextStageChoice("hospital_shortlist"), "hospital_opinion_received");
    assert.equal(nextStageChoice("icu"), "discharge");
    assert.equal(nextStageChoice("closed"), null);
  });

  it("says how long a patient has waited", () => {
    assert.equal(waitingHint(0), "Patient waiting for a reply (under 1h).");
    assert.equal(waitingHint(120), "Patient waiting for a reply (5d).");
  });

  it("times how long the patient has waited on WhatsApp", () => {
    const now = new Date("2026-03-10T12:00:00Z");
    const msg = (kind: string, direction: string, occurredAt: string) => ({
      kind,
      direction,
      occurredAt,
    });
    assert.equal(
      patientWaitingHours(
        [
          msg("whatsapp", "incoming", "2026-03-09T00:00:00Z"),
          msg("whatsapp", "outgoing", "2026-03-09T01:00:00Z"),
          msg("voice", "incoming", "2026-03-10T00:00:00Z"),
          msg("whatsapp", "incoming", "2026-03-10T06:00:00Z"),
          // Hospital emails are not patient messages.
          msg("email", "outgoing", "2026-03-10T07:00:00Z"),
        ],
        now,
      ),
      12,
    );
    assert.equal(
      patientWaitingHours(
        [
          msg("whatsapp", "incoming", "2026-03-09T00:00:00Z"),
          msg("whatsapp", "outgoing", "2026-03-09T01:00:00Z"),
        ],
        now,
      ),
      null,
    );
  });

  it("builds a WhatsApp link only from a usable number", () => {
    assert.equal(whatsappChatUrl("+971 50 000 0000"), "https://wa.me/971500000000");
    assert.equal(whatsappChatUrl("00971500000000"), "https://wa.me/971500000000");
    assert.equal(whatsappChatUrl("123"), null);
    assert.equal(whatsappChatUrl(null), null);
  });

  it("finds the newest hospital reply", () => {
    const latest = latestHospitalReply(
      [
        { id: "r1", hospitalName: "Example Hospital" },
        { id: "r2", hospitalName: "Sample Clinic" },
      ],
      {
        r1: [{ id: "a", occurredAt: "2026-03-08T00:00:00Z", text: "Older plan" }],
        r2: [{ id: "b", occurredAt: "2026-03-09T00:00:00Z", text: "Newer plan" }],
      },
    );
    assert.equal(latest?.hospitalName, "Sample Clinic");
    assert.equal(latest?.text, "Newer plan");
    assert.equal(latestHospitalReply([], {}), null);
  });
});

describe("proof on the timeline", () => {
  const event = (action: string, human_change: unknown) =>
    auditEventText({ action, human_change }, "Sample Admin");

  it("names who moved a lead without proof, and why", () => {
    const text = event("stage_change", {
      from: "confirmed",
      to: "visa_processing",
      without_proof: true,
      reason: "Letter seen on the hospital's portal",
      missing: ["the visa invitation letter uploaded"],
    });
    assert.equal(
      text.title,
      "Moved without proof by Sample Admin: Letter seen on the hospital's portal",
    );
    assert.match(text.detail ?? "", /Visa in process.*Missing: the visa invitation letter/);
  });

  it("tells automatic moves, moves back and proof apart", () => {
    const auto = event("stage_change", { from: "arrival", to: "op_consultation", automatic: true });
    assert.match(auto.detail ?? "", /Automatic/);
    const back = event("stage_change", {
      from: "confirmed",
      to: "patient_decision",
      moved_back: true,
      reason: "Pressed too early",
    });
    assert.equal(back.title, "Moved back to Patient deciding");
    assert.match(back.detail ?? "", /Pressed too early/);
    assert.equal(
      event("document_uploaded", { document_type: "passport", title: "scan.pdf" }).title,
      "Passport copy uploaded",
    );
    assert.equal(
      event("document_deleted", { document_type: "final_bill" }).title,
      "Final bill deleted",
    );
    assert.equal(
      event("travel_item", { item: "pickup_arranged", done: true }).title,
      "Airport pickup arranged: done",
    );
    const id = event("hospital_id_saved", {
      hospital: "Example Hospital",
      uhid: "300123",
      ip_number: "IP-7",
    });
    assert.equal(id.title, "Example Hospital UHID: 300123");
    assert.equal(id.detail, "IP: IP-7");
  });
});

describe("journey progress", () => {
  it("goes from 0 for a new lead to 100 when the journey is completed", () => {
    assert.equal(journeyPercent("lead_captured"), 0);
    assert.equal(journeyPercent("hospital_opinion_received"), 25);
    assert.equal(journeyPercent("closed"), 100);
    const all = LIFECYCLE_STEPS.map((s) => journeyPercent(s.value));
    assert.deepEqual(
      all,
      [...all].sort((a, b) => a - b),
    );
  });

  it("puts every step in exactly one chapter", () => {
    const steps = JOURNEY_CHAPTERS.flatMap((c) =>
      Array.from({ length: c.last - c.first + 1 }, (_, i) => c.first + i),
    );
    assert.deepEqual(
      steps,
      LIFECYCLE_STEPS.map((_, i) => i),
    );
  });
});
