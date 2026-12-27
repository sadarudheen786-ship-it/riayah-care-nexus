/**
 * What staff do on a lead's journey (migration 0019): upload proof, tick the travel
 * checklist, mark the patient's "yes", save a hospital's UHID, reply on WhatsApp.
 * The database checks the role, logs who and when, and moves the lead by itself.
 * Never logs names, numbers or messages.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  CASE_DOCUMENTS,
  MAX_CASE_FILE_BYTES,
  NEEDS_JOURNEY_MIGRATION,
  replyWindowEnd,
  type CaseDocumentType,
  JOURNEYS_PER_CALL,
  type Journey,
} from "./case-journey";
import { isMissingSchemaError, sniffImageType } from "./hospital-profile";
import { leadDisplayId } from "./phone-country";
import { whatsappNumber } from "./quotation-link";

type Done = { message: string };
type Context = { supabase: unknown; userId: string };
type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as Row | null | undefined;
const uuid = z.string().uuid();

/** The database's own messages are written for staff, so they are shown as they are. */
function fail(error: unknown): never {
  if (isMissingSchemaError(error)) throw new Error(NEEDS_JOURNEY_MIGRATION);
  const message = (error as { message?: unknown } | null)?.message;
  throw new Error(typeof message === "string" && message ? message : "That did not work.");
}

async function call(context: Context, name: string, params: Row): Promise<void> {
  const { error } = await (context.supabase as SupabaseClient).rpc(name, params);
  if (error) fail(error);
}

async function admin(): Promise<SupabaseClient> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as SupabaseClient;
}

/* ---------- documents ---------- */

const documentType = z.enum(
  Object.keys(CASE_DOCUMENTS) as [CaseDocumentType, ...CaseDocumentType[]],
);
const documentDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable();
const needsDate = (type: CaseDocumentType, date: string | null) => {
  if (type === "flight_ticket" && !date) throw new Error("Give the arrival date of the flight.");
};

export const uploadCaseDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        caseId: uuid,
        type: documentType,
        fileName: z.string().trim().min(1).max(200),
        date: documentDate,
        base64: z
          .string()
          .min(10)
          .max(Math.ceil((MAX_CASE_FILE_BYTES * 4) / 3) + 8),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    needsDate(data.type, data.date);
    const { personId, staffId } = await (
      await import("./case-journey.server")
    ).leadForStaff(context, data.caseId);
    const { base64ToBytes } = await import("./intake/bytes");
    const bytes = base64ToBytes(data.base64);
    const isPdf = String.fromCharCode(...bytes.subarray(0, 5)) === "%PDF-";
    const mimeType = isPdf ? "application/pdf" : sniffImageType(bytes);
    if (!mimeType) throw new Error("Use a PDF, or a JPG or PNG photo.");
    const db = await admin();
    // Without the new types and rules an upload would be stored but prove nothing.
    const ready = await db.from("travel_checklist").select("item").limit(1);
    if (ready.error) fail(ready.error);
    const { storeCaseDocument } = await import("./case-journey.server");
    try {
      const path = await storeCaseDocument(db, {
        caseId: data.caseId,
        personId,
        staffId,
        type: data.type,
        title: data.fileName,
        bytes,
        mimeType,
        documentDate: data.date,
      });
      if (data.type === "medical_report") {
        // The timed job reads it like a report from WhatsApp, and hospitals get it by email.
        const { error } = await db.from("lead_intake_attachments").insert({
          lead_id: data.caseId,
          source: "staff",
          external_id: path,
          attachment_type: "report",
          file_name: data.fileName,
          mime_type: mimeType,
          size_bytes: bytes.byteLength,
          storage_path: path,
          download_status: "stored",
          ai_status: "pending",
          status_note: "The AI reads it within about 15 minutes.",
        });
        if (error) throw error;
      }
    } catch (e) {
      fail(e);
    }
    return { message: `${CASE_DOCUMENTS[data.type]} uploaded.` };
  });

/** A file the patient sent on WhatsApp, kept as e.g. the passport copy. */
export const fileAttachmentAs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ attachmentId: uuid, type: documentType, date: documentDate }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    needsDate(data.type, data.date);
    const { data: found, error } = await (context.supabase as unknown as SupabaseClient)
      .from("lead_intake_attachments")
      .select("lead_id, file_name, mime_type, size_bytes, storage_path, download_status")
      .eq("id", data.attachmentId)
      .maybeSingle();
    if (error) fail(error);
    const file = found as Row | null;
    if (!file || (file.download_status ?? "stored") !== "stored") {
      throw new Error("This file is not available.");
    }
    const caseId = file.lead_id as string;
    const { personId, staffId } = await (
      await import("./case-journey.server")
    ).leadForStaff(context, caseId);
    const { error: failed } = await (await admin()).from("documents").insert({
      case_id: caseId,
      person_id: personId,
      document_type: data.type,
      title: file.file_name,
      storage_path: file.storage_path,
      file_size_bytes: file.size_bytes,
      mime_type: file.mime_type,
      uploaded_by: staffId,
      document_date: data.date,
    });
    if (failed) fail(failed);
    return { message: `Saved as ${CASE_DOCUMENTS[data.type].toLowerCase()}.` };
  });

/** Admins only, by the database's rule. The file itself stays in the private storage. */
export const deleteCaseDocument = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ documentId: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    const { data: deleted, error } = await (context.supabase as unknown as SupabaseClient)
      .from("documents")
      .update({ deleted_at: new Date().toISOString() })
      .eq("id", data.documentId)
      .is("deleted_at", null)
      .select("id");
    if (error) fail(error);
    if (!deleted?.length) throw new Error("Only an admin can delete a file.");
    return { message: "File deleted. This is saved in the history." };
  });

/* ---------- checklist, confirmation, UHID, quotation, feedback ---------- */

export const setTravelItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ caseId: uuid, item: z.string().max(40), done: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    await call(context, "set_travel_item", {
      p_case_id: data.caseId,
      p_item: data.item,
      p_done: data.done,
    });
    return { message: "Saved." };
  });

export const markPatientConfirmation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ messageId: uuid, confirmed: z.boolean() }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    await call(context, "mark_patient_confirmation", {
      p_message_id: data.messageId,
      p_confirmed: data.confirmed,
    });
    return { message: data.confirmed ? "Marked as confirmation." : "Mark removed." };
  });

export const saveHospitalPatientId = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        caseId: uuid,
        hospitalId: uuid,
        uhid: z.string().trim().min(1, "Type the UHID.").max(60),
        ipNumber: z.string().trim().max(60),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    await call(context, "save_hospital_patient_id", {
      p_case_id: data.caseId,
      p_hospital_id: data.hospitalId,
      p_uhid: data.uhid,
      p_ip_number: data.ipNumber || null,
    });
    return { message: "Hospital number saved." };
  });

export const dismissHospitalIdProposal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: uuid }).parse(input))
  .handler(async ({ data, context }): Promise<Done> => {
    await call(context, "dismiss_hospital_id_proposal", { p_id: data.id });
    return { message: "Ignored." };
  });

/** Staff pressed Share or Send. Before migration 0019 there is nowhere to save it. */
export const recordQuotationSent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ quotationId: uuid, method: z.enum(["pdf", "link"]) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<{ saved: boolean }> => {
    const { error } = await (context.supabase as unknown as SupabaseClient).rpc(
      "record_quotation_sent",
      { p_quotation_id: data.quotationId, p_method: data.method },
    );
    if (error && !isMissingSchemaError(error)) fail(error);
    return { saved: !error };
  });

export const recordCaseFeedback = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        caseId: uuid,
        feedback: z.string().trim().min(1).max(2000),
        rating: z.number().int().min(1).max(5).nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    await call(context, "record_case_feedback", {
      p_case_id: data.caseId,
      p_feedback: data.feedback,
      p_rating: data.rating,
    });
    return { message: "Feedback saved." };
  });

/* ---------- WhatsApp reply ---------- */

/** Sends what staff typed, within 24 hours of the patient's last message, and saves it. */
export const sendWhatsAppReply = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ caseId: uuid, text: z.string().trim().min(1).max(4000) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Done> => {
    const { personId, person, staffId } = await (
      await import("./case-journey.server")
    ).leadForStaff(context, data.caseId);
    const db = await admin();
    const [comms, others] = await Promise.all([
      db
        .from("communications")
        .select("occurred_at, from_identifier")
        .eq("case_id", data.caseId)
        .eq("channel", "whatsapp")
        .eq("direction", "incoming")
        .is("deleted_at", null)
        .order("occurred_at", { ascending: false })
        .limit(1),
      db
        .from("lead_messages")
        .select("received_at")
        .eq("lead_id", data.caseId)
        .eq("source", "whatsapp")
        .eq("direction", "inbound")
        .order("received_at", { ascending: false })
        .limit(1),
    ]);
    if (comms.error) fail(comms.error);
    if (others.error) fail(others.error);
    const last = ((comms.data ?? []) as Row[])[0];
    const incoming = [last?.occurred_at, ((others.data ?? []) as Row[])[0]?.received_at]
      .filter((at): at is string => typeof at === "string")
      .map((occurredAt) => ({ kind: "whatsapp", direction: "incoming", occurredAt }));
    if (!replyWindowEnd(incoming)) {
      throw new Error(
        "The patient's last message is over 24 hours old, so WhatsApp does not allow a reply from here. Use Open WhatsApp.",
      );
    }
    // The number the patient wrote from is the surest one.
    const to =
      whatsappNumber(text(last?.from_identifier), null) ??
      whatsappNumber(text(person?.whatsapp_number), text(person?.primary_phone));
    if (!to) throw new Error("This lead has no full WhatsApp number.");

    const { sendWhatsAppText } = await import("./whatsapp/send.server");
    const sent = await sendWhatsAppText(to, data.text);
    if (!sent.ok) throw new Error(`Not sent: ${sent.message}`);
    const { error } = await db.from("communications").insert({
      case_id: data.caseId,
      person_id: personId,
      channel: "whatsapp",
      direction: "outgoing",
      body: data.text,
      // As the phone's own replies are saved, so one message is never saved twice.
      provider: "meta_whatsapp",
      external_message_id: sent.messageId,
      to_identifier: to,
      created_by: staffId,
      occurred_at: new Date().toISOString(),
    });
    if (error) {
      console.error("[whatsapp] a sent reply could not be saved.");
      return {
        message: "Sent, but it could not be saved in the conversation. Do not send it again.",
      };
    }
    return { message: "Sent." };
  });

/* ---------- the next step of the leads in a list ---------- */

/** Each lead's next step and what is missing for it; empty until migration 0019 is applied. */
export const getLeadJourneys = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ caseIds: z.array(uuid).min(1).max(JOURNEYS_PER_CALL) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<Record<string, Journey>> => {
    const db = context.supabase as unknown as SupabaseClient;
    const found = await Promise.all(
      data.caseIds.map((id) => db.rpc("get_case_journey", { p_case_id: id })),
    );
    const journeys: Record<string, Journey> = {};
    found.forEach(({ data: journey, error }, i) => {
      if (error && !isMissingSchemaError(error)) fail(error);
      if (journey) journeys[data.caseIds[i]] = journey as Journey;
    });
    return journeys;
  });

/* ---------- search ---------- */

export type LeadHit = { leadId: string; name: string; detail: string | null };

/** Leads by Lead ID, name, phone or a hospital's UHID. Row-level security applies. */
export const searchLeads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ query: z.string().trim().min(2).max(60) }).parse(input),
  )
  .handler(async ({ data, context }): Promise<LeadHit[]> => {
    const db = context.supabase as unknown as SupabaseClient;
    // Only letters, digits and a few signs, so the text cannot change the filter.
    const words = data.query.replace(/[^\p{L}\p{N}\-/.@ ]/gu, " ").trim();
    if (words.length < 2) return [];
    const like = `"%${words}%"`;
    const digits = words.replace(/\D/g, "");
    const [first, ...rest] = words.split(/\s+/);
    const people = [
      `first_name.ilike.${like}`,
      `last_name.ilike.${like}`,
      ...(rest.length
        ? [`and(first_name.ilike."%${first}%",last_name.ilike."%${rest.join(" ")}%")`]
        : []),
      ...(digits.length >= 5 && digits.length >= words.replace(/[\s\-+]/g, "").length
        ? [`primary_phone.ilike.%${digits}%`, `whatsapp_number.ilike.%${digits}%`]
        : []),
    ].join(",");
    const columns =
      "id, case_number, diagnosis, disease, persons!cases_person_id_fkey!inner ( first_name, last_name )";
    const leads = () => db.from("cases").select(columns).is("deleted_at", null).limit(8);
    const [byId, byPerson, byHospital] = await Promise.all([
      leads().ilike("case_number", `%${words}%`),
      leads().or(people, { referencedTable: "persons" }).order("created_at", { ascending: false }),
      db
        .from("case_hospital_ids")
        .select(`uhid, ip_number, hospitals ( name ), cases!inner ( ${columns} )`)
        .or(`uhid.ilike.${like},ip_number.ilike.${like}`)
        .limit(8),
    ]);
    if (byId.error) fail(byId.error);
    if (byPerson.error) fail(byPerson.error);
    if (byHospital.error && !isMissingSchemaError(byHospital.error)) fail(byHospital.error);

    const hits = new Map<string, LeadHit>();
    const add = (row: Row | null | undefined, detail: string | null) => {
      if (!row || hits.has(row.id as string)) return;
      const person = one(row.persons);
      hits.set(row.id as string, {
        leadId: leadDisplayId(text(row.case_number), row.id as string),
        name:
          [text(person?.first_name), text(person?.last_name)].filter(Boolean).join(" ") ||
          "Unnamed enquiry",
        detail: detail ?? text(row.diagnosis) ?? text(row.disease),
      });
    };
    for (const row of (byHospital.data ?? []) as unknown as Row[]) {
      add(one(row.cases), `${text(one(row.hospitals)?.name) ?? "Hospital"} UHID ${row.uhid}`);
    }
    for (const row of [...(byId.data ?? []), ...(byPerson.data ?? [])] as Row[]) add(row, null);
    return [...hits.values()].slice(0, 12);
  });
