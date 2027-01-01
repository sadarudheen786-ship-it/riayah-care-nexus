/**
 * Files from WhatsApp, Instagram and Facebook in the private `patient-intake` bucket, with metadata in
 * `lead_intake_attachments`. Files live under `cases/{case_id}/{channel}/...` and
 * staff open them only through short-lived signed URLs.
 *
 * The columns added by migration 0009 (download_status, provider_media_id,
 * ai_status, status_note) are not in the generated Supabase types yet, so these
 * helpers use an untyped view of the service-role client with explicit row types.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { socialChannelOf } from "@/lib/social/channels";
import { downloadSocialFile } from "@/lib/social/graph.server";
import {
  attachmentTypeFor,
  extensionForMime,
  isAiReadable,
  whatsappFileName,
  whatsappStoragePath,
  type ParsedWhatsAppMessage,
} from "./payload";
import { downloadWhatsAppMedia } from "./media.server";
import type { AttachmentAiStatus, AttachmentDownloadStatus } from "./attachment-status";

export const INTAKE_BUCKET = "patient-intake";

export type WhatsAppAttachmentRow = {
  id: string;
  lead_id: string;
  source: string;
  external_id: string;
  attachment_type: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  created_at: string;
  download_status: AttachmentDownloadStatus;
  provider_media_id: string | null;
  ai_status: AttachmentAiStatus | null;
  status_note: string | null;
};

type Admin = SupabaseClient<Database>;

/** Untyped view of the client for tables/columns newer than the generated types. */
export function untypedDb(admin: Admin): SupabaseClient {
  return admin as unknown as SupabaseClient;
}

/** Records a file as "download pending" before anything is downloaded. */
export async function createPendingAttachment(
  admin: Admin,
  params: {
    caseId: string;
    message: Pick<ParsedWhatsAppMessage, "id" | "receivedAt" | "media">;
    source?: "whatsapp" | "instagram" | "facebook";
    storagePath?: string;
  },
): Promise<WhatsAppAttachmentRow> {
  const media = params.message.media;
  if (!media) throw new Error("Message has no media.");
  const { data, error } = await untypedDb(admin)
    .from("lead_intake_attachments")
    .upsert(
      {
        lead_id: params.caseId,
        source: params.source ?? "whatsapp",
        external_id: params.message.id,
        attachment_type: attachmentTypeFor(media),
        file_name: whatsappFileName(media, params.message.receivedAt),
        mime_type: media.mimeType,
        size_bytes: 0,
        storage_path:
          params.storagePath ??
          whatsappStoragePath(params.caseId, params.message.id, media.mimeType),
        download_status: "pending",
        provider_media_id: media.id,
        ai_status: isAiReadable(media.kind, media.mimeType) ? "pending" : "unsupported",
        status_note: "Waiting for download.",
      },
      { onConflict: "storage_path" },
    )
    .select("*")
    .single();
  if (error) throw error;
  return data as WhatsAppAttachmentRow;
}

export async function getAttachment(
  admin: Admin,
  attachmentId: string,
): Promise<WhatsAppAttachmentRow | null> {
  const { data, error } = await untypedDb(admin)
    .from("lead_intake_attachments")
    .select("*")
    .eq("id", attachmentId)
    .maybeSingle();
  if (error) throw error;
  return (data as WhatsAppAttachmentRow | null) ?? null;
}

export async function updateAttachment(
  admin: Admin,
  attachmentId: string,
  patch: Partial<
    Pick<
      WhatsAppAttachmentRow,
      "download_status" | "ai_status" | "status_note" | "size_bytes" | "mime_type" | "file_name"
    >
  >,
): Promise<void> {
  const { error } = await untypedDb(admin)
    .from("lead_intake_attachments")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", attachmentId);
  if (error) throw error;
}

export type StoreResult =
  | { ok: true; bytes: Uint8Array; mimeType: string }
  | { ok: false; status: AttachmentDownloadStatus; message: string };

/**
 * Downloads a pending file and stores it privately. Without
 * WHATSAPP_ACCESS_TOKEN it stays "pending" so an admin can retry later.
 */
export async function downloadAndStoreAttachment(
  admin: Admin,
  attachment: WhatsAppAttachmentRow,
): Promise<StoreResult> {
  if (!attachment.provider_media_id) {
    const message = "No media id was recorded for this file.";
    await updateAttachment(admin, attachment.id, {
      download_status: "failed",
      status_note: message,
    });
    return { ok: false, status: "failed", message };
  }

  const isSocial = socialChannelOf(attachment.source) !== null;
  const download = await (isSocial ? downloadSocialFile : downloadWhatsAppMedia)(
    attachment.provider_media_id,
    attachment.mime_type,
  );
  if (!download.ok) {
    const status: AttachmentDownloadStatus = download.reason === "no_token" ? "pending" : "failed";
    await updateAttachment(admin, attachment.id, {
      download_status: status,
      status_note: download.message,
    });
    return { ok: false, status, message: download.message };
  }

  const { error: uploadError } = await admin.storage
    .from(INTAKE_BUCKET)
    .upload(attachment.storage_path, download.bytes, {
      contentType: download.mimeType,
      upsert: true,
    });
  if (uploadError) {
    const message = "The file could not be saved to private storage.";
    await updateAttachment(admin, attachment.id, {
      download_status: "failed",
      status_note: message,
    });
    return { ok: false, status: "failed", message };
  }

  await updateAttachment(admin, attachment.id, {
    download_status: "stored",
    size_bytes: download.bytes.byteLength,
    mime_type: download.mimeType,
    // Instagram and Facebook say what kind of file it is only with the file itself.
    ...(isSocial && download.mimeType !== attachment.mime_type
      ? {
          file_name: attachment.file_name.replace(
            /(\.[a-z0-9]{1,8})?$/i,
            `.${extensionForMime(download.mimeType)}`,
          ),
          ...(isAiReadable(
            download.mimeType.startsWith("audio/") ? "audio" : "document",
            download.mimeType,
          )
            ? {}
            : { ai_status: "unsupported" as const }),
        }
      : {}),
    status_note: null,
  });
  return { ok: true, bytes: download.bytes, mimeType: download.mimeType };
}

/** Reads a stored file back from private storage (used when retrying AI reading). */
export async function readStoredAttachment(
  admin: Admin,
  attachment: WhatsAppAttachmentRow,
): Promise<Uint8Array | null> {
  const { data, error } = await admin.storage.from(INTAKE_BUCKET).download(attachment.storage_path);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}
