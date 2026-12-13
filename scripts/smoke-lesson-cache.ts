/**
 * Lesson cache smoke — runs against a REAL Redis (default redis://127.0.0.1:6390/15).
 *   redis-server --port 6390 --save "" --appendonly no &
 *   npm run smoke:lesson-cache
 * Generation is mocked; no model calls.
 */
import { getLessonCacheConfig, type LessonCacheConfig } from "@/lib/lesson-cache/config";
import { cacheKeys, fingerprint } from "@/lib/lesson-cache/keys";
import { lessonCacheMetricsSnapshot, resetLessonCacheMetrics } from "@/lib/lesson-cache/metrics";
import { voicePlanCachePolicy, whiteboardCachePolicy } from "@/lib/lesson-cache/policy";
import { closeRedis, getRedis, resetRedisOutage } from "@/lib/lesson-cache/redis";
import { withLessonCache, type CachePolicy } from "@/lib/lesson-cache/withLessonCache";

const URL_ = process.env.SMOKE_REDIS_URL ?? "redis://127.0.0.1:6390/15";
let failures = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) console.log(`  ok  ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`, detail ?? "");
  }
}

const base: LessonCacheConfig = {
  ...getLessonCacheConfig(),
  enabled: true,
  redisUrl: URL_,
  namespace: `seethrough:smoke:${Date.now()}`,
  ttlSeconds: 60,
  ttlJitterSeconds: 0,
  maxPayloadBytes: 64 * 1024,
  connectTimeoutMs: 300,
  commandTimeoutMs: 300,
  outageBackoffMs: 2_000,
  leaseTtlMs: 5_000,
  waitTimeoutMs: 4_000,
};

type Lesson = { topic: string; body: string; degraded?: boolean };
const isLesson = (p: unknown): Lesson | null =>
  p && typeof p === "object" && typeof (p as Lesson).topic === "string" ? (p as Lesson) : null;

const gen = (prefix = "q") => {
  let calls = 0;
  const run = async (lesson: Partial<Lesson> = {}, ms = 30) => {
    calls += 1;
    await new Promise((r) => setTimeout(r, ms));
    return { topic: prefix, body: `generated #${calls}`, ...lesson } as Lesson;
  };
  return { run, calls: () => calls };
};

const pol = (question: string, extra: Partial<Parameters<typeof voicePlanCachePolicy>[0]> = {}): CachePolicy =>
  voicePlanCachePolicy({
    question,
    messages: [],
    diagrams: true,
    style: "default",
    generation: { provider: "groq", model: "m1", planVersion: "v1", research: true },
    ...extra,
  });

async function call(policy: CachePolicy, g: ReturnType<typeof gen>, opts: { cfg?: LessonCacheConfig; lesson?: Partial<Lesson>; ms?: number; fail?: boolean } = {}) {
  return withLessonCache<Lesson>({
    kind: "voice-plan",
    policy,
    validate: isLesson,
    cacheable: (l) => !l.degraded,
    generate: async () => {
      if (opts.fail) {
        await new Promise((r) => setTimeout(r, opts.ms ?? 20));
        throw new Error("provider exploded");
      }
      return g.run(opts.lesson, opts.ms);
    },
    config: opts.cfg ?? base,
  });
}

async function main() {
  resetLessonCacheMetrics();
  const redis = await getRedis(base);
  if (!redis) {
    console.error(`Redis not reachable at ${URL_}. Start: redis-server --port 6390 --save "" --appendonly no`);
    process.exit(2);
  }

  console.log("policy");
  check("plain concept eligible", pol("Binary search").eligible);
  check("attachment bypass", !pol("Binary search", { attachmentId: "a1" }).eligible);
  check("follow-up bypass", !pol("Binary search", { priorLesson: { topic: "x", summary: "y" } }).eligible);
  check("news style bypass", !pol("Binary search", { style: "news" }).eligible);
  check("email bypass", !pol("Explain sorting, mail me at a@b.co").eligible);
  check("personal context bypass", !pol("Binary search", { messages: [{ role: "user", text: "for my exam tomorrow" }] }).eligible);
  check("time-sensitive bypass", !pol("latest bitcoin price").eligible);
  check("wants-new bypass", !pol("another example of recursion").eligible);
  check("refers-back bypass", !pol("it but slower").eligible);
  check("no model config bypass", !pol("Binary search", { generation: null }).eligible);
  check("whiteboard news bypass", !whiteboardCachePolicy({ plan: {}, style: "news", generation: {} }).eligible);

  const key = (p: CachePolicy) => (p.eligible ? fingerprint({ kind: "voice-plan", ...p.context }) : "");
  console.log("keys");
  check("language/level text differs → different key", key(pol("Binary search")) !== key(pol("Binary search", { messages: [{ role: "user", text: "in Spanish" }] })));
  check("model differs → different key", key(pol("Binary search")) !== key(pol("Binary search", { generation: { provider: "groq", model: "m2", planVersion: "v1", research: true } })));
  check("prompt version differs → different key", key(pol("Binary search")) !== key(pol("Binary search", { generation: { provider: "groq", model: "m1", planVersion: "v2", research: true } })));
  check("diagrams flag differs → different key", key(pol("Binary search")) !== key(pol("Binary search", { diagrams: false })));
  check("case/code preserved → different key", key(pol("Explain x = Y")) !== key(pol("Explain x = y")));
  check("numbers preserved → different key", key(pol("Solve x + 2 = 5")) !== key(pol("Solve x + 2 = 6")));
  check("outer whitespace trimmed → same key", key(pol("Binary search")) === key(pol("  Binary search ")));

  console.log("exact cache");
  {
    const g = gen();
    const a = await call(pol("Explain binary search"), g);
    const b = await call(pol("Explain binary search"), g);
    check("first is miss", a.cache.result === "miss", a.cache);
    check("second is exact_hit", b.cache.result === "exact_hit", b.cache);
    check("generated once", g.calls() === 1, g.calls());
    check("same payload replayed", a.value.body === b.value.body);
  }
  {
    const g = gen();
    await call(pol("Explain DNA replication", { diagrams: false }), g);
    const r = await call(pol("Explain DNA replication"), g);
    check("different context is a miss", r.cache.result === "miss" && g.calls() === 2);
  }
  {
    const g = gen();
    const r = await call(pol("latest stock price"), g);
    check("bypass generates, reports reason", r.cache.result === "bypass" && r.cache.reason === "time_sensitive");
  }

  console.log("never store bad results");
  {
    const g = gen();
    await call(pol("Explain osmosis"), g, { lesson: { degraded: true } });
    const r = await call(pol("Explain osmosis"), g);
    check("degraded result not cached", r.cache.result === "miss" && g.calls() === 2);
  }
  {
    const g = gen();
    let threw = false;
    try {
      await call(pol("Explain mitosis"), g, { fail: true });
    } catch {
      threw = true;
    }
    const p = pol("Explain mitosis");
    const lease = p.eligible ? cacheKeys(base.namespace, "voice-plan", key(p)).lease : "";
    check("generation error propagates", threw);
    check("failed owner released its lease", (await redis.exists(lease)) === 0);
    const r = await call(p, g);
    check("failed generation left no entry", r.cache.result === "miss");
  }
  {
    const g = gen();
    await call(pol("Explain entropy"), g, { lesson: { body: "x".repeat(80 * 1024) } });
    const r = await call(pol("Explain entropy"), g);
    check("oversize payload skipped", r.cache.result === "miss" && g.calls() === 2);
  }

  console.log("corrupt / expired / incompatible entries");
  {
    const cases: Array<[string, string]> = [
      ["corrupt json", "{not json"],
      ["wrong schema", JSON.stringify({ schema_version: 99 })],
      ["expired envelope", ""],
      ["invalid payload", ""],
    ];
    for (const [name, rawIn] of cases) {
      const p = pol(`Explain ${name}`);
      const fp = key(p);
      const k = cacheKeys(base.namespace, "voice-plan", fp).entry;
      let raw = rawIn;
      const env = { schema_version: 1, entry_id: "e", kind: "voice-plan", context_fingerprint: fp, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(), payload: { topic: "t", body: "old" } as unknown };
      if (name === "expired envelope") raw = JSON.stringify({ ...env, expires_at: new Date(Date.now() - 1000).toISOString() });
      if (name === "invalid payload") raw = JSON.stringify({ ...env, payload: { nope: true } });
      await redis.set(k, raw, { expiration: { type: "EX", value: 60 } });
      const g = gen();
      const r = await call(p, g);
      check(`${name} → safe miss, regenerated`, r.cache.result === "miss" && g.calls() === 1 && r.value.body !== "old", r.cache);
      const again = await call(p, g);
      check(`${name} → overwritten with valid entry`, again.cache.result === "exact_hit");
    }
  }

  console.log("stampede");
  {
    const g = gen();
    const results = await Promise.all(Array.from({ length: 50 }, () => call(pol("Explain quicksort"), g, { ms: 400 })));
    const byResult = results.reduce<Record<string, number>>((m, r) => ((m[r.cache.result] = (m[r.cache.result] ?? 0) + 1), m), {});
    check("50 concurrent identical cold requests → 1 generation", g.calls() === 1, { calls: g.calls(), byResult });
    check("all got the same lesson", new Set(results.map((r) => r.value.body)).size === 1);
    check("49 coalesced", byResult.coalesced_hit === 49, byResult);
  }

  console.log("leases");
  {
    // Old owner whose lease expired must not overwrite the new owner's entry.
    const p = pol("Explain heapsort");
    const g = gen();
    const short = { ...base, leaseTtlMs: 150, waitTimeoutMs: 0 };
    const slow = call(p, g, { cfg: short, ms: 600, lesson: { body: "OLD OWNER" } });
    await new Promise((r) => setTimeout(r, 300)); // lease expired
    const fresh = await call(p, g, { cfg: short, ms: 20, lesson: { body: "NEW OWNER" } });
    await slow;
    const r = await call(p, g, { cfg: short });
    check("second owner took over the expired lease", fresh.cache.result === "miss");
    check("late owner did not overwrite newer result", r.cache.result === "exact_hit" && r.value.body === "NEW OWNER", r.value.body);
  }
  {
    // Follower times out → controlled fallback that never clobbers the owner.
    const p = pol("Explain merge sort");
    const g = gen();
    const impatient = { ...base, waitTimeoutMs: 200 };
    const owner = call(p, g, { ms: 700, lesson: { body: "OWNER" } });
    await new Promise((r) => setTimeout(r, 50));
    const follower = await call(p, g, { cfg: impatient, ms: 10, lesson: { body: "FOLLOWER" } });
    await owner;
    const r = await call(p, g);
    check("follower fell back after bounded wait", follower.cache.result === "wait_timeout_fallback", follower.cache);
    check("entry after fallback is a complete lesson (owner or follower)", r.value.body === "OWNER" || r.value.body === "FOLLOWER");
  }

  console.log("outage");
  {
    await closeRedis();
    const down = { ...base, redisUrl: "redis://127.0.0.1:6399/0" };
    const g = gen();
    const t = performance.now();
    const r = await call(pol("Explain recursion"), g, { cfg: down });
    const ms = performance.now() - t;
    check("Redis down → normal generation", r.cache.result === "error_fallback" && g.calls() === 1, r.cache);
    check(`outage overhead bounded (${Math.round(ms)}ms)`, ms < 30 + down.connectTimeoutMs + 200);
    const t2 = performance.now();
    await call(pol("Explain recursion"), g, { cfg: down });
    check(`next request skips Redis immediately (${Math.round(performance.now() - t2)}ms)`, performance.now() - t2 < 100);
    await closeRedis();
    resetRedisOutage();
  }
  {
    const g = gen();
    const r = await call(pol("Explain recursion"), g, { cfg: { ...base, enabled: false } });
    check("flag off → bypass", r.cache.result === "bypass" && r.cache.reason === "disabled");
  }

  const snap = lessonCacheMetricsSnapshot();
  check("metrics recorded", Object.keys(snap.requests).length > 0 && (snap.avoidedGenerations["voice-plan"] ?? 0) > 0);

  // Clean up the smoke namespace only.
  const r2 = await getRedis(base);
  if (r2) {
    for await (const batch of r2.scanIterator({ MATCH: `${base.namespace}:*`, COUNT: 500 })) {
      const keys = Array.isArray(batch) ? batch : [batch];
      if (keys.length) await r2.unlink(keys);
    }
  }
  await closeRedis();
  console.log(failures ? `\n${failures} FAILED` : "\nall lesson-cache checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
