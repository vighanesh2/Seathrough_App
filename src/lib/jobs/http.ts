import type { AuthUser } from "@/lib/auth/requestUser";
import type { JobsConfig } from "@/lib/jobs/config";
import { JobsStoreMissing, type JobsDb } from "@/lib/jobs/db";
import { requestHash, validIdempotencyKey } from "@/lib/jobs/hash";
import { lessonInputFromBody, repositoryInputFromBody, type LessonJobInput } from "@/lib/jobs/inputs";
import { cancelJob, getJob, listJobs, submitJob } from "@/lib/jobs/store";
import type { JobKind } from "@/lib/jobs/types";

/**
 * Job API logic, independent of Next so it can be tested against a real
 * database with a fake auth function. Routes are thin wrappers.
 */
export type JobsHttpDeps = {
  getUser(request: Request): Promise<AuthUser | null>;
  db: JobsDb;
  cfg: JobsConfig;
  /** Lessons only: full cache hit → answer immediately, no worker. */
  peekLesson?(input: LessonJobInput): Promise<unknown | null>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noStore = { "Cache-Control": "no-store" };

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { ...noStore, ...headers } });
}

function enabled(cfg: JobsConfig, kind: JobKind) {
  return kind === "lesson" ? cfg.lessonJobsEnabled : cfg.repositoryJobsEnabled;
}

async function guard<T>(fn: () => Promise<T>): Promise<T | Response> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof JobsStoreMissing) {
      return json({ error: "Background jobs are not set up yet.", code: "store_missing" }, 503);
    }
    console.error("[jobs/api]", error instanceof Error ? error.message.slice(0, 200) : error);
    return json({ error: "Something went wrong. Try again.", code: "internal_error" }, 500);
  }
}

export async function handleSubmit(kind: JobKind, request: Request, deps: JobsHttpDeps): Promise<Response> {
  // Flag off → 404 so the client falls back to the synchronous endpoint.
  if (!enabled(deps.cfg, kind)) return json({ error: "Not found", code: "disabled" }, 404);
  const user = await deps.getUser(request);
  if (!user) return json({ error: "Sign in required", code: "unauthenticated" }, 401);

  const key = validIdempotencyKey(request.headers.get("idempotency-key"));
  if (!key) return json({ error: "Idempotency-Key header required (8–128 chars).", code: "idempotency_key_required" }, 400);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body", code: "invalid_input" }, 400);
  }

  let inputRef: Record<string, unknown>;
  if (kind === "repository") {
    const input = repositoryInputFromBody(body);
    if (!input) return json({ error: "Paste a public GitHub URL or owner/repo.", code: "invalid_input" }, 400);
    inputRef = input;
  } else {
    const parsed = lessonInputFromBody(body);
    if ("error" in parsed) return json({ error: "This lesson can't run in the background.", code: parsed.error }, 400);
    inputRef = parsed.input;
    // Authorised already; a full cache hit needs no worker at all.
    if (deps.peekLesson) {
      const hit = await deps.peekLesson(parsed.input).catch(() => null);
      if (hit) return json({ job_id: null, status: "succeeded", cached: true, result: hit }, 200);
    }
  }

  return guard(async () => {
    const r = await submitJob(deps.db, {
      userId: user.id,
      kind,
      inputRef,
      idempotencyKey: key,
      requestHash: requestHash(kind, inputRef),
      maxOutstanding: deps.cfg.maxOutstandingPerUser,
      maxPerMinute: deps.cfg.maxSubmitsPerMinute,
      maxAttempts: deps.cfg.maxAttempts,
      dispatcherFreshSeconds: deps.cfg.dispatcherFreshSeconds,
    });
    switch (r.outcome) {
      case "created":
      case "existing":
        return json(
          { job_id: r.jobId, status: r.status, status_url: `/api/jobs/${r.jobId}` },
          r.outcome === "created" ? 202 : 200,
          { Location: `/api/jobs/${r.jobId}` },
        );
      case "conflict":
        return json({ error: "That Idempotency-Key was used for a different request.", code: "idempotency_conflict" }, 409);
      case "too_many_outstanding":
        return json({ error: "You already have jobs running. Wait for one to finish.", code: "too_many_outstanding" }, 429, { "Retry-After": "10" });
      case "rate_limited":
        return json({ error: "Too many requests. Try again in a minute.", code: "rate_limited" }, 429, { "Retry-After": "30" });
      case "no_dispatcher":
        return json({ error: "Background workers are unavailable right now.", code: "workers_unavailable" }, 503, { "Retry-After": "30" });
    }
  });
}

export async function handleGet(jobId: string, request: Request, deps: JobsHttpDeps): Promise<Response> {
  const user = await deps.getUser(request);
  if (!user) return json({ error: "Sign in required", code: "unauthenticated" }, 401);
  if (!UUID.test(jobId)) return json({ error: "Job not found", code: "not_found" }, 404);
  return guard(async () => {
    const job = await getJob(deps.db, jobId, user.id);
    // Same 404 for "doesn't exist" and "not yours".
    if (!job) return json({ error: "Job not found", code: "not_found" }, 404);
    return json(job);
  });
}

export async function handleCancel(jobId: string, request: Request, deps: JobsHttpDeps): Promise<Response> {
  const user = await deps.getUser(request);
  if (!user) return json({ error: "Sign in required", code: "unauthenticated" }, 401);
  if (!UUID.test(jobId)) return json({ error: "Job not found", code: "not_found" }, 404);
  return guard(async () => {
    const status = await cancelJob(deps.db, jobId, user.id);
    if (!status) return json({ error: "Job not found", code: "not_found" }, 404);
    return json({ job_id: jobId, status, cancel_requested: true }, 202);
  });
}

export async function handleList(request: Request, deps: JobsHttpDeps): Promise<Response> {
  const user = await deps.getUser(request);
  if (!user) return json({ error: "Sign in required", code: "unauthenticated" }, 401);
  const url = new URL(request.url);
  const kindRaw = url.searchParams.get("kind");
  const kind = kindRaw === "lesson" || kindRaw === "repository" ? kindRaw : null;
  return guard(async () =>
    json({
      jobs: await listJobs(deps.db, {
        userId: user.id,
        kind,
        activeOnly: url.searchParams.get("active") === "1",
        limit: Number(url.searchParams.get("limit") ?? 20) || 20,
      }),
    }),
  );
}
