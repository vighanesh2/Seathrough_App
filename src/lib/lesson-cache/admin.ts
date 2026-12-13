import { getLessonCacheConfig } from "@/lib/lesson-cache/config";
import { cacheKeys } from "@/lib/lesson-cache/keys";
import { getRedis, withTimeout } from "@/lib/lesson-cache/redis";

const KINDS = new Set(["voice-plan", "voice-whiteboard"]);

export async function lessonCacheStatus() {
  const cfg = getLessonCacheConfig();
  const status = {
    enabled: cfg.enabled,
    namespace: cfg.namespace,
    redisConfigured: Boolean(cfg.redisUrl),
    redisReachable: false,
    pingMs: null as number | null,
  };
  if (!cfg.enabled || !cfg.redisUrl) return status;
  const redis = await getRedis(cfg);
  if (!redis) return status;
  const t = performance.now();
  try {
    await withTimeout(redis.ping(), cfg.commandTimeoutMs, "ping");
    status.redisReachable = true;
    status.pingMs = Math.round((performance.now() - t) * 10) / 10;
  } catch {
    /* unreachable */
  }
  return status;
}

/** Remove one entry by the `X-Lesson-Cache-Ref` value (`<kind>/<sha256>`). */
export async function invalidateLessonCacheRef(ref: string): Promise<{ deleted: number } | { error: string }> {
  const m = /^([a-z-]+)\/([0-9a-f]{64})$/.exec(ref.trim());
  if (!m || !KINDS.has(m[1]!)) return { error: "ref must look like voice-plan/<64 hex chars>" };
  const cfg = getLessonCacheConfig();
  const redis = await getRedis(cfg);
  if (!redis) return { error: "Redis unavailable" };
  const keys = cacheKeys(cfg.namespace, m[1]!, m[2]!);
  return { deleted: await redis.del(keys.entry) };
}

/** Purge every entry in THIS namespace only (never FLUSHALL a shared Redis). */
export async function purgeLessonCacheNamespace(): Promise<{ deleted: number } | { error: string }> {
  const cfg = getLessonCacheConfig();
  const redis = await getRedis(cfg);
  if (!redis) return { error: "Redis unavailable" };
  let deleted = 0;
  for await (const batch of redis.scanIterator({ MATCH: `${cfg.namespace}:*`, COUNT: 500 })) {
    const keys = (Array.isArray(batch) ? batch : [batch]).filter((k: string) => !k.includes(":lease:"));
    if (keys.length) deleted += await redis.unlink(keys);
  }
  return { deleted };
}
