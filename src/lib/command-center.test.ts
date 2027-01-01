import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ACTION_LANES,
  ACTION_SEVERITY,
  todayProgress,
  BRIEF_MAX_ENTRIES,
  actionForItem,
  briefActionLines,
  entryLine,
  groupActionItems,
  indiaDayRange,
  isAfterIndiaHour,
  needsActionItems,
  readBriefText,
  pipelineCounts,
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
    assert.equal(items[4].text, "Sample Clinic has not replied for RC-00000001");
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
    const brief = renderDailyBrief(input, null);
    assert.equal(brief.subject, "Riayahcare daily brief, 10 March 2026");
    assert.match(brief.text, /RC-00000001 Sample <Two> \(Knee pain\): No coordinator assigned, 9d/);
    assert.match(brief.text, /New leads: 2/);
    assert.match(brief.text, /Reports requested: 1/);
    assert.ok(brief.html.includes("Sample &lt;Two&gt;"));
    assert.ok(!brief.html.includes("<Two>"));
  });
});

describe("brief and page list", () => {
  const counts = {
    newLeads: 0,
    incomingMessages: 0,
    voiceNotes: 0,
    reportsRead: 0,
    hospitalEmailsSent: 0,
    hospitalReplies: 0,
  };
  // Like the first live brief: six leads with no coordinator, one patient waiting
  // 5 days and one hospital reply. All made up.
  const liveLike = () =>
    needsActionItems({
      now,
      cases: [
        ...[1, 2, 3, 4, 5, 6].map((n) =>
          lead({
            caseId: `nc${n}`,
            leadId: `RC-1000000${n}`,
            name: `Sample ${n}`,
            coordinatorId: null,
            createdAt: `2026-02-0${n}T00:00:00Z`,
          }),
        ),
        lead({ caseId: "w", leadId: "RC-20000001", name: "Sample Waiting" }),
        lead({
          caseId: "h",
          leadId: "RC-20000002",
          name: "Sample Replied",
          condition: "Knee pain",
          workflowStage: "medical_review",
          status: "awaiting_hospital_opinion",
        }),
      ],
      messages: [{ caseId: "w", direction: "incoming", occurredAt: "2026-03-05T06:00:00Z" }],
      requests: [
        {
          caseId: "h",
          hospitalName: "Test Hospital",
          status: "replied",
          sentAt: "2026-03-08T00:00:00Z",
          repliedAt: "2026-03-09T06:00:00Z",
        },
      ],
      reports: [],
    });

  it("lists urgent items first, in the page's wording, with coordinators on one line", () => {
    const { lines, more } = briefActionLines(liveLike());
    assert.deepEqual(lines, [
      "RC-20000001 Sample Waiting: Patient waiting for a reply, 5d",
      "RC-20000002 Sample Replied (Knee pain): Test Hospital replied; lead still in Medical review, 24h",
      "6 leads have no coordinator: RC-10000001, RC-10000002, RC-10000003, RC-10000004, RC-10000005, RC-10000006",
    ]);
    assert.equal(more, null);
  });

  it("the page uses the same entries and order as the brief", () => {
    const actions = liveLike();
    const entries = groupActionItems(actions);
    assert.deepEqual(entries.map(entryLine), briefActionLines(actions).lines);
    const group = entries[2];
    assert.equal(group.kind, "group");
    if (group.kind === "group") {
      assert.equal(group.items.length, 6);
      assert.equal(group.items[0].leadId, "RC-10000001", "oldest first inside the group");
    }
  });

  it("keeps a single low-priority item as its own line", () => {
    const actions = needsActionItems({
      now,
      cases: [lead({ coordinatorId: null })],
      messages: [],
      requests: [],
      reports: [],
    });
    const entries = groupActionItems(actions);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].kind, "item");
  });

  it("shortens long groups and long lists", () => {
    const many = needsActionItems({
      now,
      cases: Array.from({ length: 20 }, (_, n) =>
        lead({ caseId: `c${n}`, leadId: `RC-3${String(n).padStart(7, "0")}`, coordinatorId: null }),
      ),
      messages: [],
      requests: [],
      reports: [],
    });
    const [line] = briefActionLines(many).lines;
    assert.match(line, /^20 leads have no coordinator: RC-30000000, .*RC-30000014 and 5 more$/);

    const waiting = needsActionItems({
      now,
      cases: Array.from({ length: BRIEF_MAX_ENTRIES + 4 }, (_, n) => lead({ caseId: `w${n}` })),
      messages: Array.from({ length: BRIEF_MAX_ENTRIES + 4 }, (_, n) => ({
        caseId: `w${n}`,
        direction: "incoming",
        occurredAt: "2026-03-09T00:00:00Z",
      })),
      requests: [],
      reports: [],
    });
    const brief = briefActionLines(waiting);
    assert.equal(brief.lines.length, BRIEF_MAX_ENTRIES);
    assert.equal(brief.more, "…and 4 more on the Command Center.");
  });

  it("puts the AI summary first and an empty list as 'Nothing urgent'", () => {
    const brief = renderDailyBrief(
      {
        dateLabel: "10 March 2026",
        actions: [],
        yesterday: counts,
        pipeline: pipelineCounts([]),
        appUrl: "https://example.test",
      },
      "A quiet day.",
    );
    assert.match(
      brief.text,
      /10 March 2026\n\nA quiet day\.\n\nNEEDS ACTION NOW \(0\)\n- Nothing urgent/,
    );
  });
});

describe("the brief's buttons", () => {
  const input = (actions: ReturnType<typeof needsActionItems>) => ({
    dateLabel: "10 March 2026",
    actions,
    yesterday: {
      newLeads: 0,
      incomingMessages: 0,
      voiceNotes: 0,
      reportsRead: 0,
      hospitalEmailsSent: 0,
      hospitalReplies: 0,
    },
    pipeline: [],
    appUrl: "https://example.test",
  });
  const actions = needsActionItems({
    now,
    cases: [
      lead({
        caseId: "w",
        leadId: "RC-20000001",
        name: "\u0645\u0631\u064a\u0636 <\u062a\u062c\u0631\u064a\u0628\u064a>",
      }),
      lead({ caseId: "o", leadId: "RC-20000002", workflowStage: "medical_review" }),
      lead({ caseId: "a", leadId: "RC-20000003", coordinatorId: null }),
      lead({ caseId: "b", leadId: "RC-20000004", coordinatorId: null }),
    ],
    messages: [{ caseId: "w", direction: "incoming", occurredAt: "2026-03-08T00:00:00Z" }],
    requests: [
      {
        caseId: "o",
        hospitalName: "Example Hospital",
        status: "sent",
        sentAt: "2026-03-01T00:00:00Z",
        repliedAt: null,
      },
    ],
    reports: [],
  });

  it("gives every item one button, to its lead or its list, that changes nothing", () => {
    const brief = renderDailyBrief(input(actions), null);
    const links = [...brief.html.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => [
      m[2],
      m[1],
    ]);
    assert.deepEqual(links, [
      ["Reply to the patient", "https://example.test/case-workspace/RC-20000001?action=reply"],
      ["Send hospital reminder", "https://example.test/case-workspace/RC-20000002?action=remind"],
      ["Assign coordinators", "https://example.test/leads?filter=unassigned"],
      ["Open the Command Center", "https://example.test/command-center"],
    ]);
    assert.ok(!/token|key=/i.test(brief.html));
  });

  it("names the hospital and the lead when a hospital is late", () => {
    const { text } = renderDailyBrief(input(actions), null);
    assert.match(text, /Example Hospital has not replied for RC-20000002 \(Sample One\), 9d/);
    const late = actions.find((a) => a.reason === "hospital_overdue")!;
    assert.equal(actionForItem({ ...late, isReminded: true }).label, "Remind again");
  });

  it("keeps an Arabic name in its own direction, escaped", () => {
    const { html } = renderDailyBrief(input(actions), null);
    assert.match(
      html,
      /<span dir="auto" style="unicode-bidi:isolate">\u0645\u0631\u064a\u0636 &lt;/,
    );
  });

  it("shows the same buttons on the Command Center", () => {
    const lines = readBriefText(renderDailyBrief(input(actions), null).text);
    assert.deepEqual(
      lines.flatMap((line) => ("path" in line ? [[line.label, line.path]] : [])),
      [
        ["Reply to the patient", "/case-workspace/RC-20000001?action=reply"],
        ["Send hospital reminder", "/case-workspace/RC-20000002?action=remind"],
        ["Assign coordinators", "/leads?filter=unassigned"],
      ],
    );
    // Only pages of this app become links.
    assert.deepEqual(readBriefText("  Look: https://example.test/other"), [
      { text: "  Look: https://example.test/other" },
    ]);
  });
});

describe("quick actions", () => {
  it("offers the step each item needs", () => {
    const items = needsActionItems({
      now,
      cases: [
        lead({ caseId: "w", whatsapp: "+971500000000" }),
        lead({ caseId: "n", workflowStage: "lead_captured", status: "new", coordinatorId: null }),
        lead({ caseId: "h", workflowStage: "medical_review", status: "awaiting_hospital_opinion" }),
        lead({ caseId: "r", workflowStage: "reports_received", status: "in_review" }),
      ],
      messages: [{ caseId: "w", direction: "incoming", occurredAt: "2026-03-09T00:00:00Z" }],
      requests: [
        {
          caseId: "h",
          hospitalName: "Example Hospital",
          status: "replied",
          sentAt: "2026-03-05T00:00:00Z",
          repliedAt: "2026-03-09T00:00:00Z",
        },
      ],
      reports: [{ caseId: "r", createdAt: "2026-03-08T00:00:00Z" }],
    });
    const byKey = Object.fromEntries(
      items.map((i) => [`${i.caseId}:${i.reason}`, actionForItem(i).label]),
    );
    assert.deepEqual(byKey, {
      "w:patient_waiting": "Reply to the patient",
      "h:hospital_replied": "Move to Hospital plan received",
      "n:new_lead_uncontacted": "Reply to the patient",
      "r:reports_not_sent": "Send to hospital",
      "n:no_coordinator": "Assign coordinator",
    });
    assert.equal(items.find((i) => i.caseId === "w")?.whatsapp, "+971500000000");
    assert.equal(items.find((i) => i.caseId === "h")?.workflowStage, "medical_review");
  });
});

describe("today's progress", () => {
  const waiting = (...ids: string[]) => ids.map((caseId) => ({ caseId }));

  it("counts patients, and one with anything still waiting is not done", () => {
    // "a" has two jobs; "b" was answered today but still needs something.
    assert.deepEqual(todayProgress(waiting("a", "a", "b"), ["b", "c", "c", "d"]), {
      done: 2,
      waiting: 2,
      percent: 50,
    });
  });

  it("says 100 only when nothing is waiting", () => {
    assert.equal(todayProgress([], []).percent, 100);
    const handled = Array.from({ length: 999 }, (_, i) => `done-${i}`);
    assert.equal(todayProgress(waiting("a"), handled).percent, 99);
  });

  it("shows every kind of job in exactly one group", () => {
    const shown = ACTION_LANES.flatMap((lane) => lane.reasons);
    assert.deepEqual([...shown].sort(), Object.keys(ACTION_SEVERITY).sort());
  });
});

describe("an unhappy patient", () => {
  const complaint = {
    caseId: "c1",
    why: "gave 2 of 5",
    message: "bad service",
    since: "2026-03-10T03:00:00Z",
    until: "2026-03-10T05:00:00Z",
  };
  const items = (over: Partial<CcCase>) =>
    needsActionItems({
      now,
      cases: [lead(over)],
      messages: [{ caseId: "c1", direction: "incoming", occurredAt: "2026-03-08T05:00:00Z" }],
      requests: [],
      reports: [],
      complaints: [complaint],
    });

  it("is one urgent item with the words, instead of a reply that waits", () => {
    const [first, ...rest] = items({});
    assert.equal(first.reason, "complaint");
    assert.equal(ACTION_SEVERITY[first.reason], 0);
    assert.match(first.text, /^Call before they post\. The patient gave 2 of 5\. Stage: \w/);
    assert.deepEqual(first.complaint, { message: "bad service", until: complaint.until });
    assert.ok(!rest.some((item) => item.reason === "patient_waiting"));
  });

  it("also shows for a lead that is lost or closed", () => {
    assert.ok(items({ status: "lost" }).some((item) => item.reason === "complaint"));
  });
});
