# Background jobs (repository analysis and long-form lessons)

Implements phases A–D of `SeeThrough_Async_Task_Queues_Implementation.md`. See
`docs/adr/0001-background-jobs-node-workers.md` for why the workers are Node rather than Celery. Phase E
(batched indexing, SSE, document ingestion queues) is not built.

```
Browser ──POST /api/jobs/{lessons|repositories}──▶ Next route (auth, validate, cache peek)
   │                                                 │ one SQL call: job + outbox row (atomic)
   │                                                 ▼
   │                                         Postgres (async_jobs, job_outbox, async_job_results)
   │                                                 ▲   │ dispatcher: FOR UPDATE SKIP LOCKED
   └──GET /api/jobs/:id (poll, backoff)──────────────┘   ▼
                                                Redis broker (job ids only)
                                               ai_generation │ repository_analysis
                                                        ▼          ▼
                                               Node workers (existing TS services)
                                               claim → stages + lease heartbeats → result/retry/fail
```

## What runs in the background

| Kind | Queue | Wraps (unchanged) | Stages |
|---|---|---|---|
| `repository` | `repository_analysis` | `getCachedRepoSourceFiles` + `planVibeKnowIntake` ("Check your code" intake) | validating_input → fetching_repository → analyzing_repository → saving_result |
| `lesson` | `ai_generation` | `cachedPlanTurn` + `cachedWhiteboard` (Smart Tutor plan + whiteboard through the Redis lesson cache) | validating_context → generating_lesson → generating_whiteboard → saving_result |

Interactive chat, greeting, clarifying questions, mid-lesson asides, speech, follow-ups and lessons from
attached documents all stay on their existing synchronous and streaming paths. Attachments live in the
web process's memory, so a worker can't see them.

Cache integration: `POST /api/jobs/ai-tutor` first peeks at the lesson cache (read only). A full plan +
whiteboard hit returns **200 with the result and creates no job**. On a miss, the worker goes through the
same `withLessonCache` calls as the sync routes, so it re-checks the cache and shares the stampede guard
and privacy rules.

## HTTP API

All routes require `Authorization: Bearer <supabase access token>`. Responses are `no-store`.

| Route | Result |
|---|---|
| `POST /api/jobs/repositories` body `{repoUrl}` | **202** `{job_id, status:"queued", status_url}` · 200 same job for a repeated `Idempotency-Key` · 400 not a github.com repo · 409 key reused with a different body · 429 quota/rate (`Retry-After`) · 503 no live dispatcher · 404 flag off |
| `POST /api/jobs/ai-tutor` body = the `/api/voice-tutor/turn` plan body | **200** `{job_id:null, cached:true, result}` on a cache hit, otherwise as above. 400 for attachments or follow-ups |
| `GET /api/jobs/:id` | `{job_id, kind, status, stage, progress, attempt, max_attempts, error_code, next_retry_at, cancel_requested, created_at, started_at, completed_at, updated_at, result}`. `result` is only set when `succeeded`. **404** for missing *and* other users' jobs |
| `POST /api/jobs/:id/cancel` | 202 `{status}`: `cancelled` straight away if queued/retrying; `running` means the worker stops at its next stage boundary. Provider calls already in flight are not cancelled |
| `GET /api/jobs?kind=&active=1` | The caller's recent jobs (resume after a refresh) |
| `GET /api/admin/jobs` (admin cookie) | Queue depth and oldest age by kind/status |

`Idempotency-Key` (8–128 chars) is required on submit. The client generates one per logical submission.

Statuses: `queued → running → succeeded | failed | cancelled`, with `running → retrying → running` for
transient errors. Error codes are sanitised (`invalid_input`, `repository_private`, `repository_unavailable`,
`provider_rate_limited`, `provider_unavailable`, `timeout`, `worker_lost`, `attempts_exhausted`,
`internal_error`). Raw exceptions are never returned or logged.

## Guarantees and how they're enforced

- **Atomic submit + admission.** `job_submit` takes a per-user advisory lock, then checks idempotency, the
  outstanding-job quota (default 3), the per-minute rate (default 10) and dispatcher liveness, and inserts
  the job and its outbox row in one transaction.
- **Publication.** The dispatcher claims due outbox rows with `SKIP LOCKED` and a claim lease, publishes the
  ids, then marks them published. A crash after publishing produces a duplicate, never a lost message.
- **Duplicates are harmless.** `job_claim` is a conditional update that issues a fresh `run_token`. Every
  later write (heartbeat, succeed, retry, fail, cancel) is conditional on that token, so a stale worker
  can't overwrite a newer attempt. The first result write wins.
- **Retries.** Transient errors (429, 5xx, network, timeouts, unknown errors) use exponential backoff with
  jitter (5–120 s), honour `Retry-After` up to the cap, and stop at `max_attempts` (default 4). The next
  attempt is scheduled as a due outbox row in the same SQL statement. Validation, private-repo and 4xx
  errors fail immediately. There are no framework auto-retries on top.
- **Crash recovery.** The lease (60 s) is renewed every 20 s and at each stage. The reconciler (every 15 s)
  moves expired leases to `retrying`, or `failed/worker_lost` once the budget is spent, and republishes
  jobs whose message was lost (no pending outbox row, last publish older than 300 s).
- **Soft time limit.** Lessons 270 s, repositories 1,500 s, then a bounded retry with code `timeout`. A truly
  hung process is covered by lease expiry.
- **Isolation.** Separate queues and worker pools, so a long repository job can't starve lessons.
- **Security.** Ownership is checked in SQL on every read and cancel. The tables have RLS on and no
  policies, and execute is revoked from `anon`/`authenticated` (service role only). Inputs are minimal
  (`{fullName, ref}` or the lesson question plus up to 4 student lines). There are no tokens in the broker.
  Only github.com repo URLs are accepted. Broker payloads are JSON and the queue comes from the job kind,
  never from the client.
- **Model-call attribution.** Worker LLM calls are logged to `llm_requests` against the job owner, the same
  as a request would be (feature `job:lesson` / `job:repository`).

## Frontend

- `src/lib/jobs/client.ts`: `runBackgroundJob(kind, body, {signal, onUpdate, resumeKey})` submits once with a
  stable key and polls (1 s → ×1.4 → 5 s, ±20 % jitter). It handles 429/503/network errors with backoff,
  and stops polling (not the job) on abort. It remembers the active job in `sessionStorage` so a refresh
  reattaches instead of resubmitting. When the background path can't take the request (flag off, signed
  out, 401/404/429/503, unsupported input) it returns `unavailable` and **the caller uses the original sync
  endpoint**.
- `useBackgroundJobProgress` turns updates into stage labels ("Waiting for a free worker…",
  "Downloading the repository…", "Hit a snag — retrying (attempt 2)…"). There are no fake percentages.
- **Check your code intake** shows those labels in its loading view (an `aria-live` status).
- **Smart Tutor** plan requests (not attachments or follow-ups) use a lesson job. The whiteboard the job
  built is handed to the next `requestWhiteboard` call when the plan is unchanged. The existing "Preparing
  your lesson…" UI is unchanged.

## Running it

```bash
# 1. Database: run docs/supabase/012_async_jobs.sql in the Supabase SQL editor (safe to re-run).
# 2. Broker: a dedicated Redis, not the lesson cache.
redis-server --port 6380 --appendonly yes --maxmemory-policy noeviction --daemonize yes
# 3. .env: JOBS_BROKER_URL=redis://localhost:6380/0, ASYNC_*_JOBS_ENABLED=true, NEXT_PUBLIC_ASYNC_*_JOBS=1
# 4. Worker (separate terminal or service): dispatcher + reconciler + both queues
npm run worker
# or split into independent pools:
npm run worker -- --queues none                                   # dispatcher + reconciler
npm run worker -- --queues ai_generation --concurrency 2 --no-dispatcher --no-reconciler
npm run worker -- --queues repository_analysis --concurrency 1 --no-dispatcher --no-reconciler
```

Several dispatchers or reconcilers can run at once safely (`SKIP LOCKED`), but one of each is enough.
Workers shut down gracefully on SIGTERM: they stop pulling and finish in-flight jobs (30 s cap); anything
cut off is recovered through its lease.

### Deployment (Railway)

Add a second Railway service from the same repo/Dockerfile with start command
`npm run worker -- --concurrency 2`. It needs the same env as the web service plus `JOBS_BROKER_URL`
(private networking, TLS/auth, `noeviction`, AOF on, its own instance). Optionally set `JOBS_DATABASE_URL`
to the Supabase pooler. The web app can stay on Vercel: the API only writes to Postgres and never talks to
the broker. Begin with low concurrency and watch Groq's quota: the free tier is about 8k tokens/minute,
which is roughly one to two lessons a minute in total.

## Rollout and rollback

1. Run the migration. Deploy with all flags off: no behaviour change (job routes return 404).
2. Start the worker service, then confirm `GET /api/admin/jobs` responds and worker logs show `[worker] started`.
3. Turn on `ASYNC_REPOSITORY_JOBS_ENABLED` + `NEXT_PUBLIC_ASYNC_REPOSITORY_JOBS=1`, then the lesson pair.
4. **Rollback:** unset the `NEXT_PUBLIC_*` flags, and the UI goes back to the sync endpoints straight away.
   Keep the worker running until `GET /api/admin/jobs` shows no queued/running jobs (drain), then turn off
   the server flags. Queued jobs persist in Postgres, so a restarted worker picks them up. Turning off the
   server flags first is also safe: clients get 404 and fall back to sync.
5. To replay a failed job, an operator resubmits it with a new key. Failed rows stay in `async_jobs` as the
   dead-letter record.

## Tests and benchmarks

- `npm run test:jobs`: 96 checks against a disposable Postgres 16 with the real migration (applied twice),
  a broker Redis the test restarts, in-process worker pools and a separate worker process killed with
  SIGKILL. Providers are faked. Covers state transitions, idempotency, quotas (including concurrent
  admission), queue isolation, duplicate delivery, retries/backoff/Retry-After/budgets, permanent errors,
  cancellation (queued and running), stale run tokens, soft timeouts, worker crash recovery, dispatcher
  crash after publish, lost messages, poison messages, broker restart, HTTP contract and cross-user access,
  log redaction, and a 200-job load sanity run.
- `npm run bench:jobs` (mocked) and `npm run bench:jobs -- --real --sync-url http://localhost:3000`
  (small real sample). Results are in `docs/async-jobs-benchmarks.md`.

## Known limitations

- Commit SHAs aren't pinned. Repository jobs store `{fullName, ref}` and the existing fetcher resolves the
  branch when it runs. Private repos aren't supported, the same as the existing tool.
- Cancellation is cooperative at stage boundaries. The existing services don't take an `AbortSignal`, so an
  in-flight model or GitHub call runs to completion (its result is discarded).
- Worker counters are per process (logs + `jobMetricsSnapshot`). Queue depth and age come from
  `GET /api/admin/jobs`. Alerting is not wired up.
- The HTTP layer is tested through its handler functions with a fake auth function. Real Supabase auth
  and PostgREST weren't exercised end to end, because the migration isn't applied to the project database.
- The frontend integration is typechecked but not covered by automated UI tests (this repo has no UI test
  runner).
- No SSE yet; polling only (phase E).
