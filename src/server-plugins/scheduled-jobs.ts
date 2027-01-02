/**
 * Nitro plugin (registered in nitro.config.ts) for the Worker's cron trigger
 * (wrangler.json `triggers.crons`): every minute for the emergency alerts at night, the
 * hourly health check and the nightly backup, and every 3 minutes one of the five parts of
 * everything else (src/lib/timer.server.ts), so that each part runs every 15 minutes within
 * Cloudflare's limit of requests. It calls the app in-process with a one-time
 * token; see src/lib/internal-jobs.ts.
 */

import {
  INTERNAL_JOB_HEADER,
  INTERNAL_JOB_PATH,
  NIGHT_CRON,
  NIGHT_JOB_PATH,
  finishInternalJob,
  startInternalJob,
} from "../lib/internal-jobs";
import { timerPart } from "../lib/system-health";

type Scheduled = { controller?: { cron?: string; scheduledTime?: number } };
type NitroAppLike = {
  fetch: (request: Request) => Response | Promise<Response>;
  hooks?: { hook: (name: string, handler: (run?: Scheduled) => Promise<void>) => unknown };
};

export default function scheduledJobs(nitroApp: NitroAppLike): void {
  nitroApp.hooks?.hook("cloudflare:scheduled", async (run) => {
    const path =
      run?.controller?.cron === NIGHT_CRON
        ? NIGHT_JOB_PATH
        : `${INTERNAL_JOB_PATH}?part=${timerPart(new Date(run?.controller?.scheduledTime ?? Date.now()))}`;
    const token = startInternalJob();
    try {
      const response = await nitroApp.fetch(
        new Request(`https://riayahos.internal${path}`, {
          method: "POST",
          headers: { [INTERNAL_JOB_HEADER]: token },
        }),
      );
      await response.text();
    } catch {
      console.error("[cron] a job could not run.");
    } finally {
      finishInternalJob(token);
    }
  });
}
