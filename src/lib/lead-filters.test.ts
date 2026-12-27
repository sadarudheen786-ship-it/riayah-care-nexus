import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { needsActionItems, replyState } from "./command-center";
import {
  LEAD_FILTERS,
  isReportDocument,
  isReportReading,
  leadCounts,
  leadFilters,
  leadsFor,
  readLeadFilter,
  waitingText,
  type LeadFacts,
  type LeadFilter,
} from "./lead-filters";
import { STAGE_ORDER } from "./lead-stages";

// Made-up leads only. 10 March 2026, 12:00 in India.
const now = new Date("2026-03-10T06:30:00Z");
const facts = (over: Partial<LeadFacts> = {}): LeadFacts => ({
  status: "in_review",
  workflowStage: "reports_requested",
  createdAt: "2026-03-01T00:00:00Z",
  coordinatorId: "u1",
  isContacted: true,
  hasReport: true,
  opinionOverdue: false,
  isPossibleDuplicate: false,
  hasConflicts: false,
  ...over,
});
const row = (id: string, over: Partial<LeadFacts> = {}, waitingSince: string | null = null) => {
  const lead = facts(over);
  return { id, ...lead, waitingSince, filters: leadFilters(lead, now) };
};
const FILTERS = Object.keys(LEAD_FILTERS) as LeadFilter[];

describe("count cards", () => {
  it("show as many leads as their list, for every card and every kind of lead", () => {
    const yesNo = [true, false];
    const leads = STAGE_ORDER.flatMap((workflowStage) =>
      ["new", "in_review", "awaiting_hospital_opinion", "completed", "cancelled", "lost"].flatMap(
        (status) =>
          yesNo.map((yes, i) =>
            row(`${workflowStage}-${status}-${i}`, {
              workflowStage,
              status,
              coordinatorId: yes ? "u1" : null,
              isContacted: yes,
              hasReport: yes,
              opinionOverdue: !yes,
              isPossibleDuplicate: yes,
              hasConflicts: !yes,
              createdAt: yes ? "2026-03-10T01:00:00Z" : "2026-03-01T00:00:00Z",
            }),
          ),
      ),
    );
    const counts = leadCounts(leads);
    for (const filter of FILTERS) {
      assert.equal(counts[filter], leadsFor(leads, filter).length, filter);
      assert.ok(counts[filter] > 0, `${filter} is tested with leads`);
    }
    assert.equal(counts.all, leads.length);
  });

  it("put each lead on the right cards", () => {
    const only = (over: Partial<LeadFacts>) =>
      leadFilters(facts(over), now).filter((f) => f !== "all" && !f.startsWith("active_"));
    assert.deepEqual(only({}), []);
    assert.deepEqual(
      only({
        workflowStage: "lead_captured",
        isContacted: false,
        hasReport: false,
        coordinatorId: null,
      }),
      ["uncontacted", "reports_pending", "unassigned"],
    );
    assert.deepEqual(only({ workflowStage: "medical_review" }), [
      "with_hospital",
      "medical_review",
    ]);
    assert.deepEqual(only({ workflowStage: "medical_review", opinionOverdue: true }), [
      "with_hospital",
      "opinion_pending",
    ]);
    assert.deepEqual(only({ workflowStage: "hospital_opinion_received" }), ["plan_received"]);
    assert.deepEqual(only({ workflowStage: "patient_decision" }), ["quotation_sent"]);
    assert.deepEqual(only({ workflowStage: "travel_booking" }), ["converted"]);
    assert.deepEqual(only({ status: "lost", isContacted: false, coordinatorId: null }), ["lost"]);
  });

  it("count a lead only at the stages the card is about, whatever it lacks", () => {
    // The worst case at every stage: no report, no message, hospital late, nobody assigned.
    const stagesOf = (filter: LeadFilter, over: Partial<LeadFacts> = {}) =>
      STAGE_ORDER.filter((workflowStage) =>
        leadFilters(
          facts({
            workflowStage,
            hasReport: false,
            isContacted: false,
            coordinatorId: null,
            opinionOverdue: true,
            ...over,
          }),
          now,
        ).includes(filter),
      );
    const withHospital = ["medical_review", "hospital_shortlist", "hospital_opinion_requested"];
    assert.deepEqual(stagesOf("uncontacted"), ["lead_captured"]);
    assert.deepEqual(stagesOf("reports_pending"), ["lead_captured", "reports_requested"]);
    assert.deepEqual(stagesOf("reports_pending", { hasReport: true }), []);
    assert.deepEqual(stagesOf("with_hospital"), withHospital);
    assert.deepEqual(stagesOf("opinion_pending"), withHospital);
    assert.deepEqual(stagesOf("medical_review", { opinionOverdue: false }), withHospital);
    assert.deepEqual(stagesOf("plan_received"), [
      "hospital_opinion_received",
      "quotation_prepared",
    ]);
    assert.deepEqual(stagesOf("quotation_sent"), ["quotation_sent", "patient_decision"]);
    assert.deepEqual(stagesOf("converted"), STAGE_ORDER.slice(STAGE_ORDER.indexOf("confirmed")));
    assert.deepEqual(stagesOf("unassigned"), STAGE_ORDER.slice(0, -1));
    for (const status of ["lost", "cancelled", "completed"]) {
      for (const filter of ["uncontacted", "reports_pending", "with_hospital"] as const) {
        assert.deepEqual(stagesOf(filter, { status }), [], `${filter} ${status}`);
      }
    }
  });

  it("leave late leads without a document out of Reports pending, in the number and the list", () => {
    const leads = [
      row("new", { workflowStage: "lead_captured", hasReport: false }),
      row("asked", { workflowStage: "reports_requested", hasReport: false }),
      row("has report", { workflowStage: "reports_requested" }),
      row("received", { workflowStage: "reports_received", hasReport: false }),
      row("quoted", { workflowStage: "quotation_sent", hasReport: false }),
      row("confirmed", { workflowStage: "confirmed", hasReport: false }),
    ];
    assert.deepEqual(
      leadsFor(leads, "reports_pending").map((l) => l.id),
      ["new", "asked"],
    );
    assert.equal(leadCounts(leads).reports_pending, 2);
  });

  it("take only a real medical report as a report", () => {
    const file = { document_type: "medical_report", uploaded_by: null, notes: null };
    assert.equal(isReportDocument(file), true);
    assert.equal(isReportDocument({ ...file, document_type: "passport" }), false);
    const photo = { ...file, notes: "Received on WhatsApp." };
    assert.equal(isReportDocument(photo), false);
    assert.equal(isReportDocument({ ...photo, uploaded_by: "u1" }), true);
    const reading = {
      processor_key: "whatsapp_report_reader",
      detected_document_type: "medical_report",
      is_medical: "true",
    };
    assert.equal(isReportReading(reading), true);
    assert.equal(isReportReading({ ...reading, is_medical: "false" }), false);
    assert.equal(isReportReading({ ...reading, processor_key: "lab_report" }), true);
  });

  it("count today by the day in India", () => {
    const isToday = (createdAt: string) =>
      leadFilters(facts({ createdAt }), now).includes("new_today");
    assert.equal(isToday("2026-03-09T18:29:00Z"), false);
    assert.equal(isToday("2026-03-09T18:30:00+00:00"), true);
  });

  it("agree with the daily brief about leads without a coordinator", () => {
    const leads = STAGE_ORDER.flatMap((workflowStage) =>
      ["new", "completed", "cancelled", "lost"].map((status) =>
        row(`${workflowStage}-${status}`, { workflowStage, status, coordinatorId: null }),
      ),
    );
    const inBrief = needsActionItems({
      now,
      cases: leads.map((l) => ({ ...l, caseId: l.id, leadId: l.id, name: "", condition: null })),
      messages: [],
      requests: [],
      reports: [],
    }).filter((item) => item.reason === "no_coordinator");
    assert.deepEqual(
      inBrief.map((item) => item.caseId).sort(),
      leadsFor(leads, "unassigned")
        .map((l) => l.id)
        .sort(),
    );
  });

  it("accept only known filters from the address", () => {
    assert.equal(readLeadFilter("uncontacted"), "uncontacted");
    for (const value of ["toString", "nothing", 3, undefined]) {
      assert.equal(readLeadFilter(value), null);
    }
  });
});

describe("the list", () => {
  it("puts the longest wait for a reply first", () => {
    const leads = [
      row("a"),
      row("b", {}, "2026-03-09T00:00:00Z"),
      row("c", {}, "2026-03-05T00:00:00Z"),
      row("d"),
    ];
    assert.deepEqual(
      leadsFor(leads, "all").map((l) => l.id),
      ["c", "b", "a", "d"],
    );
  });

  it("drops a lead from its list once it was answered", () => {
    const chat = [{ direction: "incoming", occurredAt: "2026-03-08T00:00:00Z" }];
    assert.deepEqual(replyState(chat), {
      isContacted: false,
      waitingSince: "2026-03-08T00:00:00Z",
    });
    const answered = replyState([
      ...chat,
      { direction: "outgoing", occurredAt: "2026-03-09T00:00:00Z" },
    ]);
    assert.deepEqual(answered, { isContacted: true, waitingSince: null });
    assert.ok(!leadFilters(facts(answered), now).includes("uncontacted"));
  });

  it("says how long the lead waits", () => {
    const lead = {
      status: "in_review",
      workflowStage: "reports_requested",
      createdAt: "2026-03-01T06:30:00Z",
      waitingSince: null,
      sentToHospitalAt: null,
      lastContactAt: null,
    };
    const text = (over: object) => waitingText({ ...lead, ...over }, now).text;
    assert.equal(text({ waitingSince: "2026-03-08T06:30:00Z" }), "No reply for 2 days");
    assert.equal(text({ waitingSince: "2026-03-10T05:00:00Z" }), "No reply for 1 hour");
    assert.equal(
      text({ workflowStage: "medical_review", sentToHospitalAt: "2026-03-07T06:30:00Z" }),
      "With the hospital for 3 days",
    );
    assert.equal(
      text({ lastContactAt: "2026-03-10T06:10:00Z" }),
      "Last message less than an hour ago",
    );
    assert.equal(text({}), "No message yet, came 9 days ago");
  });
});
