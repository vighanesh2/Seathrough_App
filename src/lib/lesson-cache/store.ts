import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { LessonCacheConfig } from "@/lib/lesson-cache/config";
import type { CacheKind } from "@/lib/lesson-cache/metrics";
import { recordRejection } from "@/lib/lesson-cache/metrics";
import { markRedisDown, withTimeout, type CacheRedis } from "@/lib/lesson-cache/redis";

export const ENVELOPE_SCHEMA_VERSION = 1;

const EnvelopeSchema = z.object({
  schema_version: z.literal(ENVELOPE_SCHEMA_VERSION),
  entry_id: z.string(),
  kind: z.string(),
  context_fingerprint: z.string(),
  created_at: z.string(),
  expires_at: z.string(),
  payload: z.unknown(),
});

export type Envelope = z.infer<typeof EnvelopeSchema>;

export type ReadResult<T> =
  | { status: "hit"; value: T; entryId: string }
  | { status: "miss" }
  | { status: "invalid"; reason: string }
  | { status: "error" };

export async function readEntry<T>(
  redis: CacheRedis,
  cfg: LessonCacheConfig,
  key: string,
  expect: { kind: CacheKind; fingerprint: string },
  validate: (payload: unknown) => T | null,
): Promise<ReadResult<T>> {
  let raw: string | null;
  try {
    raw = (await withTimeout(redis.get(key), cfg.commandTimeoutMs, "get")) as string | null;
  } catch (error) {
    markRedisDown(cfg, "get", error);
    return { status: "error" };
  }
  if (raw == null) return { status: "miss" };

  const reject = (reason: string): ReadResult<T> => {
    recordRejection(reason);
    return { status: "invalid", reason };
  };

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return reject("corrupt_json");
  }
  const env = EnvelopeSchema.safeParse(json);
  if (!env.success) return reject("bad_envelope");
  if (env.data.kind !== expect.kind || env.data.context_fingerprint !== expect.fingerprint) {
    return reject("context_mismatch");
  }
  const expires = Date.parse(env.data.expires_at);
  if (!Number.isFinite(expires) || expires <= Date.now()) return reject("expired");
  let value: T | null = null;
  try {
    value = validate(env.data.payload);
  } catch {
    value = null;
  }
  if (value == null) return reject("invalid_payload");
  return { status: "hit", value, entryId: env.data.entry_id };
}

/** Serialize an envelope; null when it exceeds the size cap or can't be encoded. */
export function buildEnvelope(
  cfg: LessonCacheConfig,
  kind: CacheKind,
  fp: string,
  payload: unknown,
): { raw: string; ttlSeconds: number; entryId: string } | null {
  const ttlSeconds =
    cfg.ttlSeconds + (cfg.ttlJitterSeconds > 0 ? Math.floor(Math.random() * cfg.ttlJitterSeconds) : 0);
  const now = Date.now();
  const entryId = randomUUID();
  const env: Envelope = {
    schema_version: ENVELOPE_SCHEMA_VERSION,
    entry_id: entryId,
    kind,
    context_fingerprint: fp,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + ttlSeconds * 1000).toISOString(),
    payload,
  };
  let raw: string;
  try {
    raw = JSON.stringify(env);
  } catch {
    return null;
  }
  if (Buffer.byteLength(raw, "utf8") > cfg.maxPayloadBytes) return null;
  return { raw, ttlSeconds, entryId };
}
