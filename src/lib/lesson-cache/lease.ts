import { randomUUID } from "node:crypto";
import type { LessonCacheConfig } from "@/lib/lesson-cache/config";
import { markRedisDown, withTimeout, type CacheRedis } from "@/lib/lesson-cache/redis";

/** Delete the lease only if we still own it. */
const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0`;

/**
 * Write the entry only while holding the lease, then drop the lease — so an
 * owner whose lease expired can never overwrite a newer owner's result.
 */
const PUBLISH_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then
  return 0
end
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
redis.call('DEL', KEYS[1])
return 1`;

export type LeaseAttempt = { status: "owner"; token: string } | { status: "busy" } | { status: "error" };

export async function acquireLease(
  redis: CacheRedis,
  cfg: LessonCacheConfig,
  leaseKey: string,
): Promise<LeaseAttempt> {
  const token = randomUUID();
  try {
    const ok = await withTimeout(
      redis.set(leaseKey, token, { condition: "NX", expiration: { type: "PX", value: Math.round(cfg.leaseTtlMs) } }),
      cfg.commandTimeoutMs,
      "lease_acquire",
    );
    return ok === "OK" ? { status: "owner", token } : { status: "busy" };
  } catch (error) {
    markRedisDown(cfg, "lease_acquire", error);
    return { status: "error" };
  }
}

export async function releaseLease(
  redis: CacheRedis,
  cfg: LessonCacheConfig,
  leaseKey: string,
  token: string,
): Promise<void> {
  try {
    await withTimeout(
      redis.eval(RELEASE_SCRIPT, { keys: [leaseKey], arguments: [token] }),
      cfg.commandTimeoutMs,
      "lease_release",
    );
  } catch (error) {
    // Lease expires on its own; just record it.
    markRedisDown(cfg, "lease_release", error);
  }
}

/** 1 = stored, 0 = lease lost (someone else owns it now), null = Redis error. */
export async function publishWithLease(
  redis: CacheRedis,
  cfg: LessonCacheConfig,
  keys: { lease: string; entry: string },
  token: string,
  raw: string,
  ttlSeconds: number,
): Promise<1 | 0 | null> {
  try {
    const r = await withTimeout(
      redis.eval(PUBLISH_SCRIPT, {
        keys: [keys.lease, keys.entry],
        arguments: [token, raw, String(ttlSeconds)],
      }),
      cfg.commandTimeoutMs,
      "publish",
    );
    return Number(r) === 1 ? 1 : 0;
  } catch (error) {
    markRedisDown(cfg, "publish", error);
    return null;
  }
}

/** Unleased write for fallback paths: never overwrites an existing entry. */
export async function publishIfAbsent(
  redis: CacheRedis,
  cfg: LessonCacheConfig,
  entryKey: string,
  raw: string,
  ttlSeconds: number,
): Promise<"stored" | "exists" | "error"> {
  try {
    const r = await withTimeout(
      redis.set(entryKey, raw, { condition: "NX", expiration: { type: "EX", value: ttlSeconds } }),
      cfg.commandTimeoutMs,
      "publish",
    );
    return r === "OK" ? "stored" : "exists";
  } catch (error) {
    markRedisDown(cfg, "publish", error);
    return "error";
  }
}
