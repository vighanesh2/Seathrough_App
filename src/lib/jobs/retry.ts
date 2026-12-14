import type { JobErrorCode } from "@/lib/jobs/types";

/** Thrown by handlers for inputs that will never succeed (no retry, no extra billing). */
export class PermanentJobError extends Error {
  constructor(
    readonly code: JobErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "PermanentJobError";
  }
}

/** Thrown by handlers for transient failures; retryAfterSeconds honours provider hints. */
export class RetryableJobError extends Error {
  constructor(
    readonly code: JobErrorCode,
    readonly retryAfterSeconds?: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "RetryableJobError";
  }
}

export class JobCancelledError extends Error {
  constructor() {
    super("cancelled");
    this.name = "JobCancelledError";
  }
}

export class JobTimeoutError extends Error {
  constructor() {
    super("soft time limit reached");
    this.name = "JobTimeoutError";
  }
}

export type Classified =
  | { kind: "retry"; code: JobErrorCode; retryAfterSeconds?: number }
  | { kind: "fail"; code: JobErrorCode }
  | { kind: "cancelled" };

function statusOf(e: unknown): number | undefined {
  const s = (e as { status?: unknown; statusCode?: unknown })?.status ?? (e as { statusCode?: unknown })?.statusCode;
  return typeof s === "number" ? s : undefined;
}

function retryAfterOf(e: unknown): number | undefined {
  const headers = (e as { headers?: unknown })?.headers;
  let raw: unknown;
  if (headers && typeof (headers as Headers).get === "function") raw = (headers as Headers).get("retry-after");
  else if (headers && typeof headers === "object") raw = (headers as Record<string, unknown>)["retry-after"];
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * Decide what a failure means. Unknown errors retry (bounded by max_attempts);
 * validation-style errors from the existing services fail immediately.
 */
export function classifyError(error: unknown): Classified {
  if (error instanceof JobCancelledError) return { kind: "cancelled" };
  if (error instanceof PermanentJobError) return { kind: "fail", code: error.code };
  if (error instanceof RetryableJobError) {
    return { kind: "retry", code: error.code, retryAfterSeconds: error.retryAfterSeconds };
  }
  if (error instanceof JobTimeoutError) return { kind: "retry", code: "timeout" };

  const status = statusOf(error);
  const message = error instanceof Error ? error.message : String(error ?? "");
  const name = error instanceof Error ? error.name : "";

  if (status === 429 || /rate.?limit|too many requests/i.test(message)) {
    return { kind: "retry", code: "provider_rate_limited", retryAfterSeconds: retryAfterOf(error) };
  }
  if ((status !== undefined && status >= 500) || /ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|socket hang up|fetch failed|network|timed? ?out|overloaded|temporar/i.test(message)) {
    return { kind: "retry", code: "provider_unavailable", retryAfterSeconds: retryAfterOf(error) };
  }
  if (/private/i.test(message)) return { kind: "fail", code: "repository_private" };
  if (name === "ZodError" || /Paste a public|Invalid|required|not found|Couldn't download source files/i.test(message)) {
    return { kind: "fail", code: /Couldn't download|not found/i.test(message) ? "repository_unavailable" : "invalid_input" };
  }
  if (status !== undefined && status >= 400 && status < 500) return { kind: "fail", code: "invalid_input" };
  return { kind: "retry", code: "internal_error" };
}

/** Exponential backoff with full jitter, bounded; a Retry-After hint wins up to the max. */
export function retryDelaySeconds(
  attempt: number,
  opts: { baseSeconds: number; maxSeconds: number; retryAfterSeconds?: number; random?: () => number },
): number {
  const rand = opts.random ?? Math.random;
  if (opts.retryAfterSeconds !== undefined) return Math.min(opts.maxSeconds, Math.max(0, opts.retryAfterSeconds));
  const ceiling = Math.min(opts.maxSeconds, opts.baseSeconds * 2 ** Math.max(0, attempt - 1));
  // Never below base: retries shouldn't hammer a provider that just failed.
  return Math.min(opts.maxSeconds, opts.baseSeconds + rand() * Math.max(0, ceiling - opts.baseSeconds));
}
