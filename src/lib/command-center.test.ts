import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  indiaDayRange,
  isAfterIndiaHour,
  needsActionItems,
  pipelineCounts,
  plainBriefContent,
  renderDailyBrief,
  type CcCase,
} from "./command-center";

// Made-up leads only. No real patient data.
const now = new Date("2026-03-10T06:00:00Z"); // 11:30 in India
const lead = (over: Partial<CcCase>): CcCase => ({
  caseId: "c1",
  leadId: "RC-00000001",
  name: "Sample One",
  condition: null,
  workflowStage: "reports_requested",
  status: "awaiting_reports",
  createdAt: "2026-03-01T00:00:00Z",
  coordinatorId: "staff-1",
  ...over,
});

describe("India day ranges", () => {
  it("starts the day at midnight India time", () => {
    assert.deepEqual(indiaDayRange(now), {
      date: "2026-03-10",
      start: "2026-03-09T18:30:00.000Z",
      end: "2026-03-10T18:30:00.000Z",
    });
    assert.equal(indiaDayRange(now, 1).date, "2026-03-09");
    // 20:00 UTC is already the next day in India.
    assert.equal(indiaDayRange(new Date("2026-03-10T20:00:00Z")).date, "2026-03-11");
  });

  it("knows when it is past 08:00 in India", () => {
    assert.equal(isAfterIndiaHour(new Date("2026-03-10T02:29:00Z"), 8), false);
    assert.equal(isAfterIndiaHour(new Date("2026-03-10T02:30:00Z"), 8), true);
  });
});

describe("needs action now", () => {
  it("finds each kind of item and sorts by severity, then oldest", () => {
    const cases = [
      lead({ caseId: "waiting" }),
      lead({
        caseId: "new",
        workflowStage: "lead_captured",
        status: "new",
        createdAt: "2026-03-09T00:00:00Z",
      }),
      lead({
        caseId: "replied",
        workflowStage: "medical_review",
        status: "awaiting_hospital_opinion",
      }),
      lead({ caseId: "reports", workflowStage: "reports_received", status: "in_review" }),
      lead({
        caseId: "overdue",
        workflowStage: "medical_review",
        status: "awaiting_hospital_opinion",
      }),
      lead({ caseId: "nobody", coordinatorId: null }),
      lead({ caseId: "lost", status: "lost", coordinatorId: null }),
    ];
    const items = needsActionItems({
      now,
      cases,
      messages: [
        { caseId: "waiting", direction: "incoming", occurredAt: "2026-03-08T00:00:00Z" },
        { caseId: "waiting", direction: "outgoing", occurredAt: "2026-03-08T01:00:00Z" },
        { caseId: "waiting", direction: "incoming", occurredAt: "2026-03-09T06:00:00Z" },
        { caseId: "waiting", direction: "incoming", occurredAt: "2026-03-09T07:00:00Z" },
        { caseId: "nobody", direction: "outgoing", occurredAt: "2026-03-09T07:00:00Z" },
        { caseId: "lost", direction: "incoming", occurredAt: "2026-03-09T07:00:00Z" },
      ],
      requests: [
        {
          caseId: "replied",
          hospitalName: "Example Hospital",
          status: "replied",
          sentAt: "2026-03-05T00:00:00Z",
          repliedAt: "2026-03-09T12:00:00Z",
        },
        {
          caseId: "overdue",
          hospitalName: "Sample Clinic",
          status: "sent",
          sentAt: "2026-03-06T06:00:00Z",
          repliedAt: null,
        },
      ],
      reports: [{ caseId: "reports", createdAt: "2026-03-07T00:00:00Z" }],
    });
    assert.deepEqual(
      items.map((i) => `${i.caseId}:${i.reason}`),
      [
        "waiting:patient_waiting",
        "replied:hospital_replied",
        "reports:reports_not_sent",
        "new:new_lead_uncontacted",
        "overdue:hospital_overdue",
        "nobody:no_coordinator",
      ],
    );
    const waiting = items[0];
    assert.equal(
      waiting.sinceAt,
      "2026-03-09T06:00:00Z",
      "waiting since the first unanswered message",
    );
    assert.equal(waiting.ageHours, 24);
    assert.equal(items[4].text, "Sample Clinic has not replied in 4 days");
    assert.ok(!items.some((i) => i.caseId === "lost"));
  });

  it("does not flag a hospital request before 48 hours", () => {
    const items = needsActionItems({
      now,
      cases: [lead({ workflowStage: "medical_review", status: "awaiting_hospital_opinion" })],
      messages: [],
      requests: [
        {
          caseId: "c1",
          hospitalName: "Example Hospital",
          status: "sent",
          sentAt: "2026-03-09T00:00:00Z",
          repliedAt: null,
        },
      ],
      reports: [],
    });
    assert.deepEqual(items, []);
  });
});

describe("pipeline and brief", () => {
  it("counts leads per step and lost separately", () => {
    const counts = pipelineCounts([
      { workflowStage: "lead_captured", status: "new" },
      { workflowStage: "hospital_shortlist", status: "awaiting_hospital_opinion" },
      { workflowStage: "medical_review", status: "lost" },
    ]);
    assert.equal(counts.find((c) => c.stage === "lead_captured")?.count, 1);
    assert.equal(counts.find((c) => c.stage === "medical_review")?.count, 1);
    assert.equal(counts.find((c) => c.stage === "lost")?.count, 1);
  });

  it("renders a plain brief without AI, escaping HTML", () => {
    const actions = needsActionItems({
      now,
      cases: [lead({ name: "Sample <Two>", condition: "Knee pain", coordinatorId: null })],
      messages: [],
      requests: [],
      reports: [],
    });
    const input = {
      dateLabel: "10 March 2026",
      actions,
      yesterday: {
        newLeads: 2,
        incomingMessages: 5,
        voiceNotes: 1,
        reportsRead: 1,
        hospitalEmailsSent: 0,
        hospitalReplies: 0,
      },
      pipeline: pipelineCounts([
        { workflowStage: "reports_requested", status: "awaiting_reports" },
      ]),
      appUrl: "https://example.test",
    };
    const brief = renderDailyBrief(input, plainBriefContent(input));
    assert.equal(brief.subject, "RiayahCare daily brief, 10 March 2026");
    assert.match(brief.text, /RC-00000001 Sample <Two> \(Knee pain\): No coordinator assigned, 9d/);
    assert.match(brief.text, /New leads: 2/);
    assert.match(brief.text, /Reports requested: 1/);
    assert.ok(brief.html.includes("Sample &lt;Two&gt;"));
    assert.ok(!brief.html.includes("<Two>"));
  });
});
