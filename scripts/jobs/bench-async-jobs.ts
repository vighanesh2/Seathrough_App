/**
 * Async job benchmarks.
 *
 *   npm run bench:jobs                       # MOCKED providers (fixed latency), 1/10/50/100 users
 *   npm run bench:jobs -- --real --sync-url http://localhost:3000
 *                                            # small REAL-provider sample (Groq + GitHub), costs a few calls
 *
 * Mocked results measure the queue/worker machinery only; they say nothing
 * about model speed. Writes a JSON report to $BENCH_OUT if set.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { Pool } from "pg";
import { JobBroker } from "@/lib/jobs/broker";
import { getJobsConfig, type JobsConfig } from "@/lib/jobs/config";
import { pgJobsDb } from "@/lib/jobs/db";
import { DEFAULT_HANDLERS, type HandlerRegistry, type JobHandler } from "@/lib/jobs/handlers";
import { requestHash } from "@/lib/jobs/hash";
import { percentile } from "@/lib/jobs/metrics";
import { startDispatcher, startReconciler, startWorker } from "@/lib/jobs/runtime";
import { getJob, submitJob } from "@/lib/jobs/store";
import type { JobKind } from "@/lib/jobs/types";

const DB_URL = process.env.JOBS_TEST_DATABASE_URL!;
const REDIS_PORT = Number(process.env.JOBS_TEST_REDIS_PORT ?? 6392);
const BROKER_URL = `redis://127.0.0.1:${REDIS_PORT}/0`;
const NS = `seethrough:bench:jobs:${Date.now()}`;
const REAL = process.argv.includes("--real");
const SYNC_URL = (() => {
  const i = process.argv.indexOf("--sync-url");
  return i >= 0 ? process.argv[i + 1] : undefined;
})();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pool = new Pool({ connectionString: DB_URL, max: 40 });
const db = pgJobsDb(pool);

let redis: ChildProcess | null = null;
async function startRedis() {
  redis = spawn("redis-server", ["--port", String(REDIS_PORT), "--dir", process.env.JOBS_TEST_REDIS_DIR!, "--appendonly", "yes", "--maxmemory-policy", "noeviction", "--save", ""], { stdio: "ignore" });
  await sleep(400);
}

const cfg: JobsConfig = {
  ...getJobsConfig(),
  brokerUrl: BROKER_URL,
  brokerNamespace: NS,
  maxOutstandingPerUser: 1000,
  maxSubmitsPerMinute: 100_000,
  maxAttempts: 4,
  dispatcherFreshSeconds: 0,
  leaseSeconds: 30,
  outboxClaimSeconds: 10,
  reconcileStaleSeconds: 300,
};

type Stat = { n: number; p50: number | null; p95: number | null; p99: number | null };
const stat = (v: number[]): Stat => ({
  n: v.length,
  p50: round(percentile(v, 50)),
  p95: round(percentile(v, 95)),
  p99: round(percentile(v, 99)),
});
const round = (x: number | null) => (x === null ? null : Math.round(x));

async function newUser() {
  const id = randomUUID();
  await pool.query("insert into auth.users (id) values ($1)", [id]);
  return id;
}

/** Times one job end to end, broken into the pieces the spec asks for. */
async function timeJob(userId: string, kind: JobKind, input: Record<string, unknown>) {
  const t0 = performance.now();
  const s = await submitJob(db, {
    userId,
    kind,
    inputRef: input,
    idempotencyKey: randomUUID(),
    requestHash: requestHash(kind, input),
    maxOutstanding: cfg.maxOutstandingPerUser,
    maxPerMinute: cfg.maxSubmitsPerMinute,
    maxAttempts: cfg.maxAttempts,
    dispatcherFreshSeconds: 0,
  });
  const submitMs = performance.now() - t0;
  // Poll the DB directly at 20ms so polling cadence doesn't dominate the numbers.
  for (;;) {
    const j = await getJob(db, s.jobId!, userId);
    if (j && (j.status === "succeeded" || j.status === "failed" || j.status === "cancelled")) {
      const created = Date.parse(j.created_at);
      const started = j.started_at ? Date.parse(j.started_at) : created;
      const completed = j.completed_at ? Date.parse(j.completed_at) : Date.now();
      return {
        kind,
        status: j.status,
        attempt: j.attempt,
        submitMs,
        queueWaitMs: started - created,
        execMs: completed - started,
        e2eMs: performance.now() - t0,
        result: j.result,
      };
    }
    await sleep(20);
  }
}

function mockHandler(kind: JobKind, meanMs: number): JobHandler {
  return {
    kind,
    softTimeoutMs: 600_000,
    async run(ctx) {
      const stages = kind === "lesson"
        ? ["validating_context", "generating_lesson", "generating_whiteboard", "saving_result"]
        : ["validating_input", "fetching_repository", "analyzing_repository", "saving_result"];
      // ±30% jitter around the mean, split across stages.
      const total = meanMs * (0.7 + Math.random() * 0.6);
      for (const s of stages) {
        await ctx.stage(s);
        await sleep(total / stages.length);
      }
      return { mocked: true };
    },
  };
}

async function mocked() {
  // Scaled-down stand-ins: lesson ≈ 1.5s, repository ≈ 4s (real ones take longer; see --real).
  const LESSON_MS = 1_500;
  const REPO_MS = 4_000;
  const handlers: HandlerRegistry = { lesson: mockHandler("lesson", LESSON_MS), repository: mockHandler("repository", REPO_MS) };
  const users = [1, 10, 50, 100];
  const pools = [
    { name: "1 worker each (ai=1, repo=1)", ai: 1, repo: 1 },
    { name: "spec default (ai=2, repo=1)", ai: 2, repo: 1 },
    { name: "scaled (ai=8, repo=4)", ai: 8, repo: 4 },
  ];
  const report: Record<string, unknown>[] = [];
  const broker = new JobBroker(BROKER_URL, NS);
  for (const p of pools) {
    const loops = [
      startDispatcher({ db, broker, cfg, intervalMs: 20 }),
      startReconciler({ db, cfg }),
      startWorker({ db, broker, cfg, handlers, queues: ["ai_generation"], concurrency: p.ai }),
      startWorker({ db, broker, cfg, handlers, queues: ["repository_analysis"], concurrency: p.repo }),
    ];
    for (const n of users) {
      const ids = await Promise.all(Array.from({ length: n }, () => newUser()));
      const t = performance.now();
      // Each simulated user submits one job; 75% lessons, 25% repositories.
      const runs = await Promise.all(ids.map((u, i) => timeJob(u, i % 4 === 3 ? "repository" : "lesson", { mock: true, i })));
      const wall = performance.now() - t;
      const by = (k: JobKind) => runs.filter((r) => r.kind === k);
      const row = {
        pool: p.name,
        users: n,
        jobs: runs.length,
        failed: runs.filter((r) => r.status !== "succeeded").length,
        wallMs: Math.round(wall),
        throughputJobsPerMin: Math.round((runs.length / wall) * 60_000),
        submitMs: stat(runs.map((r) => r.submitMs)),
        lesson: { queueWaitMs: stat(by("lesson").map((r) => r.queueWaitMs)), execMs: stat(by("lesson").map((r) => r.execMs)), e2eMs: stat(by("lesson").map((r) => r.e2eMs)) },
        repository: { queueWaitMs: stat(by("repository").map((r) => r.queueWaitMs)), execMs: stat(by("repository").map((r) => r.execMs)), e2eMs: stat(by("repository").map((r) => r.e2eMs)) },
      };
      report.push(row);
      console.log(
        `${p.name.padEnd(30)} users=${String(n).padStart(3)}  submit p95=${row.submitMs.p95}ms  ` +
          `lesson e2e p50/p95=${row.lesson.e2eMs.p50}/${row.lesson.e2eMs.p95}ms (wait p95 ${row.lesson.queueWaitMs.p95})  ` +
          `repo e2e p50/p95=${row.repository.e2eMs.p50}/${row.repository.e2eMs.p95}ms  ` +
          `throughput=${row.throughputJobsPerMin}/min  failed=${row.failed}`,
      );
    }
    await Promise.allSettled(loops.map((l) => l.stop()));
  }
  // Synchronous baseline with the same mocked latencies: every request holds a
  // connection for its whole duration, and every one hits the provider at once.
  const syncRows = [];
  for (const n of users) {
    const t = performance.now();
    const durs = await Promise.all(
      Array.from({ length: n }, async (_, i) => {
        const s = performance.now();
        await sleep((i % 4 === 3 ? REPO_MS : LESSON_MS) * (0.7 + Math.random() * 0.6));
        return performance.now() - s;
      }),
    );
    syncRows.push({ users: n, requestMs: stat(durs), concurrentProviderCalls: n, wallMs: Math.round(performance.now() - t) });
    console.log(`sync baseline (mocked)          users=${String(n).padStart(3)}  request held p50/p95=${stat(durs).p50}/${stat(durs).p95}ms  concurrent provider calls=${n}`);
  }
  await broker.close();
  return { mocked: { lessonMeanMs: LESSON_MS, repositoryMeanMs: REPO_MS, async: report, syncBaseline: syncRows } };
}

async function real() {
  if (!SYNC_URL) throw new Error("--real needs --sync-url (a running `npm run dev` for the synchronous baseline)");
  // Lesson cache off so we time generation, not cache hits.
  process.env.CACHE_ENABLED = "false";
  // Never write benchmark LLM logs into the real database from this process.
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  // Free-tier Groq allows ~8k tokens/min; pause so each run starts with a fresh window
  // and sync/async alternate (neither path inherits the other's throttling).
  const PAUSE_MS = Number(process.env.BENCH_PAUSE_MS ?? 65_000);
  // Four distinct repos: each path fetches cold (no in-process repo cache reuse).
  const syncRepos = ["jonschlinkert/is-number", "sindresorhus/slugify"];
  const asyncRepos = ["sindresorhus/is-plain-obj", "jonschlinkert/kind-of"];
  const topics = ["Binary search", "Photosynthesis"];

  const broker = new JobBroker(BROKER_URL, NS);
  const loops = [
    startDispatcher({ db, broker, cfg, intervalMs: 50 }),
    startReconciler({ db, cfg }),
    startWorker({ db, broker, cfg, handlers: DEFAULT_HANDLERS, queues: ["ai_generation"], concurrency: 2 }),
    startWorker({ db, broker, cfg, handlers: DEFAULT_HANDLERS, queues: ["repository_analysis"], concurrency: 1 }),
  ];
  const u = await newUser();
  const syncIntake: number[] = [];
  const syncLesson: number[] = [];
  const asyncIntake = [];
  const asyncLesson = [];

  for (let i = 0; i < syncRepos.length; i++) {
    const a = syncRepos[i]!;
    const b = asyncRepos[i]!;
    const t = performance.now();
    const res = await fetch(`${SYNC_URL}/api/vibe-know/intake`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ repoUrl: a }) });
    await res.json();
    syncIntake.push(performance.now() - t);
    console.log(`sync intake ${a}: HTTP ${res.status} ${Math.round(performance.now() - t)}ms`);
    await sleep(PAUSE_MS);
    const x = await timeJob(u, "repository", { fullName: b });
    asyncIntake.push(x);
    console.log(`async intake ${b}: ${x.status} submit=${Math.round(x.submitMs)}ms wait=${x.queueWaitMs}ms exec=${x.execMs}ms e2e=${Math.round(x.e2eMs)}ms`);
    await sleep(PAUSE_MS);
  }
  for (const topic of topics) {
    const t = performance.now();
    const res = await fetch(`${SYNC_URL}/api/voice-tutor/turn`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "plan", userText: topic, topic, messages: [], diagrams: true, style: "default" }),
    });
    const turn = (await res.json()) as { plan?: unknown };
    const wb = await fetch(`${SYNC_URL}/api/voice-tutor/whiteboard`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan: turn.plan, style: "default" }) });
    await wb.json();
    syncLesson.push(performance.now() - t);
    console.log(`sync lesson "${topic}" (plan + whiteboard): HTTP ${res.status}/${wb.status} ${Math.round(performance.now() - t)}ms`);
    await sleep(PAUSE_MS);
    const x = await timeJob(u, "lesson", { question: `${topic} basics`, messages: [], diagrams: true, style: "default" });
    asyncLesson.push(x);
    console.log(`async lesson "${topic} basics": ${x.status} submit=${Math.round(x.submitMs)}ms wait=${x.queueWaitMs}ms exec=${x.execMs}ms e2e=${Math.round(x.e2eMs)}ms`);
    await sleep(PAUSE_MS);
  }
  await Promise.allSettled(loops.map((l) => l.stop()));
  await broker.close();
  const pick = (xs: Array<{ submitMs: number; queueWaitMs: number; execMs: number; e2eMs: number; status: string }>) => ({
    statuses: xs.map((x) => x.status),
    submitMs: stat(xs.map((x) => x.submitMs)),
    queueWaitMs: stat(xs.map((x) => x.queueWaitMs)),
    execMs: stat(xs.map((x) => x.execMs)),
    e2eMs: stat(xs.map((x) => x.e2eMs)),
  });
  return {
    real: {
      note: `interleaved sync/async with ${PAUSE_MS}ms pauses (Groq free tier ~8k TPM); n=2 per cell; dev server; lesson cache disabled`,
      syncBaseline: { intakeMs: stat(syncIntake), lessonPlanPlusWhiteboardMs: stat(syncLesson) },
      async: { intake: pick(asyncIntake), lesson: pick(asyncLesson) },
    },
  };
}

async function main() {
  await startRedis();
  const env = { node: process.version, cpus: cpus().length, cpuModel: cpus()[0]?.model, memGb: Math.round(totalmem() / 2 ** 30), db: "local PostgreSQL 16 (direct pg)", broker: "local Redis 8 (AOF, noeviction)" };
  console.log("environment:", JSON.stringify(env));
  const report = { at: new Date().toISOString(), environment: env, ...(REAL ? await real() : await mocked()) };
  if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, JSON.stringify(report, null, 2));
  redis?.kill("SIGTERM");
  await pool.end();
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  redis?.kill("SIGTERM");
  process.exit(1);
});
