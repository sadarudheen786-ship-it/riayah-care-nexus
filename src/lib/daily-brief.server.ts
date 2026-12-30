/**
 * The daily brief: once per India day after 08:00 Asia/Kolkata the cron builds
 * it from the Command Center data, saves it in daily_briefs (the unique
 * brief_date is the "already sent today" marker) and emails it to
 * DAILY_BRIEF_TO. The "Needs action now" list, the numbers and the pipeline are
 * built in code (same items, order and wording as the Command Center page); the
 * AI writes only the one-or-two-sentence opening summary, and when AI is
 * unavailable or fails the brief goes out without it. Internal only.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { isMissingSchemaError } from "@/lib/hospital-profile";
import { loadCommandCenter, type CommandCenterData } from "@/lib/command-center.server";
import {
  DAY_COUNT_LABELS,
  briefActionLines,
  indiaDayRange,
  isAfterIndiaHour,
  renderDailyBrief,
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

export function appUrl(): string {
  return (env("APP_URL") ?? DEFAULT_APP_URL).replace(/\/+$/, "");
}

const BRIEF_SYSTEM = `You write the opening of the morning brief for the team at Riayahcare, a
medical-tourism coordinator that brings GCC patients to partner hospitals in Kerala, India. You get
today's "Needs action now" list (already sorted, most urgent first), yesterday's numbers and the
pipeline. The list itself is printed under your text exactly as given, so do not repeat or reorder it.
- "summary": one or two short sentences in plain English: how yesterday went and what matters most
  today. If the list is not empty, name its first item (Lead ID and what it needs, in the list's own
  words). Use only the numbers and facts given.
- Names and Lead IDs are fine. Mention a medical condition only by its name; never add any other
  medical detail, guess, or advice. Never invent leads, names or numbers.
Reply with JSON only.`;

const briefSchema = z.object({
  summary: z.string().transform((s) => s.trim().replace(/\s+/g, " ").slice(0, 500)),
});
const briefJsonSchema = {
  type: "object",
  properties: { summary: { type: "string" } },
  required: ["summary"],
  additionalProperties: false,
};

/** The AI's opening summary, or null when AI is not available or fails. */
async function aiBriefSummary(input: BriefInput): Promise<string | null> {
  const { aiAvailable, aiJson } = await import("@/lib/intake/ai.server");
  if (!aiAvailable()) return null;
  const { lines, more } = briefActionLines(input.actions);
  const facts = [
    `Needs action now (${input.actions.length} items, most urgent first):`,
    ...(input.actions.length ? lines.map((l) => `- ${l}`) : ["- nothing"]),
    ...(more ? [more] : []),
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
  return result?.data.summary || null;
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
  const summary = await aiBriefSummary(input);
  return { ...renderDailyBrief(input, summary), usedAi: Boolean(summary) };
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
        // created_at only defaults on insert: set it so "Generated at" moves on a re-send.
        .upsert(
          { ...row, created_at: now.toISOString(), emailed_at: null, email_error: null },
          { onConflict: "brief_date" },
        )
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
  // Money goes only into the owner's email: all staff can read the saved brief.
  const { overdueForBrief } = await import("@/lib/finance.server");
  const overdue = await overdueForBrief(admin, now, appUrl()).catch(() => null);
  const result =
    emailSendingConfigured() && recipients.length
      ? await sendEmail({
          to: recipients,
          subject: brief.subject,
          text: brief.text + (overdue?.text ?? ""),
          html: brief.html + (overdue?.html ?? ""),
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
  const how = brief.usedAi ? "with an AI summary" : "without an AI summary (AI not available)";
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
