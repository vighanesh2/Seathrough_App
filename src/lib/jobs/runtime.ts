import { hostname } from "node:os";
import { runWithLlmRequestContext } from "@/lib/llm/context";
import type { JobBroker } from "@/lib/jobs/broker";
import type { JobsConfig } from "@/lib/jobs/config";
import type { JobsDb } from "@/lib/jobs/db";
import type { HandlerRegistry, JobContext } from "@/lib/jobs/handlers";
import { recordAttempt, recordDuplicate, recordPublish, recordReconcile } from "@/lib/jobs/metrics";
import {
  classifyError,
  JobCancelledError,
  JobTimeoutError,
  retryDelaySeconds,
} from "@/lib/jobs/retry";
import {
  claimJob,
  claimOutbox,
  discardTerminalOutbox,
  failJob,
  heartbeat,
  markCancelled,
  markPublished,
  reconcile,
  retryJob,
  runtimeHeartbeat,
  succeedJob,
} from "@/lib/jobs/store";
import { KINDS_FOR_QUEUE, QUEUE_FOR_KIND, STAGES, type JobKind, type QueueName } from "@/lib/jobs/types";

/** This run no longer owns the job (lease expired and someone else took it). */
export class LeaseLostError extends Error {
  constructor() {
    super("lease lost");
    this.name = "LeaseLostError";
  }
}

export type RunJobDeps = {
  db: JobsDb;
  cfg: JobsConfig;
  handlers: HandlerRegistry;
  /** Time of broker publish, for queue-wait metrics. */
  publishedAt?: number;
};

export type RunJobResult =
  | "succeeded"
  | "retrying"
  | "failed"
  | "cancelled"
  | "skipped" // duplicate / terminal / not due / lease held elsewhere
  | "lost_lease";

/**
 * Execute one delivery of one job. Safe to call any number of times for the
 * same id: only a delivery that wins the atomic claim runs, and every later
 * write is conditional on its run token.
 */
export async function runJob(jobId: string, expectedKind: JobKind, deps: RunJobDeps): Promise<RunJobResult> {
  const { db, cfg } = deps;
  const handler = deps.handlers[expectedKind];
  if (!handler) return "skipped";

  const claim = await claimJob(db, jobId, expectedKind, cfg.leaseSeconds);
  if (!claim) {
    recordDuplicate();
    return "skipped";
  }
  const started = performance.now();
  const queueWait = deps.publishedAt ? Date.now() - deps.publishedAt : null;
  const { runToken } = claim;

  let lost = false;
  let cancelRequested = false;
  let currentStage: string | null = "starting";
  const beat = async (stage: string | null, progress: number | null) => {
    const r = await heartbeat(db, { jobId, runToken, stage, progress, leaseSeconds: cfg.leaseSeconds });
    if (!r.ok) lost = true;
    if (r.cancelRequested) cancelRequested = true;
    return r;
  };

  // Lease renewal independent of stage changes (long single provider calls).
  const renewEvery = Math.max(1_000, (cfg.leaseSeconds * 1000) / 3);
  const timer = setInterval(() => {
    beat(null, null).catch(() => {
      /* transient DB hiccup: next tick retries; lease is 3x the interval */
    });
  }, renewEvery);
  timer.unref?.();

  const ctx: JobContext = {
    jobId,
    userId: claim.userId,
    attempt: claim.attempt,
    input: claim.input,
    async stage(name) {
      const floor = STAGES[expectedKind][name];
      if (floor === undefined) throw new Error(`unknown stage ${name} for ${expectedKind}`);
      currentStage = name;
      await beat(name, floor);
      if (lost) throw new LeaseLostError();
      if (cancelRequested) throw new JobCancelledError();
    },
  };

  let outcome: RunJobResult;
  try {
    const result = await withSoftTimeout(
      // Bill / log model calls to the job's owner, like a request would.
      runWithLlmRequestContext({ feature: `job:${expectedKind}`, userId: claim.userId, meta: { jobId } }, () =>
        handler.run(ctx),
      ),
      handler.softTimeoutMs,
    );
    if (lost) {
      outcome = "lost_lease";
    } else {
      outcome = (await succeedJob(db, jobId, runToken, result)) ? "succeeded" : "lost_lease";
    }
  } catch (error) {
    outcome = await settleFailure(error);
  } finally {
    clearInterval(timer);
  }
  recordAttempt(expectedKind, outcome, performance.now() - started, queueWait, claim.attempt);
  return outcome;

  async function settleFailure(error: unknown): Promise<RunJobResult> {
    if (error instanceof LeaseLostError || lost) return "lost_lease";
    const c = classifyError(error);
    if (c.kind === "cancelled") return (await markCancelled(db, jobId, runToken)) ? "cancelled" : "lost_lease";
    if (c.kind === "fail") {
      logFailure(expectedKind, c.code, currentStage, error);
      return (await failJob(db, jobId, runToken, c.code)) ? "failed" : "lost_lease";
    }
    const delay = retryDelaySeconds(claim!.attempt, {
      baseSeconds: cfg.retryBaseSeconds,
      maxSeconds: cfg.retryMaxSeconds,
      retryAfterSeconds: c.retryAfterSeconds,
    });
    logFailure(expectedKind, c.code, currentStage, error);
    const r = await retryJob(db, jobId, runToken, delay, c.code);
    return r === "retrying" ? "retrying" : r === "failed" ? "failed" : "lost_lease";
  }
}

function logFailure(kind: string, code: string, stage: string | null, error: unknown) {
  // Error class + code only: messages can quote prompts, repo content or URLs.
  const name = error instanceof Error ? error.name : typeof error;
  console.warn("[jobs] attempt failed", JSON.stringify({ kind, code, stage, error: name }));
}

async function withSoftTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        t = setTimeout(() => reject(new JobTimeoutError()), ms);
      }),
    ]);
  } finally {
    if (t) clearTimeout(t);
  }
}

// ---------------------------------------------------------------------------

type Loop = { stop(): Promise<void> };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Outbox → broker. Only job ids travel; a crash after publish just causes a duplicate. */
export function startDispatcher(deps: {
  db: JobsDb;
  broker: JobBroker;
  cfg: JobsConfig;
  intervalMs?: number;
  name?: string;
}): Loop {
  let running = true;
  const name = deps.name ?? `dispatcher@${hostname()}:${process.pid}`;
  const interval = deps.intervalMs ?? 250;
  let lastBeat = 0;
  const done = (async () => {
    while (running) {
      try {
        if (Date.now() - lastBeat > 5_000) {
          await runtimeHeartbeat(deps.db, name, "dispatcher");
          await discardTerminalOutbox(deps.db);
          lastBeat = Date.now();
        }
        const batch = await claimOutbox(deps.db, 50, deps.cfg.outboxClaimSeconds);
        const ok: string[] = [];
        let errors = 0;
        for (const row of batch) {
          try {
            await deps.broker.publish(QUEUE_FOR_KIND[row.kind], { v: 1, job_id: row.jobId, kind: row.kind, t: Date.now() });
            ok.push(row.outboxId);
          } catch {
            errors += 1; // claim lease expires → retried by a later pass
          }
        }
        await markPublished(deps.db, ok);
        recordPublish(ok.length, errors);
        if (!batch.length || errors) await sleep(interval);
      } catch (e) {
        console.warn("[jobs/dispatcher]", e instanceof Error ? e.message.slice(0, 200) : e);
        await sleep(Math.max(interval, 1_000));
      }
    }
  })();
  return {
    async stop() {
      running = false;
      await done;
    },
  };
}

/** Expired leases + lost messages → retry or visible failure, within the attempt budget. */
export function startReconciler(deps: { db: JobsDb; cfg: JobsConfig; intervalMs?: number }): Loop {
  let running = true;
  const interval = deps.intervalMs ?? 15_000;
  const done = (async () => {
    while (running) {
      try {
        recordReconcile(await reconcile(deps.db, deps.cfg.reconcileStaleSeconds, 100));
      } catch (e) {
        console.warn("[jobs/reconciler]", e instanceof Error ? e.message.slice(0, 200) : e);
      }
      const until = Date.now() + interval;
      while (running && Date.now() < until) await sleep(Math.min(250, interval));
    }
  })();
  return {
    async stop() {
      running = false;
      await done;
    },
  };
}

/** Pull job ids from the given queues and run them, `concurrency` at a time. */
export function startWorker(deps: {
  db: JobsDb;
  broker: JobBroker;
  cfg: JobsConfig;
  handlers: HandlerRegistry;
  queues: QueueName[];
  concurrency: number;
  name?: string;
}): Loop {
  let running = true;
  const name = deps.name ?? `worker@${hostname()}:${process.pid}`;
  const allowed = new Set(deps.queues.flatMap((q) => KINDS_FOR_QUEUE[q]));
  const slots = Array.from({ length: deps.concurrency }, async () => {
    const pop = await deps.broker.consumer();
    while (running) {
      let msg;
      try {
        msg = await pop(deps.queues, 1);
      } catch {
        await sleep(1_000); // broker down: keep trying; jobs wait safely in Postgres
        continue;
      }
      if (!msg || !allowed.has(msg.kind as JobKind)) continue;
      try {
        await runJob(msg.job_id, msg.kind as JobKind, {
          db: deps.db,
          cfg: deps.cfg,
          handlers: deps.handlers,
          publishedAt: typeof msg.t === "number" ? msg.t : undefined,
        });
      } catch (e) {
        // DB unreachable mid-job etc. The lease expires and reconciliation recovers it.
        console.warn("[jobs/worker] run failed", e instanceof Error ? e.name : e);
      }
    }
  });
  const beat = setInterval(() => {
    runtimeHeartbeat(deps.db, name, "worker").catch(() => {});
  }, 10_000);
  beat.unref?.();
  runtimeHeartbeat(deps.db, name, "worker").catch(() => {});
  return {
    async stop() {
      running = false;
      clearInterval(beat);
      await Promise.allSettled(slots);
    },
  };
}
