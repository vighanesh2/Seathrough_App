# SeeThrough — asynchronous task queues

## Objective and scope

Move long-running AI whiteboard generation, GitHub repository analysis, and eventually course-document processing into persistent background workers. Preserve existing user-facing behavior, including streaming where already available. Return a job identifier promptly for long-running requests; allow users to reconnect, view progress and retrieve results. Use the existing Python backend, Next.js frontend and PostgreSQL/Supabase database. Celery with a Redis broker is the proposed implementation, not an assumption about the existing codebase.

## 1. Instructions for the coding agent

1. Inspect the existing generation endpoints, streaming implementation, authentication, repository indexing, database migrations, Redis caching module and deployment platform. Identify whether the Python API is FastAPI or another framework; adapt the examples accordingly.
2. Reuse the existing services and data models. Do not rewrite the AI generation or repository parsing logic. Identify async client lifecycle, existing retry behavior and transaction boundaries.
3. Implement in phases: repository jobs first, then long-form AI lessons, then course-document ingestion. Keep interactive chat on its existing streaming path unless queue-based streaming can preserve responsiveness. Protect each rollout with feature flags.
4. Do not add Celery, a second worker system or a new database if a suitable existing job framework already exists; document the decision. Do not invent performance measurements.

## 2. Architecture

```mermaid
flowchart TD
    UI[Next.js frontend] --> API[Python API: authentication and cache lookup]
    API -->|cache hit| UI
    API -->|transaction| DB[(PostgreSQL: jobs and outbox)]
    DB --> PUB[Outbox dispatcher]
    PUB --> Q[(Redis broker)]
    Q --> AI[AI generation workers]
    Q --> REPO[Repository analysis workers]
    Q --> DOC[Document ingestion workers: later]
    AI --> DB
    REPO --> DB
    DOC --> DB
    AI --> CACHE[(Separate Redis explanation cache)]
    UI -->|poll or SSE| API
    API --> DB
```

Redis is the broker, Celery is the task execution framework, workers are independently running Python processes, PostgreSQL is the durable source of truth for jobs and generated results. Do not use an in-process thread or FastAPI BackgroundTasks as the only mechanism for recoverable work. Use separate broker and cache Redis instances in production: eviction is appropriate for cache entries but can lose broker data. Different Redis logical databases on the same instance do not isolate memory or eviction. Broker should use a deliberate persistence/backup policy, noeviction, private networking, TLS/auth as supported, capacity monitoring and alerts. Even with persistence, Redis is not a guarantee against every data-loss scenario; reconciliation is required.

## 3. Local infrastructure and Celery configuration

Install the Celery Redis transport using the project's dependency manager, e.g. `pip install 'celery[redis]'`; pin a tested version in the lockfile. Verify the Redis provider supports the normal Redis protocol and Celery/Kombu commands (an HTTP-only Redis API is not enough).

Local example (if an explanation cache already uses port 6379):

```bash
docker run -d --name seethrough-broker \
  -p 127.0.0.1:6380:6379 \
  -v seethrough-broker-data:/data \
  redis:7-alpine redis-server --appendonly yes --maxmemory-policy noeviction
```

```dotenv
CELERY_BROKER_URL=redis://localhost:6380/0
ASYNC_REPOSITORY_JOBS_ENABLED=false
ASYNC_LESSON_JOBS_ENABLED=false
```

Inside Docker Compose use the service hostname and container port instead of localhost. Do not publish broker ports publicly. Keep credentials server-side.

Proposed layout (adapt to repository conventions):

```text
backend/app/
  celery_app.py
  api/jobs.py
  tasks/lessons.py
  tasks/repositories.py
  services/jobs.py
  services/outbox.py
  services/generation.py       # existing service
  services/repository.py       # existing service
  tests/
```

```python
# app/celery_app.py
import os
from celery import Celery
from kombu import Queue

celery_app = Celery(
    'seethrough',
    broker=os.environ['CELERY_BROKER_URL'],
    include=['app.tasks.lessons', 'app.tasks.repositories'],
)
celery_app.conf.update(
    task_queues=(Queue('ai_generation'), Queue('repository_analysis')),
    task_routes={
        'seethrough.generate_lesson': {'queue': 'ai_generation'},
        'seethrough.analyze_repository': {'queue': 'repository_analysis'},
    },
    task_serializer='json',
    accept_content=['json'],
    task_ignore_result=True,  # application stores durable state in PostgreSQL
    worker_prefetch_multiplier=1,
    broker_connection_retry_on_startup=True,
    broker_transport_options={'visibility_timeout': 3600},
    task_publish_retry=True,
    task_publish_retry_policy={'max_retries': 3, 'interval_start': 0, 'interval_step': 0.5, 'interval_max': 1},
)
```

The example visibility timeout exceeds proposed hard task limits below. Adjust to actual bounded workloads; long visibility timeouts delay crash recovery. Start two independent worker pools:

```bash
celery -A app.celery_app:celery_app worker -Q ai_generation -n ai@%h --concurrency=2 --loglevel=INFO
celery -A app.celery_app:celery_app worker -Q repository_analysis -n repo@%h --concurrency=1 --loglevel=INFO
```

Run the API, outbox dispatcher, workers and Redis as separate services. Begin with low concurrency and measure provider quotas, memory and CPU; do not interpret concurrency as user capacity. Use Linux containers for deployment. Do not run workers as ephemeral Next.js/serverless functions.

## 4. Durable job model

Adapt this schema to the existing user/workspace types and migration conventions. A job is owned by a user and optionally a workspace; use appropriate foreign keys and row-level security if exposed through Supabase. Default to server-side access via authorized API routes. Store minimal inputs or references to existing records, not credentials or entire repositories.

```sql
create table async_jobs (
  id uuid primary key,
  user_id uuid not null,
  workspace_id uuid,
  kind text not null check (kind in ('lesson', 'repository', 'document')),
  status text not null check (status in (
    'queued','running','retrying','succeeded','failed','cancelled')),
  stage text,
  progress smallint not null default 0 check (progress between 0 and 100),
  input_ref jsonb not null,
  idempotency_key text not null,
  request_hash text not null,
  attempt_count integer not null default 0,
  run_token uuid,
  lease_expires_at timestamptz,
  heartbeat_at timestamptz,
  cancel_requested_at timestamptz,
  next_retry_at timestamptz,
  result_ref jsonb,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  unique (user_id, kind, idempotency_key)
);
create index async_jobs_user_created_idx on async_jobs(user_id, created_at desc);
create index async_jobs_recovery_idx on async_jobs(status, lease_expires_at);
create table job_outbox (
  id uuid primary key,
  job_id uuid not null references async_jobs(id),
  available_at timestamptz not null default now(),
  published_at timestamptz,
  attempts integer not null default 0,
  created_at timestamptz not null default now()
);
create index job_outbox_pending_idx on job_outbox(available_at) where published_at is null;
```

The API writes both the job and its initial outbox message within one transaction. An independent dispatcher selects due messages using a bounded claim/lease or `FOR UPDATE SKIP LOCKED`, publishes the task with only the job ID, then records publication. Use bounded broker I/O; do not hold long transactions. A crash after publish but before marking published may send duplicates. The worker must be idempotent. Do not treat Celery task IDs as a deduplication guarantee. Periodically reconcile stale queued and running jobs and republish when appropriate (bounded attempts and alerting). Store final lessons and repository artifacts through the existing storage layer; write result reference and success state atomically where possible. If artifacts live outside PostgreSQL, use deterministic object keys or staged uploads and cleanup.

## 5. HTTP API contract

- `POST /api/jobs/lessons`: validate authenticated user, permissions, quota, input; check explanation cache first. For a valid hit return 200 with lesson/result reference. For a miss create job/outbox and return 202 with job ID and status URL. Preserve old endpoint through feature flag or versioned contract.
- `POST /api/jobs/repositories`: validate repository ownership/access and allowed URL/ref; resolve the commit SHA where practical; create job/outbox. Return 202.
- `GET /api/jobs/{id}`: authorize ownership/workspace access on every read; return status, stage, progress, timestamps, sanitized error code and authorized result reference when available. Use 404 for absent/inaccessible jobs. Never expose raw exceptions or provider credentials.
- `POST /api/jobs/{id}/cancel`: set cancellation intent; queued jobs may be cancelled immediately using a conditional transaction; running jobs check at safe boundaries and stop cooperatively. Do not promise cancellation of an already dispatched provider request. Resolve success/cancellation races using atomic state transitions.
- Require a client-generated `Idempotency-Key` per logical submission; repeated requests with identical key and request hash return the existing job, changed payload returns 409. Apply rate limits and per-user outstanding-job quotas before admitting new work, with atomic admission where needed.

Example queued response:

```json
{"job_id":"example-uuid","status":"queued","status_url":"/api/jobs/example-uuid"}
```

Example status:

```json
{"job_id":"example-uuid","status":"running","stage":"extracting_topics","progress":40,"result":null}
```

## 6. Worker implementation contract

Illustrative task wrapper; `run_job` is an integration function to implement using the existing services, not a supplied working function. Workers receive only job IDs. A task may execute more than once; late acknowledgement and broker redelivery provide at-least-once-style behavior, not exactly-once execution. Acknowledgement on worker loss is a trade-off; bounded recovery prevents infinite loops for poison tasks.

```python
# app/tasks/lessons.py
from app.celery_app import celery_app
from app.services.jobs import run_job

@celery_app.task(
    name='seethrough.generate_lesson',
    bind=True,
    acks_late=True,
    reject_on_worker_lost=True,
    soft_time_limit=270,
    time_limit=300,
)
def generate_lesson(self, job_id: str):
    run_job(job_id, expected_kind='lesson')
```

Repository worker uses the same wrapper with name `seethrough.analyze_repository`, expected kind `repository`, soft limit 1500 and hard limit 1800 as initial examples; chunk/checkpoint jobs that exceed these limits. Handle soft timeouts as controlled failures or bounded retries; recover hard kills through expired leases. Do not use a broad blanket autoretry that retries invalid requests or bills users repeatedly.

`run_job` implementation steps:

1. Atomically claim the eligible job, verify kind and issue a unique run token with an expiring lease; increment attempts. Terminal jobs and duplicate deliveries with an active lease are no-ops. Do not claim a retrying job before its due time. Limit attempt count even after process loss.
2. Revalidate access, quotas and cancellation before expensive operations. Resolve immutable inputs or explicitly reject stale/revoked resources. Do not carry GitHub tokens in broker messages.
3. Execute existing business logic. Use a consistent sync/async boundary: Celery prefork tasks are synchronous wrappers, so adapt coroutine services with a properly scoped event loop (e.g. `asyncio.run` and per-loop clients) or existing synchronous adapters. Do not reuse event-loop-bound clients across incompatible loops or fork-inherited connections. Initialize DB/provider clients in worker processes.
4. Update stages and renew leases during bounded operations; use heartbeat timeouts longer than expected blocking calls or a separate heartbeat mechanism. Include the run token in every conditional state update so stale workers cannot overwrite newer attempts.
5. On success, persist output using idempotent writes and mark succeeded only if the run token still owns the job; clear lease, update timestamps, progress 100. Use stable keys for artifacts and billing records. Provider calls may still duplicate after a crash or uncertain response; use provider idempotency where supported, and track cost per attempt.
6. On retryable errors (network timeout, provider throttling, transient service failures), write `retrying`, next retry time and a new due outbox event atomically. Use bounded exponential backoff with jitter, honoring Retry-After within a configured maximum. Example: three retries with 5–120 second backoff. Do not combine this policy with Celery automatic retries unless carefully designed to avoid duplicate scheduling.
7. On permanent error, exhausted attempts or unsupported repository, mark failed with safe error code. On cancellation, stop at safe boundary and mark cancelled. Keep a durable failure record for authorized operator inspection and explicit replay; a failed-job table/state is a logical dead-letter mechanism, not a native Redis DLQ.
8. Reconciliation process finds expired leases and unpublished/stale jobs, repairs or fails them within the attempt budget. Duplicate provider calls may occur; job results and billing side effects must remain idempotent. Alert on stuck jobs and repeated worker crashes.

## 7. AI generation and Redis cache integration

- Authorize first, then reuse the context-aware exact/semantic cache if eligible. A cache hit should not require a worker.
- On cache miss, enqueue an immutable input reference and generation context. Recheck cache in the worker before calling AI because another request may have completed while this one waited.
- Reuse cache stampede protection and privacy rules. Do not hold a distributed lock for an unbounded task; use a safe renewable lease or job-based deduplication. Exact same authorized request may join an existing in-flight job only if the result context and authorization permit it.
- Store complete validated whiteboard payload and persistent lesson reference; keep personalized history/progress separate from shared cache. Do not expose other users' job IDs or private artifacts through deduplication.
- Example stages: validating context → retrieving sources → generating lesson → validating whiteboard → saving result. Use stage-based progress; do not fake token progress or completion percentages.
- For existing interactive chat, retain token streaming initially. Queue lengthy lesson generation or indexing first. If streaming through workers later, publish ordered, authorization-scoped events with replay IDs, reconnect support and a durable result fallback. Ephemeral Redis Pub/Sub alone loses events during disconnects.

## 8. Repository pipeline

- Resolve repository URL, permitted access and immutable commit SHA. Validate hosts and block arbitrary network targets; avoid executing repository code, hooks or build scripts. Enforce file count, bytes, time, file type and path limits. Use isolated temporary storage and clean it up on failure.
- Stages: fetching repository → filtering files → parsing AST → building dependency graph → indexing embeddings → persisting artifacts.
- Start with a single repository task. For large repositories, split file parsing into bounded batches with deterministic identifiers; store batch checkpoints and progress in PostgreSQL. Dispatch batches only when necessary; limit parallelism and provider API calls. Aggregate results when every required batch completes, then publish a versioned index atomically. Do not block a worker waiting synchronously for its own queued subtasks.
- Identify index versions by authorized repository ID, commit SHA, parser/index schema and embedding model version. Retry only unfinished batches. Keep old usable index until replacement succeeds. Incremental indexing can reuse unchanged files later.
- For future document ingestion, use a separate queue if workloads justify it; reuse the same job API and lifecycle.

## 9. Frontend implementation

Add a typed job API client and reusable job-status hook/component. Submit once with a stable idempotency key, handle immediate cache hits and queued responses, then poll status every 1–2 seconds initially with backoff and jitter. Stop on terminal state, abort requests on unmount, handle 429/503, and resume jobs after refresh using authorized job history or stored job IDs (never rely on IDs for authorization). Show current stage, queue wait and retry/error information; allow navigating away without stopping server-side work. Do not mislabel queued work as running. Use SSE later if polling becomes inefficient, with reconnect and authorized replay; keep polling as fallback.

## 10. Security and operations

- Enforce authenticated ownership/workspace membership on submit, status, cancellation, result retrieval, and worker resource access. Supabase service credentials must stay server-side.
- Use JSON-only task payloads, private broker network, TLS/auth and least privilege; do not allow arbitrary task names supplied by clients.
- Bound outstanding jobs, task durations, file sizes, retry budgets, provider costs and worker concurrency. Sanitize logs and exceptions; never log source contents, prompts or API tokens by default.
- Use separate queues to prevent large repo jobs delaying AI lessons. Monitor queue age, worker heartbeat, broker memory and persistence errors. If broker is down, persist accepted outbox jobs only when the dispatcher/recovery architecture is active and quotas allow it; otherwise return a clear 503. Never silently run unlimited expensive jobs inline.
- Graceful shutdown, resource limits and rolling deployments; ensure old queued payloads remain compatible. Back up PostgreSQL and rehearse recovery.

## 11. Automated test plan

- Unit: state transitions, request hashing, idempotency conflicts, retry classification and timing, progress mapping, cancellation, stage validation.
- Integration: real disposable Redis and PostgreSQL plus a real Celery worker; fake AI/GitHub providers to avoid charges. Verify 202 submission, cache-hit bypass, terminal results, queue routing, and reconnect/refresh behavior. Celery eager mode alone does not test broker behavior.
- Failure: kill worker mid-task, let lease expire and reconcile; crash dispatcher after publish; restart broker; inject timeouts, 429s, permanent validation errors, DB write failures and poisoned jobs. Verify bounded retries, no permanent stuck states, stale run-token rejection and one durable final artifact/billing record.
- Security: cross-user status/result/cancel, workspace access revocation, malicious repository URL/path, oversize repository, private cache isolation, secret redaction.
- Frontend: polling cancellation, progress, failed/retrying state, immediate cache hit, reload/resume, accessibility.

## 12. Benchmarking and resume evidence

Record baseline synchronous API request duration and timeout rate. Compare queue-based submission latency separately from queue wait, execution time and end-to-end time. Test mixed AI and repository workload at 1, 10, 50 and 100 simulated users (adjust to budget); mock external services for load testing and clearly label mocked results. Use a small real-provider sample for latency/cost validation if affordable. Measure p50/p95/p99 submission and completion latency, throughput, failure rate, queue age/depth, retry rate, cache hits, duplicate provider calls, worker CPU/RAM and cost. Compare one and multiple workers using same workload. Measure crash recovery time. Report environment, concurrency, sample size and limitations; do not claim the model itself runs faster solely because of a queue.

## 13. Implementation milestones and acceptance criteria

- Phase A: local broker, durable job/outbox schema, dispatcher and repository worker; authorized submit/status endpoints and simple polling; real integration test. A queued repository survives API restart.
- Phase B: AI long-form lesson worker and cache integration; preserve streaming chat. Concurrent jobs do not block the API; repository queue does not starve AI workers.
- Phase C: leases, retry scheduling, reconciliation, cancellation, failure records, quotas, security tests and observability. Duplicate messages do not create duplicate persisted results; lost jobs recover or fail visibly within a bounded time.
- Phase D: load tests, documentation, deployment feature flags and gradual rollout; separate services, rollback and monitoring. A working previous endpoint remains available if migration is disabled. Drain or preserve queued jobs during rollback.
- Phase E (optional): batched indexing, SSE progress/replay, course-document queues and advanced autoscaling based on measured need.

Deliverables: implementation code, migrations, local setup, tests, documented API contracts, architecture decision record, deployment instructions, measured benchmark report, known limitations and rollback plan. No claimed completion without running relevant tests.

## Reference documentation

- Celery Redis broker: https://docs.celeryq.dev/en/stable/getting-started/backends-and-brokers/redis.html
- Celery tasks: https://docs.celeryq.dev/en/stable/userguide/tasks.html
- Celery calling tasks: https://docs.celeryq.dev/en/stable/userguide/calling.html
- Redis Celery integration: https://redis.io/docs/latest/integrate/celery/
