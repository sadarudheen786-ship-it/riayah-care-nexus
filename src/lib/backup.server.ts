/**
 * The nightly backup: every main table as JSON files in a private R2 bucket at Cloudflare,
 * kept for 30 days, and read back in the same night to be sure that it can be restored. The
 * bucket has no public address and no page of the app hands out a file. It works in small
 * steps, a few tables each minute, so that no run gets too long. Never logs what is in them.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { indiaDayRange } from "./command-center";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate } from "./india-week";
import { BACKUP_FROM_HOUR, BACKUP_TO_HOUR, KEEP_DAYS, type BackupState } from "./system-health";

type Row = Record<string, unknown>;
type R2Bucket = {
  put(key: string, value: string, options?: unknown): Promise<unknown>;
  get(key: string): Promise<{ text(): Promise<string> } | null>;
  list(options: { cursor?: string }): Promise<{
    objects: { key: string }[];
    truncated: boolean;
    cursor?: string;
  }>;
  delete(keys: string[]): Promise<void>;
};

/** The Worker's `BACKUPS` binding (wrangler.json), once R2 is switched on at Cloudflare. */
function bucket(): R2Bucket | null {
  const env = (globalThis as { __env__?: Record<string, unknown> }).__env__;
  const place = env?.BACKUPS as R2Bucket | undefined;
  return place && typeof place.put === "function" ? place : null;
}
export const hasBackupPlace = () => bucket() !== null;

type SavedTable = {
  table: string;
  keys: string[];
  /** Null until it is exported. */
  files: number | null;
  rows: number;
  bytes: number;
  /** How many rows came back in the test. Null until it is tested. */
  restored: number | null;
};

const PAGE = 1000;
const ROWS_PER_FILE = 5000;
/** A run stops after this long and goes on a minute later. */
const STEP_MS = 20_000;
/** Cloudflare's free plan allows 50 requests to other services in one run. */
const TABLES_PER_STEP = 20;
const MAX_TRIES = 5;
const BUSY_MS = 5 * 60_000;

const fileName = (day: string, table: string, n: number) =>
  `${day}/${table}-${String(n).padStart(3, "0")}.json`;

async function exportTable(
  admin: SupabaseClient,
  place: R2Bucket,
  day: string,
  { table, keys }: SavedTable,
): Promise<SavedTable> {
  let files = 0;
  let rows = 0;
  let bytes = 0;
  let expected = 0;
  let waiting: unknown[] = [];
  const write = async () => {
    const body = JSON.stringify({ table, day, rows: waiting });
    files += 1;
    await place.put(fileName(day, table, files), body, {
      httpMetadata: { contentType: "application/json" },
    });
    bytes += new TextEncoder().encode(body).byteLength;
    waiting = [];
  };
  for (let from = 0; ; from += PAGE) {
    let query = admin.from(table).select("*", from ? undefined : { count: "exact" });
    for (const key of keys) query = query.order(key);
    const { data, error, count } = await query.range(from, from + PAGE - 1);
    if (error) throw new Error(`The table ${table} could not be read.`);
    if (!from) expected = count ?? 0;
    const page = (data ?? []) as unknown[];
    waiting.push(...page);
    rows += page.length;
    if (waiting.length >= ROWS_PER_FILE) await write();
    if (page.length < PAGE) break;
  }
  if (waiting.length || !files) await write();
  if (rows < expected) throw new Error(`Only ${rows} of ${expected} rows of ${table} were read.`);
  return { table, keys, files, rows, bytes, restored: null };
}

/** Reads the files back into memory, as a real restore would, and counts the rows. */
async function testRestore(place: R2Bucket, day: string, saved: SavedTable): Promise<number> {
  let rows = 0;
  for (let n = 1; n <= saved.files!; n += 1) {
    const file = await place.get(fileName(day, saved.table, n));
    if (!file) throw new Error(`A file of ${saved.table} is missing.`);
    let content: { table?: unknown; rows?: unknown };
    try {
      content = JSON.parse(await file.text()) as typeof content;
    } catch {
      throw new Error(`A file of ${saved.table} cannot be read.`);
    }
    if (content.table !== saved.table || !Array.isArray(content.rows)) {
      throw new Error(`A file of ${saved.table} is not right.`);
    }
    rows += content.rows.length;
  }
  if (rows !== saved.rows) {
    throw new Error(`${saved.table}: ${rows} of ${saved.rows} rows came back.`);
  }
  return rows;
}

/** Only files of this backup, "2026-12-30/…", and only when they are too old. */
async function deleteOld(place: R2Bucket, day: string): Promise<void> {
  const first = addDays(day, 1 - KEEP_DAYS);
  const old: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await place.list({ cursor });
    old.push(
      ...page.objects
        .map((o) => o.key)
        .filter((key) => /^\d{4}-\d{2}-\d{2}\//.test(key) && key.slice(0, 10) < first),
    );
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  for (let i = 0; i < old.length; i += 500) await place.delete(old.slice(i, i + 500));
}

function isBackupTime(now: Date): boolean {
  const hour = (now.getTime() - Date.parse(indiaDayRange(now).start)) / 3_600_000;
  return hour >= BACKUP_FROM_HOUR && hour < BACKUP_TO_HOUR;
}

/** One step of tonight's backup. Called every minute between 02:00 and 06:00 India time. */
export async function runBackupStep(
  admin: SupabaseClient,
  now = new Date(),
): Promise<"off" | "daytime" | "done" | "busy" | "working" | "ok" | "failed"> {
  const place = bucket();
  if (!place) return "off";
  if (!isBackupTime(now)) return "daytime";
  const day = indiaDate(now);
  const table = () => admin.from("backup_runs");
  const found = await table().select("status").eq("day", day);
  if (found.error) {
    if (isMissingSchemaError(found.error)) return "off";
    throw found.error;
  }
  const status = ((found.data ?? []) as Row[])[0]?.status;
  if (status === "ok" || status === "failed") return "done";
  if (!status) {
    const { error } = await table().upsert(
      { day, started_at: now.toISOString() },
      { onConflict: "day", ignoreDuplicates: true },
    );
    if (error) throw error;
  }
  const { data: claimed, error: claimError } = await table()
    .update({ busy_since: now.toISOString() })
    .eq("day", day)
    .in("status", ["exporting", "testing"])
    .or(`busy_since.is.null,busy_since.lt.${new Date(now.getTime() - BUSY_MS).toISOString()}`)
    .select("status, tables, attempts");
  if (claimError) throw claimError;
  const run = ((claimed ?? []) as Row[])[0];
  if (!run) return "busy";

  let tables = run.tables as SavedTable[];
  let state = run.status as "exporting" | "testing" | "ok" | "failed";
  let attempts = Number(run.attempts);
  let note: string | null = null;
  const started = Date.now();
  let done = 0;
  const hasTime = () => done < TABLES_PER_STEP && Date.now() - started < STEP_MS;
  try {
    if (!tables.length) {
      const { data, error } = await admin.rpc("backup_tables");
      if (error || !(data as Row[] | null)?.length)
        throw new Error("The list of tables is missing.");
      tables = (data as Row[]).map((t) => ({
        table: t.table_name as string,
        keys: t.key_columns as string[],
        files: null,
        rows: 0,
        bytes: 0,
        restored: null,
      }));
    }
    for (let i = 0; state === "exporting" && i < tables.length && hasTime(); i += 1) {
      if (tables[i].files !== null) continue;
      tables[i] = await exportTable(admin, place, day, tables[i]);
      done += 1;
    }
    if (tables.every((t) => t.files !== null)) state = "testing";
    for (let i = 0; state === "testing" && i < tables.length && hasTime(); i += 1) {
      if (tables[i].restored !== null) continue;
      tables[i].restored = await testRestore(place, day, tables[i]);
      done += 1;
    }
    if (tables.every((t) => t.restored !== null)) {
      state = "ok";
      // The backup is good also when an old one could not be deleted; tomorrow tries again.
      await deleteOld(place, day).catch(() => {
        note = "Old backups could not be deleted.";
      });
    }
  } catch (error) {
    attempts += 1;
    note = error instanceof Error ? error.message.slice(0, 500) : "It did not work.";
    if (attempts >= MAX_TRIES) state = "failed";
  }
  const isFinished = state === "ok" || state === "failed";
  const total = (key: "rows" | "bytes") => tables.reduce((sum, t) => sum + t[key], 0);
  const { error } = await table()
    .update({
      status: state,
      tables,
      row_count: total("rows"),
      bytes: total("bytes"),
      attempts,
      note,
      busy_since: null,
      finished_at: isFinished ? new Date().toISOString() : null,
    })
    .eq("day", day);
  if (error) throw error;
  return isFinished ? (state as "ok" | "failed") : "working";
}

export async function loadBackupState(admin: SupabaseClient): Promise<BackupState> {
  const { data, error } = await admin
    .from("backup_runs")
    .select("day, status, note, finished_at")
    .order("day", { ascending: false })
    .limit(30);
  if (error) throw error;
  const runs = (data ?? []) as Row[];
  return {
    lastOkAt: (runs.find((r) => r.status === "ok")?.finished_at as string | undefined) ?? null,
    last: runs[0]
      ? {
          day: runs[0].day as string,
          status: runs[0].status as string,
          note: (runs[0].note as string | null) ?? null,
        }
      : null,
  };
}
