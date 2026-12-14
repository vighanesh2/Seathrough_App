# ADR 0001: Background jobs run in Node workers, not Celery

**Status:** accepted, 2026-12-13
**Context:** `docs/SeeThrough_Async_Task_Queues_Implementation.md` proposes Celery workers on a Redis broker
behind a "Python API". It also says to reuse the existing generation, repository analysis and caching
services, and not to add a second worker system needlessly.

## What the codebase actually has

- **No Python API.** `backend/` is a stdlib-only CLI teaching loop. `ai-tutor-v2/` is a separate FastAPI
  service for a mode that has since been removed. Every live API is a Next.js route handler.
- **The services to reuse are TypeScript.** Smart Tutor lessons (`src/lib/voice-tutor/brain.ts`,
  `whiteboard/generate.ts`), repository intake (`src/lib/vibe-know/planIntake.ts`,
  `src/lib/data-flow/repoFiles.ts`) and the Redis lesson cache (`src/lib/lesson-cache/`) are all TS.
- **No job framework** exists (no BullMQ, pg-boss, Inngest, Celery, etc.).
- **Database:** Supabase Postgres, reached through supabase-js. Migrations are SQL files in `docs/supabase/`
  that are run in the SQL editor.
- **Hosting:** Vercel (serverless) plus Railway (a long-running Docker container).

## Decision

Run workers as **long-running Node processes** (`scripts/jobs-worker.ts`) that import the existing TS
services directly. Keep the spec's architecture in every other respect:

| Spec | Here |
|---|---|
| Celery task framework | `src/lib/jobs/runtime.ts` (~300 lines): claim, leases, heartbeats, retries, cancellation |
| Redis broker | Dedicated Redis lists carrying only job ids (`src/lib/jobs/broker.ts`), using the existing `redis` client |
| Postgres as source of truth, transactional outbox | Same. All transitions are atomic SQL functions (`docs/supabase/012_async_jobs.sql`) |
| `FOR UPDATE SKIP LOCKED` dispatcher | Same (`job_outbox_claim`) |
| Separate `ai_generation` / `repository_analysis` queues | Same |
| `acks_late` / redelivery | At-least-once delivery. Duplicates are no-ops because of the atomic claim with run tokens |

## Why not Celery

Celery workers can't import the TypeScript services. Using it would mean either rewriting lesson
generation and repo analysis in Python (ruled out by the spec) or having Python workers call back into
Next.js over HTTP. The HTTP route would bring back the serverless time limits that background jobs exist
to escape, and it would add a second language runtime and deploy target. The failure modes the spec cares
about (leases, stale tokens, outbox, reconciliation, bounded retries) live in Postgres either way.

## Why not BullMQ

BullMQ brings its own retries, delays and stalled-job recovery, and keeps that state in Redis. The spec
wants Postgres to be authoritative, and warns against stacking a framework's automatic retries on top of
the application's. Once Postgres owns the state, the broker only has to move ids, and a Redis list does
that with no new dependency.

## Consequences

- Workers must run somewhere long-lived (Railway service or any container), never on Vercel.
- The broker is deliberately simple (`BRPOP`, no ack). A message lost between pop and claim is recovered
  by the reconciler after `JOBS_RECONCILE_STALE_SECONDS` (default 300 s). The trade-off is slower recovery
  of lost messages in exchange for no broker-side state.
- If a Python workload appears later, it can consume the same queues and call the same SQL functions.
