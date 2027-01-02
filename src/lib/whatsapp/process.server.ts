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
 * records its outcome on the attachment (or, for text, on the intake event), so
 * anything cut short can be retried. When the daily free AI limit is hit, the
 * reading stays "pending" and `retryPendingAi` (run by the Worker's cron) picks
 * it up later.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  aiAvailable,
  aiErrorMessage,
  aiUnavailableNote,
  extractReport,
  isMostlyArabic,
  retryLaterReason,
  translateVoiceNote,
  transcribeAudio,
  transcriptionAvailable,
  transcriptionUnavailableNote,
} from "@/lib/intake/ai.server";
import { bytesToBase64 } from "@/lib/intake/bytes";
import { retryLaterNote } from "@/lib/intake/workers-ai";
import {
  downloadAndStoreAttachment,
  getAttachment,
  readStoredAttachment,
  untypedDb,
  updateAttachment,
  type StoreResult,
  type WhatsAppAttachmentRow,
} from "./attachments.server";
import type { AttachmentAiStatus, AttachmentDownloadStatus } from "./attachment-status";
import { OPINION_PROVIDER } from "@/lib/opinion";
import {
  CHANNEL_LABELS,
  SOCIAL_PROVIDER,
  SOCIAL_PROVIDERS,
  socialChannelOf,
} from "@/lib/social/channels";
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
      notes:
        attachment.source === "website"
          ? "Sent as a report in the form on the second opinion page."
          : `Received on ${CHANNEL_LABELS[socialChannelOf(attachment.source) ?? "whatsapp"]}.`,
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
        if (!transcriptionAvailable()) {
          const note = transcriptionUnavailableNote();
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

      await alertIfUrgent(admin, attachment, context.communicationId, transcript);

      // Arabic voice notes get an English translation and summary for staff.
      let readableText = transcript;
      if (isMostlyArabic(transcript) && aiAvailable()) {
        const translation = await translateVoiceNote(transcript).catch(() => null);
        if (translation) {
          readableText = `${transcript}\n\nEnglish translation: ${translation.english}`;
          await alertIfUrgent(admin, attachment, context.communicationId, translation.english);
          if (context.communicationId) {
            const lines = [
              `Voice note transcript: ${transcript}`,
              "",
              `English: ${translation.english}`,
              translation.summary ? `\nSummary: ${translation.summary}` : null,
              translation.unclear.length
                ? `\nUnclear (listen to the audio): ${translation.unclear.join("; ")}`
                : null,
            ].filter((line): line is string => line !== null);
            await admin
              .from("communications")
              .update({ body: lines.join("\n") })
              .eq("id", context.communicationId)
              .eq("body", `Voice note transcript: ${transcript}`);
          }
        }
      }

      if (!isTextWorthReading(transcript)) {
        return setAi(admin, attachment.id, "completed", "Transcribed. Too short for AI reading.");
      }
      if (!aiAvailable()) return setAi(admin, attachment.id, "pending", aiUnavailableNote());
      const extraction = await extractReport({
        kind: "text",
        text: readableText,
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
    if (!aiAvailable()) return setAi(admin, attachment.id, "pending", aiUnavailableNote());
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
    if (!extraction.data.contains_medical_information) {
      // Usually a blurry, cropped or low-resolution photo rather than a non-medical file.
      // Marked failed so staff see it and can read it again after a clearer copy arrives.
      return setAi(
        admin,
        attachment.id,
        "failed",
        "Report unreadable: no medical details could be read. Open the file to check it, and ask the patient for a clearer photo of each full page or the original PDF.",
      );
    }
    return setAi(admin, attachment.id, "completed", null);
  } catch (error) {
    const reason = retryLaterReason(error);
    if (reason) return setAi(admin, attachment.id, "pending", retryLaterNote(reason));
    return setAi(admin, attachment.id, "failed", `AI reading failed (${aiErrorMessage(error)}).`);
  }
}

/** Urgent words in a voice note, told to staff before the slower readings. */
async function alertIfUrgent(
  admin: Admin,
  attachment: WhatsAppAttachmentRow,
  communicationId: string | null,
  words: string,
): Promise<void> {
  if (!communicationId) return;
  try {
    const { watchMessage } = await import("@/lib/reply-coach.server");
    await watchMessage(untypedDb(admin), {
      caseId: attachment.lead_id,
      key: `c:${communicationId}`,
      at: attachment.created_at,
      text: words,
    });
  } catch {
    console.error("[whatsapp] the check for urgent words failed; the cron repeats it.");
  }
}

/** Patients often write several short messages in a row: wait for the last one. */
const SETTLE_MS = 6_000;

/** The Reply coach's suggestion for each lead that just wrote. The cron does what is missed. */
export async function coachAfterMessages(caseIds: Iterable<string>): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const db = untypedDb(await adminClient());
  const { runReplyCoach } = await import("@/lib/reply-coach.server");
  for (const caseId of new Set(caseIds)) await runReplyCoach(db, caseId);
}

type TextAiStatus = "pending" | "processing" | "completed" | "failed" | "skipped";

/**
 * Records the AI status of a text message on its intake event. Migration 0010
 * adds these columns; until it is applied the update fails quietly and the
 * message is simply not retried.
 */
async function setTextAi(
  admin: Admin,
  intakeEventId: string | null,
  status: TextAiStatus,
  note: string | null,
): Promise<void> {
  if (!intakeEventId) return;
  await untypedDb(admin)
    .from("lead_intake_events")
    .update({ ai_status: status, ai_status_note: note, updated_at: new Date().toISOString() })
    .eq("id", intakeEventId);
}

/** Reads a long text message (or the form of the opinion page) with AI and fills the lead. */
export async function readTextMessageWithAi(
  admin: Admin,
  job: {
    intakeEventId: string | null;
    caseId: string;
    communicationId: string | null;
    text: string | null;
  },
): Promise<TextAiStatus | null> {
  if (!isTextWorthReading(job.text)) return null;
  if (!aiAvailable()) {
    await setTextAi(admin, job.intakeEventId, "pending", aiUnavailableNote());
    return "pending";
  }
  await setTextAi(admin, job.intakeEventId, "processing", null);
  try {
    const extraction = await extractReport({
      kind: "text",
      text: job.text ?? "",
      source: "patient_message",
    });
    if (!extraction) {
      await setTextAi(admin, job.intakeEventId, "failed", "AI could not read this message.");
      return "failed";
    }
    await applyReportExtraction(admin, {
      caseId: job.caseId,
      extraction: extraction.data,
      model: extraction.model,
      source: "patient_message",
      communicationId: job.communicationId,
    });
    await setTextAi(admin, job.intakeEventId, "completed", null);
    return "completed";
  } catch (error) {
    const reason = retryLaterReason(error);
    if (reason) {
      await setTextAi(admin, job.intakeEventId, "pending", retryLaterNote(reason));
      return "pending";
    }
    console.error("[whatsapp] AI reading of a text message failed.");
    await setTextAi(
      admin,
      job.intakeEventId,
      "failed",
      `AI reading failed (${aiErrorMessage(error)}).`,
    );
    return "failed";
  }
}

export type InboundJob = {
  caseId: string;
  intakeEventId: string | null;
  communicationId: string | null;
  message: ParsedWhatsAppMessage;
  attachment: WhatsAppAttachmentRow | null;
  /** The patient just got a message about a call: no second automatic one. */
  isAnswered?: boolean;
};

/** Stores and reads what came with a message; the same for WhatsApp, Instagram and Facebook. */
export async function readInbound(
  admin: Admin,
  job: {
    caseId: string;
    intakeEventId: string | null;
    communicationId: string | null;
    text: string | null;
    attachments: readonly WhatsAppAttachmentRow[];
  },
): Promise<void> {
  for (const attachment of job.attachments) {
    const stored = await storeWhatsAppFile(admin, attachment, job.communicationId);
    if (stored.ok && attachment.ai_status !== "completed") {
      await readAttachmentWithAi(admin, {
        attachment,
        bytes: stored.bytes,
        mimeType: stored.mimeType,
        caption: job.text,
        communicationId: job.communicationId,
      });
    }
  }
  if (job.attachments.length) return;
  // A long text message may hold the patient's details or history.
  await readTextMessageWithAi(admin, job);
}

/** Everything that happens after Meta's 200 for a first-time WhatsApp message. */
export async function processInboundWhatsAppMessage(job: InboundJob): Promise<void> {
  const admin = await adminClient();

  // Fixed automatic replies first (quick, and independent of downloads or AI).
  try {
    if (!job.isAnswered) await runAutoReplies(admin, { caseId: job.caseId, message: job.message });
  } catch {
    console.error("[whatsapp] automatic reply step failed.");
  }

  await readInbound(admin, {
    caseId: job.caseId,
    intakeEventId: job.intakeEventId,
    communicationId: job.communicationId,
    text: job.message.text,
    attachments: job.attachment ? [job.attachment] : [],
  });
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

  const social = socialChannelOf(attachment.source);
  const { data: communication } = await admin
    .from("communications")
    .select("id, body")
    .eq("provider", social ? SOCIAL_PROVIDER[social] : PROVIDER)
    // The second and later files of one message have "#1", "#2" after its number.
    .eq("external_message_id", attachment.external_id.replace(/#\d+$/, ""))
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

/** A reading left "processing" this long was cut short (the Worker stopped) and is retried. */
const STALE_PROCESSING_MS = 30 * 60_000;

export type PendingRetryResult = {
  kind: "attachment" | "text" | "none";
  status: string;
  message: string;
};

type PendingRow = { id: string; updated_at: string };
type PendingEventRow = PendingRow & {
  case_id: string | null;
  communication_id: string | null;
  raw_content: string | null;
};

/** The oldest file and the oldest message whose AI reading still waits. */
async function nextWaiting(db: ReturnType<typeof untypedDb>) {
  const staleBefore = new Date(Date.now() - STALE_PROCESSING_MS).toISOString();
  const waiting = `ai_status.eq.pending,and(ai_status.eq.processing,updated_at.lt.${staleBefore})`;
  const [attachmentQuery, eventQuery] = await Promise.all([
    db
      .from("lead_intake_attachments")
      .select("id, updated_at")
      .eq("download_status", "stored")
      .or(waiting)
      .order("updated_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
    db
      .from("lead_intake_events")
      .select("id, updated_at, case_id, communication_id, raw_content")
      .in("provider", [PROVIDER, OPINION_PROVIDER, ...SOCIAL_PROVIDERS])
      .or(waiting)
      .order("updated_at", { ascending: true })
      .limit(1)
      .maybeSingle(),
  ]);
  // A query error (e.g. migration 0009/0010 not applied yet) means nothing to retry there.
  const attachment = attachmentQuery.error ? null : (attachmentQuery.data as PendingRow | null);
  const event = eventQuery.error ? null : (eventQuery.data as PendingEventRow | null);
  return { attachment, event };
}

/** True while a file or message of a patient waits for the AI: that goes before other texts. */
export async function isAiWaiting(): Promise<boolean> {
  if (!aiAvailable() && !transcriptionAvailable()) return false;
  const { attachment, event } = await nextWaiting(untypedDb(await adminClient()));
  return Boolean(attachment || event);
}

/**
 * Retries one WhatsApp file or text message whose AI reading is still pending
 * (daily free limit, busy service, AI not configured yet) or was cut short. Run
 * by the Worker's cron; one item per run keeps each run well inside the
 * Workers subrequest limit. Items are taken least-recently-tried first, so one
 * that stays pending never blocks the others.
 */
export async function retryPendingAi(): Promise<PendingRetryResult> {
  if (!aiAvailable() && !transcriptionAvailable()) {
    return { kind: "none", status: "skipped", message: "AI is not configured." };
  }
  const admin = await adminClient();
  const db = untypedDb(admin);

  const { attachment, event } = await nextWaiting(db);

  if (attachment && (!event || attachment.updated_at <= event.updated_at)) {
    // A reading cut short is reset to pending so the retry runs it again.
    await updateAttachment(admin, attachment.id, { ai_status: "pending" });
    const outcome = await retryWhatsAppAttachment(attachment.id);
    return { kind: "attachment", status: outcome.aiStatus ?? "unknown", message: outcome.message };
  }

  if (event) {
    if (!event.case_id) {
      await setTextAi(admin, event.id, "skipped", "No lead linked to this message.");
      return { kind: "text", status: "skipped", message: "No lead linked." };
    }
    const status =
      (await readTextMessageWithAi(admin, {
        intakeEventId: event.id,
        caseId: event.case_id,
        communicationId: event.communication_id,
        text: event.raw_content,
      })) ?? "skipped";
    if (status === "skipped")
      await setTextAi(admin, event.id, "skipped", "Too short for AI reading.");
    return { kind: "text", status, message: `Text message AI reading: ${status}.` };
  }

  return { kind: "none", status: "idle", message: "Nothing waiting for AI." };
}
