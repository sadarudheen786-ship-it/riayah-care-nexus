/**
 * Sends a plain WhatsApp text message with the Cloud API
 * (`POST /{WHATSAPP_PHONE_NUMBER_ID}/messages`, bearer WHATSAPP_ACCESS_TOKEN).
 * Server-only. Used for the fixed automatic replies and for what a staff member wrote
 * or approved; never for AI output that nobody approved.
 */

import { META_GRAPH_URL, graphErrorMessage } from "@/lib/meta-graph";

export type SendResult =
  | { ok: true; messageId: string | null }
  | {
      ok: false;
      message: string;
      /** WhatsApp said that it did not take the message now, so it can be tried again. */
      isBusy?: boolean;
    };

export function whatsappSenderConfigured(): boolean {
  return Boolean(
    process.env["WHATSAPP_ACCESS_TOKEN"]?.trim() && process.env["WHATSAPP_PHONE_NUMBER_ID"]?.trim(),
  );
}

export type ReplyButton = { id: string; title: string };

/** With `buttons`, the same text with up to three buttons under it. */
export async function sendWhatsAppText(
  to: string,
  body: string,
  buttons: readonly ReplyButton[] = [],
): Promise<SendResult> {
  if (buttons.length) {
    const sent = await postMessage(to, {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: body },
        action: { buttons: buttons.map((reply) => ({ type: "reply", reply })) },
      },
    });
    // Only when WhatsApp surely refused the buttons: else the patient could get it twice.
    if (sent.ok || !sent.isRefused) return sent;
  }
  return postMessage(to, { type: "text", text: { preview_url: false, body } });
}

/** A photo that WhatsApp fetches from a short-lived link. JPEG or PNG, up to 5 MB. */
export async function sendWhatsAppImage(
  to: string,
  link: string,
  caption: string,
): Promise<SendResult> {
  return postMessage(to, { type: "image", image: { link, caption } });
}

/** A PDF that WhatsApp fetches from a short-lived link. */
export async function sendWhatsAppDocument(
  to: string,
  file: { url: string; fileName: string },
  caption: string,
): Promise<SendResult> {
  return postMessage(to, {
    type: "document",
    document: { link: file.url, filename: file.fileName, caption },
  });
}

/** A text that Meta approved, the only kind WhatsApp takes after the 24 hours. */
export async function sendWhatsAppTemplate(
  to: string,
  template: { name: string; language: string; params: readonly string[] },
): Promise<SendResult> {
  return postMessage(to, {
    type: "template",
    template: {
      name: template.name,
      language: { code: template.language },
      components: [
        {
          type: "body",
          parameters: template.params.map((text) => ({ type: "text", text })),
        },
      ],
    },
  });
}

async function postMessage(
  to: string,
  message: Record<string, unknown>,
): Promise<SendResult & { isRefused?: boolean }> {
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
          ...message,
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const payload = (await response.json().catch(() => null)) as {
      messages?: Array<{ id?: string }>;
    } | null;
    if (!response.ok) {
      return {
        ok: false,
        message: graphErrorMessage(payload, `HTTP ${response.status}`),
        isRefused: response.status === 400,
        isBusy: response.status === 429 || response.status === 503,
      };
    }
    return { ok: true, messageId: payload?.messages?.[0]?.id ?? null };
  } catch {
    return { ok: false, message: "The WhatsApp message could not be sent." };
  }
}
