import type { JobsDb } from "@/lib/jobs/db";
import type { JobKind, JobStatus, JobView } from "@/lib/jobs/types";

/** Typed wrappers over the job_* SQL functions. No state logic lives here. */

function scalar<T>(rows: unknown[]): T | null {
  const r = rows[0];
  if (r === undefined) return null;
  // pg returns {fn_name: value}; PostgREST returns the bare value.
  if (r !== null && typeof r === "object" && !Array.isArray(r)) {
    const values = Object.values(r as Record<string, unknown>);
    return (values.length === 1 ? values[0] : r) as T;
  }
  return r as T;
}

const iso = (v: unknown): string | null =>
  v == null ? null : v instanceof Date ? v.toISOString() : String(v);

export type SubmitOutcome =
  | "created"
  | "existing"
  | "conflict"
  | "too_many_outstanding"
  | "rate_limited"
  | "no_dispatcher";

export async function submitJob(
  db: JobsDb,
  input: {
    userId: string;
    kind: JobKind;
    inputRef: Record<string, unknown>;
    idempotencyKey: string;
    requestHash: string;
    maxOutstanding: number;
    maxPerMinute: number;
    maxAttempts: number;
    dispatcherFreshSeconds: number;
  },
): Promise<{ outcome: SubmitOutcome; jobId: string | null; status: JobStatus | null }> {
  const rows = await db.rpc<{ outcome: SubmitOutcome; job_id: string | null; status: JobStatus | null }>("job_submit", {
    p_user_id: input.userId,
    p_kind: input.kind,
    p_input: input.inputRef,
    p_idempotency_key: input.idempotencyKey,
    p_request_hash: input.requestHash,
    p_max_outstanding: input.maxOutstanding,
    p_max_per_minute: input.maxPerMinute,
    p_max_attempts: input.maxAttempts,
    p_dispatcher_fresh_seconds: input.dispatcherFreshSeconds,
  });
  const r = rows[0];
  if (!r) throw new Error("job_submit returned nothing");
  return { outcome: r.outcome, jobId: r.job_id, status: r.status };
}

export async function getJob(db: JobsDb, jobId: string, userId: string): Promise<JobView | null> {
  const rows = await db.rpc<Record<string, unknown>>("job_get", { p_job_id: jobId, p_user_id: userId });
  const r = rows[0];
  if (!r) return null;
  return {
    job_id: String(r.id),
    kind: r.kind as JobKind,
    status: r.status as JobStatus,
    stage: (r.stage as string | null) ?? null,
    progress: Number(r.progress ?? 0),
    attempt: Number(r.attempt_count ?? 0),
    max_attempts: Number(r.max_attempts ?? 0),
    error_code: (r.error_code as string | null) ?? null,
    next_retry_at: iso(r.next_retry_at),
    cancel_requested: r.cancel_requested_at != null,
    created_at: iso(r.created_at) ?? "",
    started_at: iso(r.started_at),
    completed_at: iso(r.completed_at),
    updated_at: iso(r.updated_at) ?? "",
    result: r.result ?? null,
  };
}

export async function listJobs(
  db: JobsDb,
  input: { userId: string; kind: JobKind | null; activeOnly: boolean; limit: number },
) {
  const rows = await db.rpc<Record<string, unknown>>("job_list", {
    p_user_id: input.userId,
    p_kind: input.kind,
    p_active_only: input.activeOnly,
    p_limit: input.limit,
  });
  return rows.map((r) => ({
    job_id: String(r.id),
    kind: r.kind as JobKind,
    status: r.status as JobStatus,
    stage: (r.stage as string | null) ?? null,
    progress: Number(r.progress ?? 0),
    error_code: (r.error_code as string | null) ?? null,
    created_at: iso(r.created_at) ?? "",
    completed_at: iso(r.completed_at),
  }));
}

export async function cancelJob(db: JobsDb, jobId: string, userId: string): Promise<JobStatus | null> {
  return scalar<JobStatus | null>(await db.rpc("job_cancel", { p_job_id: jobId, p_user_id: userId }));
}

// ---- dispatcher -----------------------------------------------------------

export async function claimOutbox(db: JobsDb, limit: number, claimSeconds: number) {
  const rows = await db.rpc<{ outbox_id: string; job_id: string; kind: JobKind }>("job_outbox_claim", {
    p_limit: limit,
    p_claim_seconds: claimSeconds,
  });
  return rows.map((r) => ({ outboxId: String(r.outbox_id), jobId: String(r.job_id), kind: r.kind }));
}

export async function markPublished(db: JobsDb, outboxIds: string[]): Promise<number> {
  if (!outboxIds.length) return 0;
  return Number(scalar(await db.rpc("job_outbox_mark_published", { p_ids: outboxIds })) ?? 0);
}

export async function discardTerminalOutbox(db: JobsDb): Promise<number> {
  return Number(scalar(await db.rpc("job_outbox_discard_terminal", {})) ?? 0);
}

export async function reconcile(db: JobsDb, staleSeconds: number, limit: number) {
  const r = (await db.rpc<{ expired_leases: number; requeued: number; failed: number }>("job_reconcile", {
    p_stale_seconds: staleSeconds,
    p_limit: limit,
  }))[0];
  return {
    expiredLeases: Number(r?.expired_leases ?? 0),
    requeued: Number(r?.requeued ?? 0),
    failed: Number(r?.failed ?? 0),
  };
}

export async function runtimeHeartbeat(db: JobsDb, name: string, role: "dispatcher" | "worker" | "reconciler") {
  await db.rpc("job_runtime_heartbeat", { p_name: name, p_role: role });
}

export async function jobStats(db: JobsDb) {
  const rows = await db.rpc<{ kind: string; status: string; jobs: number | string; oldest_age_seconds: number | string }>(
    "job_stats",
    {},
  );
  return rows.map((r) => ({
    kind: r.kind,
    status: r.status,
    jobs: Number(r.jobs),
    oldestAgeSeconds: Number(r.oldest_age_seconds),
  }));
}

// ---- worker ---------------------------------------------------------------

export type Claim = { runToken: string; attempt: number; userId: string; input: Record<string, unknown> };

export async function claimJob(db: JobsDb, jobId: string, kind: JobKind, leaseSeconds: number): Promise<Claim | null> {
  const r = (await db.rpc<{ run_token: string; attempt: number; user_id: string; input_ref: Record<string, unknown> }>(
    "job_claim",
    { p_job_id: jobId, p_kind: kind, p_lease_seconds: leaseSeconds },
  ))[0];
  if (!r?.run_token) return null;
  return { runToken: String(r.run_token), attempt: Number(r.attempt), userId: String(r.user_id), input: r.input_ref };
}

export async function heartbeat(
  db: JobsDb,
  input: { jobId: string; runToken: string; stage: string | null; progress: number | null; leaseSeconds: number },
): Promise<{ ok: boolean; cancelRequested: boolean }> {
  const r = (await db.rpc<{ ok: boolean; cancel_requested: boolean }>("job_heartbeat", {
    p_job_id: input.jobId,
    p_run_token: input.runToken,
    p_stage: input.stage,
    p_progress: input.progress,
    p_lease_seconds: input.leaseSeconds,
  }))[0];
  return { ok: Boolean(r?.ok), cancelRequested: Boolean(r?.cancel_requested) };
}

export async function succeedJob(db: JobsDb, jobId: string, runToken: string, result: unknown): Promise<boolean> {
  return Boolean(scalar(await db.rpc("job_succeed", { p_job_id: jobId, p_run_token: runToken, p_result: result })));
}

export async function retryJob(
  db: JobsDb,
  jobId: string,
  runToken: string,
  delaySeconds: number,
  errorCode: string,
): Promise<"retrying" | "failed" | null> {
  return scalar(await db.rpc("job_retry", {
    p_job_id: jobId,
    p_run_token: runToken,
    p_delay_seconds: delaySeconds,
    p_error_code: errorCode,
  }));
}

export async function failJob(db: JobsDb, jobId: string, runToken: string, errorCode: string): Promise<boolean> {
  return Boolean(scalar(await db.rpc("job_fail", { p_job_id: jobId, p_run_token: runToken, p_error_code: errorCode })));
}

export async function markCancelled(db: JobsDb, jobId: string, runToken: string): Promise<boolean> {
  return Boolean(scalar(await db.rpc("job_mark_cancelled", { p_job_id: jobId, p_run_token: runToken })));
}

export type JobOverview = {
  now: string;
  active: Record<string, number>;
  oldest_queued_seconds: Record<string, number>;
  last_hour: Record<string, number>;
  timing_last_hour: Record<string, { n: number; wait_p50: number; exec_p50: number; exec_p95: number }>;
  errors_last_hour: Record<string, number>;
  outbox_pending: number;
  runtimes: Array<{ name: string; role: string; age_seconds: number }>;
};

/** Everything /stats shows about jobs, in one call. */
export async function jobOverview(db: JobsDb): Promise<JobOverview> {
  const v = scalar<JobOverview | string>(await db.rpc("job_overview", {}));
  if (!v) throw new Error("job_overview returned nothing");
  return (typeof v === "string" ? JSON.parse(v) : v) as JobOverview;
}
