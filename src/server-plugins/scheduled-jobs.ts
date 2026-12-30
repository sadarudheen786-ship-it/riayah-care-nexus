/**
 * Nitro plugin (registered in nitro.config.ts) for the Worker's cron trigger
 * (wrangler.json `triggers.crons`): every minute for the emergency alerts at night, the
 * hourly health check and the nightly backup, and every 15 minutes for everything else. Every
 * such run retries one WhatsApp file or message whose AI reading is still pending, e.g. after
 * the daily free Workers AI limit was reached. It calls the app in-process with a one-time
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

type Scheduled = { controller?: { cron?: string } };
type NitroAppLike = {
  fetch: (request: Request) => Response | Promise<Response>;
  hooks?: { hook: (name: string, handler: (run?: Scheduled) => Promise<void>) => unknown };
};

export default function scheduledJobs(nitroApp: NitroAppLike): void {
  nitroApp.hooks?.hook("cloudflare:scheduled", async (run) => {
    const path = run?.controller?.cron === NIGHT_CRON ? NIGHT_JOB_PATH : INTERNAL_JOB_PATH;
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
