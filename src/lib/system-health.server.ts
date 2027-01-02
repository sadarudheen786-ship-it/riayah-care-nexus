/**
 * The hourly checks. When something last worked is written down where it happens (the webhook,
 * the timer, the email sender); here it is read, compared and told to the owner. Never logs
 * or keeps message texts, names or numbers.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { hasBackupPlace, loadBackupState } from "./backup.server";
import { isMissingSchemaError } from "./hospital-profile";
import {
  CHECK_EVERY_MS,
  CHECK_NAMES,
  GAP_MS,
  backupResult,
  compareChecks,
  cronResult,
  emailResult,
  healthEmail,
  ifNotSent,
  isLastTry,
  nextTimerNote,
  timeInIndia,
  webhookResult,
  type CheckName,
  type Result,
  type Saved,
  type TimerPart,
} from "./system-health";

type Row = Record<string, unknown>;
type Signal = { at: string; note: string | null };
type SignalName = "webhook" | "cron" | "email_ok" | "email_failed" | "checked";

/** Something worked (or an email failed) just now. Never gets in the way of the work itself. */
export async function noteSignal(
  admin: SupabaseClient,
  name: SignalName,
  note: string | null = null,
): Promise<void> {
  await admin
    .from("system_signals")
    .upsert(
      { name, at: new Date().toISOString(), note: note?.slice(0, 300) ?? null },
      { onConflict: "name" },
    )
    .abortSignal(AbortSignal.timeout(3000))
    .then(undefined, () => undefined);
}

/** One part of the 15-minute timer ended. */
export async function noteTimer(
  admin: SupabaseClient,
  part: TimerPart,
  failedJob: string | null,
): Promise<void> {
  const { data } = await admin
    .from("system_signals")
    .select("note")
    .eq("name", "cron")
    .maybeSingle();
  const note = (data as Row | null)?.note as string | null | undefined;
  await noteSignal(admin, "cron", nextTimerNote(note ?? null, part, failedJob, new Date()));
}

/** For the email sender, which has no database of its own. */
export async function noteEmail(isOk: boolean, note: string | null = null): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as SupabaseClient;
    await noteSignal(admin, isOk ? "email_ok" : "email_failed", note);
  } catch {
    // Only the note is lost.
  }
}

async function readSignals(admin: SupabaseClient): Promise<Map<SignalName, Signal>> {
  const { data, error } = await admin.from("system_signals").select("name, at, note");
  if (error) throw error;
  return new Map(
    ((data ?? []) as Row[]).map((r) => [
      r.name as SignalName,
      { at: r.at as string, note: (r.note as string | null) ?? null },
    ]),
  );
}

/** After a message from WhatsApp. If the timer has stopped, this is what notices it. */
export async function noteWebhook(admin: SupabaseClient, now = new Date()): Promise<void> {
  await noteSignal(admin, "webhook");
  const signals = await readSignals(admin).catch(() => null);
  const checked = signals?.get("checked");
  if (checked && now.getTime() - Date.parse(checked.at) > 2 * GAP_MS) {
    await runHealthCheck(admin, { now });
  }
}

/** The last message we got, for the time before the first signal. */
async function lastMessageAt(admin: SupabaseClient): Promise<string | null> {
  const { data } = await admin
    .from("communications")
    .select("created_at")
    .eq("provider", "meta_whatsapp")
    .eq("direction", "incoming")
    .order("created_at", { ascending: false })
    .limit(1);
  return (((data ?? []) as Row[])[0]?.created_at as string | undefined) ?? null;
}

async function mail(email: ReturnType<typeof healthEmail>, idempotencyKey?: string) {
  const { emailSendingConfigured, sendEmail } = await import("./email/resend.server");
  const { dailyBriefRecipients } = await import("./daily-brief.server");
  const to = dailyBriefRecipients();
  if (!emailSendingConfigured() || !to.length) return false;
  return (await sendEmail({ to, ...email, idempotencyKey })).ok;
}

const appLink = async () => (await import("./daily-brief.server")).appUrl();

/**
 * Checks everything once an hour. `isForced` is the button of the admin: at once, and also
 * between two hours. "off" before migration 0030.
 */
export async function runHealthCheck(
  admin: SupabaseClient,
  { now = new Date(), isForced = false }: { now?: Date; isForced?: boolean } = {},
): Promise<"off" | "skipped" | "ok" | "problem"> {
  let signals: Map<SignalName, Signal>;
  try {
    signals = await readSignals(admin);
  } catch (error) {
    if (isMissingSchemaError(error)) return "off";
    // Nothing can be written down now, so the email service itself makes sure that the same
    // problem is told only once on a day. The first two tries of the hour say nothing.
    if (isLastTry(now) || isForced) {
      const day = now.toISOString().slice(0, 10);
      const down: Result = {
        name: "database",
        isOk: false,
        note: "It did not answer three times. Leads and messages cannot be saved until it does.",
      };
      await mail(healthEmail([down], null, await appLink()), `riayahos-database-down-${day}`);
    }
    return "problem";
  }

  const checked = signals.get("checked") ?? null;
  const pause = checked ? now.getTime() - Date.parse(checked.at) : null;
  if (!isForced && pause !== null && pause < CHECK_EVERY_MS) return "skipped";
  // Claimed first, so that two runs never send the same email.
  const at = now.toISOString();
  const table = () => admin.from("system_signals");
  const { data: claimed, error: claimError } = checked
    ? await table().update({ at }).eq("name", "checked").eq("at", checked.at).select("name")
    : await table()
        .upsert({ name: "checked", at }, { onConflict: "name", ignoreDuplicates: true })
        .select("name");
  if (claimError) throw claimError;
  if (!claimed?.length) return "skipped";

  const { emailSendingConfigured } = await import("./email/resend.server");
  const { testWorkersAi } = await import("./intake/workers-ai.server");
  const [aiProblem, lastMessage, backup] = await Promise.all([
    testWorkersAi(),
    signals.has("webhook") ? null : lastMessageAt(admin),
    hasBackupPlace() ? loadBackupState(admin) : null,
  ]);
  const results: Result[] = [
    webhookResult(signals.get("webhook")?.at ?? lastMessage, now),
    emailResult({
      isConfigured: emailSendingConfigured(),
      okAt: signals.get("email_ok")?.at ?? null,
      failed: signals.get("email_failed") ?? null,
    }),
    cronResult(signals.get("cron") ?? null, now),
    {
      name: "ai",
      isOk: aiProblem === null,
      note: aiProblem?.replace(/\.?$/, ".") ?? `It answered on ${timeInIndia(at)}.`,
    },
    { name: "database", isOk: true, note: `It answered on ${timeInIndia(at)}.` },
    ...(backup ? [backupResult(backup, now)] : []),
  ];

  const { data: savedRows, error: savedError } = await admin
    .from("system_checks")
    .select("name, is_ok, since, told");
  if (savedError) throw savedError;
  const saved = ((savedRows ?? []) as Row[]).map((r): Saved => ({
    name: r.name as CheckName,
    isOk: r.is_ok === true,
    since: r.since as string,
    told: r.told as Saved["told"],
  }));
  const next = compareChecks(saved, results, now);
  const news = next.filter((n) => n.isNews);
  const isTimerOk = results.some((r) => r.name === "cron" && r.isOk);
  const gap =
    checked && pause! > GAP_MS && isTimerOk
      ? `No check could run between ${timeInIndia(checked.at)} and ${timeInIndia(at)}: the database or the timer did not work then. Both work now. Look for messages that came in that time.`
      : null;
  const isSent = news.length || gap ? await mail(healthEmail(news, gap, await appLink())) : true;
  const { error } = await admin.from("system_checks").upsert(
    next.map((n) => ({
      name: n.name,
      is_ok: n.isOk,
      note: n.note.slice(0, 300),
      since: n.since,
      told: isSent ? n.told : ifNotSent(n, saved),
      checked_at: at,
    })),
    { onConflict: "name" },
  );
  if (error) throw error;
  return results.every((r) => r.isOk) ? "ok" : "problem";
}

/* ---------- the page ---------- */

export type HealthPage = {
  checks: { name: CheckName; isOk: boolean; note: string; since: string; checkedAt: string }[];
  /** False while no private place for the files is connected. */
  hasBackupPlace: boolean;
  backups: BackupNight[];
};
export type BackupNight = {
  day: string;
  status: "exporting" | "testing" | "ok" | "failed";
  tables: number;
  rows: number;
  bytes: number;
  restored: number;
  note: string | null;
  finishedAt: string | null;
};

/** Null before migration 0030. */
export async function loadHealthPage(admin: SupabaseClient): Promise<HealthPage | null> {
  const [checks, runs] = await Promise.all([
    admin.from("system_checks").select("name, is_ok, note, since, checked_at"),
    admin
      .from("backup_runs")
      .select("day, status, tables, row_count, bytes, note, finished_at")
      .order("day", { ascending: false })
      .limit(30),
  ]);
  const error = checks.error ?? runs.error;
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  return {
    checks: ((checks.data ?? []) as Row[])
      .map((r) => ({
        name: r.name as CheckName,
        isOk: r.is_ok === true,
        note: r.note as string,
        since: r.since as string,
        checkedAt: r.checked_at as string,
      }))
      .sort((a, b) => CHECK_NAMES.indexOf(a.name) - CHECK_NAMES.indexOf(b.name)),
    hasBackupPlace: hasBackupPlace(),
    backups: ((runs.data ?? []) as Row[]).map((r): BackupNight => {
      const tables = r.tables as { restored: number | null }[];
      return {
        day: r.day as string,
        status: r.status as BackupNight["status"],
        tables: tables.length,
        rows: Number(r.row_count),
        bytes: Number(r.bytes),
        restored: tables.reduce((sum, t) => sum + (t.restored ?? 0), 0),
        note: (r.note as string | null) ?? null,
        finishedAt: (r.finished_at as string | null) ?? null,
      };
    }),
  };
}
