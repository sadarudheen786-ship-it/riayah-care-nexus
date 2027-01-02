/**
 * Internal jobs started by the Worker's cron trigger (see
 * src/server-plugins/scheduled-jobs.ts). The cron handler calls the app
 * in-process with a one-time random token that it keeps on `globalThis` only
 * while the job runs, so the job path cannot be triggered from the internet.
 * Pure and dependency-free: it is bundled into both the app and the Nitro plugin.
 */

/** One part of the 15-minute timer, with `?part=`. */
export const INTERNAL_JOB_PATH = "/_internal/jobs/timer";
/** Every minute: the emergency alerts at night, the hourly health check, the backup. */
export const NIGHT_JOB_PATH = "/_internal/jobs/night-alerts";
export const NIGHT_CRON = "* * * * *";
export const INTERNAL_JOB_HEADER = "x-riayah-internal-job";
const TOKEN_KEY = "__riayahInternalJobTokens";

/** A set, because the two timers can run at the same moment. */
type TokenHolder = { [TOKEN_KEY]?: Set<string> };

/** Creates the one-time token for a job run. */
export function startInternalJob(): string {
  const token = crypto.randomUUID();
  ((globalThis as TokenHolder)[TOKEN_KEY] ??= new Set()).add(token);
  return token;
}

export function finishInternalJob(token: string): void {
  (globalThis as TokenHolder)[TOKEN_KEY]?.delete(token);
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
  if (![INTERNAL_JOB_PATH, NIGHT_JOB_PATH].includes(new URL(request.url).pathname)) return false;
  const given = request.headers.get(INTERNAL_JOB_HEADER);
  const running = [...((globalThis as TokenHolder)[TOKEN_KEY] ?? [])];
  return !!given && running.some((token) => sameText(given, token));
}
