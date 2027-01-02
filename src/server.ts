import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { NIGHT_JOB_PATH, isInternalJobRequest } from "./lib/internal-jobs";
import { isPatientPage } from "./lib/auth-access";
import { readTimerPart } from "./lib/system-health";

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
    // Only the in-process cron request carries the one-time token.
    if (isInternalJobRequest(request)) {
      const { pathname, searchParams } = new URL(request.url);
      if (pathname === NIGHT_JOB_PATH) return runMinuteJob();
      const { runTimerPart } = await import("./lib/timer.server");
      return runTimerPart(readTimerPart(searchParams.get("part")));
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
