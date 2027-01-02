/** The hourly checks and the nightly backup, with made-up tables and a pretend bucket. */
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runBackupStep } from "./backup.server";
import {
  backupResult,
  compareChecks,
  cronResult,
  nextTimerNote,
  readTimerPart,
  timerPart,
  emailResult,
  healthEmail,
  ifNotSent,
  isHealthTime,
  sizeText,
  webhookResult,
  type Result,
  type Saved,
} from "./system-health";
import { TIMER_JOBS } from "./timer.server";

const NOW = new Date("2026-12-30T10:07:00Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

describe("the checks", () => {
  it("turns red after too long without a sign", () => {
    assert.equal(webhookResult(ago(23 * 60), NOW).isOk, true);
    assert.equal(webhookResult(ago(25 * 60), NOW).isOk, false);
    assert.equal(webhookResult(null, NOW).isOk, false);
    assert.equal(cronResult({ at: ago(22), note: null }, NOW).isOk, true);
    assert.equal(cronResult({ at: ago(41), note: null }, NOW).isOk, false);
    assert.equal(cronResult(null, NOW).isOk, false);
    // The note of before the five parts.
    assert.equal(cronResult({ at: ago(1), note: "One job in it failed." }, NOW).isOk, true);
  });

  it("looks at the last email only", () => {
    const failed = { at: ago(60), note: "The API key is wrong." };
    const state = (okAt: string | null, f: typeof failed | null, isConfigured = true) =>
      emailResult({ isConfigured, okAt, failed: f });
    assert.equal(state(ago(5), failed).isOk, true);
    assert.equal(state(ago(90), failed).isOk, false);
    assert.match(state(null, failed).note, /API key is wrong/);
    assert.equal(state(null, null).isOk, true);
    assert.equal(state(ago(5), null, false).isOk, false);
  });

  it("knows a missing backup from the first one", () => {
    const last = (status: string) => ({
      day: "2026-12-30",
      status,
      note: "x: 1 of 2 rows came back.",
    });
    assert.equal(backupResult({ lastOkAt: null, last: null }, NOW).isOk, true);
    assert.equal(backupResult({ lastOkAt: null, last: last("testing") }, NOW).isOk, true);
    assert.equal(backupResult({ lastOkAt: ago(600), last: last("ok") }, NOW).isOk, true);
    assert.equal(
      backupResult({ lastOkAt: ago(31 * 60), last: last("exporting") }, NOW).isOk,
      false,
    );
    const failed = backupResult({ lastOkAt: ago(600), last: last("failed") }, NOW);
    assert.equal(failed.isOk, false);
    assert.match(failed.note, /1 of 2 rows/);
  });

  it("emails once for a problem and once when it is fixed", () => {
    const result = (isOk: boolean): Result => ({ name: "ai", isOk, note: "n" });
    let saved: Saved[] = [];
    const run = (isOk: boolean, isMailOk = true) => {
      const [next] = compareChecks(saved, [result(isOk)], NOW);
      const told = !next.isNews || isMailOk ? next.told : ifNotSent(next, saved);
      saved = [{ name: "ai", isOk, since: next.since, told }];
      return next.isNews;
    };
    assert.deepEqual([run(true), run(false), run(false), run(false)], [false, true, false, false]);
    assert.deepEqual([run(true), run(true)], [true, false]);
    // The email about the problem does not go out: it is tried again, and the end is told too.
    assert.deepEqual([run(false, false), run(false, false), run(true, false)], [true, true, true]);
    assert.deepEqual([run(true), run(true)], [true, false]);
  });

  it("writes what is wrong and what works again", () => {
    const email = healthEmail(
      [
        { name: "email", isOk: true, note: "ok" },
        { name: "ai", isOk: false, note: "<limit>" },
      ],
      null,
      "https://example.com",
    );
    assert.equal(email.subject, "RiayahOS problem: Workers AI answers");
    assert.match(email.text, /works again/);
    assert.ok(email.html.includes("&lt;limit&gt;"));
  });

  it("runs at three minutes of the hour", () => {
    const minutes = Array.from({ length: 60 }, (_, m) => m).filter((m) =>
      isHealthTime(new Date(Date.UTC(2026, 11, 30, 5, m))),
    );
    assert.deepEqual(minutes, [7, 8, 9]);
  });
});

type Row = Record<string, unknown>;
/** Just enough of Supabase for the backup. */
function pretend(tables: Record<string, Row[]>) {
  const run: Row[] = [];
  const from = (name: string) => {
    let change: Row | null = null;
    let range = [0, 999];
    const filters: ((r: Row) => boolean)[] = [];
    const rowsOf = () => (name === "backup_runs" ? run : tables[name]);
    const query = {
      select: () => query,
      order: () => query,
      or: () => (filters.push((r) => r.busy_since === null), query),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), query),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), query),
      range: (a: number, b: number) => ((range = [a, b]), query),
      update: (c: Row) => ((change = c), query),
      upsert: (r: Row) => {
        run.push({ status: "exporting", tables: [], attempts: 0, busy_since: null, ...r });
        return Promise.resolve({ error: null });
      },
      then: (done: (v: unknown) => unknown) => {
        const found = rowsOf().filter((r) => filters.every((f) => f(r)));
        if (change) for (const r of found) Object.assign(r, structuredClone(change));
        const data = structuredClone(found.slice(range[0], range[1] + 1));
        return Promise.resolve({ data, error: null, count: found.length }).then(done);
      },
    };
    return query;
  };
  const rpc = async () => ({
    data: Object.keys(tables).map((t) => ({ table_name: t, key_columns: ["id"] })),
    error: null,
  });
  return { admin: { from, rpc } as unknown as SupabaseClient, run };
}
function pretendBucket(files: Map<string, string>) {
  const place = {
    put: async (key: string, value: string) => void files.set(key, value),
    get: async (key: string) => (files.has(key) ? { text: async () => files.get(key)! } : null),
    list: async () => ({ objects: [...files.keys()].map((key) => ({ key })), truncated: false }),
    delete: async (keys: string[]) => keys.forEach((k) => files.delete(k)),
  };
  (globalThis as { __env__?: unknown }).__env__ = { BACKUPS: place };
  return place;
}
// 02:30 in India on 31 December.
const NIGHT = new Date("2026-12-30T21:00:00Z");
const many = (n: number) => Array.from({ length: n }, (_, id) => ({ id, name: "Made up" }));

describe("the backup", () => {
  afterEach(() => {
    delete (globalThis as { __env__?: unknown }).__env__;
  });

  it("does nothing without a bucket or in the daytime", async () => {
    const { admin, run } = pretend({ cases: many(2) });
    assert.equal(await runBackupStep(admin, NIGHT), "off");
    pretendBucket(new Map());
    assert.equal(await runBackupStep(admin, NOW), "daytime");
    assert.equal(run.length, 0);
  });

  it("saves every row, reads all of them back, and keeps 30 days", async () => {
    const old = ["2026-12-01/cases-001.json", "2026-12-02/cases-001.json", "something else"];
    const files = new Map(old.map((key) => [key, "{}"]));
    pretendBucket(files);
    const { admin, run } = pretend({ cases: many(6500), persons: [] });
    assert.equal(await runBackupStep(admin, NIGHT), "ok");
    assert.equal(await runBackupStep(admin, NIGHT), "done");
    assert.deepEqual([...files.keys()].sort(), [
      "2026-12-02/cases-001.json",
      "2026-12-31/cases-001.json",
      "2026-12-31/cases-002.json",
      "2026-12-31/persons-001.json",
      "something else",
    ]);
    const back = JSON.parse(files.get("2026-12-31/cases-002.json")!) as { rows: Row[] };
    assert.equal(back.rows.length, 1500);
    assert.equal(run[0].row_count, 6500);
    assert.deepEqual(
      (run[0].tables as Row[]).map((t) => [t.table, t.rows, t.restored]),
      [
        ["cases", 6500, 6500],
        ["persons", 0, 0],
      ],
    );
  });

  it("takes only a few tables in each run", async () => {
    const files = new Map<string, string>();
    pretendBucket(files);
    const names = Array.from({ length: 45 }, (_, n) => [`table_${n}`, many(1)] as const);
    const { admin } = pretend(Object.fromEntries(names));
    const outcomes: string[] = [];
    while (outcomes.at(-1) !== "ok" && outcomes.length < 9) {
      const before = files.size;
      outcomes.push(await runBackupStep(admin, NIGHT));
      assert.ok(files.size - before <= 20);
    }
    assert.equal(outcomes.length, 5);
    assert.equal(files.size, 45);
  });

  it("fails when rows are missing in what comes back", async () => {
    const files = new Map<string, string>();
    const place = pretendBucket(files);
    place.put = async (key, value) => {
      const content = JSON.parse(value) as { rows: Row[] };
      files.set(key, JSON.stringify({ ...content, rows: content.rows.slice(1) }));
    };
    const { admin, run } = pretend({ cases: many(3) });
    const outcomes: string[] = [];
    for (let i = 0; i < 6; i += 1) outcomes.push(await runBackupStep(admin, NIGHT));
    assert.deepEqual(outcomes, ["working", "working", "working", "working", "failed", "done"]);
    assert.equal(run[0].note, "cases: 2 of 3 rows came back.");
  });

  it("writes sizes in words", () => {
    assert.deepEqual([10, 300_000, 5_500_000].map(sizeText), ["1 KB", "293 KB", "5.2 MB"]);
  });
});

describe("the five parts of the timer", () => {
  const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000);
  const result = (note: string, minutesAgo = 1) =>
    cronResult({ at: at(minutesAgo).toISOString(), note }, NOW);

  it("runs every part once in 15 minutes", () => {
    const parts = Array.from({ length: 20 }, (_, i) =>
      timerPart(new Date(Date.UTC(2027, 0, 2, 8, i * 3))),
    );
    assert.deepEqual(parts.slice(0, 5), [0, 1, 2, 3, 4]);
    assert.deepEqual(parts.slice(5, 10), parts.slice(0, 5));
    assert.deepEqual([readTimerPart("3"), readTimerPart("9"), readTimerPart(null)], [3, 0, 0]);
  });

  it("notices one part that stopped while the others run", () => {
    let note = nextTimerNote("One job in it failed.", 0, null, at(60));
    assert.equal(cronResult({ at: at(60).toISOString(), note }, at(59)).isOk, true);
    for (const part of [0, 1, 2, 4] as const) note = nextTimerNote(note, part, null, at(2));
    const bad = result(note);
    assert.equal(bad.isOk, false);
    assert.match(bad.note, /Not finished since .*: daily brief\.$/);
    assert.equal(result(nextTimerNote(note, 3, null, at(1))).isOk, true);
  });

  it("tells about a job that keeps failing, not about one failure", () => {
    let note = nextTimerNote(null, 3, "daily brief", at(50));
    for (const part of [0, 1, 2, 4] as const) note = nextTimerNote(note, part, null, at(5));
    assert.equal(cronResult({ at: at(45).toISOString(), note }, at(45)).isOk, true);
    note = nextTimerNote(note, 3, "daily brief", at(1));
    assert.match(result(note).note, /Fails since .*: daily brief\.$/);
    assert.equal(result(note).isOk, false);
    assert.equal(result(nextTimerNote(note, 3, null, NOW)).isOk, true);
  });

  it("fits in the database, whatever fails", () => {
    let note: string | null = null;
    for (const part of [0, 1, 2, 3, 4] as const) {
      note = nextTimerNote(note, part, "a job with a very long name that fails", NOW);
    }
    assert.ok(note!.length <= 300);
    for (const jobs of Object.values(TIMER_JOBS)) {
      for (const job of jobs) assert.ok(job.name.length <= 24, job.name);
    }
  });
});
