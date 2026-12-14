"use client";

import { getBrowserSupabase } from "@/lib/supabase/browser";
import type { JobKind, JobStatus, JobView } from "@/lib/jobs/types";

/**
 * Browser client for background jobs: submit once with a stable
 * Idempotency-Key, then poll with backoff + jitter until a terminal state.
 * Aborting stops polling only — the job keeps running on the server.
 *
 * `runBackgroundJob` returns { kind: "unavailable" } whenever the background
 * path can't take the request (flag off, signed out, workers down, quota), so
 * callers fall back to the existing synchronous endpoint.
 */

export const ASYNC_JOBS_CLIENT_FLAGS = {
  repository: process.env.NEXT_PUBLIC_ASYNC_REPOSITORY_JOBS === "1",
  lesson: process.env.NEXT_PUBLIC_ASYNC_LESSON_JOBS === "1",
} as const;

export type JobUpdate = Pick<JobView, "job_id" | "status" | "stage" | "progress" | "attempt" | "next_retry_at" | "error_code">;

export type BackgroundJobOutcome<T> =
  | { kind: "done"; result: T; jobId: string | null; cached: boolean }
  | { kind: "unavailable"; reason: string };

export class BackgroundJobError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: JobStatus | "error",
  ) {
    super(message);
    this.name = "BackgroundJobError";
  }
}

const STORE_PREFIX = "seethrough.job.";

async function accessToken(): Promise<string | null> {
  try {
    const { data } = await getBrowserSupabase().auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function jitter(ms: number) {
  return ms * (0.8 + Math.random() * 0.4);
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
}

const ERROR_TEXT: Record<string, string> = {
  invalid_input: "That request couldn't be processed.",
  repository_private: "That repository looks private. This tool works on public repos.",
  repository_unavailable: "Couldn't download source files from that repo.",
  provider_rate_limited: "The AI service is busy right now. Try again in a minute.",
  provider_unavailable: "The AI service didn't respond. Try again.",
  timeout: "That took too long and was stopped. Try again.",
  worker_lost: "The background worker stopped unexpectedly. Try again.",
  attempts_exhausted: "That kept failing, so we stopped retrying. Try again later.",
  internal_error: "Something went wrong. Try again.",
};

export function jobErrorMessage(code: string | null | undefined): string {
  return ERROR_TEXT[code ?? ""] ?? ERROR_TEXT.internal_error!;
}

/** Human labels for stages (never fake percentages). */
export function jobStageLabel(u: Pick<JobUpdate, "status" | "stage" | "attempt">): string {
  if (u.status === "queued") return "Waiting for a free worker…";
  if (u.status === "retrying") return `Hit a snag — retrying (attempt ${u.attempt + 1})…`;
  switch (u.stage) {
    case "validating_input":
    case "validating_context":
    case "starting":
      return "Getting started…";
    case "fetching_repository":
      return "Downloading the repository…";
    case "analyzing_repository":
      return "Reading the code and drafting a product summary…";
    case "generating_lesson":
      return "Writing your lesson…";
    case "generating_whiteboard":
      return "Laying out the whiteboard…";
    case "saving_result":
      return "Almost done…";
    default:
      return "Working…";
  }
}

async function submit(
  kind: JobKind,
  body: unknown,
  token: string,
  idempotencyKey: string,
  signal?: AbortSignal,
): Promise<{ type: "queued"; jobId: string } | { type: "cached"; result: unknown } | { type: "unavailable"; reason: string }> {
  const path = kind === "lesson" ? "/api/jobs/ai-tutor" : "/api/jobs/repositories";
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(body),
    signal,
  });
  const json = (await res.json().catch(() => ({}))) as { job_id?: string | null; cached?: boolean; result?: unknown; code?: string; error?: string };
  if (res.status === 200 && json.cached) return { type: "cached", result: json.result };
  if ((res.status === 202 || res.status === 200) && json.job_id) return { type: "queued", jobId: json.job_id };
  // Not for the background path: keep the old synchronous behaviour.
  if ([400, 401, 404, 429, 503].includes(res.status)) return { type: "unavailable", reason: json.code ?? String(res.status) };
  throw new BackgroundJobError(json.error || "Couldn't start that.", json.code ?? "internal_error", "error");
}

/** Poll until terminal. Network blips and 5xx back off; persistent failure throws. */
export async function pollJob(
  jobId: string,
  opts: { signal?: AbortSignal; onUpdate?: (u: JobUpdate) => void; token?: string } = {},
): Promise<JobView> {
  let delay = 1_000;
  let errors = 0;
  for (;;) {
    const token = opts.token ?? (await accessToken());
    if (!token) throw new BackgroundJobError("Sign in again to see this result.", "unauthenticated", "error");
    let res: Response;
    try {
      res = await fetch(`/api/jobs/${jobId}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: opts.signal });
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      if (++errors > 8) throw new BackgroundJobError("Lost connection while waiting.", "network", "error");
      await sleep(jitter(Math.min(10_000, delay * 2 ** errors)), opts.signal);
      continue;
    }
    if (res.status === 404) throw new BackgroundJobError("That job no longer exists.", "not_found", "error");
    if (res.status === 429 || res.status >= 500) {
      if (++errors > 8) throw new BackgroundJobError("The server is busy. Try again.", "unavailable", "error");
      const ra = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : jitter(Math.min(10_000, delay * 2 ** errors)), opts.signal);
      continue;
    }
    errors = 0;
    const job = (await res.json()) as JobView;
    opts.onUpdate?.(job);
    if (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") return job;
    await sleep(jitter(delay), opts.signal);
    delay = Math.min(5_000, delay * 1.4);
  }
}

/**
 * Submit (or resume) a background job and wait for its result.
 * `resumeKey` remembers the active job in sessionStorage so a refresh during
 * the wait reattaches to the same job instead of starting a new one.
 */
export async function runBackgroundJob<T>(
  kind: JobKind,
  body: unknown,
  opts: { signal?: AbortSignal; onUpdate?: (u: JobUpdate) => void; resumeKey?: string } = {},
): Promise<BackgroundJobOutcome<T>> {
  if (!ASYNC_JOBS_CLIENT_FLAGS[kind]) return { kind: "unavailable", reason: "client_flag_off" };
  const token = await accessToken();
  if (!token) return { kind: "unavailable", reason: "signed_out" };

  const storeKey = opts.resumeKey ? `${STORE_PREFIX}${kind}.${opts.resumeKey}` : null;
  let jobId: string | null = null;
  if (storeKey) {
    try {
      jobId = sessionStorage.getItem(storeKey);
    } catch {
      /* storage blocked */
    }
  }

  if (!jobId) {
    // One key per logical submission; a network retry of this call reuses it.
    const key = newKey();
    const sub = await submit(kind, body, token, key, opts.signal);
    if (sub.type === "unavailable") return { kind: "unavailable", reason: sub.reason };
    if (sub.type === "cached") return { kind: "done", result: sub.result as T, jobId: null, cached: true };
    jobId = sub.jobId;
    if (storeKey) {
      try {
        sessionStorage.setItem(storeKey, jobId);
      } catch {
        /* storage blocked */
      }
    }
  }

  let job: JobView;
  try {
    job = await pollJob(jobId, { signal: opts.signal, onUpdate: opts.onUpdate, token });
  } catch (e) {
    // A stale stored id (expired/foreign) shouldn't block a fresh attempt next time.
    if (storeKey && e instanceof BackgroundJobError && e.code === "not_found") sessionStorage.removeItem(storeKey);
    throw e;
  }
  if (storeKey) {
    try {
      sessionStorage.removeItem(storeKey);
    } catch {
      /* storage blocked */
    }
  }
  if (job.status === "succeeded") return { kind: "done", result: job.result as T, jobId, cached: false };
  if (job.status === "cancelled") throw new BackgroundJobError("Cancelled.", "cancelled", "cancelled");
  throw new BackgroundJobError(jobErrorMessage(job.error_code), job.error_code ?? "internal_error", job.status);
}

/** Ask the server to stop a job (queued: immediately; running: at the next stage). */
export async function cancelBackgroundJob(jobId: string): Promise<void> {
  const token = await accessToken();
  if (!token) return;
  await fetch(`/api/jobs/${jobId}/cancel`, { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
}
