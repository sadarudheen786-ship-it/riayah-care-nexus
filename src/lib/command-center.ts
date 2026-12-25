/**
 * Pure logic for the Command Center and the daily brief: which leads need
 * action now, India-day time ranges, pipeline counts, and the brief's text and
 * HTML. Client-safe, shared by the page, the server and the cron job.
 */

import { LIFECYCLE_STEPS, lifecycleIndex } from "./case-workspace";
import { stageIndex } from "./lead-stages";

const IST_OFFSET_MS = 330 * 60_000; // Asia/Kolkata is UTC+5:30 all year.
const HOUR_MS = 3_600_000;

/** The India (Asia/Kolkata) calendar day `daysAgo` days before `now`, as UTC instants. */
export function indiaDayRange(
  now = new Date(),
  daysAgo = 0,
): { date: string; start: string; end: string } {
  const local = new Date(now.getTime() + IST_OFFSET_MS);
  const startMs =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - daysAgo) -
    IST_OFFSET_MS;
  const date = new Date(startMs + IST_OFFSET_MS).toISOString().slice(0, 10);
  return {
    date,
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + 24 * HOUR_MS).toISOString(),
  };
}

/** True from `hour`:00 India time onwards (the daily brief goes out after 08:00). */
export function isAfterIndiaHour(now: Date, hour: number): boolean {
  return new Date(now.getTime() + IST_OFFSET_MS).getUTCHours() >= hour;
}

export function isOpenLead(status: string, workflowStage: string): boolean {
  return !["lost", "cancelled", "completed"].includes(status) && workflowStage !== "closed";
}

export type CcCase = {
  caseId: string;
  leadId: string;
  name: string;
  condition: string | null;
  workflowStage: string;
  status: string;
  createdAt: string;
  coordinatorId: string | null;
};
/** WhatsApp messages (text and voice) only: emails to hospitals are not patient replies. */
export type CcMessage = { caseId: string; direction: string; occurredAt: string };
export type CcRequest = {
  caseId: string;
  hospitalName: string;
  status: string;
  sentAt: string;
  repliedAt: string | null;
};
export type CcReport = { caseId: string; createdAt: string };

export type ActionReason =
  | "patient_waiting"
  | "hospital_replied"
  | "new_lead_uncontacted"
  | "reports_not_sent"
  | "hospital_overdue"
  | "no_coordinator";

/** Lower is more urgent. */
export const ACTION_SEVERITY: Record<ActionReason, number> = {
  patient_waiting: 1,
  hospital_replied: 1,
  new_lead_uncontacted: 2,
  reports_not_sent: 2,
  hospital_overdue: 3,
  no_coordinator: 4,
};

export type ActionItem = {
  key: string;
  caseId: string;
  leadId: string;
  name: string;
  condition: string | null;
  reason: ActionReason;
  text: string;
  sinceAt: string;
  ageHours: number;
  severity: number;
};

const WITH_HOSPITAL = new Set([
  "medical_review",
  "hospital_shortlist",
  "hospital_opinion_requested",
]);
export const HOSPITAL_OVERDUE_HOURS = 48;

const isOutgoing = (direction: string) => direction === "outgoing" || direction === "outbound";
const time = (iso: string) => new Date(iso).getTime();

/** Leads that need someone now, most urgent first, then oldest first. Lost/closed leads are left out. */
export function needsActionItems(input: {
  cases: readonly CcCase[];
  messages: readonly CcMessage[];
  requests: readonly CcRequest[];
  reports: readonly CcReport[];
  now?: Date;
}): ActionItem[] {
  const now = (input.now ?? new Date()).getTime();
  const group = <T extends { caseId: string }>(rows: readonly T[]) => {
    const map = new Map<string, T[]>();
    for (const row of rows) {
      const list = map.get(row.caseId) ?? [];
      list.push(row);
      map.set(row.caseId, list);
    }
    return map;
  };
  const messagesByCase = group(input.messages);
  const requestsByCase = group(input.requests);
  const reportsByCase = group(input.reports);
  const items: ActionItem[] = [];

  for (const c of input.cases) {
    if (!isOpenLead(c.status, c.workflowStage)) continue;
    const add = (reason: ActionReason, text: string, sinceAt: string, key: string = reason) =>
      items.push({
        key: `${c.caseId}:${key}`,
        caseId: c.caseId,
        leadId: c.leadId,
        name: c.name,
        condition: c.condition,
        reason,
        text,
        sinceAt,
        ageHours: Math.max(0, Math.floor((now - time(sinceAt)) / HOUR_MS)),
        severity: ACTION_SEVERITY[reason],
      });

    // Messages: has the patient been answered?
    const messages = [...(messagesByCase.get(c.caseId) ?? [])].sort(
      (a, b) => time(a.occurredAt) - time(b.occurredAt),
    );
    const lastOutgoing = [...messages].reverse().find((m) => isOutgoing(m.direction));
    const waitingSince = messages.find(
      (m) =>
        !isOutgoing(m.direction) &&
        (!lastOutgoing || time(m.occurredAt) > time(lastOutgoing.occurredAt)),
    );
    if (c.workflowStage === "lead_captured" && !lastOutgoing) {
      add(
        "new_lead_uncontacted",
        "New lead, no message sent yet",
        waitingSince?.occurredAt ?? c.createdAt,
      );
    } else if (waitingSince) {
      add("patient_waiting", "Patient waiting for a reply", waitingSince.occurredAt);
    }

    // Hospitals.
    const requests = requestsByCase.get(c.caseId) ?? [];
    const replied = requests
      .filter((r) => r.status === "replied" && r.repliedAt)
      .sort((a, b) => time(b.repliedAt!) - time(a.repliedAt!));
    if (
      replied.length &&
      (WITH_HOSPITAL.has(c.workflowStage) || c.status === "awaiting_hospital_opinion")
    ) {
      add(
        "hospital_replied",
        `${replied[0].hospitalName} replied; lead still in Medical review`,
        replied[0].repliedAt!,
      );
    }
    for (const r of requests) {
      if (r.status !== "sent") continue;
      const hours = (now - time(r.sentAt)) / HOUR_MS;
      if (hours < HOSPITAL_OVERDUE_HOURS) continue;
      add(
        "hospital_overdue",
        `${r.hospitalName} has not replied in ${Math.floor(hours / 24)} days`,
        r.sentAt,
        `hospital_overdue:${r.hospitalName}:${r.sentAt}`,
      );
    }

    // Reports in, but nothing sent to a hospital yet.
    const reports = reportsByCase.get(c.caseId) ?? [];
    if (
      reports.length &&
      !requests.length &&
      stageIndex(c.workflowStage) < stageIndex("medical_review")
    ) {
      const first = reports.reduce((a, b) => (time(b.createdAt) < time(a.createdAt) ? b : a));
      add("reports_not_sent", "Reports received, not sent to a hospital", first.createdAt);
    }

    if (!c.coordinatorId) add("no_coordinator", "No coordinator assigned", c.createdAt);
  }

  return items.sort((a, b) => a.severity - b.severity || time(a.sinceAt) - time(b.sinceAt));
}

export type PipelineCount = { stage: string; label: string; count: number };

/** Leads per journey step (lost leads counted separately at the end). */
export function pipelineCounts(
  cases: ReadonlyArray<{ workflowStage: string; status: string }>,
): PipelineCount[] {
  const counts = LIFECYCLE_STEPS.map((step) => ({
    stage: step.value as string,
    label: step.label,
    count: 0,
  }));
  let lost = 0;
  for (const c of cases) {
    if (c.status === "lost" || c.status === "cancelled") lost += 1;
    else counts[lifecycleIndex(c.workflowStage)].count += 1;
  }
  return [...counts, { stage: "lost", label: "Lost", count: lost }];
}

export type DayCounts = {
  newLeads: number;
  incomingMessages: number;
  voiceNotes: number;
  reportsRead: number;
  hospitalEmailsSent: number;
  hospitalReplies: number;
};

export const DAY_COUNT_LABELS: Array<[keyof DayCounts, string]> = [
  ["newLeads", "New leads"],
  ["incomingMessages", "Incoming messages"],
  ["voiceNotes", "Voice notes"],
  ["reportsRead", "Reports read"],
  ["hospitalEmailsSent", "Hospital emails sent"],
  ["hospitalReplies", "Hospital replies"],
];

export function formatAge(hours: number): string {
  if (hours < 1) return "under 1h";
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

/** One line per action item, for the plain brief and for the AI. */
export function actionLine(item: ActionItem): string {
  const who = `${item.leadId} ${item.name}${item.condition ? ` (${item.condition})` : ""}`;
  return `${who}: ${item.text}, ${formatAge(item.ageHours)}`;
}

export type BriefInput = {
  dateLabel: string;
  actions: readonly ActionItem[];
  yesterday: DayCounts;
  pipeline: readonly PipelineCount[];
  appUrl: string;
};

/** What the AI adds; null summary and the plain action list when AI is not available. */
export type BriefContent = { summary: string | null; priorities: string[] };

export function plainBriefContent(input: BriefInput): BriefContent {
  return { summary: null, priorities: input.actions.slice(0, 12).map(actionLine) };
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The brief's email subject, text and HTML. Counts and the pipeline always come from the data. */
export function renderDailyBrief(
  input: BriefInput,
  content: BriefContent,
): { subject: string; text: string; html: string } {
  const counts = DAY_COUNT_LABELS.map(([key, label]) => `${label}: ${input.yesterday[key]}`);
  const pipeline = input.pipeline.filter((p) => p.count > 0).map((p) => `${p.label}: ${p.count}`);
  const priorities = content.priorities.length
    ? content.priorities
    : ["Nothing urgent. Well done."];
  const more =
    input.actions.length > priorities.length && content.priorities.length
      ? `…and ${input.actions.length - priorities.length} more on the Command Center.`
      : null;

  const text = [
    `RiayahCare daily brief, ${input.dateLabel}`,
    "",
    ...(content.summary ? [content.summary, ""] : []),
    `NEEDS ACTION NOW (${input.actions.length})`,
    ...priorities.map((p) => `- ${p}`),
    ...(more ? [more] : []),
    "",
    "YESTERDAY IN NUMBERS",
    ...counts.map((c) => `- ${c}`),
    "",
    "PIPELINE (open leads)",
    ...(pipeline.length ? pipeline.map((p) => `- ${p}`) : ["- No leads yet"]),
    "",
    `Command Center: ${input.appUrl}/command-center`,
    "Internal only. Do not forward to patients.",
  ].join("\n");

  const list = (rows: string[]) =>
    `<ul style="margin:6px 0 16px;padding-left:20px">${rows.map((r) => `<li style="margin:3px 0">${escapeHtml(r)}</li>`).join("")}</ul>`;
  const heading = (t: string) =>
    `<h3 style="margin:16px 0 4px;font-size:14px;color:#0f766e;text-transform:uppercase;letter-spacing:.04em">${escapeHtml(t)}</h3>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2937;max-width:640px">
<h2 style="margin:0 0 8px;font-size:18px">RiayahCare daily brief, ${escapeHtml(input.dateLabel)}</h2>
${content.summary ? `<p style="margin:0 0 12px">${escapeHtml(content.summary)}</p>` : ""}
${heading(`Needs action now (${input.actions.length})`)}${list(priorities)}${more ? `<p style="margin:-8px 0 12px;color:#6b7280">${escapeHtml(more)}</p>` : ""}
${heading("Yesterday in numbers")}${list(counts)}
${heading("Pipeline (open leads)")}${list(pipeline.length ? pipeline : ["No leads yet"])}
<p style="margin:16px 0 4px"><a href="${escapeHtml(`${input.appUrl}/command-center`)}">Open the Command Center</a></p>
<p style="margin:0;color:#6b7280;font-size:12px">Internal only. Do not forward to patients.</p>
</div>`;
  return { subject: `RiayahCare daily brief, ${input.dateLabel}`, text, html };
}
