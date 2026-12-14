/**
 * Background job settings (server + worker). Both feature flags default OFF:
 * with them off the job API returns 404 and every caller keeps the existing
 * synchronous endpoints.
 */

function str(name: string): string | undefined {
  const v = process.env[name]?.trim();
  return v || undefined;
}

function bool(name: string, fallback: boolean): boolean {
  const v = str(name)?.toLowerCase();
  if (v === undefined) return fallback;
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

function num(name: string, fallback: number, min: number, max: number): number {
  const raw = str(name);
  const n = raw === undefined ? NaN : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export type JobsConfig = {
  repositoryJobsEnabled: boolean;
  lessonJobsEnabled: boolean;
  /** Broker Redis — keep it separate from the evictable lesson cache (REDIS_URL). */
  brokerUrl: string | undefined;
  brokerNamespace: string;
  /** Direct Postgres for workers (optional; falls back to Supabase RPC). */
  databaseUrl: string | undefined;
  maxOutstandingPerUser: number;
  maxSubmitsPerMinute: number;
  maxAttempts: number;
  /** Refuse new jobs (503) unless a dispatcher heartbeat is this fresh. 0 = don't check. */
  dispatcherFreshSeconds: number;
  leaseSeconds: number;
  outboxClaimSeconds: number;
  reconcileStaleSeconds: number;
  retryBaseSeconds: number;
  retryMaxSeconds: number;
};

export function getJobsConfig(): JobsConfig {
  return {
    repositoryJobsEnabled: bool("ASYNC_REPOSITORY_JOBS_ENABLED", false),
    lessonJobsEnabled: bool("ASYNC_LESSON_JOBS_ENABLED", false),
    brokerUrl: str("JOBS_BROKER_URL"),
    brokerNamespace:
      str("JOBS_BROKER_NAMESPACE") ??
      `seethrough:${process.env.NODE_ENV === "production" ? "prod" : "dev"}:jobs:v1`,
    databaseUrl: str("JOBS_DATABASE_URL"),
    maxOutstandingPerUser: num("JOBS_MAX_OUTSTANDING_PER_USER", 3, 1, 100),
    maxSubmitsPerMinute: num("JOBS_MAX_SUBMITS_PER_MINUTE", 10, 1, 1000),
    maxAttempts: num("JOBS_MAX_ATTEMPTS", 4, 1, 10),
    dispatcherFreshSeconds: num("JOBS_DISPATCHER_FRESH_SECONDS", 60, 0, 3600),
    leaseSeconds: num("JOBS_LEASE_SECONDS", 60, 5, 3600),
    outboxClaimSeconds: num("JOBS_OUTBOX_CLAIM_SECONDS", 30, 2, 600),
    // Long enough that normal queue backlog isn't mistaken for a lost message.
    reconcileStaleSeconds: num("JOBS_RECONCILE_STALE_SECONDS", 300, 1, 3600),
    retryBaseSeconds: num("JOBS_RETRY_BASE_SECONDS", 5, 0, 600),
    retryMaxSeconds: num("JOBS_RETRY_MAX_SECONDS", 120, 0, 3600),
  };
}
