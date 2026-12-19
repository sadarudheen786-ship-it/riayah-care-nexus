/**
 * Background processing for one inbound WhatsApp message, run after Meta has
 * received its 200: download and store the file. Every step records its outcome
 * on the attachment, so anything cut short can be retried by an admin.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import {
  downloadAndStoreAttachment,
  getAttachment,
  type StoreResult,
  type WhatsAppAttachmentRow,
} from "./attachments.server";

type Admin = SupabaseClient<Database>;

async function adminClient(): Promise<Admin> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as Admin;
}

/** Downloads the file and links it to the conversation entry for the message. */
export async function storeWhatsAppFile(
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

export async function processInboundWhatsAppFile(params: {
  attachment: WhatsAppAttachmentRow;
  communicationId: string | null;
}): Promise<void> {
  const admin = await adminClient();
  await storeWhatsAppFile(admin, params.attachment, params.communicationId);
}

export type RetryOutcome = {
  downloadStatus: WhatsAppAttachmentRow["download_status"];
  message: string;
};

/** Admin retry: downloads a file that is still pending or failed. */
export async function retryWhatsAppAttachment(attachmentId: string): Promise<RetryOutcome> {
  const admin = await adminClient();
  const attachment = await getAttachment(admin, attachmentId);
  if (!attachment) throw new Error("This file is not available.");
  if (attachment.download_status === "stored") {
    return { downloadStatus: "stored", message: "The file is already stored." };
  }

  const { data: communication } = await admin
    .from("communications")
    .select("id")
    .eq("provider", "meta_whatsapp")
    .eq("external_message_id", attachment.external_id)
    .maybeSingle();

  const stored = await storeWhatsAppFile(admin, attachment, communication?.id ?? null);
  return stored.ok
    ? { downloadStatus: "stored", message: "File downloaded and stored privately." }
    : { downloadStatus: stored.status, message: stored.message };
}
