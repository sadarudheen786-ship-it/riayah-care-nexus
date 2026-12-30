/**
 * The health calendar and the family health circle on the server. The AI only copies lines
 * out of a hospital's paper; staff confirm each one before it counts, and approve each
 * message. Nobody writes to a family member. Never logs names, numbers or medical content.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadLead } from "./calls.server";
import type { Part, Reading } from "./discharge";
import { decideDraft, type DraftDecision, type DraftStaff } from "./drafts.server";
import { isMissingSchemaError } from "./hospital-profile";
import { addDays, indiaDate } from "./india-week";
import {
  FOLLOW_UPS_SYSTEM,
  REMIND_DAYS,
  RETENTION_ACTION,
  TEMPLATES,
  arabicDate,
  blockText,
  checkFollowUps,
  dueFromWords,
  familyMember,
  fillTemplate,
  followUpsJsonSchema,
  followUpsSchema,
  nameForMessage,
  nextDue,
  oneLine,
  readTemplateStates,
  saysStop,
  stopsReminder,
  templateMeaning,
  type FamilyMention,
  type Relation,
  type TemplateKey,
  type TemplateStates,
} from "./retention";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

export async function logRetention(
  admin: SupabaseClient,
  caseId: string,
  change: { event: string; detail?: string; method?: string },
  staffId: string | null = null,
): Promise<void> {
  const { error } = await admin.from("ai_intake_audit").insert({
    case_id: caseId,
    action: RETENTION_ACTION,
    human_change: change,
    changed_by: staffId,
  });
  if (error) console.error("[retention] a timeline entry could not be saved.");
}

/** False before migration 0028. */
export async function isRetentionReady(db: SupabaseClient): Promise<boolean> {
  const { error } = await db.from("contact_rules").select("person_id").limit(1);
  if (error && !isMissingSchemaError(error)) throw error;
  return !error;
}

export async function loadBlocks(
  admin: SupabaseClient,
  personIds: readonly string[],
): Promise<Map<string, string[]>> {
  if (!personIds.length) return new Map();
  const found = await rows(admin.rpc("message_blocks", { p_person_ids: [...new Set(personIds)] }));
  return new Map(found.map((r) => [r.person_id as string, r.reasons as string[]]));
}

export async function loadTemplateStates(admin: SupabaseClient): Promise<TemplateStates> {
  const [row] = await rows(admin.from("app_settings").select("value").eq("key", "templates"));
  return readTemplateStates(row?.value);
}

/** The template as WhatsApp wants it; nothing while Meta has not approved it. */
export const approvedTemplate = (
  states: TemplateStates,
  key: TemplateKey,
  params: readonly string[],
) =>
  states[key] === "approved" ? { name: TEMPLATES[key].name, language: "ar", params } : undefined;

/** "Stop" from the patient: no greetings any more, for good. Safe to call again. */
export async function checkStop(
  admin: SupabaseClient,
  message: { caseId: string; text: string | null },
): Promise<boolean> {
  if (!saysStop(message.text)) return false;
  const { data, error } = await admin.rpc("stop_greetings", { p_case_id: message.caseId });
  if (error && !isMissingSchemaError(error)) throw error;
  return data === true;
}

/* ---------- reading the hospital's papers ---------- */

const MAX_TRIES = 3;
const STALE_MS = 10 * 60_000;

/** The follow-ups that the discharge translator read already; "later" while it still works. */
async function fromTranslation(
  admin: SupabaseClient,
  documentId: string,
): Promise<Part[] | "later" | "failed" | null> {
  const [row] = await rows(
    admin.from("discharge_translations").select("status, reading").eq("document_id", documentId),
  );
  if (!row) return null;
  if (row.status === "waiting" || row.status === "working") return "later";
  if (row.status === "failed") return "failed";
  const parts = (row.reading as Reading | null)?.followUp ?? [];
  return parts;
}

async function saveFound(admin: SupabaseClient, paper: Row, parts: readonly Part[]) {
  const file = one(paper.documents);
  const paperOn = text(file?.document_date) ?? indiaDate(file?.created_at as string);
  let added = 0;
  for (const part of parts) {
    const source = part.source && oneLine(part.source).slice(0, 500);
    if (!source) continue;
    const due = dueFromWords(source, paperOn);
    const { error } = await admin.from("health_followups").insert({
      case_id: paper.case_id,
      document_id: paper.document_id,
      source_line: source,
      what_ar: part.ar && oneLine(part.ar).slice(0, 300),
      due_on: due.dueOn,
      due_note: due.note,
      repeat_months: due.repeatMonths,
    });
    // 23505: the same line was suggested before.
    if (!error) added += 1;
    else if (error.code !== "23505") throw error;
  }
  if (added) {
    await logRetention(admin, paper.case_id as string, {
      event: "followups_found",
      detail: `${added} to confirm`,
    });
  }
}

/** The cron step: at most one AI reading. True when the AI was asked. */
export async function readPapers(
  admin: SupabaseClient,
  options: { mayAskAi: boolean; now?: Date },
): Promise<boolean> {
  const now = options.now ?? new Date();
  const waiting = (
    await rows(
      admin
        .from("followup_readings")
        .select(
          "document_id, case_id, status, attempts, started_at, documents!inner ( document_type, document_date, created_at, storage_path, mime_type, deleted_at )",
        )
        .in("status", ["waiting", "working"])
        .is("documents.deleted_at", null)
        .order("created_at")
        .limit(30),
    )
  ).filter(
    (r) =>
      r.status === "waiting" ||
      now.getTime() - Date.parse((r.started_at as string) ?? "1970-01-01") > STALE_MS,
  );
  for (const paper of waiting) {
    const id = paper.document_id as string;
    const finish = (values: Row) =>
      rows(
        admin.from("followup_readings").update(values).eq("document_id", id).select("document_id"),
      );
    const isSummary = one(paper.documents)?.document_type === "discharge_summary";
    const known = isSummary ? await fromTranslation(admin, id) : null;
    if (known === "later") continue;
    if (known) {
      // What the translator could not read, a second reading cannot read either.
      if (known !== "failed") await saveFound(admin, paper, known);
      await finish({ status: known === "failed" ? "failed" : "done" });
      continue;
    }
    if (options.mayAskAi) return askAi(admin, paper, now, finish);
  }
  return false;
}

async function askAi(
  admin: SupabaseClient,
  paper: Row,
  now: Date,
  finish: (values: Row) => Promise<Row[]>,
): Promise<boolean> {
  const { aiAvailable, aiJson, retryLaterReason } = await import("./intake/ai.server");
  if (!aiAvailable()) return false;
  const before = Number(paper.attempts);
  const claimed = await rows(
    admin
      .from("followup_readings")
      .update({ status: "working", started_at: now.toISOString(), attempts: before + 1 })
      .eq("document_id", paper.document_id)
      .eq("status", paper.status)
      .eq("attempts", before)
      .select("document_id"),
  );
  if (!claimed.length) return false;
  try {
    const file = one(paper.documents);
    const { data: blob } = await admin.storage
      .from("patient-intake")
      .download(file?.storage_path as string);
    if (!blob) throw new Error("The file could not be opened.");
    const { bytesToBase64 } = await import("./intake/bytes");
    const base64 = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
    const result = await aiJson({
      system: FOLLOW_UPS_SYSTEM,
      content: [
        { type: "file", mimeType: text(file?.mime_type) ?? "application/pdf", base64 },
        { type: "text", text: "Copy the follow-ups of this hospital paper as described." },
      ],
      schema: followUpsSchema,
      jsonSchema: followUpsJsonSchema,
      maxTokens: 2000,
    });
    if (!result) throw new Error("The paper could not be read.");
    await saveFound(admin, paper, checkFollowUps(result.data));
    await finish({ status: "done" });
  } catch (e) {
    const isLater = Boolean(retryLaterReason(e));
    if (!isLater) console.error("[retention] a hospital paper could not be read.");
    const attempts = isLater ? before : before + 1;
    await finish({ status: !isLater && attempts >= MAX_TRIES ? "failed" : "waiting", attempts });
  }
  return true;
}

/* ---------- staff decide about a follow-up ---------- */

type Of = { id: string; caseId: string; staffId: string };

/** A reminder that nobody sent yet is made again from the new date and words. */
const dropDrafts = (admin: SupabaseClient, column: "followup_id" | "family_id", id: string) =>
  rows(
    admin
      .from("retention_messages")
      .delete()
      .eq(column, id)
      .eq("status", "draft")
      .is("busy_since", null)
      .select("id"),
  );

export async function saveFollowUp(
  admin: SupabaseClient,
  input: {
    /** Null: staff write down a line that the AI did not find. */
    id: string | null;
    caseId: string;
    staffId: string;
    sourceLine: string;
    whatAr: string;
    dueOn: string;
    repeatMonths: number | null;
  },
): Promise<string> {
  const values = {
    what_ar: oneLine(input.whatAr),
    due_on: input.dueOn,
    repeat_months: input.repeatMonths,
    status: "confirmed",
    decided_by: input.staffId,
    decided_at: new Date().toISOString(),
  };
  if (input.id) {
    // The hospital's own line stays as it is.
    const saved = await rows(
      admin
        .from("health_followups")
        .update(values)
        .eq("id", input.id)
        .eq("case_id", input.caseId)
        .in("status", ["suggested", "confirmed"])
        .select("id"),
    );
    if (!saved.length) throw new Error("This follow-up is not open any more.");
    await dropDrafts(admin, "followup_id", input.id);
  } else {
    await rows(
      admin
        .from("health_followups")
        .insert({ ...values, case_id: input.caseId, source_line: oneLine(input.sourceLine) })
        .select("id"),
    );
  }
  await logRetention(
    admin,
    input.caseId,
    { event: "followup_confirmed", detail: input.dueOn },
    input.staffId,
  );
  await draftReminders(admin, new Date());
  return "Follow-up saved.";
}

export async function closeFollowUp(
  admin: SupabaseClient,
  input: Of & { how: "done" | "deleted" },
  now = new Date(),
): Promise<string> {
  const [row] = await rows(
    admin
      .from("health_followups")
      .select("due_on, repeat_months, status")
      .eq("id", input.id)
      .eq("case_id", input.caseId)
      .in("status", input.how === "done" ? ["confirmed"] : ["suggested", "confirmed"]),
  );
  if (!row) throw new Error("This follow-up is not open any more.");
  const months = row.repeat_months as number | null;
  const next =
    input.how === "done" && months ? nextDue(row.due_on as string, months, indiaDate(now)) : null;
  await rows(
    admin
      .from("health_followups")
      .update({
        ...(next ? { due_on: next } : { status: input.how }),
        decided_by: input.staffId,
        decided_at: now.toISOString(),
      })
      .eq("id", input.id)
      .eq("status", row.status)
      .select("id"),
  );
  await dropDrafts(admin, "followup_id", input.id);
  await logRetention(admin, input.caseId, { event: `followup_${input.how}` }, input.staffId);
  if (next) return "Done. The next one is in the calendar.";
  return input.how === "done" ? "Marked as done." : "Deleted.";
}

/* ---------- drafts ---------- */

type NewDraft = { template: TemplateKey; params: string[]; row: Row };

const saveDrafts = async (
  admin: SupabaseClient,
  drafts: readonly NewDraft[],
  onConflict: string,
) =>
  drafts.length
    ? (
        await rows(
          admin
            .from("retention_messages")
            .upsert(
              drafts.map(({ template, params, row }) => ({
                ...row,
                params,
                text_ar: fillTemplate(template, params),
              })),
              { onConflict, ignoreDuplicates: true },
            )
            .select("id"),
        )
      ).length
    : 0;

const OF_PERSON =
  "cases!inner ( person_id, status, is_demo, deleted_at, persons!cases_person_id_fkey ( first_name ) )";
const isLive = (lead: Row | null | undefined) =>
  Boolean(lead) && !lead?.deleted_at && lead?.is_demo !== true;

/** 14 days before each confirmed follow-up. Takes back what may not be sent any more. */
export async function draftReminders(admin: SupabaseClient, now: Date): Promise<number> {
  const today = indiaDate(now);
  await rows(
    admin
      .from("retention_messages")
      .delete()
      .eq("status", "draft")
      .is("busy_since", null)
      .not("followup_id", "is", null)
      .lt("for_date", today)
      .select("id"),
  );
  const due = (
    await rows(
      admin
        .from("health_followups")
        .select(`id, case_id, what_ar, due_on, retention_messages ( for_date ), ${OF_PERSON}`)
        .eq("status", "confirmed")
        .gte("due_on", today)
        .lte("due_on", addDays(today, REMIND_DAYS))
        .limit(200),
    )
  ).filter(
    (f) =>
      isLive(one(f.cases)) && !(f.retention_messages as Row[]).some((m) => m.for_date === f.due_on),
  );
  const blocks = await loadBlocks(
    admin,
    due.map((f) => one(f.cases)?.person_id as string),
  );
  return saveDrafts(
    admin,
    due
      .filter((f) => {
        const person = one(f.cases)?.person_id as string;
        return !stopsReminder(blocks.get(person) ?? []).length;
      })
      .map((f): NewDraft => ({
        template: "follow_up",
        params: [
          nameForMessage(one(one(f.cases)?.persons)?.first_name),
          f.what_ar as string,
          arabicDate(f.due_on as string),
        ],
        row: { case_id: f.case_id, followup_id: f.id, for_date: f.due_on },
      })),
    "followup_id,for_date",
  );
}

/** On the day that staff chose for a family member. */
export async function draftOffers(admin: SupabaseClient, now: Date): Promise<number> {
  const due = (
    await rows(
      admin
        .from("family_notes")
        .select(
          `id, case_id, relation, first_name, offer_on, retention_messages ( for_date ), ${OF_PERSON}`,
        )
        .eq("status", "saved")
        .lte("offer_on", indiaDate(now))
        .limit(200),
    )
  ).filter(
    (f) =>
      isLive(one(f.cases)) &&
      !(f.retention_messages as Row[]).some((m) => m.for_date === f.offer_on),
  );
  const blocks = await loadBlocks(
    admin,
    due.map((f) => one(f.cases)?.person_id as string),
  );
  return saveDrafts(
    admin,
    due
      .filter((f) => !blocks.get(one(f.cases)?.person_id as string)?.length)
      .map((f): NewDraft => ({
        template: "family",
        params: [
          nameForMessage(one(one(f.cases)?.persons)?.first_name),
          familyMember(f.relation as Relation, text(f.first_name)),
        ],
        row: { case_id: f.case_id, family_id: f.id, for_date: f.offer_on },
      })),
    "family_id,for_date",
  );
}

/** Staff approve or skip one message. Who may not get it is looked up again right now. */
export async function decideRetention(
  admin: SupabaseClient,
  input: { id: string; caseId: string; decision: DraftDecision; staff: DraftStaff },
): Promise<string> {
  const [row] = await rows(
    admin
      .from("retention_messages")
      .select("followup_id, params, text_ar")
      .eq("id", input.id)
      .eq("case_id", input.caseId),
  );
  if (!row) throw new Error("This message is not there any more.");
  const isReminder = Boolean(row.followup_id);
  const { decision } = input;
  let template;
  if (decision.kind !== "skip") {
    const found = (await loadBlocks(admin, [input.staff.personId])).get(input.staff.personId) ?? [];
    const reasons = isReminder ? stopsReminder(found) : found;
    if (reasons.length) throw new Error(`Not sent. This patient has: ${blockText(reasons)}.`);
    // Meta approved the words as they are: a changed text can only go out within 24 hours.
    if (decision.text === row.text_ar) {
      template = approvedTemplate(
        await loadTemplateStates(admin),
        isReminder ? "follow_up" : "family",
        row.params as string[],
      );
    }
  }
  const { message, event } = await decideDraft(admin, "retention_messages", { ...input, template });
  await logRetention(
    admin,
    input.caseId,
    { ...event, event: `${isReminder ? "reminder" : "offer"}_${event.event}` },
    input.staff.staffId,
  );
  return message;
}

/* ---------- the family health circle ---------- */

/** A suggestion from the Reply coach, once for each message. Staff decide about it. */
export async function suggestFamilyNote(
  admin: SupabaseClient,
  input: { caseId: string; key: string; mention: FamilyMention },
): Promise<void> {
  const { caseId, key, mention } = input;
  const known = await admin
    .from("family_notes")
    .select("id")
    .eq("case_id", caseId)
    .eq("relation", mention.relation)
    .in("status", ["suggested", "saved"])
    .limit(1);
  if (known.error) {
    if (isMissingSchemaError(known.error)) return;
    throw known.error;
  }
  // The patient talks about the same person in many messages.
  if (known.data.length) return;
  await rows(
    admin
      .from("family_notes")
      .upsert(
        {
          case_id: caseId,
          message_key: key,
          relation: mention.relation,
          first_name: mention.firstName,
          need: mention.need,
        },
        { onConflict: "case_id,message_key,relation", ignoreDuplicates: true },
      )
      .select("id"),
  );
}

export async function saveFamilyNote(
  admin: SupabaseClient,
  input: {
    id: string | null;
    caseId: string;
    staffId: string;
    relation: Relation;
    firstName: string | null;
    need: string;
    agreedHow: string;
    offerOn: string | null;
  },
): Promise<string> {
  const values = {
    relation: input.relation,
    first_name: input.firstName,
    need: input.need,
    agreed_how: input.agreedHow,
    offer_on: input.offerOn,
    status: "saved",
    decided_by: input.staffId,
    decided_at: new Date().toISOString(),
  };
  if (input.id) {
    const saved = await rows(
      admin
        .from("family_notes")
        .update(values)
        .eq("id", input.id)
        .eq("case_id", input.caseId)
        .in("status", ["suggested", "saved"])
        .select("id"),
    );
    if (!saved.length) throw new Error("This note is not there any more.");
    await dropDrafts(admin, "family_id", input.id);
  } else {
    await rows(
      admin
        .from("family_notes")
        .insert({ ...values, case_id: input.caseId })
        .select("id"),
    );
  }
  await logRetention(admin, input.caseId, { event: "family_saved" }, input.staffId);
  await draftOffers(admin, new Date());
  return "Family note saved.";
}

/** Its words are removed: only that there was a suggestion stays. */
export async function removeFamilyNote(admin: SupabaseClient, input: Of): Promise<string> {
  const removed = await rows(
    admin
      .from("family_notes")
      .update({
        status: "dismissed",
        need: null,
        first_name: null,
        agreed_how: null,
        offer_on: null,
        decided_by: input.staffId,
        decided_at: new Date().toISOString(),
      })
      .eq("id", input.id)
      .eq("case_id", input.caseId)
      .in("status", ["suggested", "saved"])
      .select("id"),
  );
  if (!removed.length) throw new Error("This note is not there any more.");
  await dropDrafts(admin, "family_id", input.id);
  await logRetention(admin, input.caseId, { event: "family_deleted" }, input.staffId);
  return "Deleted.";
}

/* ---------- for the pages ---------- */

export type RetentionMessage = {
  id: string;
  text: { ar: string; en: string };
  isUnsure: boolean;
  /** Meta approved this text, so it can go out after the 24 hours too. */
  hasTemplate: boolean;
  /** Why it may not go out now, in words. */
  blocked: string | null;
};
export type FollowUp = {
  id: string;
  documentId: string | null;
  sourceLine: string;
  whatAr: string | null;
  dueOn: string | null;
  dueNote: string | null;
  repeatMonths: number | null;
  isConfirmed: boolean;
  message: RetentionMessage | null;
  remindedOn: string | null;
};
export type FamilyNote = {
  id: string;
  relation: Relation;
  firstName: string | null;
  need: string;
  agreedHow: string | null;
  offerOn: string | null;
  isSaved: boolean;
  message: RetentionMessage | null;
  offeredOn: string | null;
};
export type RetentionCard = {
  followUps: FollowUp[];
  /** Papers that wait for the AI, and those it could not read. */
  reading: number;
  unread: number;
  family: FamilyNote[];
  /** Why no reminder, and why no offer, is prepared for this patient. */
  blocked: { reminders: string | null; offers: string | null };
  rules: { noGreetings: boolean; byPatient: boolean; doNotContact: boolean; passedAway: boolean };
};

/** Null before migration 0028. */
export async function loadRetention(
  db: SupabaseClient,
  admin: SupabaseClient,
  caseId: string,
  personId: string,
): Promise<RetentionCard | null> {
  if (!(await isRetentionReady(db))) return null;
  const [followUps, papers, family, messages, rules, blocks, states] = await Promise.all([
    rows(
      db
        .from("health_followups")
        .select("*")
        .eq("case_id", caseId)
        .in("status", ["suggested", "confirmed"])
        .order("due_on", { nullsFirst: true }),
    ),
    rows(
      db
        .from("followup_readings")
        .select("status, documents!inner ( deleted_at )")
        .eq("case_id", caseId)
        .is("documents.deleted_at", null),
    ),
    rows(
      db
        .from("family_notes")
        .select("*")
        .eq("case_id", caseId)
        .in("status", ["suggested", "saved"])
        .order("created_at"),
    ),
    rows(
      db
        .from("retention_messages")
        .select("*")
        .eq("case_id", caseId)
        .order("for_date", { ascending: false }),
    ),
    rows(db.from("contact_rules").select("*").eq("person_id", personId)),
    loadBlocks(admin, [personId]).then((m) => m.get(personId) ?? []),
    loadTemplateStates(admin),
  ]);
  const messageOf = (column: "followup_id" | "family_id", id: unknown): RetentionMessage | null => {
    const row = messages.find((m) => m[column] === id && m.status === "draft");
    if (!row) return null;
    const key = column === "followup_id" ? "follow_up" : "family";
    const reasons = key === "follow_up" ? stopsReminder(blocks) : blocks;
    return {
      id: row.id as string,
      text: { ar: row.text_ar as string, en: templateMeaning(key, row.params as string[]) },
      isUnsure: Boolean(row.busy_since),
      hasTemplate: states[key] === "approved",
      blocked: reasons.length ? blockText(reasons) : null,
    };
  };
  const rule = rules[0];
  return {
    followUps: followUps.map((f) => ({
      id: f.id as string,
      documentId: text(f.document_id),
      sourceLine: f.source_line as string,
      whatAr: text(f.what_ar),
      dueOn: text(f.due_on),
      dueNote: text(f.due_note),
      repeatMonths: (f.repeat_months as number | null) ?? null,
      isConfirmed: f.status === "confirmed",
      message: messageOf("followup_id", f.id),
      remindedOn: text(
        messages.find(
          (m) => m.followup_id === f.id && m.for_date === f.due_on && m.status === "sent",
        )?.decided_at,
      ),
    })),
    reading: papers.filter((p) => p.status === "waiting" || p.status === "working").length,
    unread: papers.filter((p) => p.status === "failed").length,
    family: family.map((f) => ({
      id: f.id as string,
      relation: f.relation as Relation,
      firstName: text(f.first_name),
      need: text(f.need) ?? "",
      agreedHow: text(f.agreed_how),
      offerOn: text(f.offer_on),
      isSaved: f.status === "saved",
      message: messageOf("family_id", f.id),
      offeredOn: text(
        messages.find((m) => m.family_id === f.id && m.status === "sent")?.decided_at,
      ),
    })),
    blocked: {
      reminders: blockText(stopsReminder(blocks)) || null,
      offers: blockText(blocks) || null,
    },
    rules: {
      noGreetings: Boolean(rule?.no_greetings_at),
      byPatient: rule?.no_greetings_from === "patient",
      doNotContact: Boolean(rule?.do_not_contact_at),
      passedAway: Boolean(rule?.passed_away_at),
    },
  };
}

export type UpcomingFollowUp = {
  id: string;
  caseId: string;
  leadId: string;
  name: string;
  sourceLine: string;
  dueOn: string | null;
  repeatMonths: number | null;
  state: "suggested" | "confirmed";
  isReminded: boolean;
};
export type Upcoming = {
  /** Lines from hospital papers that nobody confirmed yet. */
  toConfirm: UpcomingFollowUp[];
  upcoming: UpcomingFollowUp[];
};

/** Every open follow-up, the nearest first. Null before migration 0028. */
export async function loadUpcoming(
  db: SupabaseClient,
  admin: SupabaseClient,
): Promise<Upcoming | null> {
  if (!(await isRetentionReady(db))) return null;
  const found = (
    await rows(
      db
        .from("health_followups")
        .select(
          `id, case_id, source_line, due_on, repeat_months, status, retention_messages ( for_date, status ), cases!inner ( id, case_number, person_id, is_demo, deleted_at, persons!cases_person_id_fkey ( first_name, last_name ) )`,
        )
        .in("status", ["suggested", "confirmed"])
        .order("due_on")
        .limit(500),
    )
  ).filter((f) => isLive(one(f.cases)));
  const blocks = await loadBlocks(
    admin,
    found.map((f) => one(f.cases)?.person_id as string),
  );
  const { readLead } = await import("./calls.server");
  const all = found
    .filter((f) => !blocks.get(one(f.cases)?.person_id as string)?.includes("passed_away"))
    .map((f): UpcomingFollowUp => {
      const lead = readLead(one(f.cases) as Row);
      return {
        id: f.id as string,
        caseId: lead.caseId,
        leadId: lead.leadId,
        name: lead.name,
        sourceLine: f.source_line as string,
        dueOn: text(f.due_on),
        repeatMonths: (f.repeat_months as number | null) ?? null,
        state: f.status as UpcomingFollowUp["state"],
        isReminded: (f.retention_messages as Row[]).some(
          (m) => m.for_date === f.due_on && m.status === "sent",
        ),
      };
    });
  return {
    toConfirm: all.filter((f) => f.state === "suggested"),
    upcoming: all.filter((f) => f.state === "confirmed"),
  };
}

/** Reminders, offers and family suggestions that wait for a person. */
export async function loadRetentionDrafts(
  db: SupabaseClient,
  admin: SupabaseClient,
): Promise<{ id: string; caseId: string; leadId: string; name: string; what: string }[]> {
  if (!(await isRetentionReady(db))) return [];
  const [messages, notes] = await Promise.all([
    rows(
      db
        .from("retention_messages")
        .select("id, case_id, followup_id")
        .eq("status", "draft")
        .order("for_date")
        .limit(50),
    ),
    rows(
      db
        .from("family_notes")
        .select("id, case_id")
        .eq("status", "suggested")
        .order("created_at")
        .limit(50),
    ),
  ]);
  const found: (Row & { what: string })[] = [
    ...messages.map((m) => ({
      ...m,
      what: m.followup_id
        ? "Reminder of a hospital follow-up"
        : "Offer of help for a family member",
    })),
    ...notes.map((n) => ({ ...n, what: "A family member may need care: ask, then save it" })),
  ];
  return Promise.all(
    found.map(async (r) => {
      const { caseId, leadId, name } = await loadLead(admin, r.case_id as string);
      return { id: r.id as string, caseId, leadId, name, what: r.what };
    }),
  );
}

/* ---------- the cron step ---------- */

export async function runRetentionJob(
  admin: SupabaseClient,
  options: { mayAskAi: boolean; now?: Date },
): Promise<{ isAiUsed: boolean; reminders: number; offers: number }> {
  const now = options.now ?? new Date();
  if (!(await isRetentionReady(admin))) return { isAiUsed: false, reminders: 0, offers: 0 };
  const [reminders, offers] = await Promise.all([
    draftReminders(admin, now),
    draftOffers(admin, now),
  ]);
  return { isAiUsed: await readPapers(admin, { ...options, now }), reminders, offers };
}
