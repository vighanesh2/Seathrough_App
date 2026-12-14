import type { LessonCacheConfig } from "@/lib/lesson-cache/config";
import type { CacheKind, CacheResult } from "@/lib/lesson-cache/metrics";
import { getRedis, withTimeout } from "@/lib/lesson-cache/redis";

/**
 * Cache counters shared by every server instance (serverless functions don't
 * share memory). One Redis hash per UTC day, kept 2 days. Low-cardinality
 * fields only: kind, result, path — never keys, users or topics.
 */
const dayKey = (cfg: LessonCacheConfig, d = new Date()) =>
  `${cfg.namespace}:metrics:${d.toISOString().slice(0, 10)}`;

const isHit = (r: string) => r === "exact_hit" || r === "coalesced_hit";

/** Best effort: bounded by the cache command timeout, never throws. */
export async function recordSharedOutcome(cfg: LessonCacheConfig, kind: CacheKind, result: CacheResult, ms: number) {
  if (!cfg.enabled || !cfg.redisUrl) return;
  try {
    const redis = await getRedis(cfg);
    if (!redis) return;
    const key = dayKey(cfg);
    const path = isHit(result) ? "cached" : "generated";
    await withTimeout(
      redis
        .multi()
        .hIncrBy(key, `req:${kind}:${result}`, 1)
        .hIncrBy(key, `dur:${kind}:${path}:n`, 1)
        .hIncrBy(key, `dur:${kind}:${path}:ms`, Math.max(0, Math.round(ms)))
        .expire(key, 2 * 86_400)
        .exec(),
      cfg.commandTimeoutMs,
      "metrics",
    );
  } catch {
    // Metrics must never affect a lesson.
  }
}

export type SharedCacheMetrics = {
  scope: "today_utc";
  requests: Record<string, number>;
  eligible: Record<string, { requests: number; hits: number; hitRate: number }>;
  avgDurationMs: Record<string, number>;
  errors: Record<string, number>;
};

/** Today's totals across all instances; null when Redis is unreachable. */
export async function readSharedMetrics(cfg: LessonCacheConfig): Promise<SharedCacheMetrics | null> {
  const redis = await getRedis(cfg);
  if (!redis) return null;
  const raw = await withTimeout(redis.hGetAll(dayKey(cfg)), 1_000, "metrics_read");
  const requests: Record<string, number> = {};
  const dur: Record<string, { n: number; ms: number }> = {};
  for (const [field, v] of Object.entries(raw as Record<string, string>)) {
    const n = Number(v) || 0;
    const parts = field.split(":");
    if (parts[0] === "req") requests[`${parts[1]}:${parts[2]}`] = n;
    else if (parts[0] === "dur") {
      const d = (dur[`${parts[1]}:${parts[2]}`] ??= { n: 0, ms: 0 });
      if (parts[3] === "n") d.n = n;
      else d.ms = n;
    }
  }
  const eligible: SharedCacheMetrics["eligible"] = {};
  for (const [label, count] of Object.entries(requests)) {
    const [kind, result] = label.split(":") as [string, string];
    if (result === "bypass") continue;
    const e = (eligible[kind] ??= { requests: 0, hits: 0, hitRate: 0 });
    e.requests += count;
    if (isHit(result)) e.hits += count;
  }
  for (const e of Object.values(eligible)) e.hitRate = e.requests ? Number((e.hits / e.requests).toFixed(4)) : 0;
  return {
    scope: "today_utc",
    requests,
    eligible,
    avgDurationMs: Object.fromEntries(Object.entries(dur).map(([k, d]) => [k, d.n ? Math.round(d.ms / d.n) : 0])),
    errors: {},
  };
}
