/**
 * Build the RiayahOS database structure in the NEW Supabase project.
 *
 * Applies every migration in the repo, in the order they were applied on
 * Lovable Cloud: supabase/migrations (by timestamp), then drizzle/migrations
 * (0000 → 0008). Creates the private `patient-intake` storage bucket. Copies
 * no data. Safe to re-run: finished files are recorded and skipped.
 *
 * Run from the repo root:  npm --prefix scripts/migration run apply-schema
 */

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { connectToTarget, snapshotPublicSchema } from "./lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const OUT_DIR = path.join(here, "out");

// `ALTER TYPE … ADD VALUE` must commit before the new value is used, so these
// statements run on their own before the rest of their file.
const ADD_ENUM_VALUE = /^\s*ALTER\s+TYPE\s[^;]*\sADD\s+VALUE\s[^;]*;\s*$/gim;

async function migrationFiles() {
  const supabaseDir = path.join(repoRoot, "supabase", "migrations");
  const drizzleDir = path.join(repoRoot, "drizzle", "migrations");
  const supabaseFiles = (await readdir(supabaseDir)).filter((f) => f.endsWith(".sql")).sort();
  const drizzleFiles = (await readdir(drizzleDir)).filter((f) => f.endsWith(".sql")).sort();
  return [
    ...supabaseFiles.map((f) => ({ name: `supabase/${f}`, file: path.join(supabaseDir, f) })),
    ...drizzleFiles.map((f) => ({ name: `drizzle/${f}`, file: path.join(drizzleDir, f) })),
  ];
}

async function main() {
  const client = await connectToTarget();
  try {
    const info = await client.query("select current_database() as db, version() as version");
    console.log(`\nConnected to ${info.rows[0].db} (${info.rows[0].version.split(",")[0]}).`);

    await client.query(`
      create schema if not exists riayah_meta;
      revoke all on schema riayah_meta from public, anon, authenticated;
      create table if not exists riayah_meta.applied_migrations (
        name text primary key,
        applied_at timestamptz not null default now()
      );`);

    const applied = new Set(
      (await client.query("select name from riayah_meta.applied_migrations")).rows.map(
        (r) => r.name,
      ),
    );
    if (applied.size === 0) {
      const existing = await client.query(
        "select count(*)::int as n from information_schema.tables where table_schema = 'public'",
      );
      if (existing.rows[0].n > 0) {
        throw new Error(
          `The public schema already has ${existing.rows[0].n} table(s). Stopping so nothing is mixed up. Tell Claude.`,
        );
      }
    }

    const files = await migrationFiles();
    console.log(`\n${files.length} migration files, ${applied.size} already applied.\n`);

    for (const { name, file } of files) {
      if (applied.has(name)) {
        console.log(`  skip  ${name}`);
        continue;
      }
      const sql = await readFile(file, "utf8");
      const enumStatements = sql.match(ADD_ENUM_VALUE) ?? [];
      const body = sql.replace(ADD_ENUM_VALUE, "");

      try {
        for (const statement of enumStatements) await client.query(statement);
        await client.query("begin");
        await client.query(body);
        await client.query("insert into riayah_meta.applied_migrations (name) values ($1)", [name]);
        await client.query("commit");
        console.log(`  done  ${name}`);
      } catch (error) {
        await client.query("rollback").catch(() => {});
        console.error(`\n  FAILED  ${name}`);
        console.error(`  ${error.message}`);
        if (error.position) console.error(`  (at character ${error.position} of the file)`);
        console.error("\nNothing from this file was kept. Send this error to Claude.");
        process.exitCode = 1;
        return;
      }
    }

    await client.query(`
      insert into storage.buckets (id, name, public)
      values ('patient-intake', 'patient-intake', false)
      on conflict (id) do update set public = false`);
    console.log("\n  done  private storage bucket 'patient-intake'");

    const snapshot = await snapshotPublicSchema(client);
    await mkdir(OUT_DIR, { recursive: true });
    await writeFile(path.join(OUT_DIR, "schema-snapshot.json"), JSON.stringify(snapshot, null, 2));
    console.log(
      `\nSchema built: ${Object.keys(snapshot.tables).length} tables/views, ` +
        `${Object.keys(snapshot.enums).length} enums, ${snapshot.functions.length} functions.`,
    );
    console.log("Structure saved to scripts/migration/out/schema-snapshot.json (no patient data).");
    console.log("Tell Claude it finished.");
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(`\nStopped: ${error.message}`);
  process.exitCode = 1;
});
