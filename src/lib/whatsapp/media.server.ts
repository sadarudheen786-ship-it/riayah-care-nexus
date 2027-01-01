/**
 * Downloads WhatsApp media with the Graph API: `GET /{media_id}` returns a
 * short-lived URL, which is then fetched with the same bearer token. Server-only;
 * the token never leaves the server and is never logged.
 */

import { META_GRAPH_URL } from "@/lib/meta-graph";

export const MAX_WHATSAPP_MEDIA_BYTES = 20_000_000;
const TIMEOUT_MS = 20_000;

export type MediaDownloadResult =
  | { ok: true; bytes: Uint8Array; mimeType: string }
  | { ok: false; reason: "no_token" | "too_large" | "failed"; message: string };

export function whatsappAccessToken(): string | null {
  const token = process.env["WHATSAPP_ACCESS_TOKEN"]?.trim();
  return token ? token : null;
}

export async function readBounded(response: Response, limit: number): Promise<Uint8Array | null> {
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > limit) return null;
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(await response.arrayBuffer());

  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function downloadWhatsAppMedia(
  mediaId: string,
  fallbackMime: string,
): Promise<MediaDownloadResult> {
  const token = whatsappAccessToken();
  if (!token) {
    return {
      ok: false,
      reason: "no_token",
      message: "Download pending: WHATSAPP_ACCESS_TOKEN is not set.",
    };
  }

  try {
    const metaResponse = await fetch(`${META_GRAPH_URL}/${encodeURIComponent(mediaId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!metaResponse.ok) {
      return {
        ok: false,
        reason: "failed",
        message: `Meta did not return the file (HTTP ${metaResponse.status}).`,
      };
    }
    const meta = (await metaResponse.json()) as {
      url?: string;
      mime_type?: string;
      file_size?: number;
    };
    if (!meta.url) return { ok: false, reason: "failed", message: "Meta returned no file URL." };
    if (meta.file_size && meta.file_size > MAX_WHATSAPP_MEDIA_BYTES) {
      return { ok: false, reason: "too_large", message: "The file is larger than 20 MB." };
    }

    const fileResponse = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!fileResponse.ok) {
      return {
        ok: false,
        reason: "failed",
        message: `The file download failed (HTTP ${fileResponse.status}).`,
      };
    }
    const bytes = await readBounded(fileResponse, MAX_WHATSAPP_MEDIA_BYTES);
    if (!bytes) {
      return { ok: false, reason: "too_large", message: "The file is larger than 20 MB." };
    }
    if (bytes.byteLength === 0) {
      return { ok: false, reason: "failed", message: "The downloaded file is empty." };
    }
    return { ok: true, bytes, mimeType: meta.mime_type ?? fallbackMime };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return {
      ok: false,
      reason: "failed",
      message: timedOut ? "The file download timed out." : "The file download failed.",
    };
  }
}
