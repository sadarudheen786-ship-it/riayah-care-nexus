import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { needsActionItems, replyState } from "./command-center";
import {
  LEAD_FILTERS,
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
  documentsCount: 1,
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
              documentsCount: yes ? 2 : 0,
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
    assert.deepEqual(only({ isContacted: false, documentsCount: 0, coordinatorId: null }), [
      "uncontacted",
      "reports_pending",
      "unassigned",
    ]);
    assert.deepEqual(only({ workflowStage: "medical_review" }), ["medical_review"]);
    assert.deepEqual(only({ workflowStage: "medical_review", opinionOverdue: true }), [
      "opinion_pending",
    ]);
    assert.deepEqual(only({ workflowStage: "hospital_opinion_received" }), ["plan_received"]);
    assert.deepEqual(only({ workflowStage: "patient_decision" }), ["quotation_sent"]);
    assert.deepEqual(only({ workflowStage: "travel_booking" }), ["converted"]);
    assert.deepEqual(only({ status: "lost", isContacted: false, coordinatorId: null }), ["lost"]);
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
