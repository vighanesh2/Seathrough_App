/**
 * Lesson cache settings (server only). Both flags default OFF so deploying
 * the code changes nothing until CACHE_ENABLED=true is set deliberately.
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

export type LessonCacheConfig = {
  enabled: boolean;
  redisUrl: string | undefined;
  /** Environment-specific prefix, e.g. seethrough:prod:lesson:v1 */
  namespace: string;
  ttlSeconds: number;
  /** Random extra TTL (0..jitter) so a burst of writes doesn't expire together. */
  ttlJitterSeconds: number;
  maxPayloadBytes: number;
  connectTimeoutMs: number;
  commandTimeoutMs: number;
  /** After a Redis failure, skip the cache entirely for this long. */
  outageBackoffMs: number;
  leaseTtlMs: number;
  waitTimeoutMs: number;
};

export function getLessonCacheConfig(): LessonCacheConfig {
  const defaultNs = `seethrough:${process.env.NODE_ENV === "production" ? "prod" : "dev"}:lesson:v1`;
  return {
    enabled: bool("CACHE_ENABLED", false),
    redisUrl: str("REDIS_URL"),
    namespace: str("CACHE_NAMESPACE") ?? defaultNs,
    ttlSeconds: num("CACHE_TTL_SECONDS", 86_400, 60, 30 * 86_400),
    ttlJitterSeconds: num("CACHE_TTL_JITTER_SECONDS", 600, 0, 86_400),
    maxPayloadBytes: num("CACHE_MAX_PAYLOAD_BYTES", 524_288, 1_024, 8 * 1_048_576),
    connectTimeoutMs: num("CACHE_CONNECT_TIMEOUT_SECONDS", 0.3, 0.05, 10) * 1000,
    commandTimeoutMs: num("CACHE_COMMAND_TIMEOUT_SECONDS", 0.3, 0.05, 10) * 1000,
    outageBackoffMs: num("CACHE_OUTAGE_BACKOFF_SECONDS", 30, 1, 600) * 1000,
    // Plan/whiteboard routes cap at maxDuration=60s; the lease outlives that.
    leaseTtlMs: num("CACHE_LEASE_TTL_SECONDS", 75, 5, 600) * 1000,
    waitTimeoutMs: num("CACHE_WAIT_TIMEOUT_SECONDS", 20, 0, 120) * 1000,
  };
}
