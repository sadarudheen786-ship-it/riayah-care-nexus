/**
 * Pure logic for the Command Center and the daily brief: which leads need
 * action now, India-day time ranges, pipeline counts, and the brief's text and
 * HTML. Client-safe, shared by the page, the server and the cron job.
 */

import {
  LIFECYCLE_STEPS,
  leadAction,
  lifecycleIndex,
  type LeadAction,
  type LeadActionKind,
} from "./case-workspace";
import { stageIndex, stageLabel } from "./lead-stages";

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
  /** The patient's WhatsApp (or phone) number, for the "Open WhatsApp" quick action. */
  whatsapp?: string | null;
  source?: string | null;
};
/** WhatsApp messages (text and voice) only: emails to hospitals are not patient replies. */
export type CcMessage = { caseId: string; direction: string; occurredAt: string };
export type CcRequest = {
  caseId: string;
  hospitalName: string;
  status: string;
  sentAt: string;
  repliedAt: string | null;
  reminderCount?: number;
};
export type CcAlert = { caseId: string; words: string[]; messageAt: string };
export type CcLowRating = { caseId: string; rating: number; moment: string; ratedAt: string };
/** An unhappy patient: one for each lead, with everything they wrote joined. */
export type CcComplaint = {
  caseId: string;
  why: string;
  message: string | null;
  since: string;
  until: string;
};
/** A patient who flies today or tomorrow with something not ready. */
export type CcArrival = { caseId: string; text: string; since: string; isToday: boolean };
export type CcReport = { caseId: string; createdAt: string };

export type ActionReason =
  | "urgent_words"
  | "complaint"
  | "low_rating"
  | "arrival_missing"
  | "patient_waiting"
  | "hospital_replied"
  | "new_lead_uncontacted"
  | "reports_not_sent"
  | "hospital_overdue"
  | "no_coordinator";

/** Lower is more urgent. */
export const ACTION_SEVERITY: Record<ActionReason, number> = {
  urgent_words: 0,
  complaint: 0,
  low_rating: 0,
  arrival_missing: 1,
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
  workflowStage: string;
  whatsapp: string | null;
  /** Where the lead came from, for its icon. */
  source?: string | null;
  /** The hospital was reminded before. */
  isReminded?: boolean;
  /** For an unhappy patient: the words, and the newest message this item knows. */
  complaint?: { message: string | null; until: string };
};

/** Report sent to a hospital, plan not back yet. */
export const WITH_HOSPITAL: ReadonlySet<string> = new Set([
  "medical_review",
  "hospital_shortlist",
  "hospital_opinion_requested",
]);
export const HOSPITAL_OVERDUE_HOURS = 48;

const isOutgoing = (direction: string) => direction === "outgoing" || direction === "outbound";
const time = (iso: string) => new Date(iso).getTime();

/** Whether we ever wrote to the patient, and since when the patient waits for an answer. */
export function replyState(chat: ReadonlyArray<{ direction: string; occurredAt: string }>): {
  isContacted: boolean;
  waitingSince: string | null;
} {
  const messages = [...chat].sort((a, b) => time(a.occurredAt) - time(b.occurredAt));
  const lastOutgoing = messages.filter((m) => isOutgoing(m.direction)).at(-1);
  const waiting = messages.find(
    (m) =>
      !isOutgoing(m.direction) &&
      (!lastOutgoing || time(m.occurredAt) > time(lastOutgoing.occurredAt)),
  );
  return { isContacted: Boolean(lastOutgoing), waitingSince: waiting?.occurredAt ?? null };
}

/** Leads that need someone now, most urgent first, then oldest first. Lost/closed leads are left out. */
export function needsActionItems(input: {
  cases: readonly CcCase[];
  messages: readonly CcMessage[];
  requests: readonly CcRequest[];
  reports: readonly CcReport[];
  /** Messages with urgent medical words that nobody has handled. */
  alerts?: readonly CcAlert[];
  /** Ratings of 1 to 3 that nobody has solved. */
  lowRatings?: readonly CcLowRating[];
  /** Unhappy patients whom nobody has called. */
  complaints?: readonly CcComplaint[];
  /** Arrivals of today and tomorrow with something missing. */
  arrivals?: readonly CcArrival[];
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
  const alertsByCase = group(input.alerts ?? []);
  const lowByCase = group(input.lowRatings ?? []);
  const complaintsByCase = group(input.complaints ?? []);
  const arrivalsByCase = group(input.arrivals ?? []);
  const items: ActionItem[] = [];

  for (const c of input.cases) {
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
        workflowStage: c.workflowStage,
        whatsapp: c.whatsapp ?? null,
        source: c.source ?? null,
      });

    // Also for a lost or finished lead: someone may be in danger.
    const alerts = alertsByCase.get(c.caseId) ?? [];
    if (alerts.length) {
      const words = [...new Set(alerts.flatMap((a) => a.words))].join(", ");
      const first = alerts.reduce((a, b) => (time(b.messageAt) < time(a.messageAt) ? b : a));
      add("urgent_words", `Call now. The patient wrote about: ${words}`, first.messageAt);
    }
    // Also after the journey: an unhappy patient still needs a call.
    const [complaint] = complaintsByCase.get(c.caseId) ?? [];
    if (complaint) {
      add(
        "complaint",
        `Call before they post. The patient ${complaint.why}. Stage: ${stageLabel(c.workflowStage)}`,
        complaint.since,
      );
      const { message, until } = complaint;
      items[items.length - 1].complaint = { message, until };
    }
    for (const low of lowByCase.get(c.caseId) ?? []) {
      add(
        "low_rating",
        `Call today. The patient gave ${low.rating} of 5: ${low.moment}`,
        low.ratedAt,
        `low_rating:${low.moment}`,
      );
    }
    if (!isOpenLead(c.status, c.workflowStage)) continue;

    // Messages: has the patient been answered? One card per patient: a call says it already.
    const { isContacted, waitingSince } = replyState(messagesByCase.get(c.caseId) ?? []);
    if (alerts.length || complaint) {
      // Nothing to add.
    } else if (c.workflowStage === "lead_captured" && !isContacted) {
      add("new_lead_uncontacted", "New lead, no message sent yet", waitingSince ?? c.createdAt);
    } else if (waitingSince) {
      add("patient_waiting", "Patient waiting for a reply", waitingSince);
    }

    for (const arrival of arrivalsByCase.get(c.caseId) ?? []) {
      add("arrival_missing", arrival.text, arrival.since);
      if (arrival.isToday) items[items.length - 1].severity = 0;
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
        `${r.hospitalName} has not replied for ${c.leadId}`,
        r.sentAt,
        `hospital_overdue:${r.hospitalName}:${r.sentAt}`,
      );
      items[items.length - 1].isReminded = (r.reminderCount ?? 0) > 0;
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

/** The page's groups: the same items, sorted by what they need. */
export const ACTION_LANES: ReadonlyArray<{ title: string; reasons: readonly ActionReason[] }> = [
  {
    title: "Answer patients",
    reasons: ["urgent_words", "complaint", "low_rating", "patient_waiting", "new_lead_uncontacted"],
  },
  { title: "Arriving soon", reasons: ["arrival_missing"] },
  { title: "Hospitals to contact", reasons: ["reports_not_sent", "hospital_overdue"] },
  { title: "Ready to move on", reasons: ["hospital_replied"] },
  { title: "Nobody owns yet", reasons: ["no_coordinator"] },
];

export type TodayProgress = { done: number; waiting: number; percent: number };

/**
 * How much of today's work is done, counted in patients. A patient is done when staff
 * did something for them today and nothing is waiting any more. Someone with anything
 * still waiting counts as waiting, also after some work today.
 */
export function todayProgress(
  actions: ReadonlyArray<{ caseId: string }>,
  handledToday: Iterable<string>,
): TodayProgress {
  const waiting = new Set(actions.map((a) => a.caseId));
  const done = [...new Set(handledToday)].filter((id) => !waiting.has(id)).length;
  const total = done + waiting.size;
  // Rounded down, so that 100 always means that nothing is waiting.
  return {
    done,
    waiting: waiting.size,
    percent: total ? Math.floor((done / total) * 100) : 100,
  };
}

const ACTION_FOR_REASON: Record<ActionReason, LeadActionKind> = {
  urgent_words: "reply",
  complaint: "reply",
  low_rating: "reply",
  arrival_missing: "arrival",
  patient_waiting: "reply",
  new_lead_uncontacted: "reply",
  hospital_replied: "move",
  reports_not_sent: "hospital",
  hospital_overdue: "remind",
  no_coordinator: "assign",
};

/** The one thing to do about an item: the button on the page and in the daily brief. */
export function actionForItem(item: ActionItem): LeadAction {
  const action = leadAction(ACTION_FOR_REASON[item.reason], item.workflowStage);
  return item.isReminded ? { ...action, label: "Remind again" } : action;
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

/** One line per action item: the same wording the Command Center page shows. */
export function actionLine(item: ActionItem): string {
  if (item.reason === "hospital_overdue") {
    return `${item.text} (${item.name}), ${formatAge(item.ageHours)}`;
  }
  const who = `${item.leadId} ${item.name}${item.condition ? ` (${item.condition})` : ""}`;
  return `${who}: ${item.text}, ${formatAge(item.ageHours)}`;
}

/**
 * Low-priority reasons shown as one line when two or more leads share them, so
 * urgent items are not buried. The label gets the number of leads.
 */
export const GROUPED_REASONS: Partial<Record<ActionReason, (count: number) => string>> = {
  no_coordinator: (count) => `${count} leads have no coordinator`,
};

export type ActionEntry =
  | { kind: "item"; key: string; severity: number; item: ActionItem }
  | {
      kind: "group";
      key: string;
      severity: number;
      reason: ActionReason;
      text: string;
      items: ActionItem[];
    };

/**
 * The "Needs action now" list as shown on the page and in the brief: the items
 * in their order (severity, then oldest), with each grouped reason folded into
 * one entry at the place of its first (oldest) item.
 */
export function groupActionItems(actions: readonly ActionItem[]): ActionEntry[] {
  const members = new Map<ActionReason, ActionItem[]>();
  for (const a of actions) {
    if (!GROUPED_REASONS[a.reason]) continue;
    const list = members.get(a.reason) ?? [];
    list.push(a);
    members.set(a.reason, list);
  }
  const entries: ActionEntry[] = [];
  const done = new Set<ActionReason>();
  for (const a of actions) {
    const label = GROUPED_REASONS[a.reason];
    const group = members.get(a.reason) ?? [];
    if (label && group.length > 1) {
      if (done.has(a.reason)) continue;
      done.add(a.reason);
      entries.push({
        kind: "group",
        key: `group:${a.reason}`,
        severity: a.severity,
        reason: a.reason,
        text: label(group.length),
        items: group,
      });
      continue;
    }
    entries.push({ kind: "item", key: a.key, severity: a.severity, item: a });
  }
  return entries;
}

/** How many Lead IDs a group line lists before "and N more". */
export const GROUP_LINE_MAX_IDS = 15;

/** One line per entry, e.g. "6 leads have no coordinator: RC-1, RC-2, …". */
export function entryLine(entry: ActionEntry): string {
  if (entry.kind === "item") return actionLine(entry.item);
  const ids = entry.items.slice(0, GROUP_LINE_MAX_IDS).map((i) => i.leadId);
  const rest = entry.items.length - ids.length;
  return `${entry.text}: ${ids.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
}

/** The brief lists at most this many entries; the rest are on the Command Center. */
export const BRIEF_MAX_ENTRIES = 30;

/**
 * The button of an entry. It only opens a page with the action ready: the lead's
 * workspace, or for a group the list of exactly those leads.
 */
export function entryButton(entry: ActionEntry): { label: string; path: string } {
  if (entry.kind === "group") {
    return { label: "Assign coordinators", path: "/leads?filter=unassigned" };
  }
  const { kind, label } = actionForItem(entry.item);
  return {
    label,
    path: `/case-workspace/${encodeURIComponent(entry.item.leadId)}?action=${kind}`,
  };
}

/** The brief's "Needs action now" entries, and a line about those left out. */
export function briefEntries(actions: readonly ActionItem[]): {
  entries: ActionEntry[];
  more: string | null;
} {
  const all = groupActionItems(actions);
  const hidden = all
    .slice(BRIEF_MAX_ENTRIES)
    .reduce((n, e) => n + (e.kind === "group" ? e.items.length : 1), 0);
  return {
    entries: all.slice(0, BRIEF_MAX_ENTRIES),
    more: hidden ? `…and ${hidden} more on the Command Center.` : null,
  };
}

const NOTHING_URGENT = "Nothing urgent. Well done.";

/** The entries as text lines, built from the data, never by the AI. */
export function briefActionLines(actions: readonly ActionItem[]): {
  lines: string[];
  more: string | null;
} {
  const { entries, more } = briefEntries(actions);
  return { lines: entries.length ? entries.map(entryLine) : [NOTHING_URGENT], more };
}

export type BriefLine = { text: string } | { label: string; path: string };

/** A saved brief's text for the Command Center: its button lines become links in the app. */
export function readBriefText(body: string): BriefLine[] {
  return body.split("\n").map((text) => {
    const button = /^ {2}([^:]+): https?:\/\/[^/\s]+(\/(?:case-workspace\/|leads\?)\S+)$/.exec(
      text,
    );
    return button ? { label: button[1], path: button[2] } : { text };
  });
}

export type BriefInput = {
  dateLabel: string;
  actions: readonly ActionItem[];
  yesterday: DayCounts;
  pipeline: readonly PipelineCount[];
  appUrl: string;
};

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * One entry of the email with its button. Made for phone mail apps: tables and inline
 * styles only (Gmail, Outlook), a button big enough to tap, and names in their own
 * direction, so an Arabic name does not turn the line around.
 */
function briefRow(entry: ActionEntry, appUrl: string): string {
  const own = (text: string) =>
    `<span dir="auto" style="unicode-bidi:isolate">${escapeHtml(text)}</span>`;
  const { label, path } = entryButton(entry);
  const line =
    entry.kind === "group"
      ? escapeHtml(entryLine(entry))
      : entry.item.reason === "hospital_overdue"
        ? `<strong>${own(entry.item.text)}</strong> (${own(entry.item.name)}), ${formatAge(entry.item.ageHours)}`
        : `<strong>${escapeHtml(entry.item.leadId)} ${own(entry.item.name)}</strong>${
            entry.item.condition ? ` (${own(entry.item.condition)})` : ""
          }: ${escapeHtml(`${entry.item.text}, ${formatAge(entry.item.ageHours)}`)}`;
  return `<tr><td dir="ltr" align="left" style="padding:12px 0;border-bottom:1px solid #e5e7eb;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:20px;color:#1f2937">${line}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px"><tr><td align="center" bgcolor="#0f766e" style="border-radius:8px;mso-padding-alt:12px 20px"><a href="${escapeHtml(appUrl + path)}" target="_blank" style="display:inline-block;padding:12px 20px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:20px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(label)}</a></td></tr></table></td></tr>`;
}

/**
 * The brief's email subject, text and HTML. Everything comes from the data; the
 * AI adds only the opening `summary` (null without AI).
 */
export function renderDailyBrief(
  input: BriefInput,
  summary: string | null,
): { subject: string; text: string; html: string } {
  const counts = DAY_COUNT_LABELS.map(([key, label]) => `${label}: ${input.yesterday[key]}`);
  const pipeline = input.pipeline.filter((p) => p.count > 0).map((p) => `${p.label}: ${p.count}`);
  const { entries, more } = briefEntries(input.actions);

  const text = [
    `Riayahcare daily brief, ${input.dateLabel}`,
    "",
    ...(summary ? [summary, ""] : []),
    `NEEDS ACTION NOW (${input.actions.length})`,
    ...(entries.length
      ? entries.flatMap((entry) => {
          const { label, path } = entryButton(entry);
          return [`- ${entryLine(entry)}`, `  ${label}: ${input.appUrl}${path}`];
        })
      : [`- ${NOTHING_URGENT}`]),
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
<h2 style="margin:0 0 8px;font-size:18px">Riayahcare daily brief, ${escapeHtml(input.dateLabel)}</h2>
${summary ? `<p style="margin:0 0 12px">${escapeHtml(summary)}</p>` : ""}
${heading(`Needs action now (${input.actions.length})`)}${
    entries.length
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px">${entries.map((entry) => briefRow(entry, input.appUrl)).join("")}</table>`
      : list([NOTHING_URGENT])
  }${more ? `<p style="margin:-8px 0 12px;color:#6b7280">${escapeHtml(more)}</p>` : ""}
${heading("Yesterday in numbers")}${list(counts)}
${heading("Pipeline (open leads)")}${list(pipeline.length ? pipeline : ["No leads yet"])}
<p style="margin:16px 0 4px"><a href="${escapeHtml(`${input.appUrl}/command-center`)}">Open the Command Center</a></p>
<p style="margin:0;color:#6b7280;font-size:12px">Internal only. Do not forward to patients.</p>
</div>`;
  return { subject: `Riayahcare daily brief, ${input.dateLabel}`, text, html };
}
