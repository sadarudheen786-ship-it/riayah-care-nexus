/**
 * Client-safe status helpers for intake attachments (WhatsApp files can be
 * waiting for download or for AI reading). Used by the Leads detail panel.
 */

export type AttachmentDownloadStatus = "stored" | "pending" | "failed";
export type AttachmentAiStatus =
  "pending" | "processing" | "completed" | "failed" | "unsupported" | "skipped";

export type AttachmentStatusFields = {
  download_status?: AttachmentDownloadStatus | null;
  ai_status?: AttachmentAiStatus | null;
  status_note?: string | null;
};

/** Rows written before migration 0009 have no download status: they were stored. */
export function isAttachmentStored(row: AttachmentStatusFields): boolean {
  return (row.download_status ?? "stored") === "stored";
}

export type AttachmentBadge = { label: string; tone: "neutral" | "warning" | "danger" | "success" };

export function attachmentBadges(row: AttachmentStatusFields): AttachmentBadge[] {
  const badges: AttachmentBadge[] = [];
  if (row.download_status === "pending")
    badges.push({ label: "Download pending", tone: "warning" });
  if (row.download_status === "failed") badges.push({ label: "Download failed", tone: "danger" });
  if (row.ai_status === "pending" || row.ai_status === "processing") {
    badges.push({ label: "AI reading pending", tone: "neutral" });
  }
  if (row.ai_status === "completed") badges.push({ label: "Read by AI", tone: "success" });
  if (row.ai_status === "failed") badges.push({ label: "AI reading failed", tone: "danger" });
  return badges;
}

/** Whether an admin "Retry" makes sense for this file. */
export function canRetryAttachment(row: AttachmentStatusFields): boolean {
  return (
    row.download_status === "pending" ||
    row.download_status === "failed" ||
    row.ai_status === "pending" ||
    row.ai_status === "failed"
  );
}
