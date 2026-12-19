import type { RetryLaterReason } from "./workers-ai";

/**
 * A provider failure with a short, non-sensitive message that callers store as a
 * status note. `retryLater` marks failures (daily free limit, busy service) that
 * leave the extraction "pending" for the automatic retry instead of "failed".
 */
export class AiProviderError extends Error {
  status: number;
  retryLater: RetryLaterReason | null;
  constructor(status: number, message: string, retryLater: RetryLaterReason | null = null) {
    super(message);
    this.status = status;
    this.retryLater = retryLater;
    this.name = "AiProviderError";
  }
}

/** Why an error should be retried later, or null when it is a real failure. */
export function retryLaterReason(error: unknown): RetryLaterReason | null {
  return error instanceof AiProviderError ? error.retryLater : null;
}
