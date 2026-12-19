/**
 * Nitro plugin (registered in nitro.config.ts) for the Worker's cron trigger
 * (wrangler.json `triggers.crons`). Every run retries one WhatsApp file or
 * message whose AI reading is still pending, e.g. after the daily free Workers
 * AI limit was reached. It calls the app in-process with a one-time token; see
 * src/lib/internal-jobs.ts.
 */

import {
  INTERNAL_JOB_HEADER,
  INTERNAL_JOB_PATH,
  finishInternalJob,
  startInternalJob,
} from "../lib/internal-jobs";

type NitroAppLike = {
  fetch: (request: Request) => Response | Promise<Response>;
  hooks?: { hook: (name: string, handler: () => Promise<void>) => unknown };
};

export default function scheduledJobs(nitroApp: NitroAppLike): void {
  nitroApp.hooks?.hook("cloudflare:scheduled", async () => {
    const token = startInternalJob();
    try {
      const response = await nitroApp.fetch(
        new Request(`https://riayahos.internal${INTERNAL_JOB_PATH}`, {
          method: "POST",
          headers: { [INTERNAL_JOB_HEADER]: token },
        }),
      );
      await response.text();
    } catch {
      console.error("[cron] the AI retry job could not run.");
    } finally {
      finishInternalJob();
    }
  });
}
