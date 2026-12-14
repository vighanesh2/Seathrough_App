/** Per-process worker counters + one structured log line per job attempt. No inputs or content. */

type Counters = {
  since: string;
  attempts: Record<string, number>;
  outcomes: Record<string, number>;
  durationsMs: Record<string, number[]>;
  queueWaitMs: Record<string, number[]>;
  published: number;
  publishErrors: number;
  reconciled: { expiredLeases: number; requeued: number; failed: number };
  duplicatesSkipped: number;
};

const g = globalThis as unknown as { __seethroughJobMetrics?: Counters };

function c(): Counters {
  g.__seethroughJobMetrics ??= {
    since: new Date().toISOString(),
    attempts: {},
    outcomes: {},
    durationsMs: {},
    queueWaitMs: {},
    published: 0,
    publishErrors: 0,
    reconciled: { expiredLeases: 0, requeued: 0, failed: 0 },
    duplicatesSkipped: 0,
  };
  return g.__seethroughJobMetrics;
}

function push(map: Record<string, number[]>, key: string, v: number) {
  const arr = (map[key] ??= []);
  arr.push(v);
  if (arr.length > 2_000) arr.shift();
}

export function recordAttempt(kind: string, outcome: string, ms: number, queueWaitMs: number | null, attempt: number) {
  const m = c();
  m.attempts[kind] = (m.attempts[kind] ?? 0) + 1;
  m.outcomes[`${kind}:${outcome}`] = (m.outcomes[`${kind}:${outcome}`] ?? 0) + 1;
  push(m.durationsMs, kind, ms);
  if (queueWaitMs !== null) push(m.queueWaitMs, kind, queueWaitMs);
  console.info("[jobs]", JSON.stringify({ kind, outcome, attempt, ms: Math.round(ms), ...(queueWaitMs !== null ? { queue_wait_ms: Math.round(queueWaitMs) } : {}) }));
}

export function recordDuplicate() {
  c().duplicatesSkipped += 1;
}

export function recordPublish(ok: number, errors: number) {
  c().published += ok;
  c().publishErrors += errors;
}

export function recordReconcile(r: { expiredLeases: number; requeued: number; failed: number }) {
  const m = c().reconciled;
  m.expiredLeases += r.expiredLeases;
  m.requeued += r.requeued;
  m.failed += r.failed;
  if (r.expiredLeases || r.requeued || r.failed) console.warn("[jobs] reconcile", JSON.stringify(r));
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
}

export function jobMetricsSnapshot() {
  const m = c();
  const summary = (map: Record<string, number[]>) =>
    Object.fromEntries(
      Object.entries(map).map(([k, v]) => [k, { n: v.length, p50: percentile(v, 50), p95: percentile(v, 95), p99: percentile(v, 99) }]),
    );
  return {
    since: m.since,
    attempts: m.attempts,
    outcomes: m.outcomes,
    durationMs: summary(m.durationsMs),
    queueWaitMs: summary(m.queueWaitMs),
    published: m.published,
    publishErrors: m.publishErrors,
    reconciled: m.reconciled,
    duplicatesSkipped: m.duplicatesSkipped,
  };
}

export function resetJobMetrics() {
  delete g.__seethroughJobMetrics;
}
