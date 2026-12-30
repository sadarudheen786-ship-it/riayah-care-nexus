/**
 * The journey's rules in the database (migration 0019), tested on a small local
 * database with every real migration applied. Made-up data only.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

/** What Supabase has before our first migration. */
const SUPABASE = `
  CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions;
  CREATE TABLE auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text,
    raw_user_meta_data jsonb, raw_app_meta_data jsonb, created_at timestamptz DEFAULT now());
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
    $f$ SELECT nullif(current_setting('test.uid', true), '')::uuid $f$;
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  GRANT USAGE ON SCHEMA auth, storage, public TO anon, authenticated, service_role;
  GRANT ALL ON storage.objects TO authenticated, service_role;`;

const sqlFiles = (folder: string) =>
  readdirSync(folder)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(`${folder}/${name}`, "utf8"));

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ADMIN, STAFF, VIEWER] = [uid(1), uid(2), uid(3)];
const HOSPITAL = uid(20);
const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
let caseId = "";

type Row = Record<string, unknown>;
type Who = "staff" | "admin" | "viewer" | "server";

/** Runs one statement as the app does: a signed-in user, or the server. */
async function as(who: Who, sql: string, params: unknown[] = []): Promise<Row[]> {
  const user = { staff: STAFF, admin: ADMIN, viewer: VIEWER, server: "" }[who];
  return db.transaction(async (tx) => {
    await tx.query("SELECT set_config('test.uid', $1, true)", [user]);
    await tx.exec(`SET LOCAL ROLE ${who === "server" ? "service_role" : "authenticated"}`);
    return (await tx.query<Row>(sql, params)).rows;
  });
}
const move = (who: Who, stage: string, reason: string | null = null) =>
  as(who, "SELECT public.move_case_stage($1, $2, $3)", [caseId, stage, reason]);
const stage = async () =>
  (await db.query<Row>("SELECT workflow_stage FROM cases WHERE id = $1", [caseId])).rows[0]
    .workflow_stage;
const audit = async (action: string) =>
  (
    await db.query<{ human_change: Row; changed_by: string | null }>(
      "SELECT human_change, changed_by FROM ai_intake_audit WHERE case_id = $1 AND action = $2 ORDER BY created_at",
      [caseId, action],
    )
  ).rows;
const message = (direction: string, provider = "meta_whatsapp", payload: Row | null = null) =>
  as(
    "server",
    `INSERT INTO communications (case_id, channel, direction, body, provider, provider_payload)
     VALUES ($1, 'whatsapp', $2::comm_direction, 'made-up', $3, $4) RETURNING id`,
    [caseId, direction, provider, payload && JSON.stringify(payload)],
  );
const upload = (type: string, date: string | null = null, by: string | null = uid(12)) =>
  as(
    "server",
    `INSERT INTO documents (case_id, document_type, title, storage_path, uploaded_by, document_date)
     VALUES ($1, $2::document_type, 'made-up.pdf', $3, $4, $5) RETURNING id`,
    [caseId, type, `cases/${caseId}/${type}`, by, date],
  );
/** Puts a lead at a stage, as an existing lead would be. */
const putAt = (at: string) =>
  db.query("UPDATE cases SET workflow_stage = $2, stage_changed_at = now() WHERE id = $1", [
    caseId,
    at,
  ]);
/** Everything on the discharge checklist (migration 0027), all of it made up. */
const finishDischarge = async () => {
  const set = (item: string, state: string, note: string | null, on: string | null = null) =>
    as("staff", "SELECT set_discharge_item($1, $2, $3, $4, $5)", [caseId, item, state, note, on]);
  const soon = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  await upload("final_bill");
  await upload("report_copies");
  await set("fit_to_fly", "requested", null, soon);
  await set("medicines_explained", "done", "On the ward today");
  await set("follow_up_date", "done", null, soon);
  await as("server", "UPDATE discharge_translations SET status = 'sent' WHERE case_id = $1", [
    caseId,
  ]);
};
const quotation = async (needsCheck = false) =>
  (
    await db.query<{ id: string }>(
      "INSERT INTO patient_quotations (case_id, document) VALUES ($1, $2) RETURNING id",
      [caseId, JSON.stringify({ review: { needed: needsCheck, notes: [] } })],
    )
  ).rows[0].id;

describe("the journey in the database", () => {
  before(async () => {
    await db.exec(SUPABASE);
    const files = [...sqlFiles("supabase/migrations"), ...sqlFiles("drizzle/migrations")];
    for (const sql of files) await db.exec(sql.replaceAll("--> statement-breakpoint", ""));
    // The newest ones must be safe to run twice.
    for (const sql of files.slice(-3)) await db.exec(sql);
    await db.exec(`
      INSERT INTO auth.users (id) VALUES ('${ADMIN}'), ('${STAFF}'), ('${VIEWER}');
      INSERT INTO user_roles (user_id, role) VALUES
        ('${ADMIN}', 'admin'), ('${STAFF}', 'coordinator'), ('${VIEWER}', 'viewer')
        ON CONFLICT DO NOTHING;
      INSERT INTO users (id, auth_user_id, email, full_name) VALUES
        ('${uid(11)}', '${ADMIN}', 'admin@example.test', 'Test Admin'),
        ('${uid(12)}', '${STAFF}', 'staff@example.test', 'Test Staff');
      INSERT INTO persons (id, first_name) VALUES ('${uid(30)}', 'Test');
      INSERT INTO hospitals (id, name) VALUES ('${HOSPITAL}', 'Test Hospital');`);
  });
  beforeEach(async () => {
    const rows = await as("server", "INSERT INTO cases (person_id) VALUES ($1) RETURNING id", [
      uid(30),
    ]);
    caseId = rows[0].id as string;
  });

  it("refuses staff a move without proof, a skipped step, and a direct change", async () => {
    await assert.rejects(move("staff", "reports_requested"), /Waiting for: a message sent/);
    await assert.rejects(move("staff", "reports_requested", "please"), /Waiting for/);
    await assert.rejects(move("staff", "medical_review"), /cannot be skipped/);
    await assert.rejects(move("admin", "medical_review", "in a hurry"), /cannot be skipped/);
    await assert.rejects(move("viewer", "reports_requested"), /role cannot/);
    for (const who of ["staff", "admin", "server"] as const) {
      await assert.rejects(
        as(who, "UPDATE cases SET workflow_stage = 'confirmed' WHERE id = $1", [caseId]),
        /only when the proof/,
      );
    }
    await assert.rejects(
      as("staff", "INSERT INTO cases (person_id, workflow_stage) VALUES ($1, 'confirmed')", [
        uid(30),
      ]),
      /starts at/,
    );
    assert.equal(await stage(), "lead_captured");
    // Other changes to the lead still work.
    await as("staff", "UPDATE cases SET status = 'lost' WHERE id = $1", [caseId]);
  });

  it("lets the AI queue take a report that staff uploaded", async () => {
    const add = (source: string) =>
      as(
        "server",
        `INSERT INTO lead_intake_attachments (lead_id, source, external_id, file_name, mime_type, size_bytes, storage_path)
         VALUES ($1, $2, $3, 'made-up.pdf', 'application/pdf', 1, $3) RETURNING id`,
        [caseId, source, `${caseId}-${source}`],
      );
    assert.equal((await add("staff")).length, 1);
    await assert.rejects(add("made_up_source"), /check constraint/);
  });

  it("lets an admin move without proof only with a reason, and saves it", async () => {
    await assert.rejects(move("admin", "reports_requested"), /only with a reason/);
    await assert.rejects(move("admin", "reports_requested", "   "), /only with a reason/);
    await move("admin", "reports_requested", "Asked by phone");
    assert.equal(await stage(), "reports_requested");
    const [row] = await audit("stage_change");
    assert.equal(row.human_change.without_proof, true);
    assert.equal(row.human_change.reason, "Asked by phone");
    assert.equal(row.changed_by, uid(11));
  });

  it("moves by itself, one logged step at a time, when proof arrives", async () => {
    // A message from the patient or an email to a hospital is not a message to the patient.
    await message("incoming");
    await message("outgoing", "resend");
    assert.equal(await stage(), "lead_captured");
    await message("outgoing");
    assert.equal(await stage(), "reports_requested");

    // A photo that the AI has not found to be a report proves nothing.
    await as(
      "server",
      `INSERT INTO documents (case_id, document_type, title, storage_path, notes)
       VALUES ($1, 'medical_report', 'photo.jpg', 'x', 'Received on WhatsApp.')`,
      [caseId],
    );
    const read = (medical: boolean) =>
      as(
        "server",
        `INSERT INTO document_extractions (case_id, processor_key, status, extraction, detected_document_type)
         VALUES ($1, 'whatsapp_report_reader', 'completed', $2, 'medical_report')`,
        [caseId, JSON.stringify({ contains_medical_information: medical })],
      );
    await read(false);
    assert.equal(await stage(), "reports_requested");
    await read(true);
    assert.equal(await stage(), "reports_received");

    const ask = (status: string) =>
      as(
        "server",
        `INSERT INTO hospital_case_emails (case_id, hospital_id, hospital_name, to_email, subject, status)
         VALUES ($1, $2, 'Test Hospital', 'desk@example.test', 's', $3) RETURNING id`,
        [caseId, HOSPITAL, status],
      );
    await ask("failed");
    assert.equal(await stage(), "reports_received");
    // Since migration 0024 the patient's consent comes first.
    const [request] = await ask("sent");
    assert.equal(await stage(), "reports_received");
    await assert.rejects(
      move("staff", "medical_review"),
      /Waiting for: the patient's consent to share the reports\./,
    );
    await as("staff", "SELECT record_phone_consent($1, 'Agreed on the phone')", [caseId]);
    assert.equal(await stage(), "medical_review");

    // "Mark replied" alone is no proof; the hospital's email is.
    await as("server", "UPDATE hospital_case_emails SET status = 'replied' WHERE id = $1", [
      request.id,
    ]);
    assert.equal(await stage(), "medical_review");
    await message("incoming", "resend_inbound", { hospital_case_email_id: request.id });
    assert.equal(await stage(), "hospital_opinion_received");

    const unchecked = await quotation(true);
    await assert.rejects(
      as("staff", "SELECT record_quotation_sent($1, 'pdf')", [unchecked]),
      /Check the quotation/,
    );
    await as("staff", "SELECT record_quotation_sent($1, 'pdf')", [await quotation()]);
    assert.equal(await stage(), "patient_decision");

    const moves = await audit("stage_change");
    assert.deepEqual(
      moves.map((m) => m.human_change.to),
      [
        "reports_requested",
        "reports_received",
        "medical_review",
        "hospital_opinion_received",
        "quotation_sent",
        "patient_decision",
      ],
    );
    assert.ok(moves.every((m) => m.human_change.automatic === true));
    assert.equal(moves.at(-1)!.changed_by, uid(12));
  });

  it("confirms only with a marked patient message and a passport", async () => {
    await putAt("patient_decision");
    const [incoming] = await message("incoming");
    const [outgoing] = await message("outgoing");
    await assert.rejects(
      as("staff", "SELECT mark_patient_confirmation($1)", [outgoing.id]),
      /Lead not found/,
    );
    await as("staff", "SELECT mark_patient_confirmation($1)", [incoming.id]);
    await assert.rejects(move("staff", "confirmed"), /Waiting for: a passport copy uploaded\./);
    await upload("passport");
    assert.equal(await stage(), "confirmed");
    await assert.rejects(
      as("staff", "SELECT mark_patient_confirmation($1, false)", [incoming.id]),
      /Only an admin/,
    );
    const [mark] = await audit("confirmation_marked");
    assert.equal(mark.changed_by, uid(12));
  });

  it("goes from visa to completed on the right files only", async () => {
    await putAt("confirmed");
    await upload("visa_invitation_letter");
    assert.equal(await stage(), "visa_processing");
    await assert.rejects(upload("flight_ticket"), /arrival date/);
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const [ticket] = await upload("flight_ticket", tomorrow);
    assert.equal(await stage(), "travel_booking");
    const tick = (who: Who, item: string, done = true) =>
      as(who, "SELECT set_travel_item($1, $2, $3)", [caseId, item, done]);
    await assert.rejects(tick("staff", "pickup_confirmed"), /The flight is on/);
    await assert.rejects(tick("staff", "flight_ticket_uploaded"), /Upload the file/);
    await tick("staff", "accommodation_booked");
    await db.query("UPDATE documents SET document_date = current_date - 1 WHERE id = $1", [
      ticket.id,
    ]);
    await tick("staff", "pickup_confirmed");
    assert.equal(await stage(), "arrival");
    await assert.rejects(tick("staff", "pickup_confirmed", false), /Only an admin/);

    await upload("opd_note");
    assert.equal(await stage(), "op_consultation");
    await upload("admission_record");
    assert.equal(await stage(), "admission");
    await upload("hospital_update");
    assert.equal(await stage(), "surgery");
    await upload("discharge_summary");
    assert.equal(await stage(), "discharge");
    await message("outgoing");
    assert.equal(await stage(), "discharge", "the checklist is open");
    await finishDischarge();
    assert.equal(await stage(), "follow_up");
    // Completing the journey is for staff to say, once there is a bill or feedback.
    await as("staff", "SELECT record_case_feedback($1, 'Happy', 5)", [caseId]);
    assert.equal(await stage(), "follow_up");
    await move("staff", "closed");
    assert.equal(await stage(), "closed");

    const { rows } = await db.query<Row>(
      "SELECT item, done, done_by, done_at FROM travel_checklist WHERE case_id = $1",
      [caseId],
    );
    assert.equal(rows.length, 4);
    assert.ok(rows.every((row) => row.done && row.done_by === uid(12) && row.done_at));
  });

  it("counts an old hospital update or message for nothing", async () => {
    await putAt("op_consultation");
    await upload("hospital_update");
    await upload("admission_record");
    assert.equal(await stage(), "admission");
    await assert.rejects(move("staff", "surgery"), /since the admission/);
    await putAt("surgery");
    await message("outgoing");
    await upload("discharge_summary");
    assert.equal(await stage(), "discharge");
    await assert.rejects(move("staff", "follow_up"), /since the discharge/);
  });

  it("takes a hospital's UHID and IP number as proof", async () => {
    const save = (who: Who, uhid: string, ip: string | null = null) =>
      as(who, "SELECT save_hospital_patient_id($1, $2, $3, $4)", [caseId, HOSPITAL, uhid, ip]);
    await putAt("hospital_opinion_received");
    await as(
      "server",
      "INSERT INTO case_hospital_id_proposals (case_id, hospital_id, uhid) VALUES ($1, $2, '300-1')",
      [caseId, HOSPITAL],
    );
    await assert.rejects(save("viewer", "300-1"), /role cannot/);
    await assert.rejects(save("staff", " "), /Type the UHID/);
    await save("staff", " 300-1 ");
    const { rows } = await db.query<Row>(
      "SELECT status FROM case_hospital_id_proposals WHERE case_id = $1",
      [caseId],
    );
    assert.equal(rows[0].status, "confirmed");

    // Known since the estimate: it allows the move, but does not make it.
    await putAt("visa_processing");
    await upload("flight_ticket", "2026-01-01");
    assert.equal(await stage(), "travel_booking");
    await move("staff", "arrival");
    assert.equal(await stage(), "arrival");
    await move("staff", "op_consultation");
    await assert.rejects(move("staff", "admission"), /IP number/);
    await save("staff", "300-1", "IP-9");
    assert.equal(await stage(), "admission");
    await assert.rejects(save("staff", "300-1"), /Only an admin/);
    const saved = await audit("hospital_id_saved");
    assert.deepEqual(saved[0].human_change, { hospital: "Test Hospital", uhid: "300-1" });
    assert.equal(saved.length, 2);
  });

  it("moves back only for an admin, and then waits for staff", async () => {
    await message("outgoing");
    await upload("medical_report");
    assert.equal(await stage(), "reports_received");
    await assert.rejects(move("staff", "reports_requested", "wrong file"), /Only an admin/);
    await assert.rejects(move("admin", "reports_requested"), /Type a reason/);
    await move("admin", "reports_requested", "Wrong patient's file");
    await message("outgoing");
    assert.equal(await stage(), "reports_requested");
    await move("staff", "reports_received");
    assert.equal(await stage(), "reports_received");
  });

  it("does not move a lost lead", async () => {
    await as("staff", "UPDATE cases SET status = 'lost' WHERE id = $1", [caseId]);
    await message("outgoing");
    assert.equal(await stage(), "lead_captured");
    await assert.rejects(move("staff", "reports_requested"), /Reopen it first/);
    await as("staff", "UPDATE cases SET status = 'new' WHERE id = $1", [caseId]);
    await move("staff", "reports_requested");
    assert.equal(await stage(), "reports_requested");
  });

  it("lets only admins delete proof, and logs it", async () => {
    const [doc] = await upload("passport");
    const [text] = await message("incoming");
    const remove = "UPDATE documents SET deleted_at = now() WHERE id = $1 RETURNING id";
    assert.equal((await as("staff", remove, [doc.id])).length, 0);
    for (const table of ["documents", "communications", "cases"]) {
      const id = { documents: doc.id, communications: text.id, cases: caseId }[table];
      const gone = await as("staff", `DELETE FROM ${table} WHERE id = $1 RETURNING id`, [id]);
      assert.equal(gone.length, 0, table);
    }
    await assert.rejects(
      as(
        "staff",
        "INSERT INTO communications (channel, direction) VALUES ('whatsapp', 'outgoing')",
      ),
      /permission denied/,
    );
    await assert.rejects(
      as("staff", "UPDATE travel_checklist SET done = true WHERE case_id = $1", [caseId]),
      /permission denied/,
    );
    await assert.rejects(
      as("staff", "SELECT private.write_stage($1, 8, NULL, '{}')", [caseId]),
      /permission denied/,
    );
    await assert.rejects(
      as("staff", "SELECT record_quotation_opened($1)", [caseId]),
      /permission denied/,
    );
    assert.equal((await as("admin", remove, [doc.id])).length, 1);
    const [log] = await audit("document_deleted");
    assert.equal(log.changed_by, uid(11));
    const { rows } = await db.query<Row>(
      "SELECT done FROM travel_checklist WHERE case_id = $1 AND item = 'passport_received'",
      [caseId],
    );
    assert.equal(rows[0].done, false);
    assert.equal((await as("viewer", "SELECT id FROM communications")).length, 0);
    // Deleting the whole lead still works for an admin.
    await as("admin", "DELETE FROM cases WHERE id = $1", [caseId]);
  });

  it("keeps the first and last time a patient opened the link", async () => {
    const id = await quotation();
    await as("server", "SELECT record_quotation_opened($1)", [id]);
    await as("server", "SELECT record_quotation_opened($1)", [id]);
    const rows = await as("staff", "SELECT opens FROM patient_quotation_views");
    assert.equal(rows[0].opens, 2);
    assert.equal((await audit("quotation_opened")).length, 1);
  });

  it("tells the page what is missing", async () => {
    const [row] = await as("staff", "SELECT get_case_journey($1) AS journey", [caseId]);
    const journey = row.journey as Row;
    assert.equal(journey.next, "reports_requested");
    assert.deepEqual(journey.missing, ["a message sent to the patient"]);
    await assert.rejects(as("viewer", "SELECT get_case_journey($1)", [caseId]), /Staff only/);
  });

  it("lets staff see agent drafts and only admins see switches and answers (0020)", async () => {
    const draft = [caseId, `made-up:${caseId}`];
    const add = `INSERT INTO agent_drafts (agent, case_id, kind, reason, text_ar, text_en, round_at, step_day, dedupe_key)
      VALUES ('follow_up', $1, 'message', 'made-up', 'نص', 'text', now(), 1, $2) RETURNING id`;
    await assert.rejects(as("staff", add, draft), /permission denied/);
    await assert.rejects(as("admin", add, draft), /permission denied/);
    await as("server", add, draft);
    await assert.rejects(as("server", add, draft), /duplicate key/);
    const seen = (who: Who) =>
      as(who, "SELECT id FROM agent_drafts WHERE case_id = $1", [caseId]).then((r) => r.length);
    assert.deepEqual([await seen("staff"), await seen("admin"), await seen("viewer")], [1, 1, 0]);
    await assert.rejects(
      as("staff", "UPDATE agent_drafts SET status = 'sent'"),
      /permission denied/,
    );
    // A stage never moves because of a draft.
    assert.equal(await stage(), "lead_captured");

    assert.equal((await as("staff", "SELECT * FROM agent_settings")).length, 0);
    assert.equal((await as("staff", "SELECT * FROM faq_answers")).length, 0);
    assert.equal(
      (await as("staff", "UPDATE agent_settings SET is_on = false RETURNING agent")).length,
      0,
    );
    await assert.rejects(
      as(
        "staff",
        "INSERT INTO faq_answers (question_en, question_ar, answer_en, answer_ar) VALUES ('a','a','a','a')",
      ),
      /row-level security/,
    );
    assert.equal((await as("admin", "SELECT * FROM agent_settings")).length, 2);
    // Run twice, seeded once, and nothing counts as checked yet.
    const answers = await as("admin", "SELECT is_checked FROM faq_answers");
    assert.equal(answers.length, 7);
    assert.ok(answers.every((a) => a.is_checked === false));
    await assert.rejects(
      as("admin", "UPDATE agent_settings SET follow_up_days = '{0,3}'"),
      /check constraint/,
    );
  });

  it("alerts once per message and keeps the coach's tables for staff to read (0021)", async () => {
    const alert = `INSERT INTO urgent_alerts (case_id, message_key, message_at, words)
      VALUES ($1, 'c:made-up', now(), '{bleeding}')`;
    const suggestion = `INSERT INTO reply_suggestions (case_id, message_key, message_at)
      VALUES ($1, 'c:made-up', now())`;
    for (const add of [alert, suggestion]) {
      await assert.rejects(as("staff", add, [caseId]), /permission denied/);
      await as("server", add, [caseId]);
      await assert.rejects(as("server", add, [caseId]), /duplicate key/);
    }
    for (const table of ["urgent_alerts", "reply_suggestions"]) {
      const seen = (who: Who) =>
        as(who, `SELECT id FROM ${table} WHERE case_id = $1`, [caseId]).then((r) => r.length);
      assert.deepEqual([await seen("staff"), await seen("admin"), await seen("viewer")], [1, 1, 0]);
    }
    await assert.rejects(
      as("server", "UPDATE reply_suggestions SET status = 'ready' WHERE case_id = $1", [caseId]),
      /check constraint/,
    );
    assert.equal(await stage(), "lead_captured");
  });
});
