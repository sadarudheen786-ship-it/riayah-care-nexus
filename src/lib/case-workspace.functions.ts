/**
 * Case Workspace data: everything one lead's workspace page shows, in one call.
 * Signed-in staff only. Reads go through the user's own client, so the same
 * row-level security as the Leads page applies; hospital requests are read with
 * the service role only after the user has been shown to see the case.
 *
 * Financial columns (revenue, cost, probability, health score) are never
 * selected here. When they return they must be admin-only.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { LeadAiBrief, LeadIntakeAttachment } from "./leads.functions";
import { documentLabel, replyWindowEnd, type Journey } from "./case-journey";
import type { CaseQuotation, HospitalPatientId } from "./case-journey.server";
import { countryFromPhone, leadDisplayId } from "./phone-country";
import { leadOrigin, type LeadOrigin } from "./lead-origin";
import { stageLabel } from "./lead-stages";
import {
  chatChannel,
  replyWindows,
  type PatientChannel,
  type ReplyWindow,
} from "./social/channels";
import { tidyPatientName } from "./email/hospital-email";
import {
  attachmentBadges,
  canRetryAttachment,
  isAttachmentStored,
  type AttachmentBadge,
} from "./whatsapp/attachment-status";
import {
  buildTimelineEvents,
  cleanStoredReply,
  replyRequestId,
  conversationKind,
  matchHospitalReplies,
  patientWaitingHours,
  parseVoiceNote,
  type ConversationKind,
  type MatchedReply,
  type TimelineEvent,
  type VoiceNoteText,
} from "./case-workspace";

const INTAKE_BUCKET = "patient-intake";

export type WorkspaceReport = {
  id: string;
  createdAt: string;
  diagnosis: string | null;
  summary: string | null;
  findings: string[];
  redFlags: string[];
  reportDate: string | null;
  hospitalOrLab: string | null;
  file: { kind: "attachment" | "document"; id: string; name: string; stored: boolean } | null;
};

export type WorkspaceMessage = {
  id: string;
  kind: ConversationKind;
  /** The chat it can be answered in. */
  channel: PatientChannel | null;
  direction: string;
  occurredAt: string;
  subject: string | null;
  text: string | null;
  voice: VoiceNoteText | null;
  counterpart: string | null;
  /** The patient's "yes", marked by staff. */
  isConfirmation: boolean;
  links: Array<{ url: string; type: string }>;
};

export type WorkspaceHospitalRequest = {
  id: string;
  hospitalName: string;
  toEmail: string;
  status: "sent" | "failed" | "replied" | "cancelled";
  sentAt: string;
  repliedAt: string | null;
};

export type WorkspaceDocument = {
  kind: "attachment" | "document";
  id: string;
  name: string;
  type: string;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: string;
  stored: boolean;
  badges: AttachmentBadge[];
  note: string | null;
  /** An admin can download or read it again. */
  canRetry: boolean;
  uploadedBy: string | null;
};

export type WorkspaceEvent = TimelineEvent;

export type CaseWorkspace = {
  caseId: string;
  leadId: string;
  workflowStage: string;
  stageLabel: string;
  status: string;
  isLost: boolean;
  createdAt: string;
  updatedAt: string;
  source: string | null;
  origin: LeadOrigin;
  urgency: string;
  condition: string | null;
  specialty: string | null;
  patient: {
    name: string;
    gender: string | null;
    age: number | null;
    nationality: string | null;
    country: string | null;
    countryFromPhone: boolean;
    phone: string | null;
    whatsapp: string | null;
    email: string | null;
    language: string | null;
  };
  coordinator: { id: string; name: string } | null;
  brief: LeadAiBrief | null;
  /** Hours since the patient's first unanswered message; null when nobody waits. */
  waitingHours: number | null;
  /** Until when a prepared message can be sent from here; null when it cannot. */
  replyUntil: string | null;
  /** The chats the patient wrote in, the newest first, and how long each is open. */
  replyWindows: ReplyWindow[];
  /** Null until migration 0019 is applied. */
  journey: Journey | null;
  travel: Array<{ item: string; done: boolean; by: string | null; at: string | null }>;
  hospitalIds: HospitalPatientId[];
  proposedIds: HospitalPatientId[];
  quotations: CaseQuotation[];
  reports: WorkspaceReport[];
  conversation: WorkspaceMessage[];
  hospitalRequests: WorkspaceHospitalRequest[];
  repliesByRequest: Record<string, MatchedReply[]>;
  documents: WorkspaceDocument[];
  timeline: WorkspaceEvent[];
};

type Row = Record<string, unknown>;

/** Files that came as links with a Messenger, Instagram or form message. */
function messageLinks(value: unknown): Array<{ url: string; type: string }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: Row | null) => {
    if (typeof item?.url !== "string" || typeof item.type !== "string") return [];
    return /^https?:\/\//i.test(item.url) ? [{ url: item.url, type: item.type }] : [];
  });
}
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const strList = (v: unknown) =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : [];
const newestFirst = <T extends { at?: string; occurredAt?: string; createdAt?: string }>(
  a: T,
  b: T,
) =>
  new Date(b.at ?? b.occurredAt ?? b.createdAt ?? 0).getTime() -
  new Date(a.at ?? a.occurredAt ?? a.createdAt ?? 0).getTime();

function ageFrom(dateOfBirth: string | null): number | null {
  if (!dateOfBirth) return null;
  const born = new Date(dateOfBirth);
  if (Number.isNaN(born.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - born.getFullYear();
  if (now < new Date(now.getFullYear(), born.getMonth(), born.getDate())) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

const CASE_COLUMNS = `id, case_number, person_id, status, workflow_stage, urgency, lead_source, disease,
  diagnosis, specialty, created_at, updated_at, coordinator_id,
  persons!cases_person_id_fkey ( first_name, last_name, gender, date_of_birth, nationality,
    country_of_residence, primary_phone, whatsapp_number, email, preferred_language ),
  users!cases_coordinator_id_fkey ( id, full_name )`;

async function findCase(supabase: SupabaseClient, leadId: string): Promise<Row | null> {
  const { data, error } = await supabase
    .from("cases")
    .select(CASE_COLUMNS)
    .eq("case_number", leadId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  if (data) return data as Row;
  // Leads without a case number use "RC-" + the first 8 characters of the case id.
  if (!/^RC-[0-9A-F]{8}$/i.test(leadId)) return null;
  const { data: rows, error: listError } = await supabase
    .from("cases")
    .select(CASE_COLUMNS)
    .is("case_number", null)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1000);
  if (listError) throw listError;
  return (
    ((rows ?? []) as Row[]).find(
      (r) => leadDisplayId(null, r.id as string).toUpperCase() === leadId.toUpperCase(),
    ) ?? null
  );
}

export const getCaseWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        caseNumber: z
          .string()
          .trim()
          .regex(/^RC-[0-9A-Z]{4,24}$/i, "Not a Lead ID")
          .transform((v) => v.toUpperCase()),
      })
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<CaseWorkspace> => {
    const db = context.supabase as unknown as SupabaseClient;
    const caseRow = await findCase(db, data.caseNumber);
    if (!caseRow) throw new Error(`No lead ${data.caseNumber} found.`);
    const caseId = caseRow.id as string;

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { loadCaseJourney } = await import("./case-journey.server");
    const { hasHumanAgent } = await import("./social/inbound.server");
    const [
      extra,
      briefs,
      extractions,
      attachments,
      documents,
      comms,
      leadMessages,
      audit,
      requests,
      attribution,
      sourceSet,
      humanAgent,
    ] = await Promise.all([
      loadCaseJourney(db, caseId),
      db
        .from("lead_ai_briefs")
        .select("*")
        .eq("lead_id", caseId)
        .order("generated_at", { ascending: false })
        .limit(1),
      db
        .from("document_extractions")
        .select(
          "id, processor_key, status, detected_document_type, extraction, document_id, created_at",
        )
        .eq("case_id", caseId)
        .order("created_at", { ascending: false })
        .limit(100),
      db
        .from("lead_intake_attachments")
        .select("*")
        .eq("lead_id", caseId)
        .order("created_at", { ascending: false }),
      db
        .from("documents")
        .select("id, title, document_type, mime_type, file_size_bytes, created_at, uploaded_by")
        .eq("case_id", caseId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false }),
      db
        .from("communications")
        .select(
          "id, channel, direction, subject, body, occurred_at, from_identifier, to_identifier, provider, provider_payload",
        )
        .eq("case_id", caseId)
        .is("deleted_at", null)
        .order("occurred_at", { ascending: false })
        .limit(300),
      db
        .from("lead_messages")
        .select("id, source, direction, text, attachments, received_at")
        .eq("lead_id", caseId)
        .order("received_at", { ascending: false })
        .limit(200),
      db
        .from("ai_intake_audit")
        .select("id, action, human_change, output, input_source, changed_by, created_at")
        .eq("case_id", caseId)
        .order("created_at", { ascending: false })
        .limit(300),
      // The case is visible to this user (found above), so the service role may read its requests.
      (supabaseAdmin as unknown as SupabaseClient)
        .from("hospital_case_emails")
        .select("id, hospital_name, to_email, status, sent_at, replied_at")
        .eq("case_id", caseId)
        .order("sent_at", { ascending: false }),
      db
        .from("lead_attribution")
        .select("*")
        .eq("case_id", caseId)
        .order("created_at", { ascending: true })
        .limit(1),
      // A column of migration 0022: without it nothing was set.
      db.from("cases").select("source_set").eq("id", caseId).maybeSingle(),
      hasHumanAgent(supabaseAdmin as unknown as SupabaseClient),
    ]);
    for (const result of [
      briefs,
      extractions,
      attachments,
      documents,
      comms,
      leadMessages,
      audit,
    ]) {
      if (result.error) throw result.error;
    }

    // Who did what on the timeline.
    const staffIds = [
      ...new Set(
        [
          ...((audit.data ?? []) as Row[]).map((r) => str(r.changed_by)),
          ...((documents.data ?? []) as Row[]).map((r) => str(r.uploaded_by)),
          ...extra.travel.map((t) => t.byId),
        ].filter(Boolean),
      ),
    ] as string[];
    const staffNames = new Map<string, string>();
    if (staffIds.length) {
      const { data: staff } = await db.from("users").select("id, full_name").in("id", staffIds);
      for (const s of (staff ?? []) as Row[])
        staffNames.set(s.id as string, (s.full_name as string) ?? "");
    }

    const person = (
      Array.isArray(caseRow.persons) ? caseRow.persons[0] : caseRow.persons
    ) as Row | null;
    const coordinator = (
      Array.isArray(caseRow.users) ? caseRow.users[0] : caseRow.users
    ) as Row | null;
    const phone = str(person?.primary_phone);
    const whatsapp = str(person?.whatsapp_number);
    const residence = str(person?.country_of_residence);
    const phoneCountry = residence ? null : countryFromPhone(whatsapp ?? phone);

    const attachmentRows = (attachments.data ?? []) as LeadIntakeAttachment[];
    const attachmentById = new Map(attachmentRows.map((a) => [a.id, a]));
    const documentRows = (documents.data ?? []) as Row[];
    const documentById = new Map(documentRows.map((d) => [d.id as string, d]));

    const reports: WorkspaceReport[] = ((extractions.data ?? []) as Row[])
      .filter(
        (r) =>
          r.status === "completed" &&
          (r.detected_document_type === "medical_report" ||
            r.processor_key !== "whatsapp_report_reader"),
      )
      .map((r) => {
        const x = (r.extraction ?? {}) as Row;
        const attachment = attachmentById.get(str(x.source_attachment_id) ?? "");
        const document = documentById.get(str(r.document_id) ?? "");
        return {
          id: r.id as string,
          createdAt: r.created_at as string,
          diagnosis: str(x.diagnosis),
          summary: str(x.condition_summary) ?? str(x.summary),
          findings: strList(x.key_findings),
          redFlags: strList(x.red_flags),
          reportDate: str(x.report_date),
          hospitalOrLab: str(x.hospital_or_lab),
          file: attachment
            ? {
                kind: "attachment" as const,
                id: attachment.id,
                name: attachment.file_name,
                stored: isAttachmentStored(attachment),
              }
            : document
              ? {
                  kind: "document" as const,
                  id: document.id as string,
                  name: (document.title as string) ?? "Document",
                  stored: true,
                }
              : null,
        };
      });

    const commRows = (comms.data ?? []) as Row[];
    const conversation: WorkspaceMessage[] = [
      ...commRows.map((m) => {
        const body = str(m.body);
        const kind = conversationKind(str(m.channel), body, str(m.provider));
        const incoming = m.direction === "incoming";
        return {
          id: `c:${m.id as string}`,
          kind,
          channel: chatChannel(m.channel, m.provider),
          direction: (m.direction as string) ?? "incoming",
          occurredAt: m.occurred_at as string,
          subject: str(m.subject),
          text:
            kind === "voice"
              ? null
              : m.provider === "resend_inbound"
                ? cleanStoredReply(body, true)
                : body,
          voice: kind === "voice" && body ? parseVoiceNote(body) : null,
          counterpart:
            kind === "email" ? str(incoming ? m.from_identifier : m.to_identifier) : null,
          isConfirmation: extra.confirmations.has(m.id as string),
          links: [],
        };
      }),
      ...((leadMessages.data ?? []) as Row[]).map((m) => ({
        id: `m:${m.id as string}`,
        kind: conversationKind(str(m.source), str(m.text)),
        // Only WhatsApp has a number to answer to; the others came through another tool.
        channel: m.source === "whatsapp" ? ("whatsapp" as const) : null,
        direction: (m.direction as string) ?? "incoming",
        occurredAt: m.received_at as string,
        subject: null,
        text: str(m.text),
        voice: null,
        counterpart: null,
        isConfirmation: extra.confirmations.has(m.id as string),
        links: messageLinks(m.attachments),
      })),
    ].sort(newestFirst);

    const requestRows = ((requests.error ? [] : requests.data) ?? []) as Row[];
    const hospitalRequests: WorkspaceHospitalRequest[] = requestRows.map((r) => ({
      id: r.id as string,
      hospitalName: r.hospital_name as string,
      toEmail: r.to_email as string,
      status: r.status as WorkspaceHospitalRequest["status"],
      sentAt: r.sent_at as string,
      repliedAt: str(r.replied_at),
    }));
    const repliesByRequest = matchHospitalReplies(
      hospitalRequests,
      commRows
        .filter(
          (m) =>
            m.channel === "email" && m.direction === "incoming" && m.provider === "resend_inbound",
        )
        .map((m) => ({
          id: m.id as string,
          fromAddress: str(m.from_identifier),
          body: str(m.body),
          occurredAt: m.occurred_at as string,
          requestId: replyRequestId(m.provider_payload),
        })),
    );

    const docs: WorkspaceDocument[] = [
      ...attachmentRows.map((a) => ({
        kind: "attachment" as const,
        id: a.id,
        name: a.file_name,
        type: documentLabel(a.attachment_type),
        mimeType: a.mime_type,
        sizeBytes: isAttachmentStored(a) ? a.size_bytes : null,
        createdAt: a.created_at,
        stored: isAttachmentStored(a),
        badges: attachmentBadges(a),
        note: str(a.status_note),
        canRetry: canRetryAttachment(a),
        uploadedBy: null,
      })),
      ...documentRows.map((d) => ({
        kind: "document" as const,
        id: d.id as string,
        name: (d.title as string) ?? "Document",
        type: documentLabel(str(d.document_type)),
        mimeType: str(d.mime_type),
        sizeBytes: (d.file_size_bytes as number | null) ?? null,
        createdAt: d.created_at as string,
        stored: true,
        badges: [],
        note: null,
        canRetry: false,
        uploadedBy: staffNames.get(str(d.uploaded_by) ?? "") ?? null,
      })),
    ].sort(newestFirst);

    const auditRows = ((audit.data ?? []) as Row[]).map((r) => ({
      id: r.id as string,
      action: r.action as string,
      human_change: r.human_change,
      output: r.output,
      input_source: str(r.input_source),
      changed_by: str(r.changed_by),
      created_at: r.created_at as string,
      case_id: caseId,
    }));
    const timeline: WorkspaceEvent[] = [
      ...buildTimelineEvents({ audit: auditRows, requests: hospitalRequests, staffNames }),
      // The intake audit records "Lead created" for most leads; add it only when missing.
      ...(auditRows.some((r) => r.action === "lead_created")
        ? []
        : [
            {
              id: "created",
              at: caseRow.created_at as string,
              title: "Lead created",
              detail: str(caseRow.lead_source)?.replace(/_/g, " ") ?? null,
              by: null,
              byAi: false,
              caseId,
            },
          ]),
    ].sort(newestFirst);

    const briefRows = (briefs.data ?? []) as LeadAiBrief[];
    const status = caseRow.status as string;
    const workflowStage = caseRow.workflow_stage as string;
    const name = tidyPatientName(
      [str(person?.first_name), str(person?.last_name)].filter(Boolean).join(" "),
    );

    return {
      caseId,
      leadId: leadDisplayId(str(caseRow.case_number), caseId),
      workflowStage,
      stageLabel: stageLabel(workflowStage),
      status,
      isLost: status === "lost" || status === "cancelled",
      createdAt: caseRow.created_at as string,
      updatedAt: caseRow.updated_at as string,
      source: str(caseRow.lead_source),
      origin: leadOrigin(
        {
          sourceSet: (sourceSet.data as Row | null)?.source_set,
          leadSource: caseRow.lead_source,
        },
        ((attribution.data ?? []) as Row[])[0],
      ),
      urgency: caseRow.urgency as string,
      condition: str(caseRow.diagnosis) ?? str(caseRow.disease),
      specialty: str(caseRow.specialty) ?? briefRows[0]?.likely_specialty ?? null,
      patient: {
        name: name ?? "Unnamed enquiry",
        gender: str(person?.gender),
        age: ageFrom(str(person?.date_of_birth)),
        nationality: str(person?.nationality),
        country: residence ?? phoneCountry,
        countryFromPhone: !!phoneCountry,
        phone,
        whatsapp,
        email: str(person?.email),
        language: str(person?.preferred_language),
      },
      coordinator: coordinator?.id
        ? { id: coordinator.id as string, name: (coordinator.full_name as string) ?? "Coordinator" }
        : null,
      brief: briefRows[0] ?? null,
      waitingHours: patientWaitingHours(conversation),
      replyUntil: replyWindowEnd(conversation),
      replyWindows: replyWindows(conversation, humanAgent),
      journey: extra.journey,
      travel: extra.travel.map(({ byId, ...tick }) => ({
        ...tick,
        by: staffNames.get(byId ?? "") ?? null,
      })),
      hospitalIds: extra.hospitalIds,
      proposedIds: extra.proposedIds,
      quotations: extra.quotations,
      reports,
      conversation,
      hospitalRequests,
      repliesByRequest,
      documents: docs,
      timeline,
    };
  });

/** A short-lived link to a file from the documents table (WhatsApp files use getLeadReportSignedUrl). */
export const getCaseDocumentSignedUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ documentId: z.string().uuid(), download: z.boolean().default(false) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: doc, error } = await context.supabase
      .from("documents")
      .select("id, title, storage_path")
      .eq("id", data.documentId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error || !doc) throw new Error("This private document is unavailable.");
    const storage = context.supabase.storage.from(INTAKE_BUCKET);
    const signed = data.download
      ? await storage.createSignedUrl(doc.storage_path, 60, { download: doc.title })
      : await storage.createSignedUrl(doc.storage_path, 60);
    if (signed.error || !signed.data?.signedUrl) {
      throw new Error("This private document is unavailable.");
    }
    return signed.data.signedUrl;
  });
