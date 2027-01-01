/**
 * Messages from Instagram and Facebook: the same intake, files and AI reading as WhatsApp.
 * Nothing is ever sent from here: there is no automatic reply on these two.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/integrations/supabase/types";
import { ingestIntakeEvent } from "@/lib/intake/pipeline.server";
import { META_APP_ID } from "@/lib/meta-graph";
import {
  createPendingAttachment,
  untypedDb,
  type WhatsAppAttachmentRow,
} from "@/lib/whatsapp/attachments.server";
import { SOCIAL_PROVIDER } from "./channels";
import { profileName } from "./graph.server";
import { socialStoragePath, type ParsedSocialWebhook, type SocialEcho } from "./payload";

type Admin = SupabaseClient<Database>;
type Row = Record<string, unknown>;

/** A reply from RiayahOS comes back as an echo: first it is saved here, with who wrote it. */
const OWN_REPLY_MS = 5_000;

/** Saves the messages. What may take longer is returned, to run after Meta has its answer. */
export async function takeSocialMessages(
  admin: Admin,
  parsed: ParsedSocialWebhook,
): Promise<{ processed: number; later: () => Promise<void> }> {
  const jobs: Array<() => Promise<unknown>> = [];
  const wroteNow = new Set<string>();
  let processed = 0;

  for (const message of parsed.messages) {
    const { channel, media } = message;
    const intake = await ingestIntakeEvent({
      channel,
      provider: SOCIAL_PROVIDER[channel],
      externalEventId: message.id,
      receivedAt: message.receivedAt,
      contact: { handle: message.from },
      findName: () => profileName(channel, message.from),
      message: message.text,
      externalMediaKind: media[0]?.kind ?? null,
      attribution: message.ad && {
        platform: channel,
        adId: message.ad.id,
        adName: message.ad.title,
        sourceType: "ad",
      },
      rawPayload: message.raw,
      deferAi: true,
    });
    processed += 1;
    if (intake.status === "duplicate_ignored" || !intake.caseId) continue;
    const caseId = intake.caseId;
    const communicationId = intake.communicationId ?? null;
    wroteNow.add(caseId);

    const files: WhatsAppAttachmentRow[] = [];
    for (const [i, file] of media.entries()) {
      // A message can carry several photos.
      const externalId = i ? `${message.id}#${i}` : message.id;
      try {
        files.push(
          await createPendingAttachment(admin, {
            caseId,
            message: {
              id: externalId,
              receivedAt: message.receivedAt,
              media:
                i && !file.fileName
                  ? {
                      ...file,
                      fileName: `${file.kind}-${i + 1}-${message.receivedAt.slice(0, 19).replace(/[-:T]/g, "")}.x`,
                    }
                  : file,
            },
            source: channel,
            storagePath: await socialStoragePath(caseId, channel, externalId, file.mimeType),
          }),
        );
      } catch {
        console.error("[social] could not record a pending attachment.");
      }
    }
    jobs.push(async () => {
      const { rateFromReply } = await import("@/lib/pulse.server");
      const { receivedAt, text } = message;
      await rateFromReply(untypedDb(admin), { caseId, communicationId, text, receivedAt }).catch(
        () => console.error("[social] a rating could not be recorded."),
      );
      const { readInbound } = await import("@/lib/whatsapp/process.server");
      await readInbound(admin, {
        caseId,
        intakeEventId: intake.intakeEventId ?? null,
        communicationId,
        text,
        attachments: files,
      });
    });
  }

  // The patient took a message back: it is not shown any more.
  for (const { channel, id } of parsed.unsent) {
    const { error } = await admin
      .from("communications")
      .update({ deleted_at: new Date().toISOString() })
      .eq("provider", SOCIAL_PROVIDER[channel])
      .eq("external_message_id", id)
      .is("deleted_at", null);
    if (error) throw error;
  }

  // Our own replies from RiayahOS are saved already.
  const echoes = parsed.echoes.filter((echo) => echo.appId !== META_APP_ID);
  return {
    processed,
    later: async () => {
      for (const job of jobs) {
        await job().catch(() => console.error("[social] a background step failed."));
      }
      if (echoes.length) {
        await new Promise((resolve) => setTimeout(resolve, OWN_REPLY_MS));
        for (const echo of echoes) {
          await recordEcho(admin, echo).catch(() =>
            console.error("[social] a reply from the app could not be recorded."),
          );
        }
      }
      if (wroteNow.size) {
        const { coachAfterMessages } = await import("@/lib/whatsapp/process.server");
        await coachAfterMessages(wroteNow);
      }
    },
  };
}

/** A reply written in the Instagram or Meta Business app. It never makes a lead. */
async function recordEcho(admin: Admin, echo: SocialEcho): Promise<void> {
  const provider = SOCIAL_PROVIDER[echo.channel];
  const { data: known, error } = await admin
    .from("communications")
    .select("id")
    .eq("provider", provider)
    .eq("external_message_id", echo.id)
    .limit(1);
  if (error) throw error;
  if (known.length) return;
  const { data: last, error: lastError } = await admin
    .from("communications")
    .select("case_id, person_id")
    .eq("provider", provider)
    .eq("from_identifier", echo.to)
    .eq("direction", "incoming")
    .not("case_id", "is", null)
    .order("occurred_at", { ascending: false })
    .limit(1);
  if (lastError) throw lastError;
  if (!last.length) return;
  const { error: saveError } = await admin.from("communications").insert({
    ...last[0],
    channel: "note",
    direction: "outgoing",
    subject: "Reply from the app",
    body: echo.text,
    external_message_id: echo.id,
    provider,
    provider_payload: { echo: true } as Json,
    to_identifier: echo.to,
    occurred_at: echo.sentAt,
  });
  if (saveError) throw saveError;
}

/** Whether Meta approved "Human Agent", as the admin said in the settings. */
export async function hasHumanAgent(admin: SupabaseClient): Promise<boolean> {
  const { data } = await admin
    .from("app_settings")
    .select("value")
    .eq("key", SOCIAL_SETTINGS_KEY)
    .maybeSingle();
  return ((data as Row | null)?.value as Row | undefined)?.human_agent === true;
}
export const SOCIAL_SETTINGS_KEY = "social_messages";
