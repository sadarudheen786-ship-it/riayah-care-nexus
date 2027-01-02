/**
 * The work of the 15-minute timer, in five parts. Cloudflare allows only 50 requests (also to
 * the database) in one run, so each part is a run of its own: one every 3 minutes, and every
 * part once in 15 minutes. A job that needs many requests is the last one of its run
 * (`isBig`); what comes after it waits for the next round. src/server.ts starts it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { TimerPart } from "./system-health";

type Outcome = { value: unknown; isBig?: boolean };
type Job = { name: string; run: (admin: SupabaseClient) => Promise<Outcome> };

const small = (value: unknown): Outcome => ({ value });

/** Names are shown on System health: at most 24 letters. */
export const TIMER_JOBS: Record<TimerPart, Job[]> = {
  // What is urgent. First the calls, because a reminder is about the next hour.
  0: [
    {
      name: "calls",
      run: async (admin) => small(await (await import("./calls.server")).runCallsJob(admin)),
    },
    {
      name: "doctor calls",
      run: async (admin) =>
        small(await (await import("./doctor-calls.server")).runDoctorCallsJob(admin)),
    },
    {
      name: "arrivals",
      run: async (admin) => small(await (await import("./arrival.server")).runArrivalJob(admin)),
    },
    {
      name: "complications",
      run: async (admin) =>
        small(await (await import("./complication.server")).runProtocolJob(admin)),
    },
    {
      name: "low ratings",
      run: async (admin) => small(await (await import("./pulse.server")).runPulseJob(admin)),
    },
    {
      name: "complaints",
      run: async (admin) =>
        small(await (await import("./complaints.server")).emailComplaints(admin)),
    },
    {
      name: "review requests",
      run: async (admin) => small(await (await import("./reviews.server")).draftReviews(admin)),
    },
  ],
  // One AI reading in each run. Hospital replies are tried only a few times, so WhatsApp
  // files never wait for ever.
  1: [
    {
      name: "hospital replies",
      run: async (admin) => {
        const value = await (await import("./doctor-opinions.server")).prepareNextReply(admin);
        return { value, isBig: value !== "idle" };
      },
    },
    {
      name: "AI readings",
      run: async () => {
        const value = await (await import("./whatsapp/process.server")).retryPendingAi();
        return { value, isBig: value.kind !== "none" };
      },
    },
    {
      name: "discharge translator",
      run: async (admin) => {
        const value = await (await import("./discharge.server")).translateNext(admin);
        return { value, isBig: value !== "none" };
      },
    },
    {
      name: "health calendar",
      run: async (admin) => {
        // Nothing above needed the AI.
        const { runRetentionJob } = await import("./retention.server");
        return small(await runRetentionJob(admin, { mayAskAi: true }));
      },
    },
  ],
  // Messages that were approved or are fixed, and the handover after 19:00.
  2: [
    {
      name: "hospital reminders",
      run: async (admin) => {
        const { emailSendingConfigured } = await import("./email/resend.server");
        if (!emailSendingConfigured()) return small(null);
        const { runHospitalChaser } = await import("./email/hospital-referral.server");
        const value = await runHospitalChaser(admin as never);
        return { value, isBig: value.reminded > 0 };
      },
    },
    {
      name: "handover",
      run: async (admin) => {
        const value = await (await import("./handover.server")).runHandoverJob(admin);
        return { value, isBig: Boolean(value?.isBuilt || value?.emailed) };
      },
    },
    {
      name: "greetings",
      run: async (admin) =>
        small(await (await import("./greetings.server")).runGreetingsJob(admin)),
    },
  ],
  // Once a day after 08:00 India time the brief, and on Mondays the weekly emails.
  3: [
    {
      name: "daily brief",
      run: async (admin) => {
        const value = await (await import("./daily-brief.server")).runDailyBriefJob(admin);
        if (value.status === "failed") throw new Error("The daily brief was not sent.");
        return { value, isBig: value.status !== "skipped" };
      },
    },
    {
      name: "commissions",
      run: async (admin) =>
        small(await (await import("./finance.server")).draftCommissionReminders(admin)),
    },
    {
      name: "weekly funnel",
      run: async (admin) =>
        small(await (await import("./funnel.server")).runWeeklyFunnelJob(admin)),
    },
    {
      name: "weekly review",
      run: async (admin) =>
        small(await (await import("./weekly-review.server")).runWeeklyReviewJob(admin)),
    },
  ],
  // What is prepared for staff. Files of patients are read first: while one waits, the AI
  // writes nothing here.
  4: [
    {
      name: "follow-ups",
      run: async (admin) => {
        const value = await (await import("./agents.server")).runFollowUpAgent(admin);
        return { value, isBig: value.prepared + value.withdrawn > 0 };
      },
    },
    {
      name: "reply coach",
      run: async (admin) => {
        const { runCoachJob } = await import("./reply-coach.server");
        const value = await runCoachJob(admin, { mayAskAi: await isAiFree() });
        return { value, isBig: Boolean(value.coached) };
      },
    },
    {
      name: "insights and content",
      run: async (admin) => {
        const mayAskAi = await isAiFree();
        const { runInsightsJob } = await import("./insights.server");
        const insights = await runInsightsJob(admin, { mayAskAi });
        // One AI text per run: the insights go first, because the posts are made from them.
        const { runContentJob } = await import("./content.server");
        const content = await runContentJob(admin, { mayAskAi: mayAskAi && insights === "none" });
        return small({ insights, content });
      },
    },
  ],
};

const isAiFree = async () => !(await (await import("./whatsapp/process.server")).isAiWaiting());

/** A job that fails never stops the next one. */
export async function runTimerPart(part: TimerPart): Promise<Response> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as SupabaseClient;
  const results: Record<string, unknown> = {};
  const failed: string[] = [];
  for (const { name, run } of TIMER_JOBS[part]) {
    try {
      const { value, isBig } = await run(admin);
      results[name] = value;
      if (isBig) break;
    } catch (error) {
      failed.push(name);
      // Never the message itself: it could have a patient's words in it.
      const isLimit = /subrequest/i.test(String((error as { message?: unknown })?.message));
      console.error(
        `[cron] ${name} failed.${isLimit ? " Cloudflare's limit of requests in one run." : ""}`,
      );
    }
  }
  try {
    const { noteTimer } = await import("./system-health.server");
    await noteTimer(admin, part, failed[0] ?? null);
  } catch {
    console.error("[cron] the run could not be noted.");
  }
  const ok = !failed.length;
  return Response.json({ ok, part, failed, results }, { status: ok ? 200 : 500 });
}
