/**
 * Shared helpers for the migration tools. Secrets are typed into the terminal
 * with hidden input and are never written to disk, logged or echoed.
 */

import readline from "node:readline";
import pg from "pg";

/** The new Supabase project RiayahOS is moving to. */
export const TARGET_PROJECT_REF = "pjxslqnjnpghyxwwbsus";
/** The Lovable Cloud project. Tools that write must never connect to it. */
export const LOVABLE_PROJECT_REF = "ilwusalvywzkmbxgeryk";

export function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    if (hidden) {
      // Print the question, then a "*" per typed character instead of the character.
      rl._writeToOutput = (text) => {
        if (text.includes(question)) rl.output.write(text);
        else if (text === "\r\n" || text === "\n") rl.output.write(text);
        else rl.output.write("*");
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

/**
 * Ask for the Supabase "Session pooler" connection string and the database
 * password, and return a connected pg client for the TARGET project only.
 */
export async function connectToTarget() {
  console.log(
    [
      "",
      "In Supabase: open the RiayahOS project → click 'Connect' (top bar) →",
      "'Connection String' tab → Method: 'Session pooler' → copy the URI.",
      "It looks like: postgresql://postgres.<ref>:[YOUR-DATABASE-PASSWORD]@aws-...pooler.supabase.com:5432/postgres",
      "",
    ].join("\n"),
  );
  const uri = await ask(
    "Paste the Session pooler URI (with the password placeholder still in it): ",
  );
  if (!uri.startsWith("postgres")) throw new Error("That doesn't look like a postgresql:// URI.");
  if (uri.includes(LOVABLE_PROJECT_REF)) {
    throw new Error(
      "This is the Lovable Cloud database. This tool only writes to the new project.",
    );
  }
  if (!uri.includes(TARGET_PROJECT_REF)) {
    throw new Error(`This URI is not for the new RiayahOS project (${TARGET_PROJECT_REF}).`);
  }

  // Supabase has used both [YOUR-PASSWORD] and [YOUR-DATABASE-PASSWORD] as the placeholder.
  const placeholder = uri.match(/\[YOUR-[A-Z-]*PASSWORD\]/);
  if (!placeholder) {
    throw new Error(
      "Paste the URI exactly as Supabase shows it, with the [YOUR-...PASSWORD] placeholder still in it. " +
        "The tool asks for the password separately.",
    );
  }
  const password = await ask("Database password (hidden): ", { hidden: true });
  if (!password) throw new Error("No password entered.");
  const connectionString = uri.replace(placeholder[0], encodeURIComponent(password));

  const client = new pg.Client({
    connectionString,
    // Supabase requires TLS. The traffic is encrypted; the pooler certificate is not pinned here.
    ssl: { rejectUnauthorized: false },
    application_name: "riayahos-migration",
  });
  await client.connect();
  return client;
}

/** Columns, enums and functions in the public schema. Structure only, no row data. */
export async function snapshotPublicSchema(client) {
  const columns = await client.query(`
    select c.table_name, c.column_name, c.data_type, c.udt_name, c.is_nullable
    from information_schema.columns c
    join information_schema.tables t
      on t.table_schema = c.table_schema and t.table_name = c.table_name
    where c.table_schema = 'public' and t.table_type in ('BASE TABLE', 'VIEW')
    order by c.table_name, c.ordinal_position`);
  const enums = await client.query(`
    select t.typname as enum_name, e.enumlabel as value
    from pg_type t
    join pg_enum e on e.enumtypid = t.oid
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public'
    order by t.typname, e.enumsortorder`);
  const functions = await client.query(`
    select distinct p.proname as name
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
    order by 1`);

  const tables = {};
  for (const row of columns.rows) {
    (tables[row.table_name] ??= {})[row.column_name] = {
      type: row.data_type === "USER-DEFINED" ? row.udt_name : row.data_type,
      nullable: row.is_nullable === "YES",
    };
  }
  const enumMap = {};
  for (const row of enums.rows) (enumMap[row.enum_name] ??= []).push(row.value);

  return { tables, enums: enumMap, functions: functions.rows.map((r) => r.name) };
}
