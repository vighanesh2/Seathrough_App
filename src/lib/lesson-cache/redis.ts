import { createClient } from "redis";
import type { LessonCacheConfig } from "@/lib/lesson-cache/config";
import { recordError } from "@/lib/lesson-cache/metrics";

export type CacheRedis = ReturnType<typeof createClient>;

type State = {
  client: CacheRedis | null;
  url: string | null;
  connecting: Promise<void> | null;
  /** Epoch ms — skip Redis until then after a failure (no retry storms). */
  downUntil: number;
  lastErrorLog: number;
};

const g = globalThis as unknown as { __seethroughLessonCacheRedis?: State };

function state(): State {
  g.__seethroughLessonCacheRedis ??= {
    client: null,
    url: null,
    connecting: null,
    downUntil: 0,
    lastErrorLog: 0,
  };
  return g.__seethroughLessonCacheRedis;
}

export class CacheTimeoutError extends Error {
  constructor(op: string) {
    super(`lesson cache ${op} timed out`);
    this.name = "CacheTimeoutError";
  }
}

/** Race a Redis promise against a deadline. The command itself is not cancelled. */
export async function withTimeout<T>(p: Promise<T>, ms: number, op: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new CacheTimeoutError(op)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Mark Redis unavailable for a while so every request doesn't pay the timeout. */
export function markRedisDown(cfg: LessonCacheConfig, op: string, error?: unknown) {
  const s = state();
  s.downUntil = Date.now() + cfg.outageBackoffMs;
  recordError(op);
  if (Date.now() - s.lastErrorLog > 10_000) {
    s.lastErrorLog = Date.now();
    // Error name/message only — never keys, questions or lesson content.
    const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? "");
    console.warn("[lesson-cache] redis unavailable, bypassing cache", { op, error: msg.slice(0, 200) });
  }
}

/**
 * Shared, lazily-connected client (one per process; survives Next dev HMR).
 * Returns null — never throws — when caching should be skipped.
 */
export async function getRedis(cfg: LessonCacheConfig): Promise<CacheRedis | null> {
  if (!cfg.redisUrl) return null;
  const s = state();
  if (Date.now() < s.downUntil) return null;

  if (s.client && s.url !== cfg.redisUrl) {
    s.client.destroy();
    s.client = null;
    s.connecting = null;
  }

  if (!s.client) {
    const client = createClient({
      url: cfg.redisUrl,
      // Fail fast while disconnected instead of queueing commands.
      disableOfflineQueue: true,
      socket: {
        connectTimeout: Math.max(50, Math.round(cfg.connectTimeoutMs)),
        // Keep trying in the background with capped backoff; requests never wait on it.
        reconnectStrategy: (retries: number) => Math.min(250 * 2 ** retries, 10_000),
      },
    });
    client.on("error", (error: unknown) => {
      // Required: an unhandled "error" event would crash the process.
      markRedisDown(cfg, "connection", error);
    });
    s.client = client;
    s.url = cfg.redisUrl;
    s.connecting = client.connect().then(
      () => undefined,
      (error: unknown) => markRedisDown(cfg, "connect", error),
    );
  }

  const client = s.client;
  if (client.isReady) return client;
  if (s.connecting) {
    try {
      await withTimeout(s.connecting, cfg.connectTimeoutMs, "connect");
    } catch (error) {
      markRedisDown(cfg, "connect", error);
      return null;
    }
  }
  return client.isReady ? client : null;
}

/** Close the shared client (tests / graceful shutdown). */
export async function closeRedis(): Promise<void> {
  const s = state();
  const client = s.client;
  s.client = null;
  s.connecting = null;
  s.url = null;
  s.downUntil = 0;
  if (!client) return;
  try {
    if (client.isOpen) await client.close();
  } catch {
    client.destroy();
  }
}

/** Test hook: forget a previous outage window. */
export function resetRedisOutage(): void {
  state().downUntil = 0;
}
