/**
 * Internal jobs started by the Worker's cron trigger (see
 * src/server-plugins/scheduled-jobs.ts). The cron handler calls the app
 * in-process with a one-time random token that it keeps on `globalThis` only
 * while the job runs, so the job path cannot be triggered from the internet.
 * Pure and dependency-free: it is bundled into both the app and the Nitro plugin.
 */

export const INTERNAL_JOB_PATH = "/_internal/jobs/retry-ai";
export const INTERNAL_JOB_HEADER = "x-riayah-internal-job";
const TOKEN_KEY = "__riayahInternalJobToken";

type TokenHolder = { [TOKEN_KEY]?: string };

/** Creates the one-time token for a job run. */
export function startInternalJob(): string {
  const token = crypto.randomUUID();
  (globalThis as TokenHolder)[TOKEN_KEY] = token;
  return token;
}

export function finishInternalJob(): void {
  delete (globalThis as TokenHolder)[TOKEN_KEY];
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

/** True only for the in-process request the cron handler makes while its job runs. */
export function isInternalJobRequest(request: Request): boolean {
  if (request.method !== "POST") return false;
  if (new URL(request.url).pathname !== INTERNAL_JOB_PATH) return false;
  const expected = (globalThis as TokenHolder)[TOKEN_KEY];
  const given = request.headers.get(INTERNAL_JOB_HEADER);
  return !!expected && !!given && sameText(given, expected);
}
