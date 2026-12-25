/**
 * The daily brief: once per India day after 08:00 Asia/Kolkata the cron builds
 * it from the Command Center data, saves it in daily_briefs (the unique
 * brief_date is the "already sent today" marker) and emails it to
 * DAILY_BRIEF_TO. The AI writes only a short summary and the priority lines;
 * when AI is unavailable or fails, a plain list is sent instead. Internal only.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isMissingSchemaError } from "@/lib/hospital-profile";
import { loadCommandCenter, type CommandCenterData } from "@/lib/command-center.server";
import {
  DAY_COUNT_LABELS,
  actionLine,
  indiaDayRange,
  isAfterIndiaHour,
  plainBriefContent,
  renderDailyBrief,
  type BriefContent,
  type BriefInput,
} from "@/lib/command-center";

const DEFAULT_RECIPIENT = "sadarudheen.anwar@riayahcare.com";
const DEFAULT_APP_URL = "https://riayahos.sadarudheen786.workers.dev";
export const DAILY_BRIEF_HOUR = 8;

function env(name: string): string | null {
  return process.env[name]?.trim() || null;
}

export function dailyBriefRecipients(): string[] {
  return (env("DAILY_BRIEF_TO") ?? DEFAULT_RECIPIENT)
    .split(/[,;\s]+/)
    .map((a) => a.trim())
    .filter((a) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a));
}

function appUrl(): string {
  return (env("APP_URL") ?? DEFAULT_APP_URL).replace(/\/+$/, "");
}

const BRIEF_SYSTEM = `You write the morning brief for the team at RiayahCare, a medical-tourism
coordinator that brings GCC patients to partner hospitals in Kerala, India. You get today's list of
leads that need action, yesterday's numbers and the pipeline.
- "summary": two or three short sentences in plain English: how yesterday went and what matters most
  today. Use only the numbers given.
- "priorities": up to eight lines, most urgent first, each "Lead ID Name: what to do now" in plain
  words, e.g. "RC-123 Sample Name: reply on WhatsApp, waiting 20h".
- Names and Lead IDs are fine. Mention a medical condition only by its name; never add any other
  medical detail, guess, or advice. Never invent leads, names or numbers.
Reply with JSON only.`;

const briefSchema = z.object({
  summary: z.string().transform((s) => s.trim().slice(0, 800)),
  priorities: z.array(z.string()).transform((list) =>
    list
      .map((p) => p.trim().slice(0, 240))
      .filter(Boolean)
      .slice(0, 8),
  ),
});
const briefJsonSchema = {
  type: "object",
  properties: {
    summary: { type: "string" },
    priorities: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "priorities"],
  additionalProperties: false,
};

async function aiBriefContent(input: BriefInput): Promise<BriefContent | null> {
  const { aiAvailable, aiJson } = await import("@/lib/intake/ai.server");
  if (!aiAvailable()) return null;
  const facts = [
    `Needs action now (${input.actions.length}, most urgent first):`,
    ...(input.actions.length
      ? input.actions.slice(0, 25).map((a) => `- ${actionLine(a)}`)
      : ["- nothing"]),
    "",
    "Yesterday:",
    ...DAY_COUNT_LABELS.map(([key, label]) => `- ${label}: ${input.yesterday[key]}`),
    "",
    "Open leads per stage:",
    ...input.pipeline.filter((p) => p.count > 0).map((p) => `- ${p.label}: ${p.count}`),
  ].join("\n");
  const result = await aiJson({
    system: BRIEF_SYSTEM,
    content: facts,
    schema: briefSchema,
    jsonSchema: briefJsonSchema,
  }).catch(() => null);
  if (!result || !result.data.summary) return null;
  return {
    summary: result.data.summary,
    // Keep the data's own list when the AI gives none but there is work to do.
    priorities:
      result.data.priorities.length || !input.actions.length
        ? result.data.priorities
        : plainBriefContent(input).priorities,
  };
}

export async function composeDailyBrief(data: CommandCenterData, now = new Date()) {
  const dateLabel = new Date(`${indiaDayRange(now).date}T12:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const input: BriefInput = {
    dateLabel,
    actions: data.actions,
    yesterday: data.yesterday.counts,
    pipeline: data.pipeline,
    appUrl: appUrl(),
  };
  const ai = await aiBriefContent(input);
  return { ...renderDailyBrief(input, ai ?? plainBriefContent(input)), usedAi: Boolean(ai) };
}

export type DailyBriefOutcome = {
  status: "sent" | "skipped" | "failed";
  message: string;
};

/**
 * Builds, saves and emails today's brief. Without `force` it does nothing when
 * today's brief already exists (or the table is missing, so the cron never
 * sends repeatedly); with `force` (admin "Send brief now") it rebuilds and sends.
 */
export async function sendDailyBrief(
  admin: SupabaseClient,
  options: { force?: boolean; now?: Date } = {},
): Promise<DailyBriefOutcome> {
  const now = options.now ?? new Date();
  const briefDate = indiaDayRange(now).date;

  const { data: existing, error: existingError } = await admin
    .from("daily_briefs")
    .select("id")
    .eq("brief_date", briefDate)
    .maybeSingle();
  const tableReady = !existingError;
  if (existingError && !isMissingSchemaError(existingError)) throw existingError;
  if (!options.force) {
    if (!tableReady)
      return { status: "skipped", message: "Apply migration 0015 (daily_briefs) first." };
    if (existing) return { status: "skipped", message: "Today's brief was already sent." };
  }

  const data = await loadCommandCenter(admin, admin, now);
  const brief = await composeDailyBrief(data, now);
  const row = { brief_date: briefDate, body_text: brief.text, body_html: brief.html };

  let briefId: string | null = null;
  if (tableReady) {
    if (options.force) {
      const { data: saved, error } = await admin
        .from("daily_briefs")
        .upsert({ ...row, emailed_at: null, email_error: null }, { onConflict: "brief_date" })
        .select("id")
        .single();
      if (error) throw error;
      briefId = (saved as { id: string }).id;
    } else {
      // The unique brief_date makes a second cron run in the same day stop here.
      const { data: saved, error } = await admin
        .from("daily_briefs")
        .insert(row)
        .select("id")
        .single();
      if (error) {
        if ((error as { code?: string }).code === "23505") {
          return { status: "skipped", message: "Today's brief was already sent." };
        }
        throw error;
      }
      briefId = (saved as { id: string }).id;
    }
  }

  const { emailSendingConfigured, sendEmail } = await import("@/lib/email/resend.server");
  const recipients = dailyBriefRecipients();
  const result =
    emailSendingConfigured() && recipients.length
      ? await sendEmail({
          to: recipients,
          subject: brief.subject,
          text: brief.text,
          html: brief.html,
        })
      : ({ ok: false, message: "Email sending is not set up." } as const);
  if (briefId) {
    await admin
      .from("daily_briefs")
      .update(
        result.ok
          ? { emailed_at: new Date().toISOString(), email_error: null }
          : { email_error: result.message.slice(0, 300) },
      )
      .eq("id", briefId);
  }
  if (!result.ok) return { status: "failed", message: result.message };
  const how = brief.usedAi ? "with an AI summary" : "as a plain list (AI not available)";
  const saved = tableReady ? "" : " Not saved: apply migration 0015 to keep briefs.";
  return {
    status: "sent",
    message: `Daily brief sent to ${recipients.join(", ")} ${how}.${saved}`,
  };
}

/** The cron step: sends today's brief once, after 08:00 India time. */
export async function runDailyBriefJob(
  admin: SupabaseClient,
  now = new Date(),
): Promise<DailyBriefOutcome> {
  if (!isAfterIndiaHour(now, DAILY_BRIEF_HOUR)) {
    return { status: "skipped", message: "Before 08:00 India time." };
  }
  return sendDailyBrief(admin, { now });
}
