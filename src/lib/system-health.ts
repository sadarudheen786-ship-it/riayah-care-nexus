/**
 * System health: what is checked every hour, when it counts as a problem, and which emails
 * the owner gets (one for a problem, one when it is fixed). Pure code; the checks themselves
 * are in system-health.server.ts and the backup in backup.server.ts.
 */

const HOUR_MS = 3_600_000;

export const CHECKS = {
  webhook: "WhatsApp messages arrive",
  email: "Emails go out",
  cron: "The 15-minute timer runs",
  ai: "Workers AI answers",
  database: "The database (Supabase) answers",
  backup: "Nightly backup",
} as const;
export type CheckName = keyof typeof CHECKS;
export const CHECK_NAMES = Object.keys(CHECKS) as CheckName[];
export type Result = { name: CheckName; isOk: boolean; note: string };

/** A day without any sign from WhatsApp, not even "delivered", is not normal. */
export const WEBHOOK_QUIET_HOURS = 24;
/** Two runs of the 15-minute timer may be missed. */
export const CRON_QUIET_MINUTES = 40;
/** One night may be missed by a few hours, not a whole night. */
export const BACKUP_QUIET_HOURS = 30;

export const timeInIndia = (iso: string) =>
  `${new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  })} India time`;

const since = (iso: string, now: Date) => now.getTime() - Date.parse(iso);

export function webhookResult(lastAt: string | null, now: Date): Result {
  return {
    name: "webhook",
    isOk: lastAt !== null && since(lastAt, now) < WEBHOOK_QUIET_HOURS * HOUR_MS,
    note: lastAt
      ? `Last sign from WhatsApp: ${timeInIndia(lastAt)}.`
      : "Nothing came from WhatsApp yet.",
  };
}

/* ---------- the 15-minute timer: five parts, one every 3 minutes ---------- */

export const TIMER_PARTS = {
  0: "calls and alerts",
  1: "reading files",
  2: "hospital reminders and greetings",
  3: "daily brief",
  4: "follow-ups and Reply coach",
} as const;
export type TimerPart = keyof typeof TIMER_PARTS;
const PART_NUMBERS = [0, 1, 2, 3, 4] as const;

export const timerPart = (at: Date) => (Math.floor(at.getUTCMinutes() / 3) % 5) as TimerPart;
export const readTimerPart = (text: string | null): TimerPart =>
  PART_NUMBERS.find((part) => String(part) === text) ?? 0;

/** Seconds: when it last ended, and since when which job in it fails (0: none). */
type PartState = [at: number, failsSince: number, job: string];
type TimerState = Record<TimerPart, PartState>;
const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

function readTimer(note: string | null): Partial<TimerState> | null {
  if (!note?.startsWith("{")) return null;
  try {
    return JSON.parse(note) as Partial<TimerState>;
  } catch {
    return null;
  }
}

/** The note of the timer after one part ended; at most 300 letters. */
export function nextTimerNote(
  note: string | null,
  part: TimerPart,
  failedJob: string | null,
  now: Date,
): string {
  const at = seconds(now);
  const saved = readTimer(note) ?? {};
  const next = {} as TimerState;
  // A part that never ran counts from now, so that it is missed if it does not come.
  for (const number of PART_NUMBERS) next[number] = saved[number] ?? [at, 0, ""];
  next[part] = [at, failedJob ? saved[part]?.[1] || at : 0, failedJob?.slice(0, 24) ?? ""];
  return JSON.stringify(next);
}

export function cronResult(last: { at: string; note: string | null } | null, now: Date): Result {
  const quiet = CRON_QUIET_MINUTES * 60_000;
  if (!last) return { name: "cron", isOk: false, note: "It has not run yet." };
  const when = (at: number) => timeInIndia(new Date(at * 1000).toISOString());
  const state = readTimer(last.note);
  const problems = PART_NUMBERS.flatMap((part) => {
    const [at, failsSince, job] = state?.[part] ?? [0, 0, ""];
    if (!at) return [];
    if (now.getTime() - at * 1000 >= quiet) {
      return [`Not finished since ${when(at)}: ${TIMER_PARTS[part]}.`];
    }
    return failsSince && now.getTime() - failsSince * 1000 >= quiet
      ? [`Fails since ${when(failsSince)}: ${job}.`]
      : [];
  });
  return {
    name: "cron",
    isOk: since(last.at, now) < quiet && !problems.length,
    note: [`Last run: ${timeInIndia(last.at)}.`, ...problems].join(" ").slice(0, 300),
  };
}

export function emailResult(input: {
  isConfigured: boolean;
  okAt: string | null;
  failed: { at: string; note: string | null } | null;
}): Result {
  const { okAt, failed } = input;
  const last = okAt ? `Last email sent: ${timeInIndia(okAt)}.` : "No email was sent yet.";
  if (!input.isConfigured) return { name: "email", isOk: false, note: "Email is not set up." };
  if (failed && (!okAt || failed.at > okAt)) {
    return {
      name: "email",
      isOk: false,
      note: `The last email failed on ${timeInIndia(failed.at)}. ${failed.note ?? ""} ${last}`
        .replace(/\s+/g, " ")
        .slice(0, 300),
    };
  }
  return { name: "email", isOk: true, note: last };
}

export type BackupState = {
  /** The last backup whose test restore was right. */
  lastOkAt: string | null;
  /** The newest night. */
  last: { day: string; status: string; note: string | null } | null;
};
export function backupResult({ lastOkAt, last }: BackupState, now: Date): Result {
  if (!last) return { name: "backup", isOk: true, note: "The first backup is made tonight." };
  const isFresh = lastOkAt !== null && since(lastOkAt, now) < BACKUP_QUIET_HOURS * HOUR_MS;
  const good = lastOkAt ? `Last good backup: ${timeInIndia(lastOkAt)}.` : "No good backup yet.";
  // The very first one may still be on its way.
  const isFirst = lastOkAt === null && ["exporting", "testing"].includes(last.status);
  return {
    name: "backup",
    isOk: last.status !== "failed" && (isFresh || isFirst),
    note: (last.status === "failed"
      ? `The backup of ${last.day} failed. ${last.note ?? ""} ${good}`
      : good
    )
      .replace(/\s+/g, " ")
      .slice(0, 300),
  };
}

/* ---------- one email for a problem, one when it is fixed ---------- */

export type Saved = {
  name: CheckName;
  isOk: boolean;
  since: string;
  /** "unsent": there is or was a problem, and its email could not go out. */
  told: "ok" | "problem" | "unsent";
};
export type News = Result & { since: string };
export type NextCheck = Result & { since: string; told: Saved["told"]; isNews: boolean };

/** `told` is how it stands when the email goes out; see `ifNotSent` for when it does not. */
export function compareChecks(
  saved: readonly Saved[],
  results: readonly Result[],
  now: Date,
): NextCheck[] {
  return results.map((result) => {
    const before = saved.find((s) => s.name === result.name);
    const state = result.isOk ? "ok" : "problem";
    const isSame = before?.isOk === result.isOk;
    return {
      ...result,
      since: isSame ? before!.since : now.toISOString(),
      told: state,
      isNews: (before?.told ?? "ok") !== state,
    };
  });
}

/** The email did not go out, so the next check tries again. */
export function ifNotSent(next: NextCheck, saved: readonly Saved[]): Saved["told"] {
  if (!next.isNews) return next.told;
  const before = saved.find((s) => s.name === next.name)?.told ?? "ok";
  return next.isOk ? before : "unsent";
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function healthEmail(
  news: readonly Result[],
  extra: string | null,
  appUrl: string,
): { subject: string; text: string; html: string } {
  const problems = news.filter((n) => !n.isOk);
  const fixed = news.filter((n) => n.isOk);
  const line = (n: Result) => `${CHECKS[n.name]}: ${n.isOk ? "works again" : "PROBLEM"}. ${n.note}`;
  const lines = [...problems.map(line), ...fixed.map(line), ...(extra ? [extra] : [])];
  const link = `${appUrl}/settings/health`;
  const names = (of: readonly Result[]) => of.map((n) => CHECKS[n.name]).join(", ");
  const after = problems.length
    ? "You get one more email when it is fixed, and none in between."
    : "Nothing to do.";
  return {
    subject: problems.length
      ? `RiayahOS problem: ${names(problems)}`
      : fixed.length
        ? `RiayahOS works again: ${names(fixed)}`
        : "RiayahOS works again",
    text: [...lines.map((l) => `- ${l}`), "", after, `System health: ${link}`].join("\n"),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#14332e;max-width:620px"><ul style="padding-left:20px;line-height:1.6">${lines
      .map((l) => `<li>${escapeHtml(l)}</li>`)
      .join(
        "",
      )}</ul><p>${after}</p><p><a href="${escapeHtml(link)}">Open System health</a></p></div>`,
  };
}

/** Every hour, with two more tries. */
export const isHealthTime = (now: Date) => {
  const minute = now.getUTCMinutes();
  return minute >= 7 && minute <= 9;
};
export const isLastTry = (now: Date) => now.getUTCMinutes() === 9;
export const CHECK_EVERY_MS = 50 * 60_000;
/** After this long without a check, the owner hears that there was a gap. */
export const GAP_MS = 100 * 60_000;

/* ---------- the backup ---------- */

export const KEEP_DAYS = 30;
export const BACKUP_FROM_HOUR = 2;
export const BACKUP_TO_HOUR = 6;

export function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
