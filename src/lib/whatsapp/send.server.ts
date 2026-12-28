/**
 * Sends a plain WhatsApp text message with the Cloud API
 * (`POST /{WHATSAPP_PHONE_NUMBER_ID}/messages`, bearer WHATSAPP_ACCESS_TOKEN).
 * Server-only. Used for the fixed automatic replies and for what a staff member wrote
 * or approved; never for AI output that nobody approved.
 */

import { META_GRAPH_URL, graphErrorMessage } from "@/lib/meta-graph";

export type SendResult = { ok: true; messageId: string | null } | { ok: false; message: string };

export function whatsappSenderConfigured(): boolean {
  return Boolean(
    process.env["WHATSAPP_ACCESS_TOKEN"]?.trim() && process.env["WHATSAPP_PHONE_NUMBER_ID"]?.trim(),
  );
}

export async function sendWhatsAppText(to: string, body: string): Promise<SendResult> {
  const token = process.env["WHATSAPP_ACCESS_TOKEN"]?.trim();
  const phoneNumberId = process.env["WHATSAPP_PHONE_NUMBER_ID"]?.trim();
  if (!token || !phoneNumberId) {
    return { ok: false, message: "WhatsApp sending is not configured." };
  }

  try {
    const response = await fetch(
      `${META_GRAPH_URL}/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: to.replace(/\D/g, ""),
          type: "text",
          text: { preview_url: false, body },
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const payload = (await response.json().catch(() => null)) as {
      messages?: Array<{ id?: string }>;
    } | null;
    if (!response.ok) {
      return { ok: false, message: graphErrorMessage(payload, `HTTP ${response.status}`) };
    }
    return { ok: true, messageId: payload?.messages?.[0]?.id ?? null };
  } catch {
    return { ok: false, message: "The WhatsApp message could not be sent." };
  }
}
