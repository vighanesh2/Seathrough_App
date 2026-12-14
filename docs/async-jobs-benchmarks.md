# Background jobs: benchmark report

Measured 2026-12-13. Reproduce with `npm run bench:jobs` (mocked) and
`npm run bench:jobs -- --real --sync-url http://localhost:3000` (real providers). Raw JSON comes from
`BENCH_OUT=<file>`.

**Environment:** Apple M1 Pro (10 cores, 16 GB), Node 22.22, local PostgreSQL 16 (direct `pg`), local
Redis 8 (AOF, noeviction). Everything ran on one machine, so there's no network latency between the API,
DB and broker. In production the API goes through Supabase PostgREST, which will add latency to submit
and status calls. These numbers don't measure that.

## 1. Mocked providers (queue machinery only)

Fake handlers sleep for a fixed mean with ±30 % jitter: **lesson ≈ 1.5 s, repository ≈ 4 s**. These are
scaled down; the real jobs take longer. Each simulated user submits one job at the same moment (75 %
lessons, 25 % repositories). One run per cell. **These results say nothing about model speed.**

| Worker pool | Users | Submit p95 (ms) | Lesson queue wait p50/p95 (ms) | Lesson end-to-end p50/p95 (ms) | Repo end-to-end p50/p95 (ms) | Throughput (jobs/min) | Failed |
|---|---|---|---|---|---|---|---|
| ai=1, repo=1 | 1 | 5 | 25 / 25 | 1,795 / 1,795 | – | 33 | 0 |
| ai=1, repo=1 | 10 | 8 | 5,751 / 11,098 | 6,872 / 12,459 | 3,973 / 7,627 | 48 | 0 |
| ai=1, repo=1 | 50 | 17 | 26,812 / 54,233 | 28,009 / 55,676 | 26,222 / 52,527 | 52 | 0 |
| ai=1, repo=1 | 100 | 20 | 55,507 / 104,345 | 56,653 / 106,166 | 53,997 / 99,515 | 54 | 0 |
| ai=2, repo=1 (spec default) | 1 | 2 | 22 / 22 | 1,207 / 1,207 | – | 50 | 0 |
| ai=2, repo=1 | 10 | 6 | 1,784 / 4,435 | 3,070 / 6,012 | 3,534 / 8,200 | 73 | 0 |
| ai=2, repo=1 | 50 | 16 | 13,236 / 26,481 | 14,966 / 27,699 | 23,030 / 51,255 | 59 | 0 |
| ai=2, repo=1 | 100 | 24 | 27,841 / 53,945 | 29,797 / 55,244 | 48,286 / 95,103 | 61 | 0 |
| ai=8, repo=4 | 1 | 2 | 22 / 22 | 1,529 / 1,529 | – | 39 | 0 |
| ai=8, repo=4 | 10 | 7 | 29 / 30 | 1,659 / 1,901 | 3,345 / 4,935 | 122 | 0 |
| ai=8, repo=4 | 50 | 17 | 2,758 / 5,821 | 4,232 / 7,729 | 8,349 / 12,626 | 238 | 0 |
| ai=8, repo=4 | 100 | 10 | 6,649 / 13,002 | 8,204 / 14,467 | 14,489 / 26,902 | 216 | 0 |

Synchronous baseline with the same mocked latencies (each HTTP request held open for the job's duration):

| Users | Request held p50/p95 (ms) | Concurrent provider calls |
|---|---|---|
| 1 | 1,332 / 1,332 | 1 |
| 10 | 1,575 / 4,785 | 10 |
| 50 | 1,650 / 4,639 | 50 |
| 100 | 1,626 / 4,467 | 100 |

**What this shows:**
- **Submission stays fast.** p95 was 2–24 ms at up to 100 simultaneous users, and the request returns as
  soon as the job is stored.
- **Dispatch overhead is small.** Queue wait is about 22–30 ms on an idle pool (outbox → broker → claim).
- **Waiting depends on pool size, as expected.** With 2 lesson slots and 75 queued lessons, the last one
  waits about 54 s. With 8 slots that drops to about 13 s.
- **The queue turns extra users into waiting time.** The sync baseline looks faster only because it
  assumes the provider takes 100 simultaneous calls with no slowdown. In reality Groq's free tier allows
  about 8k tokens per minute, and the throttled real run below shows what happens then.
- **Queues stay separate.** Lessons and repositories run on different pools, and the integration test
  confirms a 2.5 s repository job doesn't block a lesson.
- **Nothing was lost.** 0 failed jobs across 483 mocked jobs, and the test suite's 200-job run had no
  duplicate executions.

## 2. Real providers (Groq + GitHub), small sample

Sync means the existing endpoints the UI calls today, on the dev server. Async means the same services in
an in-process worker (ai=2, repo=1). The runs were interleaved with 65 s pauses so each started inside a
fresh Groq token window. The lesson cache was disabled. **n = 2 per cell, which is too small for
percentiles; individual runs are listed.**

| Path | Run | Result | Submit | Queue wait | Execution | End-to-end |
|---|---|---|---|---|---|---|
| Sync intake (`/api/vibe-know/intake`) | 1, cold | 200 | – | – | – | 1,891 ms |
| Async intake (repository job) | 1, cold | succeeded | 12 ms | 42 ms | 1,675 ms | 1,725 ms |
| Sync lesson (`/turn` plan + `/whiteboard`) | 1 | 200/200 | – | – | – | 1,856 ms |
| Sync lesson | 2 | 200/200 | – | – | – | 1,840 ms |
| Async lesson (lesson job) | 1 | succeeded | 2 ms | 23 ms | 3,093 ms | 3,139 ms |
| Async lesson | 2 | succeeded | 9 ms | 54 ms | 3,372 ms | 3,433 ms |

- The second intake run on each path (653 ms sync, 549 ms async) reused that process's 8-minute
  in-memory repo cache, because a bug in the benchmark reused the same repo (since fixed: the script now uses four distinct repos), so it's excluded as not comparable.
- In this run the async lessons took about 1.3–1.6 s longer to execute than the sync ones. The topics
  differed slightly ("X basics" for async, so neither side could reuse the other's work), and model latency
  varies between calls. With n = 2 I can't attribute the difference to the queue: the queue's own cost is
  the submit plus queue-wait columns, 25–63 ms.
- An earlier **unpaced** run (sync, then async, back to back) hit Groq's limit (`429 … TPM: Limit 8000`).
  Lesson execution rose to 49–60 s, and three concurrent lessons on two slots took up to 130 s end to end.
  On this tier, provider quota is the bottleneck, not the queue. That's why worker concurrency should start
  low and be sized to the quota.

## 3. Failure recovery (from `npm run test:jobs`)

| Scenario | Measured |
|---|---|
| Worker SIGKILLed mid-task → another worker running attempt 2 | 1.7–2.1 s with a 2 s test lease and 0.3 s reconcile interval. Expected in production: up to `JOBS_LEASE_SECONDS` (60) + reconcile interval (15) ≈ 75 s |
| Lost broker message → republished | 1.4 s with a 1 s test threshold. Production default is 300 s |
| Broker down during submit | Submits accepted (the API never touches the broker); all completed after restart |
| Duplicate deliveries (6 per job) | Handler ran once, one result row |

## Not measured

- Production topology (Vercel → PostgREST → Supabase, Railway worker → managed Redis) and real end-to-end
  timeout rates at scale.
- Worker CPU and RAM under load (single-machine runs, no per-process sampling).
- Cost per job. LLM calls are logged per attempt to `llm_requests` (feature `job:*`), but a cost report
  needs production traffic.
