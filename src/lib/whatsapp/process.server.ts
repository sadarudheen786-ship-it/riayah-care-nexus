/**
 * Background processing for one inbound WhatsApp message, run after Meta has
 * received its 200:
 *   0. send the fixed automatic reply, if one is due (off unless WHATSAPP_AUTO_REPLY=on),
 *   1. download and store the file privately,
 *   2. transcribe voice notes,
 *   3. have AI read the report, photo, transcript or long message and fill the lead.
 *
 * It runs only for messages seen for the first time (the intake ignores repeated
 * WhatsApp message ids), so AI never runs twice for one delivery. Every step
 * records its outcome on the attachment, so anything cut short can be retried.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  aiErrorMessage,
  aiKey,
  extractReport,
  transcribeAudio,
  transcriptionKey,
} from "@/lib/intake/ai.server";
import { bytesToBase64 } from "@/lib/intake/bytes";
import {
  downloadAndStoreAttachment,
  getAttachment,
  readStoredAttachment,
  updateAttachment,
  type StoreResult,
  type WhatsAppAttachmentRow,
} from "./attachments.server";
import type { AttachmentAiStatus, AttachmentDownloadStatus } from "./attachment-status";
import { isTextWorthReading } from "./lead-fill";
import { isAiReadable, type ParsedWhatsAppMessage, type WhatsAppMediaKind } from "./payload";
import { applyReportExtraction } from "./report.server";
import { runAutoReplies } from "./auto-reply.server";

type Admin = SupabaseClient<Database>;

const PROVIDER = "meta_whatsapp";

async function adminClient(): Promise<Admin> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as Admin;
}

function mediaKindFor(attachment: WhatsAppAttachmentRow): WhatsAppMediaKind {
  if (attachment.attachment_type === "voice_note" || attachment.attachment_type === "audio") {
    return "audio";
  }
  if (attachment.attachment_type === "video") return "video";
  return attachment.mime_type.startsWith("image/") ? "image" : "document";
}

/** Downloads the file and links it to the conversation entry for the message. */
async function storeWhatsAppFile(
  admin: Admin,
  attachment: WhatsAppAttachmentRow,
  communicationId: string | null,
): Promise<StoreResult> {
  const stored = await downloadAndStoreAttachment(admin, attachment);
  if (stored.ok && communicationId) {
    await admin
      .from("communications")
      .update({ attachment_path: attachment.storage_path })
      .eq("id", communicationId);
  }
  return stored;
}

/** Creates (once) the documents row for a stored report, so facts can cite it. */
async function ensureReportDocument(
  admin: Admin,
  attachment: WhatsAppAttachmentRow,
  personId: string,
  sizeBytes: number,
  mimeType: string,
): Promise<string | null> {
  const { data: existing } = await admin
    .from("documents")
    .select("id")
    .eq("storage_path", attachment.storage_path)
    .is("deleted_at", null)
    .maybeSingle();
  if (existing) return existing.id;
  const { data, error } = await admin
    .from("documents")
    .insert({
      case_id: attachment.lead_id,
      person_id: personId,
      document_type: "medical_report",
      storage_path: attachment.storage_path,
      title: attachment.file_name,
      mime_type: mimeType,
      file_size_bytes: sizeBytes,
      notes: "Received on WhatsApp.",
    })
    .select("id")
    .single();
  if (error) return null;
  return data.id;
}

/** Saves (or updates) the transcript row for a voice note and returns any earlier transcript. */
async function voiceTranscriptRow(admin: Admin, attachment: WhatsAppAttachmentRow) {
  const { data } = await admin
    .from("voice_transcripts")
    .select("id, status, transcript")
    .eq("audio_storage_path", attachment.storage_path)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}

type ReadContext = {
  attachment: WhatsAppAttachmentRow;
  bytes: Uint8Array;
  mimeType: string;
  caption: string | null;
  communicationId: string | null;
};

async function setAi(
  admin: Admin,
  attachmentId: string,
  status: AttachmentAiStatus,
  note: string | null,
): Promise<{ aiStatus: AttachmentAiStatus; message: string }> {
  await updateAttachment(admin, attachmentId, { ai_status: status, status_note: note });
  return { aiStatus: status, message: note ?? "Read by AI." };
}

/** Transcribes (voice) and reads a stored file with AI, then fills the lead. */
async function readAttachmentWithAi(
  admin: Admin,
  context: ReadContext,
): Promise<{ aiStatus: AttachmentAiStatus; message: string }> {
  const { attachment } = context;
  const kind = mediaKindFor(attachment);
  if (!isAiReadable(kind, context.mimeType)) {
    return setAi(admin, attachment.id, "unsupported", "Stored. AI cannot read this file type.");
  }

  const { data: caseRow } = await admin
    .from("cases")
    .select("person_id")
    .eq("id", attachment.lead_id)
    .single();
  if (!caseRow)
    return setAi(admin, attachment.id, "failed", "The lead for this file was not found.");

  try {
    if (kind === "audio") {
      const earlier = await voiceTranscriptRow(admin, attachment);
      let transcript = earlier?.status === "completed" ? (earlier.transcript ?? null) : null;

      if (!transcript) {
        if (!transcriptionKey()) {
          const note = "Transcription pending: OPENAI_API_KEY is not set.";
          if (!earlier) {
            await admin.from("voice_transcripts").insert({
              audio_storage_path: attachment.storage_path,
              audio_mime_type: context.mimeType,
              case_id: attachment.lead_id,
              person_id: caseRow.person_id,
              communication_id: context.communicationId,
              status: "pending",
              error_message: note,
            });
          }
          return setAi(admin, attachment.id, "pending", note);
        }

        await updateAttachment(admin, attachment.id, { ai_status: "processing" });
        const result = await transcribeAudio(context.bytes, context.mimeType, "voice-note");
        const row = {
          audio_storage_path: attachment.storage_path,
          audio_mime_type: context.mimeType,
          case_id: attachment.lead_id,
          person_id: caseRow.person_id,
          communication_id: context.communicationId,
          status: result ? ("completed" as const) : ("failed" as const),
          transcript: result?.transcript ?? null,
          model: result?.model ?? null,
          error_message: result ? null : "No speech could be transcribed.",
        };
        if (earlier) await admin.from("voice_transcripts").update(row).eq("id", earlier.id);
        else await admin.from("voice_transcripts").insert(row);
        if (!result)
          return setAi(admin, attachment.id, "failed", "No speech could be transcribed.");
        transcript = result.transcript;

        if (context.communicationId) {
          await admin
            .from("communications")
            .update({ body: `Voice note transcript: ${transcript}` })
            .eq("id", context.communicationId)
            .is("body", null);
        }
      }

      if (!isTextWorthReading(transcript)) {
        return setAi(admin, attachment.id, "completed", "Transcribed. Too short for AI reading.");
      }
      if (!aiKey()) {
        return setAi(
          admin,
          attachment.id,
          "pending",
          "AI reading pending: ANTHROPIC_API_KEY is not set.",
        );
      }
      const extraction = await extractReport({
        kind: "text",
        text: transcript,
        source: "voice_transcript",
      });
      if (!extraction)
        return setAi(admin, attachment.id, "failed", "AI could not read this voice note.");
      await applyReportExtraction(admin, {
        caseId: attachment.lead_id,
        extraction: extraction.data,
        model: extraction.model,
        source: "voice_transcript",
        attachmentId: attachment.id,
        communicationId: context.communicationId,
        transcript,
      });
      return setAi(admin, attachment.id, "completed", null);
    }

    // PDF or photo.
    if (!aiKey()) {
      return setAi(
        admin,
        attachment.id,
        "pending",
        "AI reading pending: ANTHROPIC_API_KEY is not set.",
      );
    }
    await updateAttachment(admin, attachment.id, { ai_status: "processing" });
    const documentId = await ensureReportDocument(
      admin,
      attachment,
      caseRow.person_id,
      context.bytes.byteLength,
      context.mimeType,
    );
    const extraction = await extractReport({
      kind: "file",
      mimeType: context.mimeType,
      base64: bytesToBase64(context.bytes),
      caption: context.caption,
    });
    if (!extraction) return setAi(admin, attachment.id, "failed", "AI could not read this file.");
    await applyReportExtraction(admin, {
      caseId: attachment.lead_id,
      extraction: extraction.data,
      model: extraction.model,
      source: "medical_report",
      documentId,
      attachmentId: attachment.id,
      communicationId: context.communicationId,
    });
    return setAi(
      admin,
      attachment.id,
      "completed",
      extraction.data.contains_medical_information ? null : "No medical information found.",
    );
  } catch (error) {
    return setAi(admin, attachment.id, "failed", `AI reading failed (${aiErrorMessage(error)}).`);
  }
}

export type InboundJob = {
  caseId: string;
  communicationId: string | null;
  message: ParsedWhatsAppMessage;
  attachment: WhatsAppAttachmentRow | null;
};

/** Everything that happens after Meta's 200 for a first-time WhatsApp message. */
export async function processInboundWhatsAppMessage(job: InboundJob): Promise<void> {
  const admin = await adminClient();

  // Fixed automatic replies first (quick, and independent of downloads or AI).
  try {
    await runAutoReplies(admin, { caseId: job.caseId, message: job.message });
  } catch {
    console.error("[whatsapp] automatic reply step failed.");
  }

  if (job.attachment) {
    const stored = await storeWhatsAppFile(admin, job.attachment, job.communicationId);
    if (stored.ok && job.attachment.ai_status !== "completed") {
      await readAttachmentWithAi(admin, {
        attachment: job.attachment,
        bytes: stored.bytes,
        mimeType: stored.mimeType,
        caption: job.message.text,
        communicationId: job.communicationId,
      });
    }
    return;
  }

  // A long text message may hold the patient's details or history.
  if (!isTextWorthReading(job.message.text) || !aiKey()) return;
  try {
    const extraction = await extractReport({
      kind: "text",
      text: job.message.text ?? "",
      source: "patient_message",
    });
    if (!extraction) return;
    await applyReportExtraction(admin, {
      caseId: job.caseId,
      extraction: extraction.data,
      model: extraction.model,
      source: "patient_message",
      communicationId: job.communicationId,
    });
  } catch {
    console.error("[whatsapp] AI reading of a text message failed.");
  }
}

export type RetryOutcome = {
  downloadStatus: AttachmentDownloadStatus;
  aiStatus: AttachmentAiStatus | null;
  ok: boolean;
  message: string;
};

/** Admin retry: downloads a pending/failed file, then reads it with AI if still unread. */
export async function retryWhatsAppAttachment(attachmentId: string): Promise<RetryOutcome> {
  const admin = await adminClient();
  const attachment = await getAttachment(admin, attachmentId);
  if (!attachment) throw new Error("This file is not available.");

  const { data: communication } = await admin
    .from("communications")
    .select("id, body")
    .eq("provider", PROVIDER)
    .eq("external_message_id", attachment.external_id)
    .maybeSingle();
  const communicationId = communication?.id ?? null;

  let bytes: Uint8Array | null = null;
  let mimeType = attachment.mime_type;
  if (attachment.download_status !== "stored") {
    const stored = await storeWhatsAppFile(admin, attachment, communicationId);
    if (!stored.ok) {
      return {
        downloadStatus: stored.status,
        aiStatus: attachment.ai_status,
        ok: false,
        message: stored.message,
      };
    }
    bytes = stored.bytes;
    mimeType = stored.mimeType;
  }

  const needsAi = attachment.ai_status === "pending" || attachment.ai_status === "failed";
  if (!needsAi) {
    return {
      downloadStatus: "stored",
      aiStatus: attachment.ai_status,
      ok: true,
      message: "File downloaded and stored privately.",
    };
  }

  bytes ??= await readStoredAttachment(admin, attachment);
  if (!bytes) {
    return {
      downloadStatus: "stored",
      aiStatus: attachment.ai_status,
      ok: false,
      message: "The stored file could not be read.",
    };
  }
  const caption =
    communication?.body && !communication.body.startsWith("Voice note transcript:")
      ? communication.body
      : null;
  const ai = await readAttachmentWithAi(admin, {
    attachment,
    bytes,
    mimeType,
    caption,
    communicationId,
  });
  return {
    downloadStatus: "stored",
    aiStatus: ai.aiStatus,
    ok: ai.aiStatus === "completed",
    message: ai.message,
  };
}
