/**
 * Runs slow work (media downloads, AI reading, automatic replies) after the HTTP
 * response has been sent, so webhooks such as Meta's always get a fast 200.
 *
 * On Cloudflare Workers, Nitro puts the execution context's `waitUntil` on the
 * request. Background work there must finish within about 30 seconds of the
 * response; anything cut short is left in a retryable state by the callers.
 * Where `waitUntil` is unavailable (plain Node), the work is awaited instead.
 */

type WaitUntil = (promise: Promise<unknown>) => void;

type RequestWithRuntime = Request & {
  waitUntil?: WaitUntil;
  runtime?: { cloudflare?: { context?: { waitUntil?: WaitUntil } } };
};

export function waitUntilFor(request: Request): WaitUntil | null {
  const candidate = request as RequestWithRuntime;
  if (typeof candidate.waitUntil === "function") return candidate.waitUntil;
  const context = candidate.runtime?.cloudflare?.context;
  if (context && typeof context.waitUntil === "function") return context.waitUntil.bind(context);
  const devHook = (globalThis as { __wait_until__?: WaitUntil }).__wait_until__;
  return typeof devHook === "function" ? devHook : null;
}

/** Schedules `work` after the response. Failures are logged without any patient data. */
export async function runAfterResponse(
  request: Request,
  label: string,
  work: () => Promise<unknown>,
): Promise<void> {
  const task = work().catch((error: unknown) => {
    const kind = error instanceof Error ? error.name : "Error";
    console.error(`[${label}] background task failed (${kind}).`);
  });
  const waitUntil = waitUntilFor(request);
  if (waitUntil) waitUntil(task);
  else await task;
}
