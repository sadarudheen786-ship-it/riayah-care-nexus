import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { NIGHT_JOB_PATH, isInternalJobRequest } from "./lib/internal-jobs";
import { isPatientPage } from "./lib/auth-access";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!body.includes('"unhandled":true') || !body.includes('"message":"HTTPError"')) {
    return response;
  }

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

/**
 * The cron jobs (only the in-process cron request carries the one-time token):
 * tell hospitals about arrivals, read one new hospital reply or retry one pending AI reading, alert on urgent words and
 * prepare one missed reply suggestion, translate a discharge summary or read the follow-ups
 * in a hospital paper, prepare reminders and greetings and send the approved greetings, let the Hospital chaser
 * send due reminders, once a day after 08:00 India time send the daily brief and after
 * 19:00 the handover, and let
 * the Follow-up agent prepare drafts for staff. On Mondays also the weekly funnel email,
 * the weekly review, the Patient insights and the posts of the content calendar.
 */
async function runInternalJob(): Promise<Response> {
  let hospitalReply = "idle";
  let ai: unknown = null;
  let reminders: unknown = null;
  let dailyBrief: unknown = null;
  let followUps: unknown = null;
  let coach: unknown = null;
  let calls: unknown = null;
  let doctorCalls: unknown = null;
  let funnel: unknown = null;
  let lowRatings: unknown = null;
  let reviews: unknown = null;
  let weeklyReview: unknown = null;
  let insights: unknown = null;
  let content: unknown = null;
  let arrivals: unknown = null;
  let discharge: unknown = null;
  let handover: unknown = null;
  let retention: unknown = null;
  let greetings: unknown = null;
  let commissions: unknown = null;
  let complications: unknown = null;
  let isAiFree = false;
  let ok = true;
  // First, because a reminder is about the next hour.
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { runCallsJob } = await import("./lib/calls.server");
    calls = await runCallsJob(supabaseAdmin as never);
  } catch {
    ok = false;
    console.error("[cron] the calls job failed.");
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { runDoctorCallsJob } = await import("./lib/doctor-calls.server");
    doctorCalls = await runDoctorCallsJob(supabaseAdmin as never);
  } catch {
    ok = false;
    console.error("[cron] the doctor calls job failed.");
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { runArrivalJob } = await import("./lib/arrival.server");
    arrivals = await runArrivalJob(supabaseAdmin as never);
  } catch {
    ok = false;
    console.error("[cron] the arrival job failed.");
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { runProtocolJob } = await import("./lib/complication.server");
    complications = await runProtocolJob(supabaseAdmin as never);
  } catch {
    ok = false;
    console.error("[cron] the complication protocols failed.");
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { runPulseJob } = await import("./lib/pulse.server");
    lowRatings = await runPulseJob(supabaseAdmin as never);
  } catch {
    ok = false;
    console.error("[cron] the emails about low ratings failed.");
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { emailComplaints } = await import("./lib/complaints.server");
    const { draftReviews } = await import("./lib/reviews.server");
    await emailComplaints(supabaseAdmin as never);
    reviews = await draftReviews(supabaseAdmin as never);
  } catch {
    ok = false;
    console.error("[cron] the review requests failed.");
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { prepareNextReply } = await import("./lib/doctor-opinions.server");
    hospitalReply = await prepareNextReply(supabaseAdmin as never);
  } catch {
    ok = false;
    console.error("[cron] the hospital reply job failed.");
  }
  try {
    const { retryPendingAi } = await import("./lib/whatsapp/process.server");
    // One AI reading per run, within the Workers limits. Replies are tried only a few times,
    // so WhatsApp files never wait for ever.
    if (hospitalReply === "idle") ai = await retryPendingAi();
    isAiFree = (ai as { kind?: string } | null)?.kind === "none";
  } catch {
    ok = false;
    console.error("[cron] the AI retry job failed.");
  }
  if (isAiFree) {
    try {
      const { supabaseAdmin } = await import("./integrations/supabase/client.server");
      const { translateNext } = await import("./lib/discharge.server");
      discharge = await translateNext(supabaseAdmin as never);
      isAiFree = discharge === "none";
    } catch {
      ok = false;
      isAiFree = false;
      console.error("[cron] the discharge translator failed.");
    }
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { runRetentionJob } = await import("./lib/retention.server");
    const outcome = await runRetentionJob(supabaseAdmin as never, { mayAskAi: isAiFree });
    retention = outcome;
    if (outcome.isAiUsed) isAiFree = false;
  } catch {
    ok = false;
    isAiFree = false;
    console.error("[cron] the health calendar failed.");
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { runGreetingsJob } = await import("./lib/greetings.server");
    greetings = await runGreetingsJob(supabaseAdmin as never);
  } catch {
    ok = false;
    console.error("[cron] the greetings failed.");
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { runCoachJob } = await import("./lib/reply-coach.server");
    coach = await runCoachJob(supabaseAdmin as never, { mayAskAi: isAiFree });
  } catch {
    ok = false;
    console.error("[cron] the Reply coach failed.");
  }
  try {
    const { emailSendingConfigured } = await import("./lib/email/resend.server");
    if (emailSendingConfigured()) {
      const { supabaseAdmin } = await import("./integrations/supabase/client.server");
      const { runHospitalChaser } = await import("./lib/email/hospital-referral.server");
      reminders = await runHospitalChaser(supabaseAdmin);
    }
  } catch {
    ok = false;
    console.error("[cron] the Hospital chaser failed.");
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { runDailyBriefJob } = await import("./lib/daily-brief.server");
    const outcome = await runDailyBriefJob(supabaseAdmin as never);
    dailyBrief = outcome.status;
    if (outcome.status === "failed") console.error("[cron] the daily brief was not sent.");
  } catch {
    ok = false;
    console.error("[cron] the daily brief job failed.");
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { draftCommissionReminders } = await import("./lib/finance.server");
    commissions = await draftCommissionReminders(supabaseAdmin as never);
  } catch {
    ok = false;
    console.error("[cron] the reminders for commissions failed.");
  }
  // Not in the run that sends the brief: each run has to stay within the Workers limits.
  if (dailyBrief === "skipped") {
    try {
      const { supabaseAdmin } = await import("./integrations/supabase/client.server");
      const { runHandoverJob } = await import("./lib/handover.server");
      handover = await runHandoverJob(supabaseAdmin as never);
    } catch {
      ok = false;
      console.error("[cron] the daily handover failed.");
    }
  }
  if (dailyBrief === "skipped" && !(handover as { isBuilt?: boolean } | null)?.isBuilt) {
    try {
      const { supabaseAdmin } = await import("./integrations/supabase/client.server");
      const { runFollowUpAgent } = await import("./lib/agents.server");
      followUps = await runFollowUpAgent(supabaseAdmin as never);
    } catch {
      ok = false;
      console.error("[cron] the Follow-up agent failed.");
    }
    try {
      const { supabaseAdmin } = await import("./integrations/supabase/client.server");
      const { runWeeklyFunnelJob } = await import("./lib/funnel.server");
      funnel = await runWeeklyFunnelJob(supabaseAdmin as never);
    } catch {
      ok = false;
      console.error("[cron] the weekly funnel email failed.");
    }
    try {
      const { supabaseAdmin } = await import("./integrations/supabase/client.server");
      const { runWeeklyReviewJob } = await import("./lib/weekly-review.server");
      weeklyReview = await runWeeklyReviewJob(supabaseAdmin as never);
    } catch {
      ok = false;
      console.error("[cron] the weekly review failed.");
    }
    try {
      const { supabaseAdmin } = await import("./integrations/supabase/client.server");
      const { runInsightsJob } = await import("./lib/insights.server");
      insights = await runInsightsJob(supabaseAdmin as never, { mayAskAi: isAiFree });
    } catch {
      ok = false;
      console.error("[cron] the Patient insights failed.");
    }
    try {
      const { supabaseAdmin } = await import("./integrations/supabase/client.server");
      const { runContentJob } = await import("./lib/content.server");
      // One AI text per run: the insights go first, because the posts are made from them.
      const mayAskAi = isAiFree && insights === "none";
      content = await runContentJob(supabaseAdmin as never, { mayAskAi });
    } catch {
      ok = false;
      console.error("[cron] the content calendar failed.");
    }
  }
  try {
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    const { noteSignal } = await import("./lib/system-health.server");
    await noteSignal(supabaseAdmin as never, "cron", ok ? null : "One job in it failed.");
  } catch {
    console.error("[cron] the run could not be noted.");
  }
  return Response.json(
    {
      ok,
      hospitalReply,
      ai,
      reminders,
      dailyBrief,
      followUps,
      coach,
      calls,
      doctorCalls,
      lowRatings,
      reviews,
      funnel,
      weeklyReview,
      insights,
      content,
      arrivals,
      discharge,
      handover,
      retention,
      greetings,
      commissions,
      complications,
    },
    { status: ok ? 200 : 500 },
  );
}

/**
 * Every minute: rings the owner about an emergency at night, makes the backup step by step
 * between 02:00 and 06:00 India time, and once an hour checks that everything works. The
 * check is here and not in the other timer, so that it notices when that one has stopped.
 */
async function runMinuteJob(): Promise<Response> {
  const now = new Date();
  let ok = true;
  let night: unknown = "daytime";
  let health: unknown = null;
  let backup: unknown = null;
  try {
    const { isNightJobTime } = await import("./lib/night-alert");
    if (isNightJobTime(now)) {
      const { supabaseAdmin } = await import("./integrations/supabase/client.server");
      const { runNightAlertJob } = await import("./lib/night-alert.server");
      night = await runNightAlertJob(supabaseAdmin as never);
    }
  } catch {
    ok = false;
    console.error("[cron] the night alert job failed.");
  }
  try {
    const { isHealthTime } = await import("./lib/system-health");
    if (isHealthTime(now)) {
      const { supabaseAdmin } = await import("./integrations/supabase/client.server");
      const { runHealthCheck } = await import("./lib/system-health.server");
      health = await runHealthCheck(supabaseAdmin as never, { now });
    }
  } catch {
    ok = false;
    console.error("[cron] the health check failed.");
  }
  try {
    const { runBackupStep } = await import("./lib/backup.server");
    const { supabaseAdmin } = await import("./integrations/supabase/client.server");
    backup = await runBackupStep(supabaseAdmin as never, now);
  } catch {
    ok = false;
    console.error("[cron] the backup failed.");
  }
  return Response.json({ ok, night, health, backup }, { status: ok ? 200 : 500 });
}

/** Keeps a patient's private address out of search engines, caches and other websites. */
function protectPatientPage(request: Request, response: Response): Response {
  if (!isPatientPage(new URL(request.url).pathname)) return response;
  const headers = new Headers(response.headers);
  headers.set("x-robots-tag", "noindex, nofollow");
  headers.set("referrer-policy", "no-referrer");
  headers.set("cache-control", "private, no-store");
  return new Response(response.body, { status: response.status, headers });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    if (isInternalJobRequest(request)) {
      return new URL(request.url).pathname === NIGHT_JOB_PATH ? runMinuteJob() : runInternalJob();
    }
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return protectPatientPage(request, await normalizeCatastrophicSsrResponse(response));
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
