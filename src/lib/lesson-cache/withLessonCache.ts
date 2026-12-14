import { getLessonCacheConfig, type LessonCacheConfig } from "@/lib/lesson-cache/config";
import { cacheKeys, fingerprint } from "@/lib/lesson-cache/keys";
import { acquireLease, publishIfAbsent, publishWithLease, releaseLease } from "@/lib/lesson-cache/lease";
import {
  recordGeneration,
  recordOutcome,
  recordPublish,
  type CacheKind,
  type CacheResult,
} from "@/lib/lesson-cache/metrics";
import { getRedis, type CacheRedis } from "@/lib/lesson-cache/redis";
import { recordSharedOutcome } from "@/lib/lesson-cache/sharedMetrics";
import { buildEnvelope, readEntry } from "@/lib/lesson-cache/store";

/** What a route decided about caching this request. */
export type CachePolicy =
  | { eligible: true; context: Record<string, unknown> }
  | { eligible: false; reason: string };

export type CacheOutcome = {
  result: CacheResult;
  reason?: string;
  /** `<kind>/<fingerprint>` — lets an admin invalidate this exact entry. */
  ref?: string;
};

export type WithLessonCacheInput<T> = {
  kind: CacheKind;
  policy: CachePolicy;
  /** Turn a cached payload back into a typed result, or null if unusable. */
  validate: (payload: unknown) => T | null;
  /** Only complete, non-degraded results may be shared. */
  cacheable: (result: T) => boolean;
  /** The existing generation pipeline — unchanged. */
  generate: () => Promise<T>;
  /** Test seam. */
  config?: LessonCacheConfig;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Cache-aside with per-key single-flight around an existing lesson generator.
 *
 * Exact hit → replay. Miss → one request (the lease owner) generates and
 * publishes; concurrent identical requests wait (bounded) for that result.
 * Any Redis problem → plain generation. Generation errors propagate untouched,
 * and nothing partial or degraded is ever stored.
 */
export async function withLessonCache<T>(input: WithLessonCacheInput<T>): Promise<{ value: T; cache: CacheOutcome }> {
  const started = performance.now();
  const cfg = input.config ?? getLessonCacheConfig();
  const done = async (value: T, result: CacheResult, extra?: { reason?: string; ref?: string }) => {
    const ms = performance.now() - started;
    recordOutcome({ kind: input.kind, result, ms, reason: extra?.reason });
    await recordSharedOutcome(cfg, input.kind, result, ms);
    return { value, cache: { result, ...extra } };
  };
  const generate = async () => {
    recordGeneration(input.kind);
    return input.generate();
  };

  if (!cfg.enabled || !cfg.redisUrl) {
    return done(await generate(), "bypass", { reason: cfg.enabled ? "no_redis_url" : "disabled" });
  }
  if (!input.policy.eligible) {
    return done(await generate(), "bypass", { reason: input.policy.reason });
  }

  let fp: string;
  try {
    fp = fingerprint({ kind: input.kind, ...input.policy.context });
  } catch {
    return done(await generate(), "bypass", { reason: "unrepresentable_context" });
  }
  const keys = cacheKeys(cfg.namespace, input.kind, fp);
  const ref = `${input.kind}/${fp}`;

  const redis = await getRedis(cfg);
  if (!redis) return done(await generate(), "error_fallback", { reason: "redis_unavailable", ref });

  const lookup = () => readEntry(redis, cfg, keys.entry, { kind: input.kind, fingerprint: fp }, input.validate);

  const first = await lookup();
  if (first.status === "hit") return done(first.value, "exact_hit", { ref });
  if (first.status === "error") return done(await generate(), "error_fallback", { reason: "lookup_failed", ref });

  // Single-flight: become the owner, or wait for the owner's result.
  const deadline = Date.now() + cfg.waitTimeoutMs;
  let delay = 120;
  let waited = false;
  for (;;) {
    const lease = await acquireLease(redis, cfg, keys.lease);
    if (lease.status === "error") {
      return done(await generateAndStoreUnleased(), "error_fallback", { reason: "lease_failed", ref });
    }
    if (lease.status === "owner") {
      const value = await ownerPath(redis, lease.token);
      return value.fromCache
        ? done(value.value, waited ? "coalesced_hit" : "exact_hit", { ref })
        : done(value.value, "miss", { ref });
    }
    // Follower: someone else is generating this exact lesson.
    if (Date.now() >= deadline) break;
    waited = true;
    await sleep(Math.min(delay, Math.max(0, deadline - Date.now())) * (0.8 + Math.random() * 0.4));
    delay = Math.min(1_000, delay * 1.6);
    const again = await lookup();
    if (again.status === "hit") return done(again.value, "coalesced_hit", { ref });
    if (again.status === "error") return done(await generate(), "error_fallback", { reason: "lookup_failed", ref });
  }

  // Owner is slow or gone: generate ourselves, but never clobber the owner's write.
  return done(await generateAndStoreUnleased(), "wait_timeout_fallback", { ref });

  async function ownerPath(client: CacheRedis, token: string): Promise<{ value: T; fromCache: boolean }> {
    let published = false;
    try {
      // Another process may have published between our miss and our lease.
      const recheck = await lookup();
      if (recheck.status === "hit") return { value: recheck.value, fromCache: true };

      const value = await generate();
      if (!safeCacheable(value)) {
        recordPublish(input.kind, "skipped_degraded");
        return { value, fromCache: false };
      }
      const env = buildEnvelope(cfg, input.kind, fp, value);
      if (!env) {
        recordPublish(input.kind, "oversize");
        return { value, fromCache: false };
      }
      const r = await publishWithLease(client, cfg, keys, token, env.raw, env.ttlSeconds);
      published = r === 1;
      recordPublish(input.kind, r === 1 ? "stored" : r === 0 ? "lost_lease" : "error");
      return { value, fromCache: false };
    } finally {
      // Covers generation errors/cancellation too. Token-checked: never frees another owner's lease.
      if (!published) await releaseLease(client, cfg, keys.lease, token);
    }
  }

  async function generateAndStoreUnleased(): Promise<T> {
    const value = await generate();
    if (!safeCacheable(value)) {
      recordPublish(input.kind, "skipped_degraded");
      return value;
    }
    const env = buildEnvelope(cfg, input.kind, fp, value);
    if (!env) {
      recordPublish(input.kind, "oversize");
      return value;
    }
    const client = await getRedis(cfg);
    if (client) recordPublish(input.kind, await publishIfAbsent(client, cfg, keys.entry, env.raw, env.ttlSeconds));
    return value;
  }

  function safeCacheable(value: T): boolean {
    try {
      return input.cacheable(value);
    } catch {
      return false;
    }
  }
}

/** Debug/benchmark headers. Values carry no question text. */
export function cacheHeaders(cache: CacheOutcome): Record<string, string> {
  return {
    "X-Lesson-Cache": cache.result,
    ...(cache.ref ? { "X-Lesson-Cache-Ref": cache.ref } : {}),
  };
}

/**
 * Lookup only — never generates, never takes a lease. Null on miss, bypass,
 * cache disabled or any Redis problem.
 */
export async function peekLessonCache<T>(input: {
  kind: CacheKind;
  policy: CachePolicy;
  validate: (payload: unknown) => T | null;
  config?: LessonCacheConfig;
}): Promise<T | null> {
  const cfg = input.config ?? getLessonCacheConfig();
  if (!cfg.enabled || !cfg.redisUrl || !input.policy.eligible) return null;
  let fp: string;
  try {
    fp = fingerprint({ kind: input.kind, ...input.policy.context });
  } catch {
    return null;
  }
  const redis = await getRedis(cfg);
  if (!redis) return null;
  const keys = cacheKeys(cfg.namespace, input.kind, fp);
  const r = await readEntry(redis, cfg, keys.entry, { kind: input.kind, fingerprint: fp }, input.validate);
  return r.status === "hit" ? r.value : null;
}
