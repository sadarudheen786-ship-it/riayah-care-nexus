/**
 * The rules of migrations 0022 (ads, insights, calls), 0023 (first reply, doctor calls,
 * trust packs), 0024 (consent, quotation checks, ratings, services), 0025 (the public form,
 * the content calendar), 0026 (reviews, complaints), 0027 (arrival, night alerts, discharge,
 * handover), 0028 (staying in touch), 0029 (money, serious complications), 0030 (weekly
 * review, assistant, system health), 0031 (brand kit, training, clinics), 0032 (no consent step)
 * and 0033 (joining leads) in the database, tested on a small local database with every real
 * migration applied. Made-up data only.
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
    .map((name) => ({ name, sql: readFileSync(`${folder}/${name}`, "utf8") }));

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ADMIN, STAFF, VIEWER] = [uid(1), uid(2), uid(3)];
const db = new PGlite({ extensions: { pg_trgm, pgcrypto } });
type Row = Record<string, unknown>;
type Who = "staff" | "admin" | "viewer" | "server";

async function as(who: Who, sql: string, params: unknown[] = []): Promise<Row[]> {
  const user = { staff: STAFF, admin: ADMIN, viewer: VIEWER, server: "" }[who];
  return db.transaction(async (tx) => {
    await tx.query("SELECT set_config('test.uid', $1, true)", [user]);
    await tx.exec(`SET LOCAL ROLE ${who === "server" ? "service_role" : "authenticated"}`);
    return (await tx.query<Row>(sql, params)).rows;
  });
}
const newCase = async () =>
  (await as("server", "INSERT INTO cases (person_id) VALUES ($1) RETURNING id", [uid(30)]))[0]
    .id as string;
const offer = async (caseId: string, status = "draft") =>
  (
    await as(
      "server",
      `INSERT INTO call_offers (case_id, slots, minutes, time_zone, text_ar, text_en, status)
       VALUES ($1, ARRAY[now() + interval '1 day'], 15, 'Asia/Muscat', 'a', 'b', $2) RETURNING id`,
      [caseId, status],
    )
  )[0].id as string;
const call = (offerId: string, caseId: string, from: string, to: string) =>
  as(
    "server",
    "INSERT INTO calls (offer_id, case_id, starts_at, ends_at, time_zone) VALUES ($1, $2, $3, $4, 'Asia/Muscat') RETURNING id",
    [offerId, caseId, from, to],
  );

describe("migrations 0022 to 0033", () => {
  before(async () => {
    await db.exec(SUPABASE);
    const files = [...sqlFiles("supabase/migrations"), ...sqlFiles("drizzle/migrations")];
    const from = files.findIndex(({ name }) => name.startsWith("0022"));
    const run = ({ sql }: { sql: string }) =>
      db.exec(sql.replaceAll("--> statement-breakpoint", ""));
    for (const file of files.slice(0, from)) await run(file);
    await db.exec(`
      INSERT INTO auth.users (id) VALUES ('${ADMIN}'), ('${STAFF}'), ('${VIEWER}');
      INSERT INTO user_roles (user_id, role) VALUES
        ('${ADMIN}', 'admin'), ('${STAFF}', 'coordinator'), ('${VIEWER}', 'viewer')
        ON CONFLICT DO NOTHING;
      INSERT INTO persons (id, first_name) VALUES ('${uid(30)}', 'Test');
      INSERT INTO cases (id, person_id) VALUES ('${uid(40)}', '${uid(30)}');
      INSERT INTO lead_intake_events (id, channel, provider, external_event_id, case_id, raw_payload)
        VALUES ('${uid(41)}', 'whatsapp', 'meta_whatsapp', 'made-up', '${uid(40)}',
        '{"referral":{"source_type":"ad","source_id":"ad-9","headline":"Knee","ctwa_clid":"c"}}');
      INSERT INTO cases (id, person_id) VALUES ('${uid(42)}', '${uid(30)}');
      INSERT INTO hospital_case_emails (case_id, hospital_name, to_email, subject)
        VALUES ('${uid(42)}', 'H', 'h@example.com', 's');
      INSERT INTO lead_attribution (channel, case_id, intake_event_id) VALUES ('whatsapp', '${uid(40)}', '${uid(41)}');`);
    // An earlier lead is there before the migration, which has to be safe to run twice.
    for (const file of files.slice(from)) {
      await run(file);
      await run(file);
    }
  });

  it("fills in the ad of earlier leads", async () => {
    const [row] = await as("server", "SELECT ad_id, ad_name, source_type FROM lead_attribution");
    assert.deepEqual(row, { ad_id: "ad-9", ad_name: "Knee", source_type: "ad" });
  });

  it("joins an Instagram lead with the lead of the same person, by staff only", async () => {
    const one = async (sql: string, params: unknown[]) => (await as("server", sql, params))[0];
    const lead = async (name: string, provider: string) => {
      const person = await one("INSERT INTO persons (first_name) VALUES ($1) RETURNING id", [name]);
      const row = await one("INSERT INTO cases (person_id) VALUES ($1) RETURNING id, case_number", [
        person.id,
      ]);
      await as(
        "server",
        `INSERT INTO communications (case_id, person_id, channel, direction, body, provider, from_identifier)
         VALUES ($1, $2, 'note', 'incoming', 'hello', $3, 'account-1')`,
        [row.id, person.id, provider],
      );
      return { id: row.id as string, number: row.case_number, person: person.id as string };
    };
    const join = (who: Who, from: string, into: string) =>
      as(who, "SELECT public.join_social_lead($1, $2)", [from, into]);
    const known = await lead("Known", "meta_whatsapp");
    const social = await lead("Same", "meta_instagram");
    await as(
      "server",
      `INSERT INTO lead_intake_events (channel, provider, contact_handle, case_id, person_id)
       VALUES ('instagram', 'meta_instagram', 'account-1', $1, $2)`,
      [social.id, social.person],
    );
    await as(
      "server",
      `INSERT INTO documents (case_id, person_id, document_type, storage_path, title)
       VALUES ($1, $2, 'medical_report', 'made-up/1', 'Report')`,
      [social.id, social.person],
    );

    await assert.rejects(join("viewer", social.id, known.id), /role cannot change/);
    await assert.rejects(join("staff", social.id, social.id), /same lead/);
    await assert.rejects(join("staff", known.id, social.id), /Only a lead from Instagram/);

    await join("staff", social.id, known.id);
    for (const table of ["communications", "lead_intake_events", "documents"]) {
      const rows = await as("server", `SELECT person_id FROM ${table} WHERE case_id = $1`, [
        known.id,
      ]);
      assert.equal(rows.length, table === "communications" ? 2 : 1, table);
      assert.ok(
        rows.every((r) => r.person_id === known.person),
        table,
      );
    }
    // Hidden, not deleted.
    const old = await one("SELECT deleted_at FROM cases WHERE id = $1", [social.id]);
    const person = await one("SELECT deleted_at FROM persons WHERE id = $1", [social.person]);
    assert.ok(old.deleted_at && person.deleted_at);
    const log = await one(
      "SELECT human_change->>'from' AS lead FROM ai_intake_audit WHERE case_id = $1 AND action = 'leads_joined'",
      [known.id],
    );
    assert.equal(log.lead, social.number);

    await as(
      "server",
      "INSERT INTO app_settings (key, value) VALUES ('social_messages', '{\"human_agent\": true}')",
    );
    await as("server", "DELETE FROM app_settings WHERE key = 'social_messages'");

    // A lead with other work on it keeps everything where it is.
    const busy = await lead("Busy", "meta_page");
    await as(
      "server",
      "INSERT INTO complaint_alerts (case_id, message_key, message_at, reasons) VALUES ($1, 'k', now(), '{angry}')",
      [busy.id],
    );
    await assert.rejects(join("staff", busy.id, known.id), /other work on it already/);
    const kept = await as("server", "SELECT id FROM communications WHERE case_id = $1", [busy.id]);
    assert.equal(kept.length, 1);
  });

  it("shows ad costs, settings and insights to admins only", async () => {
    await as(
      "server",
      "INSERT INTO ad_spend (spent_on, target, target_key, amount) VALUES ('2026-12-01', 'ad', 'ad-9', 50)",
    );
    await as("server", `INSERT INTO app_settings (key, value) VALUES ('calls', '{}')`);
    for (const table of ["ad_spend", "app_settings"]) {
      assert.equal((await as("admin", `SELECT * FROM ${table}`)).length, 1, table);
      for (const who of ["staff", "viewer"] as const) {
        assert.equal((await as(who, `SELECT * FROM ${table}`)).length, 0, `${who} ${table}`);
      }
    }
    await assert.rejects(as("admin", "DELETE FROM ad_spend"), /permission denied/);
    for (const table of ["google_calendar", "insight_readings", "weekly_reports"]) {
      await assert.rejects(as("admin", `SELECT * FROM ${table}`), /permission denied/, table);
    }
  });

  it("keeps one open offer for each lead, and one call at a time", async () => {
    const [first, second] = [await newCase(), await newCase()];
    const a = await offer(first, "booking");
    await assert.rejects(offer(first), /call_offers_one_open/);
    const b = await offer(second, "booking");
    await call(a, first, "2027-01-04T10:00Z", "2027-01-04T10:15Z");
    await assert.rejects(
      call(b, second, "2027-01-04T10:10Z", "2027-01-04T10:25Z"),
      /calls_no_overlap/,
    );
    // Right after the first one is fine, and so is the time of a cancelled call.
    const [next] = await call(b, second, "2027-01-04T10:15Z", "2027-01-04T10:30Z");
    await as("server", "UPDATE calls SET status = 'cancelled' WHERE id = $1", [next.id]);
    const c = await offer(await newCase(), "booking");
    await call(c, second, "2027-01-04T10:15Z", "2027-01-04T10:30Z");
    assert.ok((await as("staff", "SELECT id FROM calls")).length >= 2);
    await assert.rejects(as("staff", "UPDATE calls SET outcome = 'booked'"), /permission denied/);
  });

  it("reads one run at a time, and one Monday run a week", async () => {
    const run = (week: string | null) =>
      as(
        "server",
        "INSERT INTO insight_runs (from_at, to_at, week_start) VALUES (now(), now(), $1)",
        [week],
      );
    await run("2026-12-28");
    await assert.rejects(run(null), /insight_runs_one_reading/);
    await as("server", "UPDATE insight_runs SET status = 'ready'");
    await assert.rejects(run("2026-12-28"), /week_start/);
    await run(null);
  });

  it("does not approve a playbook reply with an empty text", async () => {
    await assert.rejects(
      as(
        "server",
        "INSERT INTO playbook_items (message_key, worry, situation, text_en, status) VALUES ('c:1', 'price', 's', 'x', 'approved')",
      ),
      /check/,
    );
  });

  const doctorCall = (requestId: string, caseId: string, status: string, startsAt: string | null) =>
    as(
      "server",
      `INSERT INTO doctor_calls (case_id, request_id, hospital_name, slots, time_zone, email_text, status, starts_at, meeting_url)
       VALUES ($1, $2, 'H', ARRAY[now(), now(), now()], 'Asia/Muscat', 'x', $3, $4::timestamptz,
         CASE WHEN $4::timestamptz IS NULL THEN NULL ELSE 'https://zoom.us/j/1' END) RETURNING id`,
      [caseId, requestId, status, startsAt],
    );

  it("keeps one open doctor call for each request, with a time before the patient is told", async () => {
    const caseId = await newCase();
    const [request] = await as(
      "server",
      "INSERT INTO hospital_case_emails (case_id, hospital_name, to_email, subject) VALUES ($1, 'H', 'h@example.com', 's') RETURNING id",
      [caseId],
    );
    const id = request.id as string;
    await assert.rejects(doctorCall(id, caseId, "confirmed", null), /check/);
    const [first] = await doctorCall(id, caseId, "confirmed", "2027-01-04T10:00Z");
    await assert.rejects(doctorCall(id, caseId, "draft", null), /doctor_calls_one_open/);
    await as("server", "UPDATE doctor_calls SET status = 'done' WHERE id = $1", [first.id]);
    await doctorCall(id, caseId, "draft", null);
    assert.equal((await as("staff", "SELECT id FROM doctor_calls")).length, 2);
    assert.equal((await as("viewer", "SELECT id FROM doctor_calls")).length, 0);
    await assert.rejects(as("admin", "DELETE FROM doctor_calls"), /permission denied/);
  });

  it("keeps a review only when the patient agreed", async () => {
    const [feedback] = await as(
      "server",
      "INSERT INTO case_feedback (case_id, feedback) VALUES ($1, 'good') RETURNING id",
      [await newCase()],
    );
    const review = (hasAgreed: boolean) =>
      as(
        "server",
        "INSERT INTO patient_reviews (feedback_id, treatment, text_ar, patient_agreed, approved_at) VALUES ($1, 'knee', 'ممتاز', $2, now())",
        [feedback.id, hasAgreed],
      );
    await assert.rejects(review(false), /check/);
    await review(true);
    await assert.rejects(as("staff", "DELETE FROM patient_reviews"), /permission denied/);
  });

  it("keeps one trust pack draft for each lead, and two extra photos of a hospital", async () => {
    const caseId = await newCase();
    const draft = () =>
      as("server", "INSERT INTO trust_packs (case_id, text_ar) VALUES ($1, 'x')", [caseId]);
    await draft();
    await assert.rejects(draft(), /trust_packs_one_draft/);
    await as("server", "UPDATE trust_packs SET status = 'sent'");
    await draft();
    await assert.rejects(
      as("server", "INSERT INTO hospitals (name, extra_photos) VALUES ('H', '{a,b,c}')"),
      /hospitals_extra_photos_check/,
    );
    await as("server", `INSERT INTO app_settings (key, value) VALUES ('first_reply', '{}')`);
  });

  /** Puts a lead at a stage the way the owner of the database can. */
  const putAt = (caseId: string, stage: string) =>
    db.query("UPDATE cases SET workflow_stage = $2, stage_changed_at = now() WHERE id = $1", [
      caseId,
      stage,
    ]);
  const said = async (caseId: string, direction: string, body: string) =>
    (
      await as(
        "server",
        `INSERT INTO communications (case_id, channel, direction, body, provider)
         VALUES ($1, 'whatsapp', $2::comm_direction, $3, 'meta_whatsapp') RETURNING id`,
        [caseId, direction, body],
      )
    )[0].id as string;
  const consents = (caseId: string) =>
    as("staff", "SELECT * FROM report_consents WHERE case_id = $1", [caseId]);

  it("needs no consent for the medical review, and keeps the old rows", async () => {
    const emailed = async () => {
      const caseId = await newCase();
      await as(
        "server",
        `INSERT INTO hospital_case_emails (case_id, hospital_name, to_email, subject, status)
         VALUES ($1, 'Test Hospital', 'desk@example.test', 's', 'sent')`,
        [caseId],
      );
      await putAt(caseId, "reports_received");
      return caseId;
    };
    const stageOf = async (caseId: string) =>
      (await db.query<Row>("SELECT workflow_stage::text AS s FROM cases WHERE id = $1", [caseId]))
        .rows[0].s;
    const byStaff = await emailed();
    await as("staff", "SELECT move_case_stage($1, 'medical_review')", [byStaff]);
    assert.equal(await stageOf(byStaff), "medical_review");

    // Without the reports sent, the step still waits.
    const unsent = await newCase();
    await putAt(unsent, "reports_received");
    await assert.rejects(
      as("staff", "SELECT move_case_stage($1, 'medical_review')", [unsent]),
      /Waiting for: the reports sent to a hospital\./,
    );

    // A lead that waited only for the consent goes on when the file is applied.
    const [stuck, movedBack] = [await emailed(), await emailed()];
    await db.query("UPDATE cases SET stage_hold = 'medical_review' WHERE id = $1", [movedBack]);
    const rows = async () =>
      (await db.query<Row>("SELECT * FROM report_consents ORDER BY case_id")).rows;
    const before = await rows();
    await db.exec(readFileSync("drizzle/migrations/0032_remove_consent_step.sql", "utf8"));
    assert.equal(await stageOf(stuck), "medical_review");
    assert.equal(await stageOf(movedBack), "reports_received");
    assert.equal(await stageOf(unsent), "reports_received");
    assert.ok(before.length > 0);
    assert.deepEqual(await rows(), before);
  });

  it("still has the leads that were with a hospital before the consent rule", async () => {
    const [old] = await consents(uid(42));
    assert.equal(old.already_sent, true);
    assert.equal(old.given_at, null);
    assert.equal((await consents(uid(40))).length, 0);
    await putAt(uid(42), "reports_received");
    await as("staff", "SELECT move_case_stage($1, 'medical_review')", [uid(42)]);
  });

  it("keeps the patient's yes with the message as proof, once", async () => {
    const caseId = await newCase();
    const yes = () => said(caseId, "incoming", "نعم");
    const reply = async (id: string) =>
      (await as("server", "SELECT record_consent_reply($1, $2, 'نعم') AS ok", [caseId, id]))[0].ok;
    // Nobody asked yet.
    assert.equal(await reply(await yes()), false);
    await as("server", "SELECT record_consent_asked($1, 'Do you agree?')", [caseId]);
    const message = await yes();
    assert.equal(await reply(message), true);
    assert.equal(await reply(await yes()), false);
    const [row] = await consents(caseId);
    assert.equal(row.communication_id, message);
    assert.equal(row.method, "whatsapp");
    assert.equal(row.recorded_by, null);
    await assert.rejects(
      as("staff", "SELECT record_phone_consent($1, 'again')", [caseId]),
      /there already/,
    );
    const log = await db.query<Row>(
      "SELECT human_change ->> 'event' AS event FROM ai_intake_audit WHERE case_id = $1 AND action = 'consent_event' ORDER BY created_at",
      [caseId],
    );
    assert.deepEqual(
      log.rows.map((r) => r.event),
      ["asked", "given"],
    );
  });

  it("lets staff write down a consent with a note, and only admins remove it", async () => {
    const caseId = await newCase();
    const phone = (who: Who, note: string) =>
      as(who, "SELECT record_phone_consent($1, $2)", [caseId, note]);
    await assert.rejects(phone("staff", "  "), /short note/);
    await assert.rejects(phone("viewer", "Agreed"), /role cannot/);
    await phone("staff", "Agreed at 10:00");
    const remove = (who: Who) =>
      as(who, "SELECT remove_report_consent($1, 'Taken back')", [caseId]);
    await assert.rejects(remove("staff"), /Only an admin/);
    await remove("admin");
    assert.equal((await consents(caseId))[0].given_at, null);
    for (const sql of [
      "UPDATE report_consents SET given_at = now()",
      "SELECT record_consent_reply(gen_random_uuid(), gen_random_uuid(), 'yes')",
      "SELECT * FROM proven_services('{}')",
      "DELETE FROM satisfaction_pulses",
      "INSERT INTO service_ticks (case_id, service, note) VALUES (gen_random_uuid(), 'visa', 'x')",
      "DELETE FROM quotation_exceptions",
    ]) {
      await assert.rejects(as("admin", sql), /permission denied/, sql);
    }
    assert.equal((await as("viewer", "SELECT * FROM report_consents")).length, 0);
  });

  it("drafts a question for a rating at each moment, and keeps only the newest draft", async () => {
    const caseId = await newCase();
    const pulses = async () =>
      (
        await as(
          "staff",
          "SELECT moment, status FROM satisfaction_pulses WHERE case_id = $1 ORDER BY created_at, moment",
          [caseId],
        )
      ).map((p) => `${p.moment}:${p.status}`);
    for (const stage of ["arrival", "op_consultation", "admission"]) await putAt(caseId, stage);
    assert.deepEqual(await pulses(), ["arrival:skipped", "consultation:draft"]);
    // Back and forward again makes no second one.
    for (const stage of ["arrival", "op_consultation", "surgery"]) await putAt(caseId, stage);
    assert.deepEqual(await pulses(), [
      "arrival:skipped",
      "consultation:skipped",
      "treatment:draft",
    ]);
  });

  it("does not take the question for a rating as the follow-up message", async () => {
    const caseId = await newCase();
    await db.query(
      "INSERT INTO ai_intake_audit (case_id, action, human_change) VALUES ($1, 'stage_change', $2)",
      [caseId, { to: "discharge" }],
    );
    await putAt(caseId, "discharge");
    const stage = async () =>
      (await db.query<Row>("SELECT workflow_stage FROM cases WHERE id = $1", [caseId])).rows[0]
        .workflow_stage;
    const proven = async () =>
      (await as("server", "SELECT service FROM proven_services(ARRAY[$1]::uuid[])", [caseId])).map(
        (r) => r.service,
      );
    await as("server", "UPDATE satisfaction_pulses SET text_ar = 'من ١ إلى ٥' WHERE case_id = $1", [
      caseId,
    ]);
    await said(caseId, "outgoing", "من ١ إلى ٥");
    assert.equal(await stage(), "discharge");
    assert.deepEqual(await proven(), []);
    await said(caseId, "outgoing", "How is the recovery?");
    // The discharge checklist of 0027 is still open, so an admin needs a reason.
    assert.equal(await stage(), "discharge");
    await as("admin", "SELECT move_case_stage($1, 'follow_up', 'made-up reason')", [caseId]);
    assert.equal(await stage(), "follow_up");
    assert.deepEqual(await proven(), ["followUp"]);
  });

  it("ticks a service with a note, and logs it", async () => {
    const caseId = await newCase();
    const tick = (service: string, isDone: boolean, note: string | null) =>
      as("staff", "SELECT set_case_service($1, $2, $3, $4)", [caseId, service, isDone, note]);
    await assert.rejects(tick("translator", true, ""), /short note/);
    await assert.rejects(tick("massage", true, "x"), /check/);
    await tick("translator", true, "Came along on Monday");
    await tick("translator", false, null);
    assert.equal(
      (await as("staff", "SELECT * FROM service_ticks WHERE case_id = $1", [caseId])).length,
      0,
    );
    const { rows } = await db.query(
      "SELECT 1 FROM ai_intake_audit WHERE case_id = $1 AND action = 'service_event'",
      [caseId],
    );
    assert.equal(rows.length, 2);
  });

  it("records the checkbox of the public form as consent, once", async () => {
    const caseId = await newCase();
    const give = async (words: string) =>
      (
        await as("server", "SELECT record_form_consent($1, NULL, 'Do you agree?', $2) AS ok", [
          caseId,
          words,
        ])
      )[0].ok;
    await assert.rejects(give(" "), /text of the consent is missing/);
    assert.equal(await give("☑ Yes, I agree"), true);
    assert.equal(await give("again"), false);
    const [row] = await consents(caseId);
    assert.equal(row.method, "form");
    assert.equal(row.words, "☑ Yes, I agree");
    assert.equal(row.asked_text, "Do you agree?");
    await assert.rejects(
      as("server", "UPDATE report_consents SET words = NULL WHERE case_id = $1", [caseId]),
      /proof_check/,
    );
    await assert.rejects(
      as("admin", "SELECT record_form_consent($1, NULL, 'a', 'b')", [caseId]),
      /permission denied/,
    );
  });

  it("counts how often the public form was sent", async () => {
    const take = async (key: string) =>
      (await as("server", "SELECT take_form_hit($1, 2, 60) AS ok", [key]))[0].ok;
    assert.deepEqual([await take("a"), await take("a"), await take("a")], [true, true, false]);
    assert.equal(await take("b"), true);
    await as("server", "UPDATE form_hits SET at = now() - interval '61 minutes'");
    assert.equal(await take("a"), true);
    for (const who of ["admin", "staff"] as const) {
      await assert.rejects(as(who, "SELECT * FROM form_hits"), /permission denied/);
      await assert.rejects(as(who, "SELECT take_form_hit('a', 9, 9)"), /permission denied/);
    }
  });

  it("knows the second opinion page as a source", async () => {
    const caseId = await newCase();
    const set = (source: string) =>
      as("server", "UPDATE cases SET source_set = $2 WHERE id = $1", [caseId, source]);
    await set("second_opinion_page");
    await assert.rejects(set("something"), /cases_source_set_check/);
  });

  it("keeps the content calendar: staff read, only the server writes", async () => {
    await as("server", "INSERT INTO content_weeks (week_start) VALUES ('2026-12-28')");
    await assert.rejects(
      as("server", "INSERT INTO content_weeks (week_start) VALUES ('2026-12-29')"),
      /check/,
    );
    const add = (slot: number, day: string, status = "draft") =>
      as(
        "server",
        `INSERT INTO content_posts (week_start, slot, kind, platform, post_on, post_time, topic,
           question_ar, question_en, caption_ar, caption_en, visual, status)
         VALUES ('2026-12-28', $1, 'image', 'instagram', $2, '20:00', 'food', 'a', 'b', 'c', 'd', 'e', $3)`,
        [slot, day, status],
      );
    await add(1, "2026-12-29");
    await assert.rejects(add(1, "2026-12-30"), /unique/);
    await assert.rejects(add(2, "2027-01-04"), /check/);
    // Approved without an admin's approval.
    await assert.rejects(add(2, "2026-12-30", "approved"), /check/);
    assert.equal((await as("staff", "SELECT * FROM content_posts")).length, 1);
    assert.equal((await as("viewer", "SELECT * FROM content_posts")).length, 0);
    await assert.rejects(
      as("admin", "UPDATE content_posts SET status = 'skipped'"),
      /permission denied/,
    );
  });

  /** A made-up patient who has been in aftercare for some days. */
  const homeCase = async (daysAgo: number, phone: string | null = null) => {
    const [person] = await as(
      "server",
      "INSERT INTO persons (first_name, emergency_contact_phone) VALUES ('Test', $1) RETURNING id",
      [phone],
    );
    const [found] = await as("server", "INSERT INTO cases (person_id) VALUES ($1) RETURNING id", [
      person.id,
    ]);
    await putAt(found.id as string, "follow_up");
    await as(
      "server",
      `INSERT INTO ai_intake_audit (case_id, action, human_change, created_at)
       VALUES ($1, 'stage_change', '{"to":"follow_up"}', now() - make_interval(days => $2))`,
      [found.id, daysAgo],
    );
    return found.id as string;
  };
  const draftReviews = () => as("server", "SELECT draft_review_requests(4)");
  const kinds = async (caseId: string) =>
    (
      await as("staff", "SELECT kind FROM review_requests WHERE case_id = $1 ORDER BY kind", [
        caseId,
      ])
    ).map((r) => r.kind);
  const rate = (caseId: string, moment: string, rating: number, hoursAgo: number) =>
    as(
      "server",
      `INSERT INTO satisfaction_pulses (case_id, moment, status, rating, rated_at)
       VALUES ($1, $2, 'sent', $3, now() - make_interval(hours => $4))`,
      [caseId, moment, rating, hoursAgo],
    );
  const raise = async (caseId: string, key: string, reason: string, pulse: string | null = null) =>
    (
      await as(
        "server",
        "SELECT raise_complaint($1, $2, now(), $3, ARRAY['refund'], 'made-up words', NULL, $4) AS ok",
        [caseId, key, reason, pulse],
      )
    )[0].ok;
  const close = async (caseId: string, note: string) =>
    (await as("server", "SELECT close_complaints($1, now(), $2, NULL) AS n", [caseId, note]))[0].n;

  it("asks for a review after the wait, and the companion when a phone is saved", async () => {
    const [ready, early, old, withCompanion] = [
      await homeCase(5),
      await homeCase(2),
      await homeCase(120),
      await homeCase(5, "+968 9000 0001"),
    ];
    await draftReviews();
    await draftReviews();
    assert.deepEqual(await kinds(ready), ["request"]);
    assert.deepEqual(await kinds(early), []);
    assert.deepEqual(await kinds(old), []);
    assert.deepEqual(await kinds(withCompanion), ["companion", "request"]);
    // Staff know better when the patient came home.
    await as("server", "INSERT INTO case_reviews (case_id, home_on) VALUES ($1, now()::date - 9)", [
      early,
    ]);
    await draftReviews();
    assert.deepEqual(await kinds(early), ["request"]);
  });

  it("asks only when the latest rating is good and no complaint is open", async () => {
    const [good, bad, solved, complained] = [
      await homeCase(5),
      await homeCase(5),
      await homeCase(5),
      await homeCase(5),
    ];
    await rate(good, "arrival", 5, 40);
    await rate(bad, "arrival", 5, 40);
    await rate(bad, "discharge", 3, 20);
    await rate(solved, "arrival", 2, 40);
    await rate(solved, "discharge", 4, 20);
    await raise(complained, "c:1", "words");
    await draftReviews();
    assert.deepEqual(await kinds(good), ["request"]);
    for (const caseId of [bad, solved, complained]) assert.deepEqual(await kinds(caseId), []);
    // Solved: the good rating counts now. The other two are still not asked.
    await as("server", "UPDATE satisfaction_pulses SET handled_at = now() WHERE rating <= 3");
    await close(complained, "Called, all fine");
    await draftReviews();
    assert.deepEqual(await kinds(solved), ["request"]);
    for (const caseId of [bad, complained]) assert.deepEqual(await kinds(caseId), []);
    // A complaint takes back a draft that waits.
    await raise(good, "c:2", "angry");
    await draftReviews();
    assert.deepEqual(await kinds(good), []);

    // After a finished journey a message opens a new lead: its complaint counts too.
    const [again] = await as(
      "server",
      "INSERT INTO cases (person_id) SELECT person_id FROM cases WHERE id = $1 RETURNING id",
      [solved],
    );
    await raise(again.id as string, "c:3", "words");
    await draftReviews();
    assert.deepEqual(await kinds(solved), []);
  });

  it("reminds once after seven days, and never after the review was seen", async () => {
    const [quiet, posted] = [await homeCase(20), await homeCase(20)];
    await draftReviews();
    await as(
      "server",
      `UPDATE review_requests SET status = 'sent', decided_at = now() - interval '8 days'
       WHERE case_id IN ($1, $2)`,
      [quiet, posted],
    );
    await as(
      "server",
      "INSERT INTO case_reviews (case_id, posted_on, posted_at) VALUES ($1, 'google', now())",
      [posted],
    );
    await draftReviews();
    assert.deepEqual(await kinds(quiet), ["reminder", "request"]);
    assert.deepEqual(await kinds(posted), ["request"]);
  });

  it("keeps one warning for a message, and closes it with its low rating", async () => {
    const caseId = await homeCase(1);
    await rate(caseId, "discharge", 2, 1);
    const [pulse] = await as("server", "SELECT id FROM satisfaction_pulses WHERE case_id = $1", [
      caseId,
    ]);
    assert.equal(await raise(caseId, "c:9", "words"), true);
    assert.equal(await raise(caseId, "c:9", "rating", pulse.id as string), false);
    assert.equal(await raise(caseId, "c:9", "rating", pulse.id as string), false);
    const [open] = await as("staff", "SELECT * FROM complaint_alerts WHERE case_id = $1", [caseId]);
    assert.deepEqual(open.reasons, ["words", "rating"]);
    await assert.rejects(close(caseId, "  "), /short note/);
    assert.equal(await close(caseId, "Called the family"), 1);
    assert.equal(await close(caseId, "Again"), 0);
    const [solved] = await as(
      "server",
      "SELECT handled_note FROM satisfaction_pulses WHERE id = $1",
      [pulse.id],
    );
    assert.equal(solved.handled_note, "Called the family");
    assert.equal((await as("viewer", "SELECT * FROM complaint_alerts")).length, 0);
    for (const who of ["admin", "staff"] as const) {
      await assert.rejects(as(who, "DELETE FROM complaint_alerts"), /permission denied/);
      await assert.rejects(as(who, "SELECT draft_review_requests(4)"), /permission denied/);
    }
  });

  it("shows a name only with the recorded consent, and the library to admins", async () => {
    const add = (columns: string, values: string) =>
      as(
        "server",
        `INSERT INTO patient_reviews (kind, treatment, ${columns}) VALUES ('google', 'knee', ${values}) RETURNING id`,
      );
    await assert.rejects(add("text_ar, person_name", "'ممتاز', 'Test'"), /name_check/);
    await assert.rejects(add("text_ar, name_agreed", "'ممتاز', true"), /name_check/);
    await assert.rejects(add("text_ar, approved_at", "'ممتاز', now()"), /approved_check/);
    await assert.rejects(add("link", "'https://example.com'"), /words_check/);
    const [review] = await add(
      "text_ar, patient_agreed, consent_method, consent_note, name_agreed, person_name, approved_at",
      "'ممتاز', true, 'phone', 'said yes', true, 'Test', now()",
    );
    assert.equal((await as("staff", "SELECT * FROM patient_reviews")).length, 0);
    assert.ok((await as("admin", "SELECT * FROM patient_reviews")).length > 0);

    // A post with a review that leaves the library goes back to draft.
    await as(
      "server",
      "UPDATE content_posts SET status = 'approved', approved_at = now(), review_id = $1 WHERE slot = 1",
      [review.id],
    );
    await as("server", "DELETE FROM patient_reviews WHERE id = $1", [review.id]);
    const [post] = await as("server", "SELECT status, review_id FROM content_posts WHERE slot = 1");
    assert.deepEqual(post, { status: "draft", review_id: review.id });
  });

  describe("0027: the discharge", () => {
    let caseId = "";
    const file = async (type: string) =>
      (
        await as(
          "server",
          `INSERT INTO documents (case_id, document_type, title, storage_path)
           VALUES ($1, $2::document_type, 'made-up.pdf', $3) RETURNING id`,
          [caseId, type, `cases/${caseId}/${type}`],
        )
      )[0].id as string;
    const set = (item: string, state: string | null, note?: string, days?: number) =>
      as(
        "staff",
        "SELECT set_discharge_item($1, $2, $3, $4, (now() AT TIME ZONE 'Asia/Kolkata')::date + $5::int)",
        [caseId, item, state, note ?? null, days ?? null],
      );
    const list = async () =>
      Object.fromEntries(
        (
          (await as("staff", "SELECT get_discharge_checklist($1) AS list", [caseId]))[0]
            .list as Row[]
        ).map((i) => [i.item, i.state]),
      );
    const missing = async () =>
      (
        (await as("staff", "SELECT get_case_journey($1) AS j", [caseId]))[0].j as {
          missing: string[];
        }
      ).missing;
    const stage = async () =>
      (await db.query<Row>("SELECT workflow_stage FROM cases WHERE id = $1", [caseId])).rows[0]
        .workflow_stage;

    beforeEach(async () => {
      caseId = await newCase();
      await putAt(caseId, "discharge");
      await db.query("UPDATE cases SET stage_changed_at = now() WHERE id = $1", [caseId]);
    });

    it("lists what is missing, and ticks files and notes", async () => {
      assert.deepEqual(await list(), {
        bill_settled: "missing",
        report_copies: "missing",
        fit_to_fly: "missing",
        medical_leave: "not_needed",
        companion_letter: "not_needed",
        medicines_explained: "missing",
        follow_up_date: "missing",
        translation_sent: "missing",
      });
      assert.equal((await missing()).length, 7);
      await file("final_bill");
      await assert.rejects(set("report_copies", "done"), /short note/);
      await set("report_copies", "done", "On a CD");
      await assert.rejects(set("follow_up_date", "done"), /Choose the date/);
      await assert.rejects(set("translation_sent", "done", "x"), /check/);
      await assert.rejects(set("medical_leave", "done", "x"), /Upload the file/);
      await set("medical_leave", "requested");
      const now = await list();
      assert.equal(now.bill_settled, "done");
      assert.equal(now.report_copies, "done");
      assert.equal(now.medical_leave, "missing");
      await file("medical_leave_letter");
      assert.equal((await list()).medical_leave, "done");
      await set("report_copies", null);
      assert.equal((await list()).report_copies, "missing");
    });

    it("needs the fit-to-fly certificate only for a flight within 7 days", async () => {
      await set("fit_to_fly", "requested", undefined, 7);
      assert.match((await missing()).join(), /fit-to-fly certificate/);
      await set("fit_to_fly", "requested", undefined, 8);
      assert.equal((await list()).fit_to_fly, "not_needed");
      await set("fit_to_fly", "requested", undefined, 3);
      await file("fit_to_fly_certificate");
      assert.equal((await list()).fit_to_fly, "done");
    });

    it("moves on by itself once everything is there, and not before", async () => {
      const [first, second] = [await file("discharge_summary"), await file("discharge_summary")];
      await file("final_bill");
      await file("report_copies");
      await set("fit_to_fly", "not_needed", "Stays for two months");
      await set("medicines_explained", "done", "On the ward");
      await set("follow_up_date", "done", undefined, 10);
      const translation = (id: string, status: string, words: string) =>
        as(
          "server",
          "UPDATE discharge_translations SET status = $2, text_ar = $3 WHERE document_id = $1",
          [id, status, words],
        );
      await translation(first, "sent", "ملخص");
      assert.equal((await list()).translation_sent, "missing", "one page is still open");
      await translation(second, "skipped", "x");
      assert.equal((await list()).translation_sent, "done");
      // The translation itself is not the follow-up message.
      await said(caseId, "outgoing", "ملخص");
      assert.deepEqual(await missing(), ["a follow-up message sent since the discharge"]);
      await assert.rejects(
        as("staff", "SELECT move_case_stage($1, 'follow_up', 'please')", [caseId]),
        /Waiting for/,
      );
      await said(caseId, "outgoing", "How is the recovery?");
      assert.equal(await stage(), "follow_up");
    });

    it("lets only an admin move it without the checklist, and logs why", async () => {
      await assert.rejects(
        as("staff", "SELECT move_case_stage($1, 'follow_up', 'please')", [caseId]),
        /Waiting for: the final bill/,
      );
      await as("admin", "SELECT move_case_stage($1, 'follow_up', 'Paid in cash')", [caseId]);
      const [row] = (
        await db.query<{ human_change: Row }>(
          "SELECT human_change FROM ai_intake_audit WHERE case_id = $1 AND action = 'stage_change'",
          [caseId],
        )
      ).rows;
      assert.equal(row.human_change.reason, "Paid in cash");
      assert.equal((row.human_change.missing as string[]).length, 7);
    });
  });

  it("0027: keeps one open night alert for a patient, and handovers private", async () => {
    const caseId = await newCase();
    const alert = "INSERT INTO night_alerts (case_id, words) VALUES ($1, '{bleeding}')";
    await as("server", alert, [caseId]);
    await assert.rejects(as("server", alert, [caseId]), /night_alerts_one_open_idx/);
    await as("server", "UPDATE night_alerts SET acked_at = now() WHERE case_id = $1", [caseId]);
    await as("server", alert, [caseId]);
    await assert.rejects(as("staff", alert, [caseId]), /permission denied/);

    const staffId = uid(912);
    await db.query(
      "INSERT INTO users (id, auth_user_id, full_name) VALUES ($1, $2, 'Test Staff') ON CONFLICT (auth_user_id) DO UPDATE SET id = excluded.id",
      [staffId, STAFF],
    );
    await as(
      "server",
      `INSERT INTO handovers (for_date, staff_key, staff_id, body) VALUES
       (current_date, $1::text, $1::uuid, '{}'), (current_date, 'nobody', NULL, '{}')`,
      [staffId],
    );
    const seen = async (who: Who) => (await as(who, "SELECT * FROM handovers")).length;
    assert.deepEqual([await seen("staff"), await seen("admin"), await seen("viewer")], [1, 2, 0]);
  });

  describe("0028: staying in touch", () => {
    /** A made-up patient of their own, at a stage. */
    const patient = async (stage: string) => {
      const [person] = await as(
        "server",
        "INSERT INTO persons (first_name) VALUES ('Made-up') RETURNING id",
      );
      const caseId = await newCase();
      await db.query("UPDATE cases SET person_id = $2 WHERE id = $1", [caseId, person.id]);
      await putAt(caseId, stage);
      return { caseId, personId: person.id as string };
    };
    const blocks = async (personId: string) =>
      (await as("server", "SELECT reasons FROM message_blocks(ARRAY[$1]::uuid[])", [personId]))[0]
        .reasons as string[];
    const greeted = async (personId: string) =>
      (await as("server", "SELECT * FROM greeting_people() WHERE person_id = $1", [personId]))[0];

    it("queues hospital papers to read, and confirms nothing without a date and Arabic", async () => {
      const { caseId } = await patient("discharge");
      const add = (type: string) =>
        as(
          "server",
          `INSERT INTO documents (case_id, document_type, title, storage_path)
           VALUES ($1, $2::document_type, 'made-up.pdf', $3) RETURNING id`,
          [caseId, type, `cases/${caseId}/${type}`],
        );
      const [paper] = await add("discharge_summary");
      await add("passport");
      const queue = await as(
        "staff",
        "SELECT document_id FROM followup_readings WHERE case_id = $1",
        [caseId],
      );
      assert.deepEqual(queue, [{ document_id: paper.id }]);
      const line = `INSERT INTO health_followups (case_id, document_id, source_line) VALUES ($1, $2, 'Review after 6 weeks') RETURNING id`;
      const [found] = await as("server", line, [caseId, paper.id]);
      await assert.rejects(as("server", line, [caseId, paper.id]), /health_followups_line_idx/);
      await assert.rejects(
        as("server", "UPDATE health_followups SET status = 'confirmed' WHERE id = $1", [found.id]),
        /check constraint/,
      );
      await assert.rejects(as("staff", line, [caseId, paper.id]), /permission denied/);
      assert.equal((await as("viewer", "SELECT * FROM health_followups")).length, 0);
    });

    it("saves a family note only with how the patient agreed", async () => {
      const { caseId } = await patient("follow_up");
      const save = (how: string | null) =>
        as(
          "server",
          `INSERT INTO family_notes (case_id, relation, need, status, agreed_how, decided_at)
           VALUES ($1, 'mother', 'Her knee hurts', 'saved', $2, now())`,
          [caseId, how],
        );
      await assert.rejects(save(null), /check constraint/);
      await assert.rejects(save(" "), /check constraint/);
      await save("On the phone");
    });

    it("keeps no greetings for good, for all leads of the person", async () => {
      const { caseId, personId } = await patient("follow_up");
      const other = await newCase();
      await db.query("UPDATE cases SET person_id = $2 WHERE id = $1", [other, personId]);
      const stop = () => as("server", "SELECT stop_greetings($1) AS is_new", [other]);
      assert.equal((await stop())[0].is_new, true);
      assert.equal((await stop())[0].is_new, false);
      assert.deepEqual(await blocks(personId), ["no_greetings"]);
      const set = (who: Who, rule: string, isOn: boolean) =>
        as(who, "SELECT set_contact_rule($1, $2, $3)", [caseId, rule, isOn]);
      await assert.rejects(set("admin", "no_greetings", false), /for good/);
      await set("staff", "passed_away", true);
      assert.deepEqual(await blocks(personId), ["passed_away", "no_greetings"]);
      await assert.rejects(set("staff", "passed_away", false), /Only an admin/);
      await set("admin", "passed_away", false);
      await assert.rejects(set("viewer", "do_not_contact", true), /cannot change leads/);
      assert.deepEqual(await blocks(personId), ["no_greetings"]);
      await assert.rejects(as("staff", "SELECT stop_greetings($1)", [caseId]), /permission denied/);
    });

    it("blocks open complaints and low ratings", async () => {
      const { caseId, personId } = await patient("follow_up");
      assert.deepEqual(await blocks(personId), []);
      await as(
        "server",
        "INSERT INTO case_feedback (case_id, rating, feedback) VALUES ($1, 3, 'x')",
        [caseId],
      );
      assert.deepEqual(await blocks(personId), ["low_rating"]);
      await as(
        "server",
        "SELECT raise_complaint($1, 'c:1', now(), 'words', '{bad}', 'bad', NULL, NULL)",
        [caseId],
      );
      assert.deepEqual(await blocks(personId), ["complaint", "low_rating"]);
    });

    it("finds past patients and those who travel, with the day of the discharge", async () => {
      const [early, travels, past, lost] = [
        await patient("confirmed"),
        await patient("arrival"),
        await patient("follow_up"),
        await patient("follow_up"),
      ];
      await db.query("UPDATE cases SET status = 'lost' WHERE id = $1", [lost.caseId]);
      await as(
        "server",
        `INSERT INTO documents (case_id, document_type, title, storage_path, document_date)
         VALUES ($1, 'discharge_summary', 'made-up.pdf', 'x', '2026-01-02')`,
        [past.caseId],
      );
      assert.equal(await greeted(early.personId), undefined);
      assert.equal(await greeted(lost.personId), undefined);
      assert.equal((await greeted(travels.personId)).is_past, false);
      const row = await greeted(past.personId);
      assert.equal(row.is_past, true);
      assert.equal(new Date(row.treated_on as string).toISOString().slice(0, 10), "2026-01-02");
    });

    it("shows greetings to admins only, one for each person in a batch", async () => {
      const { caseId, personId } = await patient("discharge");
      const [batch] = await as(
        "server",
        "INSERT INTO greeting_batches (key, title, for_date) VALUES ('test:1', 'Test', current_date) RETURNING id",
      );
      const add = () =>
        as(
          "server",
          `INSERT INTO greetings (batch_id, case_id, person_id, template, params, text_ar)
           VALUES ($1, $2, $3, 'ramadan', '{x}', 'مبارك عليكم الشهر')`,
          [batch.id, caseId, personId],
        );
      await add();
      await assert.rejects(add(), /unique constraint/);
      await assert.rejects(
        as("server", "UPDATE greeting_batches SET status = 'approved' WHERE id = $1", [batch.id]),
        /check constraint/,
      );
      const seen = async (who: Who) => (await as(who, "SELECT * FROM greetings")).length;
      assert.deepEqual([await seen("admin"), await seen("staff")], [1, 0]);
      // A greeting is not the follow-up after the discharge.
      await said(caseId, "outgoing", "مبارك عليكم الشهر");
      const [journey] = await as("staff", "SELECT get_case_journey($1) AS j", [caseId]);
      assert.ok(
        (journey.j as { missing: string[] }).missing.some((m) => /follow-up message/.test(m)),
      );
    });

    it("knows the two new groups of settings", async () => {
      await as(
        "server",
        "INSERT INTO app_settings (key, value) VALUES ('special_days', '{}'), ('templates', '{}')",
      );
      await as("server", "DELETE FROM app_settings WHERE key IN ('special_days', 'templates')");
    });
  });

  describe("0029: money", () => {
    let hospitalId = "";
    before(async () => {
      const [row] = await as(
        "server",
        "INSERT INTO hospitals (name) VALUES ('Money Hospital') RETURNING id",
      );
      hospitalId = row.id as string;
    });
    const fee = (caseId: string, amount = 200) =>
      as(
        "server",
        `INSERT INTO case_money (case_id, service_fee, currency, inr_rate, agreed_on)
         VALUES ($1, $2, 'OMR', 230, '2027-01-02')`,
        [caseId, amount],
      );
    const commission = async (caseId: string) =>
      (
        await as(
          "server",
          `INSERT INTO commissions (case_id, hospital_id, bill_amount, bill_currency, bill_on, rule,
             expected_amount, currency, inr_rate)
           VALUES ($1, $2, 500000, 'INR', '2027-01-03', '10% of the final bill', 50000, 'INR', 1)
           RETURNING id`,
          [caseId, hospitalId],
        )
      )[0].id as string;
    const invoice = async (
      caseId: string,
      amount: number,
      more: { commissionId?: string; tax?: number; year?: number; currency?: string } = {},
    ) => {
      const [row] = await as(
        "server",
        "SELECT create_invoice($1, $2, $3, $4, $5, $6, $7, 'RC-INV', '{}', $8) AS id",
        [
          more.commissionId ? "commission" : "service_fee",
          caseId,
          more.commissionId ?? null,
          amount,
          more.currency ?? (more.commissionId ? "INR" : "OMR"),
          more.tax ?? null,
          `${more.year ?? 2027}-01-05`,
          null,
        ],
      );
      const [found] = await as("server", "SELECT * FROM invoices WHERE id = $1", [row.id]);
      return found;
    };
    const send = (id: unknown) =>
      as(
        "server",
        "UPDATE invoices SET status = 'sent', sent_at = '2027-01-05T20:00Z' WHERE id = $1",
        [id],
      );
    const pay = (invoiceId: unknown, commissionId: unknown, amount: number, isFinal = false) =>
      as("server", "SELECT record_payment($1, $2, $3, '2027-01-10', 1, $4, $5) AS id", [
        invoiceId,
        commissionId,
        amount,
        isFinal,
        null,
      ]);
    const cancel = (id: unknown, reason: string) =>
      as("server", "SELECT cancel_invoice($1, $2, $3)", [id, reason, null]);
    const one = async (table: string, id: unknown) =>
      (await as("server", `SELECT * FROM ${table} WHERE id = $1`, [id]))[0];

    it("counts the numbers of each year, and never uses one twice", async () => {
      const caseId = await newCase();
      await fee(caseId);
      const first = await invoice(caseId, 50, { year: 2031 });
      assert.equal(first.number, "RC-INV-2031-0001");
      await cancel(first.id, "wrong amount");
      assert.equal((await invoice(caseId, 50, { year: 2031 })).number, "RC-INV-2031-0002");
      assert.equal((await invoice(caseId, 50, { year: 2032 })).number, "RC-INV-2032-0001");
      // One that fails takes no number.
      await assert.rejects(invoice(caseId, 500, { year: 2031 }), /more than the agreed fee/);
      assert.equal((await invoice(caseId, 50, { year: 2031 })).number, "RC-INV-2031-0003");
    });

    it("keeps an invoice as it is: no delete, no change, and a reason to cancel", async () => {
      const caseId = await newCase();
      await fee(caseId);
      const made = await invoice(caseId, 100, { tax: 5 });
      assert.deepEqual([Number(made.tax_amount), Number(made.total)], [5, 105]);
      await assert.rejects(
        as("server", "DELETE FROM invoices WHERE id = $1", [made.id]),
        /never deleted/,
      );
      for (const change of ["amount = 90, total = 95", "number = 'X-1'", "details = '{\"a\":1}'"]) {
        await assert.rejects(
          as("server", `UPDATE invoices SET ${change} WHERE id = $1`, [made.id]),
          /cannot be changed/,
          change,
        );
      }
      await assert.rejects(cancel(made.id, "  "), /Write why/);
      await cancel(made.id, "wrong name");
      await assert.rejects(send(made.id), /stays as it is/);
    });

    it("invoices only the agreed currency", async () => {
      const caseId = await newCase();
      await assert.rejects(invoice(caseId, 10), /Enter the service fee/);
      await fee(caseId);
      await assert.rejects(invoice(caseId, 10, { currency: "USD" }), /agreed currency/);
    });

    it("takes payments up to what is open, only for an invoice that went out", async () => {
      const caseId = await newCase();
      await fee(caseId);
      const { id } = await invoice(caseId, 200);
      await assert.rejects(pay(id, null, 50), /Send the invoice first/);
      await send(id);
      const [line] = await pay(id, null, 50);
      await assert.rejects(pay(id, null, 151), /more than what is open: 150/);
      await assert.rejects(cancel(id, "a mistake"), /Remove the payment first/);
      const row = await one("finance", line.id);
      assert.deepEqual([row.entry_type, row.case_id], ["payment", caseId]);
      await as("server", "SELECT remove_money_line($1)", [line.id]);
      await assert.rejects(
        as("server", "SELECT remove_money_line($1)", [line.id]),
        /not there any more/,
      );
      await cancel(id, "a mistake");
    });

    it("follows a commission from the invoice to the payment", async () => {
      const caseId = await newCase();
      const commissionId = await commission(caseId);
      const made = await invoice(caseId, 50000, { commissionId });
      await assert.rejects(invoice(caseId, 50000, { commissionId }), /invoices_one_for_commission/);
      await send(made.id);
      // 20:00 UTC is the next day in India.
      const day = async () => (await one("commissions", commissionId)).invoiced_on;
      assert.equal(new Date((await day()) as string).toISOString().slice(0, 10), "2027-01-06");
      await as(
        "server",
        "INSERT INTO commission_reminders (commission_id, subject, body) VALUES ($1, 's', 'b')",
        [commissionId],
      );
      await assert.rejects(pay(null, commissionId, 10), /Write the payment down there/);
      await assert.rejects(
        as("server", "UPDATE commissions SET expected_amount = 1 WHERE id = $1", [commissionId]),
        /Cancel the invoice/,
      );
      const [line] = await pay(made.id, null, 45000, true);
      assert.ok((await one("commissions", commissionId)).settled_at);
      const [reminder] = await as(
        "server",
        "SELECT status FROM commission_reminders WHERE commission_id = $1",
        [commissionId],
      );
      assert.equal(reminder.status, "skipped");
      await as("server", "SELECT remove_money_line($1)", [line.id]);
      assert.equal((await one("commissions", commissionId)).settled_at, null);
      await cancel(made.id, "wrong bill");
      assert.equal(await day(), null);
    });

    it("shows every table with money to admins only", async () => {
      const caseId = await newCase();
      await fee(caseId);
      const commissionId = await commission(caseId);
      const { id } = await invoice(caseId, 20);
      await send(id);
      await pay(id, null, 20);
      await as(
        "server",
        "INSERT INTO hospital_commission_rules (hospital_id, kind, percent) VALUES ($1, 'percent', 10)",
        [hospitalId],
      );
      await as(
        "server",
        "INSERT INTO commission_reminders (commission_id, subject, body) VALUES ($1, 's', 'b')",
        [commissionId],
      );
      for (const table of [
        "case_money",
        "commissions",
        "invoices",
        "finance",
        "hospital_commission_rules",
        "commission_reminders",
      ]) {
        assert.ok((await as("admin", `SELECT 1 FROM ${table}`)).length, table);
        for (const who of ["staff", "viewer"] as const) {
          assert.equal((await as(who, `SELECT 1 FROM ${table}`)).length, 0, `${who} ${table}`);
        }
        await assert.rejects(as("admin", `DELETE FROM ${table}`), /permission denied/, table);
      }
      await assert.rejects(as("admin", "SELECT 1 FROM invoice_numbers"), /permission denied/);
      await assert.rejects(
        as("staff", "SELECT cancel_invoice($1, 'made up', NULL)", [id]),
        /permission denied/,
      );
      await assert.rejects(
        as("server", "UPDATE hospital_commission_rules SET kind = 'fixed'"),
        /check constraint/,
      );
    });
  });

  describe("0029: a serious complication", () => {
    const start = async (caseId: string, who: Who = "staff") =>
      (
        await as(who, "SELECT start_protocol($1, 'staff', 'made up', 'نص', 'text') AS id", [caseId])
      )[0].id as string;
    const inIndia = async () => {
      const caseId = await newCase();
      await putAt(caseId, "admission");
      return caseId;
    };
    const step = (id: string, name: string, state: string | null, who: Who = "staff") =>
      as(who, "SELECT set_protocol_step($1, $2, $3, '')", [id, name, state]);

    it("starts once, by staff, for a patient who is in India", async () => {
      const early = await newCase();
      await assert.rejects(start(early), /who is in India/);
      const caseId = await inIndia();
      await assert.rejects(start(caseId, "viewer"), /cannot change leads/);
      await start(caseId);
      await assert.rejects(start(caseId), /open already/);
    });

    it("keeps the first time of a step, and only the embassy can be not needed", async () => {
      const id = await start(await inIndia());
      await step(id, "owner_called", "done");
      const time = async () =>
        (
          await as(
            "staff",
            "SELECT done_at::text AS at FROM protocol_steps WHERE protocol_id = $1",
            [id],
          )
        )[0]?.at;
      const first = await time();
      await step(id, "owner_called", "done", "admin");
      assert.equal(await time(), first);
      await step(id, "owner_called", null);
      assert.equal(await time(), undefined);
      await assert.rejects(step(id, "doctor_contacted", "not_needed"), /check constraint/);
      await step(id, "embassy_contacted", "not_needed");
    });

    it("ticks the family once the message went out", async () => {
      const id = await start(await inIndia());
      await as(
        "server",
        "UPDATE protocol_messages SET status = 'sent', decided_by = $2, decided_at = now() WHERE protocol_id = $1",
        [id, null],
      );
      const rows = await as("staff", "SELECT step FROM protocol_steps WHERE protocol_id = $1", [
        id,
      ]);
      assert.deepEqual(rows, [{ step: "family_informed" }]);
    });

    it("closes with a summary, and makes a record that only admins read", async () => {
      const caseId = await inIndia();
      const id = await start(caseId);
      await db.query(
        "UPDATE complication_protocols SET started_at = now() - interval '10 hours' WHERE id = $1",
        [id],
      );
      await step(id, "owner_called", "done");
      await as("staff", "SELECT add_protocol_update($1, 'The patient is stable', 'Desk')", [id]);
      await db.query(
        "UPDATE protocol_updates SET created_at = now() - interval '7 hours' WHERE protocol_id = $1",
        [id],
      );
      const close = (summary: string) =>
        as("staff", "SELECT close_protocol($1, $2)", [id, summary]);
      await assert.rejects(close("short"), /short summary/);
      await close("Made-up summary of the event.");
      await assert.rejects(step(id, "documents_saved", "done"), /closed/);
      assert.equal((await as("staff", "SELECT 1 FROM incident_records")).length, 0);
      const [record] = await as("admin", "SELECT * FROM incident_records WHERE protocol_id = $1", [
        id,
      ]);
      assert.equal(record.owner_minutes, 600);
      assert.equal(record.doctor_minutes, null);
      assert.equal(record.update_count, 1);
      assert.equal(record.longest_gap_minutes, 420);
      assert.deepEqual(record.missing_steps, [
        "doctor_contacted",
        "family_informed",
        "embassy_contacted",
        "documents_saved",
      ]);
      // The next one can start again.
      await start(caseId);
    });

    it("closes also when nothing was ticked, and moves no lead", async () => {
      const caseId = await inIndia();
      const id = await start(caseId);
      await as("staff", "SELECT close_protocol($1, 'It was a false alarm.')", [id]);
      const [record] = await as("admin", "SELECT * FROM incident_records WHERE protocol_id = $1", [
        id,
      ]);
      assert.equal((record.missing_steps as string[]).length, 5);
      assert.equal(record.owner_minutes, null);
      const [lead] = await as("server", "SELECT workflow_stage FROM cases WHERE id = $1", [caseId]);
      assert.equal(lead.workflow_stage, "admission");
    });
  });

  it("keeps the review, the assistant's log and the health checks for admins", async () => {
    await as("server", `INSERT INTO app_settings (key, value) VALUES ('assistant', '{}')`);
    await as(
      "server",
      `INSERT INTO weekly_reviews (week_start, report) VALUES ('2026-12-28', '{"week":"x"}')`,
    );
    await as(
      "server",
      `INSERT INTO assistant_log (channel, message_id, asked_by, question)
       VALUES ('whatsapp', 'made-up-1', 'Test Owner', 'help')`,
    );
    await as("server", "INSERT INTO system_signals (name, at) VALUES ('cron', now())");
    await as("server", "INSERT INTO system_checks (name, is_ok, note) VALUES ('ai', true, 'ok')");
    await as("server", "INSERT INTO backup_runs (day) VALUES ('2026-12-30')");
    for (const table of [
      "weekly_reviews",
      "assistant_log",
      "system_signals",
      "system_checks",
      "backup_runs",
    ]) {
      assert.equal((await as("admin", `SELECT * FROM ${table}`)).length, 1, table);
      for (const who of ["staff", "viewer"] as const) {
        assert.equal((await as(who, `SELECT * FROM ${table}`)).length, 0, `${who} ${table}`);
      }
      await assert.rejects(as("admin", `DELETE FROM ${table}`), /permission denied/, table);
    }
  });

  it("answers a WhatsApp question once, and sends a week once", async () => {
    const ask = (id: string | null) =>
      as(
        "server",
        `INSERT INTO assistant_log (channel, message_id, asked_by, question)
         VALUES ('whatsapp', $1, 'Test Owner', 'help') ON CONFLICT (message_id) DO NOTHING RETURNING id`,
        [id],
      );
    assert.equal((await ask("made-up-2")).length, 1);
    assert.equal((await ask("made-up-2")).length, 0);
    await assert.rejects(ask(null), /check constraint/);
    const week = () =>
      as(
        "server",
        "INSERT INTO weekly_reviews (week_start) VALUES ('2027-01-04') ON CONFLICT DO NOTHING RETURNING week_start",
      );
    assert.equal((await week()).length, 1);
    assert.equal((await week()).length, 0);
  });

  it("lists every table for the backup, without the secret of the calendar", async () => {
    const found = await as("server", "SELECT * FROM backup_tables()");
    const names = found.map((r) => r.table_name as string);
    for (const table of ["cases", "persons", "communications", "invoices", "assistant_log"]) {
      assert.ok(names.includes(table), table);
    }
    const left = ["google_calendar", "form_hits", "dashboard_snapshots", "system_signals"];
    left.push("system_checks", "backup_runs");
    const { rows: all } = await db.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
    );
    // A new table without a primary key would be missing here.
    assert.deepEqual(
      all
        .map((t) => t.tablename)
        .filter((t) => !names.includes(t))
        .sort(),
      left.sort(),
    );
    for (const row of found)
      assert.ok((row.key_columns as string[]).length, String(row.table_name));
    await assert.rejects(as("admin", "SELECT * FROM backup_tables()"), /permission denied/);
  });

  it("keeps the brand settings, and the files of the kit in a private bucket", async () => {
    for (const key of ["brand", "brand_kit"]) {
      await as("server", "INSERT INTO app_settings (key, value) VALUES ($1, '{}')", [key]);
    }
    const [bucket] = (
      await db.query<Row>("SELECT public FROM storage.buckets WHERE id = 'brand-kit'")
    ).rows;
    assert.equal(bucket.public, false);
    const file = (kind: string, path: string) =>
      as(
        "server",
        "INSERT INTO brand_files (kind, name, path, mime_type, bytes) VALUES ($1, 'Logo', $2, 'image/png', 9)",
        [kind, path],
      );
    await file("logo", "logo/1.png");
    await assert.rejects(file("hospital_photo", "x/2.png"), /check constraint/);
    for (const [who, count] of [
      ["admin", 1],
      ["staff", 1],
      ["viewer", 0],
    ] as const) {
      assert.equal((await as(who, "SELECT * FROM brand_files")).length, count, who);
    }
    await assert.rejects(as("admin", "DELETE FROM brand_files"), /permission denied/);
  });

  it("shows staff their own training scores and admins everyone's", async () => {
    await as(
      "server",
      `INSERT INTO users (auth_user_id, full_name, email)
       VALUES ($1, 'Test Admin', 'a@example.com'), ($2, 'Test Staff', 's@example.com')
       ON CONFLICT DO NOTHING`,
      [ADMIN, STAFF],
    );
    const [mine] = await as("server", "SELECT id FROM users WHERE auth_user_id = $1", [STAFF]);
    const [admins] = await as("server", "SELECT id FROM users WHERE auth_user_id = $1", [ADMIN]);
    const score = (staff: unknown, seed: string, points = 4) =>
      as(
        "server",
        `INSERT INTO training_scores (staff_id, lesson, fingerprint, seed, score)
         VALUES ($1, 'arrival', '0123456789abcdef', $2, $3)`,
        [staff, seed, points],
      );
    await score(mine.id, "one");
    await score(admins.id, "one");
    await assert.rejects(score(mine.id, "one", 5), /unique/);
    await assert.rejects(score(mine.id, "two", 6), /check constraint/);
    const seen = await as("staff", "SELECT staff_id FROM training_scores");
    assert.deepEqual(seen, [{ staff_id: mine.id }]);
    assert.equal((await as("admin", "SELECT * FROM training_scores")).length, 2);
    assert.equal((await as("viewer", "SELECT * FROM training_scores")).length, 0);
  });

  it("gives the proof rules in use to the server only", async () => {
    const [row] = await as("server", "SELECT proof_rules() AS rules");
    const { readProofRules } = await import("./training");
    assert.equal(readProofRules(row.rules as string).size, 16);
    await assert.rejects(as("staff", "SELECT proof_rules()"), /permission denied/);
  });

  it("shows clinics and market numbers to admins only, and sends one message at a time", async () => {
    const [clinic] = await as(
      "server",
      "INSERT INTO clinic_partners (key, name) VALUES ('clinic:example', 'Example') RETURNING id, status",
    );
    assert.equal(clinic.status, "new");
    const message = () =>
      as(
        "server",
        `INSERT INTO clinic_messages (clinic_id, channel, body, approved_by)
         VALUES ($1, 'email', 'Hello', (SELECT id FROM users WHERE auth_user_id = $2)) RETURNING id`,
        [clinic.id, ADMIN],
      );
    const [first] = await message();
    await assert.rejects(message(), /clinic_messages_one_at_a_time/);
    await as("server", "UPDATE clinic_messages SET status = 'sent' WHERE id = $1", [first.id]);
    await message();
    const [hospital] = await as(
      "server",
      "INSERT INTO hospitals (name) VALUES ('Test Hospital 31') RETURNING id",
    );
    await as(
      "server",
      "INSERT INTO hospital_market (hospital_id, patients_per_year) VALUES ($1, 50)",
      [hospital.id],
    );
    for (const table of ["clinic_partners", "clinic_messages", "hospital_market"]) {
      assert.ok((await as("admin", `SELECT * FROM ${table}`)).length, table);
      assert.equal((await as("staff", `SELECT * FROM ${table}`)).length, 0, table);
      await assert.rejects(as("admin", `DELETE FROM ${table}`), /permission denied/, table);
    }
  });
});
