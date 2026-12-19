/**
 * Compare the new project's structure (out/schema-snapshot.json, written by
 * apply-schema) with src/integrations/supabase/types.ts, which Lovable
 * generated from the LIVE Lovable Cloud database. Any difference means the
 * live database has something the migration files don't (or vice versa).
 *
 * Needs no database connection. Run: npm --prefix scripts/migration run compare-schema
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

/** Parse the `public` schema of a Supabase-generated types.ts. */
export function parseGeneratedTypes(source) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((l) => l === "  public: {");
  if (start === -1) throw new Error("Could not find the public schema in types.ts");

  const result = { tables: {}, enums: {}, functions: [] };
  let section = null;
  let table = null;
  let inRow = false;
  let currentEnum = null;

  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line === "  }") break;

    const sectionMatch = line.match(/^ {4}(Tables|Views|Functions|Enums|CompositeTypes): \{/);
    if (sectionMatch) {
      section = sectionMatch[1];
      table = null;
      inRow = false;
      currentEnum = null;
      continue;
    }

    if (section === "Tables" || section === "Views") {
      const tableMatch = line.match(/^ {6}([a-z0-9_]+): \{$/);
      if (tableMatch) {
        table = tableMatch[1];
        result.tables[table] = {};
        inRow = false;
        continue;
      }
      if (/^ {8}Row: \{$/.test(line)) {
        inRow = true;
        continue;
      }
      if (inRow && /^ {8}\}/.test(line)) {
        inRow = false;
        continue;
      }
      const columnMatch = inRow && line.match(/^ {10}([a-z0-9_]+)\??:( |$)/);
      if (columnMatch && table) result.tables[table][columnMatch[1]] = true;
    } else if (section === "Functions") {
      const fnMatch = line.match(/^ {6}([a-z0-9_]+): /);
      if (fnMatch) result.functions.push(fnMatch[1]);
    } else if (section === "Enums") {
      const enumMatch = line.match(/^ {6}([a-z0-9_]+):(.*)$/);
      if (enumMatch) {
        currentEnum = enumMatch[1];
        result.enums[currentEnum] = [...enumMatch[2].matchAll(/"([^"]*)"/g)].map((m) => m[1]);
        continue;
      }
      if (currentEnum && /^ {8}\|/.test(line)) {
        result.enums[currentEnum].push(...[...line.matchAll(/"([^"]*)"/g)].map((m) => m[1]));
      }
    }
  }
  return result;
}

function diff(a, b) {
  const setB = new Set(b);
  return a.filter((x) => !setB.has(x));
}

async function main() {
  const typesSource = await readFile(
    path.join(repoRoot, "src", "integrations", "supabase", "types.ts"),
    "utf8",
  );
  const live = parseGeneratedTypes(typesSource);
  const snapshot = JSON.parse(
    await readFile(path.join(here, "out", "schema-snapshot.json"), "utf8"),
  );
  const problems = [];

  const liveTables = Object.keys(live.tables);
  const newTables = Object.keys(snapshot.tables);
  for (const t of diff(liveTables, newTables)) problems.push(`Table missing in NEW project: ${t}`);
  for (const t of diff(newTables, liveTables)) problems.push(`Extra table in NEW project: ${t}`);

  for (const t of liveTables.filter((x) => snapshot.tables[x])) {
    const liveCols = Object.keys(live.tables[t]);
    const newCols = Object.keys(snapshot.tables[t]);
    for (const c of diff(liveCols, newCols))
      problems.push(`Column missing in NEW project: ${t}.${c}`);
    for (const c of diff(newCols, liveCols))
      problems.push(`Extra column in NEW project: ${t}.${c}`);
  }

  for (const [name, values] of Object.entries(live.enums)) {
    const newValues = snapshot.enums[name];
    if (!newValues) {
      problems.push(`Enum missing in NEW project: ${name}`);
      continue;
    }
    for (const v of diff(values, newValues))
      problems.push(`Enum value missing in NEW project: ${name}.${v}`);
    for (const v of diff(newValues, values))
      problems.push(`Extra enum value in NEW project: ${name}.${v}`);
  }
  for (const name of diff(Object.keys(snapshot.enums), Object.keys(live.enums))) {
    problems.push(`Extra enum in NEW project: ${name}`);
  }

  // types.ts lists only functions exposed to the API; the new project may have more helpers.
  for (const f of diff(live.functions, snapshot.functions))
    problems.push(`Function missing in NEW project: ${f}`);

  console.log(
    `Live (types.ts): ${liveTables.length} tables/views, ${Object.keys(live.enums).length} enums, ${live.functions.length} API functions.`,
  );
  console.log(
    `New project:     ${newTables.length} tables/views, ${Object.keys(snapshot.enums).length} enums, ${snapshot.functions.length} functions.`,
  );
  if (problems.length === 0) {
    console.log(
      "\nMATCH: the new database has the same tables, columns, enums and API functions as Lovable's.",
    );
  } else {
    console.log(`\n${problems.length} difference(s):`);
    for (const p of problems) console.log(`  - ${p}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Stopped: ${error.message}`);
    process.exitCode = 1;
  });
}
