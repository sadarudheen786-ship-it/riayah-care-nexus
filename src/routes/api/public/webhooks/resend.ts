/**
 * Resend webhook for received emails (hospital replies). Every request must
 * carry a valid signature made with RESEND_WEBHOOK_SECRET. Only the
 * "email.received" event is handled; the email itself is fetched from Resend.
 */

import { createFileRoute } from "@tanstack/react-router";
import { signatureHeaders, verifySvixSignature } from "@/lib/email/inbound";

const MAX_BODY_BYTES = 256_000;

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

export const Route = createFileRoute("/api/public/webhooks/resend")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env["RESEND_WEBHOOK_SECRET"]?.trim();
        if (!secret) return json({ error: "Webhook is not configured" }, 503);

        const rawBody = await request.text();
        if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
          return json({ error: "Payload too large" }, 413);
        }
        const valid = await verifySvixSignature({
          secret,
          headers: signatureHeaders(request.headers),
          body: rawBody,
        });
        if (!valid) return json({ error: "Invalid signature" }, 401);

        let payload: { type?: string; data?: { email_id?: string } };
        try {
          payload = JSON.parse(rawBody) as typeof payload;
        } catch {
          return json({ error: "Invalid JSON" }, 400);
        }
        if (payload.type !== "email.received" || !payload.data?.email_id) {
          return json({ ok: true, ignored: true });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { handleReceivedEmail } = await import("@/lib/email/inbound.server");
        try {
          const result = await handleReceivedEmail(supabaseAdmin, payload.data.email_id);
          return json({ ok: true, status: result.status });
        } catch {
          console.error("[inbound-email] a reply could not be saved.");
          // 500 makes Resend retry later.
          return json({ error: "Could not save" }, 500);
        }
      },
    },
  },
});
