/**
 * Async job queue tests against REAL services: a disposable PostgreSQL with
 * docs/supabase/012_async_jobs.sql applied, a dedicated broker Redis this test
 * starts/stops itself, in-process workers, and a separate worker process that
 * gets SIGKILLed. Providers are faked (no AI / GitHub calls, no cost).
 *
 * Run via: npm run test:jobs   (scripts/jobs/run-tests.sh sets everything up)
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { JobBroker } from "@/lib/jobs/broker";
import { getJobsConfig, type JobsConfig } from "@/lib/jobs/config";
import { pgJobsDb, type JobsDb } from "@/lib/jobs/db";
import { requestHash, validIdempotencyKey } from "@/lib/jobs/hash";
import { handleCancel, handleGet, handleList, handleSubmit, type JobsHttpDeps } from "@/lib/jobs/http";
import { lessonInputFromBody, repositoryInputFromBody } from "@/lib/jobs/inputs";
import { jobMetricsSnapshot } from "@/lib/jobs/metrics";
import { classifyError, PermanentJobError, retryDelaySeconds, RetryableJobError } from "@/lib/jobs/retry";
import { runJob, startDispatcher, startReconciler, startWorker } from "@/lib/jobs/runtime";
import { claimJob, claimOutbox, getJob, jobOverview, submitJob, succeedJob } from "@/lib/jobs/store";
import type { JobKind, JobStatus } from "@/lib/jobs/types";
import { calls, fakeHandlers, type FakeInput } from "./fakeHandlers";

const DB_URL = process.env.JOBS_TEST_DATABASE_URL!;
const REDIS_BIN = process.env.REDIS_BIN ?? "redis-server";
const REDIS_PORT = Number(process.env.JOBS_TEST_REDIS_PORT ?? 6391);
const REDIS_DIR = process.env.JOBS_TEST_REDIS_DIR!;
const BROKER_URL = `redis://127.0.0.1:${REDIS_PORT}/0`;
const NS = `seethrough:test:jobs:${Date.now()}`;
const CHILD_BUNDLE = process.env.JOBS_TEST_CHILD_BUNDLE!;

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    passes += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${name}`, detail === undefined ? "" : JSON.stringify(detail));
  }
}
const section = (t: string) => console.log(`\n${t}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Redis broker process under test control (so we can restart it).
let redisProc: ChildProcess | null = null;
async function startRedis() {
  redisProc = spawn(
    REDIS_BIN,
    ["--port", String(REDIS_PORT), "--dir", REDIS_DIR, "--appendonly", "yes", "--maxmemory-policy", "noeviction", "--save", ""],
    { stdio: "ignore" },
  );
  for (let i = 0; i < 50; i++) {
    const ok = await new Promise<boolean>((res) => {
      const p = spawn("redis-cli", ["-p", String(REDIS_PORT), "ping"], { stdio: ["ignore", "pipe", "ignore"] });
      let out = "";
      p.stdout!.on("data", (d) => (out += d));
      p.on("exit", () => res(out.includes("PONG")));
    });
    if (ok) return;
    await sleep(100);
  }
  throw new Error("redis did not start");
}
async function stopRedis() {
  if (!redisProc) return;
  const p = redisProc;
  redisProc = null;
  await new Promise<void>((res) => {
    p.on("exit", () => res());
    p.kill("SIGTERM"); // graceful: flushes AOF
  });
}

// ---------------------------------------------------------------------------

const pool = new Pool({ connectionString: DB_URL, max: 20 });
const db: JobsDb = pgJobsDb(pool);

const cfg: JobsConfig = {
  ...getJobsConfig(),
  repositoryJobsEnabled: true,
  lessonJobsEnabled: true,
  brokerUrl: BROKER_URL,
  brokerNamespace: NS,
  maxOutstandingPerUser: 50,
  maxSubmitsPerMinute: 1000,
  maxAttempts: 3,
  dispatcherFreshSeconds: 0,
  leaseSeconds: 2,
  outboxClaimSeconds: 1,
  reconcileStaleSeconds: 1,
  retryBaseSeconds: 0.2,
  retryMaxSeconds: 1,
};

async function newUser(): Promise<string> {
  const id = randomUUID();
  await pool.query("insert into auth.users (id) values ($1)", [id]);
  return id;
}

async function submit(userId: string, kind: JobKind, input: FakeInput | Record<string, unknown>, key = randomUUID(), over: Partial<JobsConfig> = {}) {
  const c = { ...cfg, ...over };
  return submitJob(db, {
    userId,
    kind,
    inputRef: input as Record<string, unknown>,
    idempotencyKey: key,
    requestHash: requestHash(kind, input),
    maxOutstanding: c.maxOutstandingPerUser,
    maxPerMinute: c.maxSubmitsPerMinute,
    maxAttempts: c.maxAttempts,
    dispatcherFreshSeconds: c.dispatcherFreshSeconds,
  });
}

async function waitFor(jobId: string, userId: string, statuses: JobStatus[], timeoutMs = 10_000, seen?: Set<string>) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const j = await getJob(db, jobId, userId);
    if (j && seen) {
      seen.add(j.status);
      if (j.stage) seen.add(`stage:${j.stage}`);
    }
    if (j && statuses.includes(j.status)) return j;
    if (Date.now() > until) return j;
    await sleep(25);
  }
}

async function count(sql: string, params: unknown[] = []): Promise<number> {
  return Number((await pool.query(sql, params)).rows[0].n);
}

// ---------------------------------------------------------------------------

function unitTests() {
  section("unit: retry classification + backoff");
  check("PermanentJobError → fail", classifyError(new PermanentJobError("invalid_input")).kind === "fail");
  check("RetryableJobError → retry", classifyError(new RetryableJobError("provider_unavailable")).kind === "retry");
  const rl = classifyError(Object.assign(new Error("x"), { status: 429, headers: { "retry-after": "7" } }));
  check("429 → retry with Retry-After", rl.kind === "retry" && rl.code === "provider_rate_limited" && rl.retryAfterSeconds === 7, rl);
  check("503 → retry", classifyError(Object.assign(new Error("x"), { status: 503 })).kind === "retry");
  check("ECONNRESET → retry", classifyError(new Error("read ECONNRESET")).kind === "retry");
  check("400 → fail", classifyError(Object.assign(new Error("bad"), { status: 400 })).kind === "fail");
  check("private repo → fail repository_private", (classifyError(new Error("This repository is private.")) as { code?: string }).code === "repository_private");
  check("existing 'Paste a public' validation → fail", classifyError(new Error("Paste a public GitHub URL or owner/repo.")).kind === "fail");
  check("unknown error → retry (bounded by attempts)", classifyError(new Error("weird")).kind === "retry");
  const base = { baseSeconds: 5, maxSeconds: 120 };
  const d = [1, 2, 3, 4, 10].map((a) => retryDelaySeconds(a, { ...base, random: () => 1 }));
  check("backoff grows 5→10→20→40, capped at 120", d.join(",") === "5,10,20,40,120", d);
  check("backoff never below base", retryDelaySeconds(3, { ...base, random: () => 0 }) === 5);
  check("Retry-After honoured", retryDelaySeconds(1, { ...base, retryAfterSeconds: 30 }) === 30);
  check("Retry-After capped at max", retryDelaySeconds(1, { ...base, retryAfterSeconds: 9_999 }) === 120);

  section("unit: hashing, idempotency keys, input validation");
  check("request hash ignores key order", requestHash("lesson", { a: 1, b: 2 }) === requestHash("lesson", { b: 2, a: 1 }));
  check("request hash differs by kind", requestHash("lesson", { a: 1 }) !== requestHash("repository", { a: 1 }));
  check("idempotency key accepted", validIdempotencyKey("abc-123_XYZ:9") === "abc-123_XYZ:9");
  check("short / weird keys rejected", validIdempotencyKey("abc") === null && validIdempotencyKey("bad key with spaces!") === null);
  check("github URL normalised", JSON.stringify(repositoryInputFromBody({ repoUrl: "https://github.com/vercel/next.js/tree/canary" })) === JSON.stringify({ fullName: "vercel/next.js", ref: "canary" }));
  for (const bad of ["http://169.254.169.254/latest/meta-data", "https://gitlab.com/a/b", "file:///etc/passwd", "https://evil.com/github.com/a/b", "../../etc/passwd", "a/b/../../c"]) {
    check(`blocked repo target: ${bad}`, repositoryInputFromBody({ repoUrl: bad }) === null);
  }
  check("lesson with attachment refused", "error" in lessonInputFromBody({ topic: "x", attachmentId: "a1" }));
  check("follow-up lesson refused", "error" in lessonInputFromBody({ topic: "x", priorLesson: { topic: "a", summary: "b" } }));
  const history = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => ({ id: `m${i}`, role: i % 2 ? "user" : "tutor", text: `t${i}` }));
  const li = lessonInputFromBody({ topic: "  Binary   Search. ", messages: history });
  check("named topic keyed on topic alone (normalised, no history)", "input" in li && li.input.question === "binary search" && li.input.messages.length === 0, li);
  const lu = lessonInputFromBody({ userText: "explain binary search", messages: history });
  check("free text keeps only user lines (max 4), no tutor text", "input" in lu && lu.input.messages.every((m) => m.role === "user") && lu.input.messages.length === 4, lu);
}

// ---------------------------------------------------------------------------

async function main() {
  unitTests();
  await startRedis();
  const broker = new JobBroker(BROKER_URL, NS);
  await broker.connect();

  section("admission: idempotency, quotas, dispatcher liveness");
  {
    const u = await newUser();
    const none = await submit(u, "lesson", { mode: "ok" }, randomUUID(), { dispatcherFreshSeconds: 60 });
    check("no live dispatcher → refused (no_dispatcher), nothing stored", none.outcome === "no_dispatcher" && (await count("select count(*) n from async_jobs where user_id=$1", [u])) === 0, none);

    const key = randomUUID();
    const a = await submit(u, "lesson", { mode: "ok", tag: "A" }, key);
    const b = await submit(u, "lesson", { mode: "ok", tag: "A" }, key);
    const c = await submit(u, "lesson", { mode: "ok", tag: "CHANGED" }, key);
    check("first submit created", a.outcome === "created" && a.status === "queued");
    check("same key + same payload → same job", b.outcome === "existing" && b.jobId === a.jobId);
    check("same key + different payload → conflict", c.outcome === "conflict");
    check("job + outbox written together", (await count("select count(*) n from job_outbox where job_id=$1", [a.jobId])) === 1);

    const q = await newUser();
    const lim = { maxOutstandingPerUser: 2 };
    const r1 = await submit(q, "repository", { mode: "ok" }, randomUUID(), lim);
    const r2 = await submit(q, "repository", { mode: "ok" }, randomUUID(), lim);
    const r3 = await submit(q, "repository", { mode: "ok" }, randomUUID(), lim);
    check("outstanding-job quota enforced", r1.outcome === "created" && r2.outcome === "created" && r3.outcome === "too_many_outstanding", [r1.outcome, r2.outcome, r3.outcome]);

    const rate = await newUser();
    const rl = { maxSubmitsPerMinute: 3 };
    const outs = [];
    for (let i = 0; i < 4; i++) outs.push((await submit(rate, "lesson", { mode: "ok", tag: String(i) }, randomUUID(), rl)).outcome);
    check("per-minute rate limit enforced", outs.join(",") === "created,created,created,rate_limited", outs);

    // Concurrent admission can't overshoot the quota.
    const race = await newUser();
    const raced = await Promise.all(
      Array.from({ length: 10 }, (_, i) => submit(race, "lesson", { mode: "ok", tag: `r${i}` }, randomUUID(), { maxOutstandingPerUser: 3 })),
    );
    check("10 concurrent submits, quota 3 → exactly 3 admitted", raced.filter((r) => r.outcome === "created").length === 3);
  }

  // Start the runtime: dispatcher, reconciler, two separate worker pools.
  let dispatcher = startDispatcher({ db, broker, cfg, intervalMs: 50, name: "test-dispatcher" });
  let reconciler = startReconciler({ db, cfg, intervalMs: 300 });
  const handlers = fakeHandlers();
  let aiWorker = startWorker({ db, broker, cfg, handlers, queues: ["ai_generation"], concurrency: 2, name: "test-ai" });
  const repoWorker = startWorker({ db, broker, cfg, handlers, queues: ["repository_analysis"], concurrency: 1, name: "test-repo" });

  section("happy path: queued → running → succeeded");
  {
    const u = await newUser();
    const s = await submit(u, "lesson", { mode: "sleep", ms: 300, tag: "L1" });
    const seen = new Set<string>();
    const j = await waitFor(s.jobId!, u, ["succeeded", "failed"], 10_000, seen);
    check("lesson job succeeded", j?.status === "succeeded", j);
    check("progress 100, stage done", j?.progress === 100 && j?.stage === "done");
    check("result stored and returned", (j?.result as { tag?: string })?.tag === "L1");
    check("intermediate stages were visible", [...seen].some((x) => x.startsWith("stage:generating")), [...seen]);
    const r = await submit(u, "repository", { mode: "sleep", ms: 200, tag: "R1" });
    const rj = await waitFor(r.jobId!, u, ["succeeded", "failed"]);
    check("repository job succeeded on its own queue", rj?.status === "succeeded" && (rj.result as { kind?: string }).kind === "repository");
  }

  section("queue isolation: a long repository job doesn't block lessons");
  {
    const u = await newUser();
    const repo = await submit(u, "repository", { mode: "sleep", ms: 2_500 });
    await waitFor(repo.jobId!, u, ["running"]);
    const t = Date.now();
    const lesson = await submit(u, "lesson", { mode: "sleep", ms: 100 });
    const lj = await waitFor(lesson.jobId!, u, ["succeeded"]);
    const rjNow = await getJob(db, repo.jobId!, u);
    check(`lesson finished in ${Date.now() - t}ms while repo still running`, lj?.status === "succeeded" && rjNow?.status === "running", { lesson: lj?.status, repo: rjNow?.status });
    await waitFor(repo.jobId!, u, ["succeeded"]);
  }

  section("duplicate delivery: extra broker messages never re-run a job");
  {
    const u = await newUser();
    const s = await submit(u, "lesson", { mode: "sleep", ms: 400 });
    for (let i = 0; i < 5; i++) await broker.publish("ai_generation", { v: 1, job_id: s.jobId!, kind: "lesson" });
    const j = await waitFor(s.jobId!, u, ["succeeded"]);
    await sleep(500);
    check("succeeded once", j?.status === "succeeded" && j.attempt === 1, j);
    check("handler executed exactly once despite 6 deliveries", calls.get(s.jobId!) === 1, calls.get(s.jobId!));
    check("exactly one result row", (await count("select count(*) n from async_job_results where job_id=$1", [s.jobId])) === 1);
  }

  section("retries: transient errors back off and recover; budgets are bounded");
  {
    const u = await newUser();
    const s = await submit(u, "lesson", { mode: "fail_n_then_ok", n: 1 });
    const seen = new Set<string>();
    const j = await waitFor(s.jobId!, u, ["succeeded", "failed"], 10_000, seen);
    check("transient failure → retrying → succeeded on attempt 2", j?.status === "succeeded" && j.attempt === 2 && seen.has("retrying"), { j, seen: [...seen] });

    const t0 = Date.now();
    const rl = await submit(u, "lesson", { mode: "rate_limit_then_ok" });
    const rlj = await waitFor(rl.jobId!, u, ["succeeded", "failed"]);
    check(`429 honoured Retry-After then succeeded (${Date.now() - t0}ms)`, rlj?.status === "succeeded" && Date.now() - t0 >= 300, rlj);

    const p = await submit(u, "lesson", { mode: "permanent" });
    const pj = await waitFor(p.jobId!, u, ["failed", "succeeded"]);
    check("permanent error → failed immediately, no retry", pj?.status === "failed" && pj.error_code === "invalid_input" && pj.attempt === 1 && calls.get(p.jobId!) === 1, pj);

    const a = await submit(u, "lesson", { mode: "always_retry" });
    const aj = await waitFor(a.jobId!, u, ["failed", "succeeded"], 15_000);
    check(`always-failing job stops after max_attempts (${cfg.maxAttempts})`, aj?.status === "failed" && aj.attempt === cfg.maxAttempts && calls.get(a.jobId!) === cfg.maxAttempts, aj);

    const warnings: string[] = [];
    const orig = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(" "));
    };
    const x = await submit(u, "lesson", { mode: "throw_unknown" });
    const xj = await waitFor(x.jobId!, u, ["failed", "succeeded"], 15_000);
    console.warn = orig;
    check("unknown error retried then failed as internal_error", xj?.status === "failed" && xj.error_code === "internal_error", xj);
    check("raw exception text never logged", warnings.length > 0 && !warnings.some((w) => w.includes("boom")), warnings.slice(0, 2));
  }

  section("cancellation");
  {
    const u = await newUser();
    await dispatcher.stop(); // hold jobs in "queued"
    const q = await submit(u, "lesson", { mode: "ok" });
    const http = httpDeps();
    const res = await handleCancel(q.jobId!, req(u, "POST"), http);
    const body = (await res.json()) as { status: string };
    check("queued job cancelled immediately", res.status === 202 && body.status === "cancelled");
    dispatcher = startDispatcher({ db, broker, cfg, intervalMs: 50, name: "test-dispatcher" });
    await sleep(600);
    check("cancelled job never executed", !calls.has(q.jobId!) && (await getJob(db, q.jobId!, u))?.status === "cancelled");

    const r = await submit(u, "lesson", { mode: "sleep", ms: 1_500 });
    await waitFor(r.jobId!, u, ["running"]);
    const c2 = (await (await handleCancel(r.jobId!, req(u, "POST"), http)).json()) as { status: string };
    const rj = await waitFor(r.jobId!, u, ["cancelled", "succeeded"]);
    check("running job: cancel requested, stops at next stage boundary", c2.status === "running" && rj?.status === "cancelled" && rj.result === null, { c2, rj });
    check("cancelled job stored no result", (await count("select count(*) n from async_job_results where job_id=$1", [r.jobId])) === 0);
  }

  section("stale run tokens can't overwrite a newer attempt");
  {
    const u = await newUser();
    await dispatcher.stop();
    const s = await submit(u, "repository", { mode: "ok" });
    const a = await claimJob(db, s.jobId!, "repository", 1);
    check("worker A claims", !!a);
    const dup = await claimJob(db, s.jobId!, "repository", 1);
    check("live lease blocks a second claim", dup === null);
    await sleep(1_200);
    const b = await claimJob(db, s.jobId!, "repository", 5);
    check("after expiry worker B claims with a new token", !!b && b.runToken !== a!.runToken && b.attempt === 2);
    check("A's late success is rejected", (await succeedJob(db, s.jobId!, a!.runToken, { by: "A" })) === false);
    check("B's success is accepted", (await succeedJob(db, s.jobId!, b!.runToken, { by: "B" })) === true);
    check("B's success can't be applied twice", (await succeedJob(db, s.jobId!, b!.runToken, { by: "B2" })) === false);
    const j = await getJob(db, s.jobId!, u);
    check("stored result is B's", (j?.result as { by?: string })?.by === "B", j?.result);
    dispatcher = startDispatcher({ db, broker, cfg, intervalMs: 50, name: "test-dispatcher" });
  }

  section("soft time limit");
  {
    const u = await newUser();
    await dispatcher.stop();
    const s = await submit(u, "lesson", { mode: "hang" });
    const out = await runJob(s.jobId!, "lesson", { db, cfg, handlers: fakeHandlers({ softTimeoutMs: 300 }) });
    const j = await getJob(db, s.jobId!, u);
    check("hung handler hits soft limit → retrying with timeout code", out === "retrying" && j?.status === "retrying" && j.error_code === "timeout", { out, j });
    await handleCancel(s.jobId!, req(u, "POST"), httpDeps());
    dispatcher = startDispatcher({ db, broker, cfg, intervalMs: 50, name: "test-dispatcher" });
  }

  section("worker crash (SIGKILL mid-task) → lease expiry → recovered by another worker");
  {
    const u = await newUser();
    await aiWorker.stop(); // only the child consumes ai_generation now
    const child = spawn(process.execPath, [CHILD_BUNDLE], {
      env: { ...process.env, JOBS_DATABASE_URL: DB_URL, JOBS_BROKER_URL: BROKER_URL, JOBS_BROKER_NAMESPACE: NS, TEST_LEASE_SECONDS: "2", TEST_QUEUES: "ai_generation" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise<void>((res) => child.stdout!.on("data", (d) => String(d).includes("CHILD_READY") && res()));
    const s = await submit(u, "lesson", { mode: "sleep", ms: 4_000, tag: "survivor" });
    const running = await waitFor(s.jobId!, u, ["running"]);
    check("child worker picked the job up", running?.status === "running");
    await sleep(300);
    child.kill("SIGKILL");
    const killedAt = Date.now();
    aiWorker = startWorker({ db, broker, cfg, handlers, queues: ["ai_generation"], concurrency: 2, name: "test-ai" });
    // Time until another worker is actually running attempt 2 (the re-run itself then takes the job's 4s).
    let pickupMs = -1;
    for (const until = Date.now() + 20_000; Date.now() < until; ) {
      const cur = await getJob(db, s.jobId!, u);
      if (cur && cur.attempt >= 2 && cur.status === "running") {
        pickupMs = Date.now() - killedAt;
        break;
      }
      if (cur && (cur.status === "succeeded" || cur.status === "failed")) break;
      await sleep(25);
    }
    const j = await waitFor(s.jobId!, u, ["succeeded", "failed"], 20_000);
    const recoveryMs = Date.now() - killedAt;
    check(`crashed job picked up again in ${pickupMs}ms (lease ${cfg.leaseSeconds}s + reconcile 0.3s)`, pickupMs > 0 && pickupMs < cfg.leaseSeconds * 1000 + 2_000, pickupMs);
    check(`job recovered and succeeded on attempt 2 (kill → done ${recoveryMs}ms; lease ${cfg.leaseSeconds}s)`, j?.status === "succeeded" && j.attempt === 2 && (j.result as { tag?: string }).tag === "survivor", j);
    check("exactly one result row after the crash", (await count("select count(*) n from async_job_results where job_id=$1", [s.jobId])) === 1);
    console.log(`  info crash_pickup_ms=${pickupMs} crash_to_done_ms=${recoveryMs}`);
  }

  section("dispatcher crash after publish, before marking published");
  {
    const u = await newUser();
    await dispatcher.stop();
    const s = await submit(u, "lesson", { mode: "sleep", ms: 200 });
    const claimed = await claimOutbox(db, 10, 1);
    const mine = claimed.find((c) => c.jobId === s.jobId);
    await broker.publish("ai_generation", { v: 1, job_id: s.jobId!, kind: "lesson" }); // published, never marked
    check("outbox row claimed by the 'crashed' dispatcher", !!mine);
    await sleep(1_100); // claim lease expires
    dispatcher = startDispatcher({ db, broker, cfg, intervalMs: 50, name: "test-dispatcher" });
    const j = await waitFor(s.jobId!, u, ["succeeded"]);
    await sleep(500);
    check("job ran once despite the duplicate publish", j?.status === "succeeded" && calls.get(s.jobId!) === 1, { j, calls: calls.get(s.jobId!) });
    check("outbox eventually marked published", (await count("select count(*) n from job_outbox where job_id=$1 and published_at is null", [s.jobId])) === 0);
  }

  section("lost broker message → reconciler republishes");
  {
    const u = await newUser();
    await dispatcher.stop();
    const s = await submit(u, "lesson", { mode: "ok" });
    await pool.query("update job_outbox set published_at = now() where job_id = $1", [s.jobId]); // "published", message lost
    dispatcher = startDispatcher({ db, broker, cfg, intervalMs: 50, name: "test-dispatcher" });
    const t = Date.now();
    const j = await waitFor(s.jobId!, u, ["succeeded"], 10_000);
    check(`stale queued job recovered (${Date.now() - t}ms, stale threshold ${cfg.reconcileStaleSeconds}s)`, j?.status === "succeeded", j);
  }

  section("poison broker message doesn't stall the queue");
  {
    const u = await newUser();
    const raw = new JobBroker(BROKER_URL, NS);
    await raw.connect();
    // Bypass publish() typing to inject garbage.
    await (raw as unknown as { publisher: { lPush(k: string, v: string): Promise<number> } }).publisher.lPush(raw.queueKey("ai_generation"), "{not json");
    await (raw as unknown as { publisher: { lPush(k: string, v: string): Promise<number> } }).publisher.lPush(raw.queueKey("ai_generation"), JSON.stringify({ v: 1, job_id: randomUUID(), kind: "lesson" }));
    await raw.close();
    const s = await submit(u, "lesson", { mode: "ok" });
    const j = await waitFor(s.jobId!, u, ["succeeded"]);
    check("next real job still processed", j?.status === "succeeded");
  }

  section("broker restart: accepted jobs wait in Postgres and complete after");
  {
    const u = await newUser();
    await stopRedis();
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push((await submit(u, "lesson", { mode: "ok", tag: `b${i}` })).jobId!);
    await sleep(800);
    const stillQueued = await Promise.all(ids.map((id) => getJob(db, id, u)));
    check("submits accepted while broker down (API never touches the broker)", stillQueued.every((j) => j?.status === "queued"), stillQueued.map((j) => j?.status));
    await startRedis();
    const done = await Promise.all(ids.map((id) => waitFor(id, u, ["succeeded"], 20_000)));
    check("all completed after broker came back", done.every((j) => j?.status === "succeeded"), done.map((j) => j?.status));
  }

  section("HTTP contract + authorization");
  {
    const owner = await newUser();
    const other = await newUser();
    const http = httpDeps();

    const off = await handleSubmit("repository", req(owner, "POST", { repoUrl: "a/b" }, randomUUID()), { ...http, cfg: { ...cfg, repositoryJobsEnabled: false } });
    check("flag off → 404 (client falls back to sync)", off.status === 404);
    check("no auth → 401", (await handleSubmit("repository", req(null, "POST", { repoUrl: "a/b" }, randomUUID()), http)).status === 401);
    check("missing Idempotency-Key → 400", (await handleSubmit("repository", req(owner, "POST", { repoUrl: "a/b" }), http)).status === 400);
    check("non-GitHub target → 400", (await handleSubmit("repository", req(owner, "POST", { repoUrl: "http://10.0.0.1/x/y" }, randomUUID()), http)).status === 400);
    check("lesson with attachment → 400", (await handleSubmit("lesson", req(owner, "POST", { topic: "x", attachmentId: "a" }, randomUUID()), http)).status === 400);

    const before = await count("select count(*) n from async_jobs where user_id=$1", [owner]);
    const hit = await handleSubmit("lesson", req(owner, "POST", { topic: "cached topic", messages: [] }, randomUUID()), http);
    const hitBody = (await hit.json()) as { cached?: boolean; job_id?: unknown };
    check("full cache hit → 200 with result, no job, no worker", hit.status === 200 && hitBody.cached === true && hitBody.job_id === null && (await count("select count(*) n from async_jobs where user_id=$1", [owner])) === before);

    const key = randomUUID();
    const created = await handleSubmit("repository", req(owner, "POST", { repoUrl: "https://github.com/acme/widgets" }, key), http);
    const cb = (await created.json()) as { job_id: string; status: string; status_url: string };
    check("submit → 202 with job id + status URL", created.status === 202 && cb.status === "queued" && cb.status_url === `/api/jobs/${cb.job_id}`, cb);
    const again = await handleSubmit("repository", req(owner, "POST", { repoUrl: "https://github.com/acme/widgets" }, key), http);
    check("retry with same key → 200, same job", again.status === 200 && ((await again.json()) as { job_id: string }).job_id === cb.job_id);
    const conflict = await handleSubmit("repository", req(owner, "POST", { repoUrl: "https://github.com/acme/other" }, key), http);
    check("same key, different body → 409", conflict.status === 409);

    const view = await handleGet(cb.job_id, req(owner, "GET"), http);
    const vb = (await view.json()) as Record<string, unknown>;
    check("owner can read status", view.status === 200 && vb.job_id === cb.job_id);
    check("status never exposes user id, input or run token", !("user_id" in vb) && !("input_ref" in vb) && !("run_token" in vb), Object.keys(vb));
    check("other user → 404 on status", (await handleGet(cb.job_id, req(other, "GET"), http)).status === 404);
    check("other user → 404 on cancel", (await handleCancel(cb.job_id, req(other, "POST"), http)).status === 404);
    check("other user's cancel didn't touch it", (await getJob(db, cb.job_id, owner))?.cancel_requested === false);
    check("unknown id → 404", (await handleGet(randomUUID(), req(owner, "GET"), http)).status === 404);
    check("malformed id → 404", (await handleGet("../../etc", req(owner, "GET"), http)).status === 404);
    const list = (await (await handleList(req(owner, "GET", undefined, undefined, "?kind=repository"), http)).json()) as { jobs: Array<{ job_id: string }> };
    check("owner's job list includes it (resume after refresh)", list.jobs.some((j) => j.job_id === cb.job_id));
    const otherList = (await (await handleList(req(other, "GET", undefined, undefined, "?kind=repository"), http)).json()) as { jobs: unknown[] };
    check("other user's list is empty", otherList.jobs.length === 0);
    await handleCancel(cb.job_id, req(owner, "POST"), http);

    const u2 = await newUser();
    const s = await submit(u2, "lesson", { mode: "sleep", ms: 300 });
    const mid = (await (await handleGet(s.jobId!, req(u2, "GET"), http)).json()) as { result: unknown; status: string };
    check("no result exposed before success", mid.result === null && mid.status !== "succeeded");
  }

  section("load sanity: 200 jobs, mixed kinds, all reach a terminal state");
  {
    const users = await Promise.all(Array.from({ length: 20 }, () => newUser()));
    // Production-like ratio: stale threshold longer than the backlog drains in.
    await reconciler.stop();
    reconciler = startReconciler({ db, cfg: { ...cfg, reconcileStaleSeconds: 30 }, intervalMs: 300 });
    const requeuedBefore = jobMetricsSnapshot().reconciled.requeued;
    const t = Date.now();
    const subs = await Promise.all(
      Array.from({ length: 200 }, (_, i) => submit(users[i % 20]!, i % 4 === 0 ? "repository" : "lesson", { mode: "sleep", ms: 20, tag: String(i) })),
    );
    const ids = subs.map((s, i) => ({ id: s.jobId!, u: users[i % 20]! }));
    const done = await Promise.all(ids.map((x) => waitFor(x.id, x.u, ["succeeded", "failed"], 60_000)));
    check(`200 jobs succeeded in ${Date.now() - t}ms`, done.every((j) => j?.status === "succeeded"), done.filter((j) => j?.status !== "succeeded").length);
    check("no job ran twice", ids.every((x) => calls.get(x.id) === 1));
    const republished = jobMetricsSnapshot().reconciled.requeued - requeuedBefore;
    check(`backlog not mistaken for lost messages (${republished} republished)`, republished === 0, republished);
  }

  section("/stats overview");
  {
    const o = await jobOverview(db);
    check("overview counts last-hour successes", (o.last_hour["lesson:succeeded"] ?? 0) > 100, o.last_hour);
    check("overview has timings", (o.timing_last_hour.lesson?.n ?? 0) > 0 && o.timing_last_hour.lesson!.exec_p95 >= o.timing_last_hour.lesson!.exec_p50, o.timing_last_hour.lesson);
    check("overview lists error codes", (o.errors_last_hour.invalid_input ?? 0) >= 1, o.errors_last_hour);
    check("overview lists live dispatcher + workers", o.runtimes.some((r) => r.role === "dispatcher" && r.age_seconds < 30) && o.runtimes.some((r) => r.role === "worker"), o.runtimes);
  }

  section("no permanently stuck jobs");
  {
    await sleep(2_500);
    const stuck = await count("select count(*) n from async_jobs where status = 'running' and lease_expires_at < now() - interval '5 seconds'");
    check("no running job with a long-expired lease", stuck === 0, stuck);
  }

  console.log("\nworker metrics:", JSON.stringify(jobMetricsSnapshot()));
  await Promise.allSettled([dispatcher.stop(), reconciler.stop(), aiWorker.stop(), repoWorker.stop()]);
  await broker.close();
  await stopRedis();
  await pool.end();
  console.log(failures ? `\n${failures} FAILED, ${passes} passed` : `\nall ${passes} async-job checks passed`);
  process.exit(failures ? 1 : 0);
}

// ---------------------------------------------------------------------------

function httpDeps(): JobsHttpDeps {
  return {
    getUser: async (r) => {
      const id = r.headers.get("x-test-user");
      return id ? { id, username: "t", email: null } : null;
    },
    db,
    cfg,
    peekLesson: async (input) => (input.question === "cached topic" ? { turn: { say: "hi" }, whiteboard: { items: [] } } : null),
  };
}

function req(userId: string | null, method: string, body?: unknown, idemKey?: string, query = "") {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (userId) headers["x-test-user"] = userId;
  if (idemKey) headers["idempotency-key"] = idemKey;
  return new Request(`http://test.local/api/jobs${query}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

main().catch(async (e) => {
  console.error(e);
  await stopRedis().catch(() => {});
  process.exit(1);
});
