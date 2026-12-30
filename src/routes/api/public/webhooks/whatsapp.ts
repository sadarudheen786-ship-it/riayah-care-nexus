/**
 * Meta WhatsApp Cloud API webhook.
 * Incoming patient messages are routed through the central lead intake pipeline,
 * the same one used by the website, Messenger, Instagram and lead ads. Files
 * (reports, photos, voice notes) are recorded as "download pending" and fetched
 * after Meta has received its 200. Delivery/read statuses update the history.
 * Replies typed in the WhatsApp Business app on the phone arrive as message
 * echoes (webhook field "smb_message_echoes") and are saved as outgoing messages.
 * A message from one of the "Assistant numbers" (Settings) is a question to the CRM, never a lead.
 */

import { createFileRoute } from "@tanstack/react-router";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { runAfterResponse } from "@/lib/after-response.server";
import { askerOf } from "@/lib/assistant";
import { ingestIntakeEvent } from "@/lib/intake/pipeline.server";
import { verifyMetaSignature } from "@/lib/intake/security.server";
import { wantsCall } from "@/lib/first-reply";
import { opinionAttribution, readOpinionMessage } from "@/lib/opinion";
import { parseWhatsAppWebhook, type ParsedWhatsAppStatus } from "@/lib/whatsapp/payload";

const PROVIDER = "meta_whatsapp";
const MAX_BODY_BYTES = 1_000_000;

type AdminClient = SupabaseClient<Database>;

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "cache-control": "no-store" } });
}

function toJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value ?? null)) as Json;
}

async function handleStatus(admin: AdminClient, status: ParsedWhatsAppStatus) {
  const { error } = await admin
    .from("communications")
    .update({
      provider: PROVIDER,
      message_status: status.status,
      status_updated_at: status.timestamp,
      provider_payload: toJson(status.raw),
    })
    .eq("provider", PROVIDER)
    .eq("external_message_id", status.id);
  if (error) throw error;
}

export const Route = createFileRoute("/api/public/webhooks/whatsapp")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const verifyToken = process.env["WHATSAPP_VERIFY_TOKEN"];
        const url = new URL(request.url);
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge");

        if (!verifyToken || mode !== "subscribe" || token !== verifyToken || !challenge) {
          return new Response("Forbidden", { status: 403 });
        }
        return new Response(challenge, {
          status: 200,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
      },

      POST: async ({ request }) => {
        const phoneNumberId = process.env["WHATSAPP_PHONE_NUMBER_ID"];
        if (!phoneNumberId) return json({ error: "Webhook is not configured" }, 503);

        const rawBody = await request.text();
        if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
          return json({ error: "Payload too large" }, 413);
        }

        // META_APP_SECRET is required and every POST must carry a valid Meta signature.
        const signature = await verifyMetaSignature(request, rawBody);
        if (signature === "unconfigured")
          return json({ error: "Webhook signature is not configured" }, 503);
        if (signature === "invalid") return json({ error: "Invalid signature" }, 401);

        let payload: { object?: string; entry?: unknown };
        try {
          payload = JSON.parse(rawBody) as { object?: string; entry?: unknown };
        } catch {
          return json({ error: "Invalid JSON" }, 400);
        }

        if (payload.object !== "whatsapp_business_account" || !Array.isArray(payload.entry)) {
          return json({ error: "Unsupported webhook payload" }, 400);
        }

        const parsed = parseWhatsAppWebhook(payload, { phoneNumberId });
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const admin = supabaseAdmin as AdminClient;
        const { createPendingAttachment } = await import("@/lib/whatsapp/attachments.server");
        const { coachAfterMessages, processInboundWhatsAppMessage } =
          await import("@/lib/whatsapp/process.server");
        const backgroundJobs: Array<() => Promise<unknown>> = [];
        const wroteNow = new Set<string>();
        const { bookFromReply, prepareWishedCall } = await import("@/lib/calls.server");
        const booked = new Set<string>();
        let processedMessages = 0;
        const { answerOnWhatsApp, loadAskers } = await import("@/lib/assistant.server");
        const askers =
          parsed.messages.length || parsed.echoes.length ? await loadAskers(admin as never) : [];

        for (const message of parsed.messages) {
          // The owner asks the CRM something: never a lead, and never read by the patient AI.
          const asker = askerOf(askers, message.from);
          if (asker) {
            backgroundJobs.push(() => answerOnWhatsApp(admin as never, asker, message));
            continue;
          }
          // Duplicate deliveries of the same WhatsApp message id are ignored here,
          // so background work never runs twice for one message.
          const fromPage = readOpinionMessage(message.text);
          const intake = await ingestIntakeEvent({
            channel: "whatsapp",
            provider: PROVIDER,
            externalEventId: message.id,
            receivedAt: message.receivedAt,
            contact: { name: message.profileName, phone: message.from, whatsapp: message.from },
            message: message.text,
            externalMediaKind: message.media?.kind ?? null,
            attribution: fromPage
              ? opinionAttribution(fromPage)
              : message.referral && {
                  // A post's id is not an ad's id: only an ad has costs.
                  adId: message.referral.sourceType === "ad" ? message.referral.sourceId : null,
                  adName: message.referral.headline,
                  referrerUrl: message.referral.sourceUrl,
                  sourceType: message.referral.sourceType,
                  clickId: message.referral.clickId,
                },
            rawPayload: message.raw,
            deferAi: true,
          });
          processedMessages += 1;
          if (intake.status === "duplicate_ignored" || !intake.caseId) continue;
          const caseId = intake.caseId;
          wroteNow.add(caseId);

          let attachment: Awaited<ReturnType<typeof createPendingAttachment>> | null = null;
          if (message.media) {
            try {
              attachment = await createPendingAttachment(admin, { caseId, message });
            } catch {
              // The enquiry itself is recorded; only the file record failed.
              console.error("[whatsapp] could not record a pending attachment.");
            }
          }
          backgroundJobs.push(async () => {
            // "2" after an offer of call times books the call.
            const { text, buttonId, receivedAt } = message;
            // A yes to the question for consent is kept as proof; nothing is answered to it.
            const { recordConsentReply } = await import("@/lib/consent.server");
            await recordConsentReply(admin as never, {
              caseId,
              communicationId: intake.communicationId ?? null,
              text,
              buttonId,
              receivedAt,
            }).catch(() => console.error("[whatsapp] a consent could not be recorded."));
            // "4" after a question for a rating is the rating, not a choice of call times.
            const { rateFromReply } = await import("@/lib/pulse.server");
            const isRating = await rateFromReply(admin as never, {
              caseId,
              communicationId: intake.communicationId ?? null,
              text,
              receivedAt,
            }).catch(() => {
              console.error("[whatsapp] a rating could not be recorded.");
              return false;
            });
            const call = isRating
              ? ("none" as const)
              : await bookFromReply(admin, { caseId, text, buttonId, receivedAt }).catch(() => {
                  console.error("[whatsapp] a call choice could not be checked.");
                  return "none" as const;
                });
            if (call === "booked") booked.add(caseId);
            else booked.delete(caseId);
            if (call === "none" && wantsCall(text, buttonId)) {
              // Times to offer are prepared for staff; nothing is sent by itself.
              await prepareWishedCall(admin, caseId).catch(() =>
                console.error("[whatsapp] call times could not be prepared."),
              );
            }
            await processInboundWhatsAppMessage({
              caseId,
              intakeEventId: intake.intakeEventId ?? null,
              communicationId: intake.communicationId ?? null,
              message,
              attachment,
              isAnswered: call === "booked",
            });
          });
        }

        for (const status of parsed.statuses) await handleStatus(admin, status);

        // Replies typed in the WhatsApp Business app on the phone (coexistence echoes).
        let recordedEchoes = 0;
        if (parsed.echoes.length > 0) {
          const { recordBusinessReply } = await import("@/lib/whatsapp/echo.server");
          for (const echo of parsed.echoes) {
            if (askerOf(askers, echo.to)) continue;
            const outcome = await recordBusinessReply(admin, echo, null).catch(() => {
              console.error("[whatsapp] a phone-app reply could not be recorded.");
              return "failed" as const;
            });
            if (outcome === "recorded") recordedEchoes += 1;
          }
        }

        await runAfterResponse(request, "whatsapp", async () => {
          if (backgroundJobs.length > 0) {
            for (const job of backgroundJobs) {
              await job().catch(() => console.error("[whatsapp] a background step failed."));
            }
            // A booked call was confirmed already: there is nothing to suggest.
            for (const caseId of booked) wroteNow.delete(caseId);
            await coachAfterMessages(wroteNow);
          }
          // For Settings > System health.
          const { noteWebhook } = await import("@/lib/system-health.server");
          await noteWebhook(admin as never);
        });

        return json({
          ok: true,
          processedMessages,
          processedStatuses: parsed.statuses.length,
          recordedEchoes,
          ignoredMessages: parsed.ignored,
        });
      },
    },
  },
});
