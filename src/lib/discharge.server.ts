/**
 * The discharge summary in Arabic on the server: the AI reads the uploaded file, the code
 * checks it (discharge.ts), staff approve it. Never logs names, numbers or medical content.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DISCHARGE_ACTION,
  EMPTY_READING,
  TRANSLATION_SYSTEM,
  checkTranslation,
  dischargeText,
  isEmptyReading,
  translationJsonSchema,
  translationSchema,
  type DischargeCheck,
  type Reading,
} from "./discharge";
import { decideDraft, type DraftDecision, type DraftStaff } from "./drafts.server";
import { isMissingSchemaError } from "./hospital-profile";

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;

const MAX_TRIES = 3;
/** A run that was cut short is taken up again after this time. */
const STALE_MS = 10 * 60_000;

async function rows(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as Row[];
}

async function logDischarge(
  admin: SupabaseClient,
  caseId: string,
  change: { event: string; method?: string },
  staffId: string | null = null,
): Promise<void> {
  const { error } = await admin.from("ai_intake_audit").insert({
    case_id: caseId,
    action: DISCHARGE_ACTION,
    human_change: change,
    changed_by: staffId,
  });
  if (error) console.error("[discharge] a timeline entry could not be saved.");
}

export type TranslationRun = "none" | "busy" | "drafted" | "retry" | "failed";

/** The cron step: translates the oldest summary that waits. At most one AI reading. */
export async function translateNext(
  admin: SupabaseClient,
  now = new Date(),
): Promise<TranslationRun> {
  const { data, error } = await admin
    .from("discharge_translations")
    .select("id, status, started_at, documents!inner ( deleted_at )")
    .in("status", ["waiting", "working"])
    .is("documents.deleted_at", null)
    .order("created_at")
    .limit(20);
  if (error) {
    if (isMissingSchemaError(error)) return "none";
    throw error;
  }
  const next = ((data ?? []) as Row[]).find(
    (r) =>
      r.status === "waiting" ||
      now.getTime() - Date.parse((r.started_at as string) ?? "1970-01-01") > STALE_MS,
  );
  return next ? translate(admin, next.id as string, now) : "none";
}

/** Reads one summary. "busy": somebody else reads it now, or it is decided already. */
export async function translate(
  admin: SupabaseClient,
  id: string,
  now = new Date(),
): Promise<TranslationRun> {
  const { aiAvailable, aiJson, retryLaterReason } = await import("./intake/ai.server");
  if (!aiAvailable()) return "retry";
  const [row] = await rows(
    admin
      .from("discharge_translations")
      .select("id, case_id, status, attempts, started_at, documents ( storage_path, mime_type )")
      .eq("id", id),
  );
  if (!row) return "busy";
  const isStale =
    row.status === "working" && now.getTime() - Date.parse(row.started_at as string) > STALE_MS;
  if (!["waiting", "failed"].includes(row.status as string) && !isStale) return "busy";
  // Staff may try a failed one again.
  const before = row.status === "failed" ? 0 : Number(row.attempts);
  const attempts = before + 1;
  const claimed = await rows(
    admin
      .from("discharge_translations")
      .update({ status: "working", started_at: now.toISOString(), attempts, note: null })
      .eq("id", id)
      .eq("status", row.status)
      .eq("attempts", row.attempts)
      .select("id"),
  );
  if (!claimed.length) return "busy";
  const finish = (values: Row) =>
    rows(
      admin
        .from("discharge_translations")
        .update(values)
        .eq("id", id)
        .eq("status", "working")
        .select("id"),
    );
  try {
    const file = one(row.documents);
    const { data: blob } = await admin.storage
      .from("patient-intake")
      .download(file?.storage_path as string);
    if (!blob) throw new Error("The file could not be opened.");
    const { bytesToBase64 } = await import("./intake/bytes");
    const base64 = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
    const result = await aiJson({
      system: TRANSLATION_SYSTEM,
      content: [
        {
          type: "file",
          mimeType: text(file?.mime_type) ?? "application/pdf",
          base64,
        },
        { type: "text", text: "Copy and translate this discharge summary as described." },
      ],
      schema: translationSchema,
      jsonSchema: translationJsonSchema,
      maxTokens: 8000,
    });
    const reading = result ? checkTranslation(result.data) : EMPTY_READING;
    if (!result || isEmptyReading(reading)) throw new Error("The summary could not be read.");
    const saved = await finish({
      status: "draft",
      reading,
      text_ar: dischargeText(reading),
      model: result.model,
    });
    if (saved.length) await logDischarge(admin, row.case_id as string, { event: "drafted" });
    return "drafted";
  } catch (e) {
    if (retryLaterReason(e)) {
      await finish({
        status: "waiting",
        attempts: before,
        note: "The AI is busy or its free daily limit is used up. It is tried again by itself.",
      });
      return "retry";
    }
    console.error("[discharge] a summary could not be translated.");
    if (attempts < MAX_TRIES) {
      await finish({ status: "waiting" });
      return "retry";
    }
    await finish({ status: "failed", note: "The AI could not read this file." });
    await logDischarge(admin, row.case_id as string, { event: "failed" });
    return "failed";
  }
}

/** For a file that the AI cannot read: staff write the Arabic text themselves. */
export async function writeByHand(admin: SupabaseClient, id: string): Promise<string> {
  const changed = await rows(
    admin
      .from("discharge_translations")
      .update({
        status: "draft",
        reading: EMPTY_READING,
        text_ar: dischargeText(EMPTY_READING),
        note: "Written by staff, without the AI.",
      })
      .eq("id", id)
      .in("status", ["waiting", "failed"])
      .select("id"),
  );
  if (!changed.length) throw new Error("This summary changed in the meantime. Look at it again.");
  return "Write the text next to the original, then approve it.";
}

export type Translation = {
  id: string;
  documentId: string;
  fileName: string;
  isPdf: boolean;
  status: "waiting" | "working" | "draft" | "failed" | "sent" | "skipped";
  note: string | null;
  reading: Reading | null;
  text: string | null;
  isUnsure: boolean;
  decidedAt: string | null;
};
export type DischargeCard = {
  /** Null when the patient is not at "Discharged". */
  checks: DischargeCheck[] | null;
  translations: Translation[];
};

/** Null before migration 0027. */
export async function loadDischarge(
  db: SupabaseClient,
  caseId: string,
): Promise<DischargeCard | null> {
  const [found, list] = await Promise.all([
    db
      .from("discharge_translations")
      .select("*, documents!inner ( title, mime_type, deleted_at )")
      .eq("case_id", caseId)
      .is("documents.deleted_at", null)
      .order("created_at"),
    db.rpc("get_discharge_checklist", { p_case_id: caseId }),
  ]);
  const error = found.error ?? list.error;
  if (error) {
    if (isMissingSchemaError(error)) return null;
    throw error;
  }
  return {
    checks: (list.data as DischargeCheck[] | null) ?? null,
    translations: ((found.data ?? []) as Row[]).map((row): Translation => {
      const file = one(row.documents);
      return {
        id: row.id as string,
        documentId: row.document_id as string,
        fileName: text(file?.title) ?? "Discharge summary",
        isPdf: file?.mime_type === "application/pdf",
        status: row.status as Translation["status"],
        note: text(row.note),
        reading: (row.reading as Reading | null) ?? null,
        text: text(row.text_ar),
        isUnsure: Boolean(row.busy_since),
        decidedAt: text(row.decided_at),
      };
    }),
  };
}

export async function decideTranslation(
  admin: SupabaseClient,
  input: { id: string; caseId: string; decision: DraftDecision; staff: DraftStaff },
): Promise<string> {
  const { message, event } = await decideDraft(admin, "discharge_translations", input);
  await logDischarge(admin, input.caseId, event, input.staff.staffId);
  return message;
}
