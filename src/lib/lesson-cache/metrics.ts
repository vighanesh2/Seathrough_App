/**
 * In-process cache counters + one structured log line per request.
 * Labels stay low-cardinality: never user ids, questions, keys or topics.
 */

export type CacheKind = "voice-plan" | "voice-whiteboard";

/** One final outcome per request. */
export type CacheResult =
  | "exact_hit"
  | "coalesced_hit"
  | "miss"
  | "bypass"
  | "error_fallback"
  | "wait_timeout_fallback";

type Counters = {
  since: string;
  requests: Record<string, number>;
  bypassReasons: Record<string, number>;
  errors: Record<string, number>;
  rejections: Record<string, number>;
  publishes: Record<string, number>;
  generationCalls: Record<string, number>;
  avoidedGenerations: Record<string, number>;
  durationMs: Record<string, { count: number; total: number; max: number }>;
};

const g = globalThis as unknown as { __seethroughLessonCacheMetrics?: Counters };

function counters(): Counters {
  g.__seethroughLessonCacheMetrics ??= {
    since: new Date().toISOString(),
    requests: {},
    bypassReasons: {},
    errors: {},
    rejections: {},
    publishes: {},
    generationCalls: {},
    avoidedGenerations: {},
    durationMs: {},
  };
  return g.__seethroughLessonCacheMetrics;
}

function bump(map: Record<string, number>, key: string, by = 1) {
  map[key] = (map[key] ?? 0) + by;
}

export function recordError(operation: string) {
  bump(counters().errors, operation);
}

export function recordRejection(reason: string) {
  bump(counters().rejections, reason);
}

export function recordPublish(kind: CacheKind, outcome: "stored" | "lost_lease" | "oversize" | "exists" | "skipped_degraded" | "error") {
  bump(counters().publishes, `${kind}:${outcome}`);
}

export function recordGeneration(kind: CacheKind) {
  bump(counters().generationCalls, kind);
}

export function recordOutcome(input: {
  kind: CacheKind;
  result: CacheResult;
  ms: number;
  reason?: string;
}) {
  const c = counters();
  bump(c.requests, `${input.kind}:${input.result}`);
  if (input.result === "bypass" && input.reason) {
    bump(c.bypassReasons, `${input.kind}:${input.reason}`);
  }
  if (input.result === "exact_hit" || input.result === "coalesced_hit") {
    bump(c.avoidedGenerations, input.kind);
  }
  const path = input.result === "exact_hit" || input.result === "coalesced_hit" ? "cached" : "generated";
  const d = (c.durationMs[`${input.kind}:${path}`] ??= { count: 0, total: 0, max: 0 });
  d.count += 1;
  d.total += input.ms;
  d.max = Math.max(d.max, input.ms);

  console.info(
    "[lesson-cache]",
    JSON.stringify({
      kind: input.kind,
      result: input.result,
      ms: Math.round(input.ms),
      ...(input.reason ? { reason: input.reason } : {}),
    }),
  );
}

export function lessonCacheMetricsSnapshot() {
  const c = counters();
  const eligible: Record<string, { requests: number; hits: number; hitRate: number }> = {};
  for (const [label, count] of Object.entries(c.requests)) {
    const [kind, result] = label.split(":") as [string, string];
    if (result === "bypass") continue;
    const e = (eligible[kind] ??= { requests: 0, hits: 0, hitRate: 0 });
    e.requests += count;
    if (result === "exact_hit" || result === "coalesced_hit") e.hits += count;
  }
  for (const e of Object.values(eligible)) {
    e.hitRate = e.requests ? Number((e.hits / e.requests).toFixed(4)) : 0;
  }
  return {
    ...structuredClone(c),
    eligible,
    avgDurationMs: Object.fromEntries(
      Object.entries(c.durationMs).map(([k, v]) => [k, v.count ? Math.round(v.total / v.count) : 0]),
    ),
  };
}

export function resetLessonCacheMetrics() {
  delete g.__seethroughLessonCacheMetrics;
}
