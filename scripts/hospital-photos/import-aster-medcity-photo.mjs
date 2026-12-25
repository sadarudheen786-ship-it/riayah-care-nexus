#!/usr/bin/env node
/**
 * One-off: put the Wikimedia Commons photo of Aster Medcity's entrance on its
 * hospital profile. Run it once, after migration 0014 is applied.
 *
 *   node scripts/hospital-photos/import-aster-medcity-photo.mjs           # import
 *   node scripts/hospital-photos/import-aster-medcity-photo.mjs --check   # Commons only, no Supabase
 *
 * Reads SUPABASE_URL from .env.local and asks for the service-role key in a
 * hidden prompt (it is never stored or printed). Changes exactly one row:
 * the hospital named like "Aster Medcity". No dependencies; Node 18+.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

const PROJECT_REF = "pjxslqnjnpghyxwwbsus";
const BUCKET = "hospital-photos";
const FILE_TITLE = "File:Aster_Medcity_Hospital_Entrance.jpg";
const SOURCE_URL = "https://commons.wikimedia.org/wiki/File:Aster_Medcity_Hospital_Entrance.jpg";
const EXPECTED_LICENSE = "CC BY-SA 4.0";
const WIDTH = 1600;
const USER_AGENT = "RiayahOS-hospital-photo-import/1.0 (one-off script)";

const checkOnly = process.argv.includes("--check");

function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

function plainText(html) {
  return String(html ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

async function commonsPhoto() {
  const api = new URL("https://commons.wikimedia.org/w/api.php");
  api.search = new URLSearchParams({
    action: "query",
    titles: FILE_TITLE,
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: String(WIDTH),
    format: "json",
  }).toString();
  const res = await fetch(api, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) fail(`Wikimedia Commons answered ${res.status}.`);
  const json = await res.json();
  const page = Object.values(json?.query?.pages ?? {})[0];
  const info = page?.imageinfo?.[0];
  if (!info) fail("The file was not found on Wikimedia Commons.");
  const meta = info.extmetadata ?? {};
  const license = plainText(meta.LicenseShortName?.value);
  const author = plainText(meta.Artist?.value);
  if (license !== EXPECTED_LICENSE)
    fail(`Expected licence ${EXPECTED_LICENSE}, found "${license}".`);
  if (!author) fail("The file page names no author.");
  const imageUrl = info.thumburl || info.url;
  if (!imageUrl) fail("No image address in the Commons answer.");

  const image = await fetch(imageUrl, { headers: { "User-Agent": USER_AGENT } });
  if (!image.ok) fail(`Downloading the photo failed (${image.status}).`);
  const bytes = new Uint8Array(await image.arrayBuffer());
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!isJpeg) fail("The download is not a JPEG.");
  if (bytes.byteLength > 5 * 1024 * 1024) fail("The photo is over the bucket's 5 MB limit.");

  return {
    bytes,
    author,
    license,
    credit: `Photo: ${author} / Wikimedia Commons, ${license}`,
  };
}

function readEnvLocal() {
  const env = {};
  let text = "";
  try {
    text = readFileSync(resolve(process.cwd(), ".env.local"), "utf8");
  } catch {
    fail("Run this from the project folder (no .env.local found).");
  }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

function askHidden(question) {
  return new Promise((resolveAnswer) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = rl._writeToOutput.bind(rl);
    let prompted = false;
    rl._writeToOutput = (s) => {
      if (!prompted) {
        write(s);
        prompted = true;
      }
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolveAnswer(answer.trim());
    });
  });
}

async function main() {
  console.log("Reading the photo's details from Wikimedia Commons…");
  const photo = await commonsPhoto();
  console.log(`  Author:  ${photo.author}`);
  console.log(`  Licence: ${photo.license}`);
  console.log(`  Size:    ${(photo.bytes.byteLength / 1024).toFixed(0)} KB (JPEG)`);
  console.log(`  Credit:  ${photo.credit}`);
  if (checkOnly) {
    console.log("\n✓ Check only: nothing was uploaded or changed.");
    return;
  }

  const env = readEnvLocal();
  const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  if (!supabaseUrl.includes(PROJECT_REF))
    fail(`SUPABASE_URL in .env.local is not project ${PROJECT_REF}.`);

  const key = await askHidden("Supabase service-role (secret) key: ");
  if (!key) fail("No key entered.");
  const auth = key.startsWith("sb_secret_")
    ? { apikey: key }
    : { apikey: key, Authorization: `Bearer ${key}` };

  const find = await fetch(
    `${supabaseUrl}/rest/v1/hospitals?select=id,name,photo_path&deleted_at=is.null&name=ilike.*aster*medcity*`,
    { headers: auth },
  );
  if (find.status === 400)
    fail("The hospitals table has no photo_path column yet: apply migration 0014 first.");
  if (!find.ok) fail(`Looking up the hospital failed (${find.status}).`);
  const rows = await find.json();
  if (rows.length !== 1)
    fail(`Expected one hospital named like "Aster Medcity", found ${rows.length}.`);
  const hospital = rows[0];
  console.log(`\nHospital: ${hospital.name}`);

  const path = `${hospital.id}/aster-medcity-entrance.jpg`;
  const upload = await fetch(`${supabaseUrl}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "image/jpeg", "x-upsert": "true", "Cache-Control": "3600" },
    body: photo.bytes,
  });
  if (!upload.ok) {
    const body = await upload.text();
    if (/bucket not found/i.test(body))
      fail("The hospital-photos bucket does not exist: apply migration 0014 first.");
    fail(`Upload failed (${upload.status}).`);
  }
  console.log(`  Uploaded to ${BUCKET}/${path}`);

  const update = await fetch(`${supabaseUrl}/rest/v1/hospitals?id=eq.${hospital.id}`, {
    method: "PATCH",
    headers: { ...auth, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({
      photo_path: path,
      photo_source_url: SOURCE_URL,
      photo_credit: photo.credit,
    }),
  });
  if (!update.ok) fail(`Saving the photo on the hospital failed (${update.status}).`);

  if (hospital.photo_path && hospital.photo_path !== path) {
    await fetch(`${supabaseUrl}/storage/v1/object/${BUCKET}/${hospital.photo_path}`, {
      method: "DELETE",
      headers: auth,
    });
    console.log(`  Removed the previous photo (${hospital.photo_path})`);
  }
  console.log("\n✓ Done. Aster Medcity now has its photo and credit line.");
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
