# Smart Tutor lesson cache

Implements phases 1–2 of `SeeThrough_Redis_Caching_Implementation.md`: an exact Redis cache with
per-key request coalescing. Semantic (phase 3) caching is **not** built yet.

## What is cached

| Route | Cached | Key built from |
|---|---|---|
| `POST /api/voice-tutor/turn` (`mode: "plan"`) | The full `propose_topic` turn (lesson plan + beats + sources) | question, last 4 student lines (verbatim; the plan prompt uses them), diagrams flag, style, LLM provider/model, `VOICE_PLAN_CACHE_VERSION`, whether web research is on |
| `POST /api/voice-tutor/whiteboard` | The laid-out whiteboard session | full plan, style, provider/model, `WHITEBOARD_CACHE_VERSION`, hash of the board prompt |

A cached plan + cached whiteboard means a repeat lesson makes **zero** model calls. Chat, greet, clarify,
mid-lesson asides, images, speech, and history are untouched. The cache runs on the server only;
history, sessions, and the anonymous daily quota (client-side) behave as before.

Measured locally (Groq, one run each, dev server): plan 4.35 s → 0.02 s, whiteboard 1.28 s → 0.02 s on a
warm hit. These are single samples, not benchmarks.

## Eligibility (`src/lib/lesson-cache/policy.ts`)

Plans are shared only for standalone public topics. **Bypassed:** attached documents, follow-ups
(`priorLesson`), news style, personal data (emails, phone numbers, links, key-like strings, "my name
is", "my exam/teacher/class…"), time-sensitive asks (today, latest, price, news, years 2020+…),
"another example / again / redo" requests, pronoun-led asks ("it", "that"), and very long text.
When unsure it bypasses. Text is only trimmed, never lowercased, so code, math and numbers stay exact.

Whiteboards are content-addressed: a hit needs the exact full plan, which the caller already holds,
so no new information is disclosed. News boards are bypassed.

Fallback/stub results (model failure, offline plan, board built without the model or images) are
marked degraded and never stored. Generation errors are never stored.

## Flow (`src/lib/lesson-cache/withLessonCache.ts`)

1. Flag off / ineligible → existing pipeline (`bypass`).
2. Exact lookup → `exact_hit`.
3. Miss → `SET lease NX PX`. The owner checks again, generates, then publishes with a token-checked Lua
   script (write the entry and drop the lease only if it still owns it). A late owner can't overwrite a
   newer result. The lease is always released in `finally`.
4. Followers poll with backoff + jitter up to `CACHE_WAIT_TIMEOUT_SECONDS` (`coalesced_hit`), then
   generate themselves and write with `SET NX` (`wait_timeout_fallback`).
5. Any Redis error/timeout → normal generation (`error_fallback`). Redis is then skipped for
   `CACHE_OUTAGE_BACKOFF_SECONDS` so requests don't each pay the timeout.

Entries are versioned envelopes (`schema_version`, `kind`, `context_fingerprint`, `expires_at`, payload)
checked with zod on read. Corrupt, expired, mismatched or invalid entries count as misses and are
overwritten by the next owner.

## Operations

- Response headers: `X-Lesson-Cache: exact_hit|coalesced_hit|miss|bypass|error_fallback|wait_timeout_fallback`
  and `X-Lesson-Cache-Ref: <kind>/<sha256>`.
- Logs: one `[lesson-cache] {"kind","result","ms","reason"}` line per request. No questions or content.
- `GET /api/admin/lesson-cache` (admin cookie): Redis reachability + per-instance counters (hits,
  bypass reasons, errors, rejections, publishes, generation calls, avoided generations, latency).
- Invalidate one bad lesson: `DELETE /api/admin/lesson-cache?ref=voice-plan/<sha256>`.
- Purge this namespace only: `DELETE /api/admin/lesson-cache?all=1` (never `FLUSHALL`).
- Roll back instantly: `CACHE_ENABLED=false`. Invalidate everything: bump `CACHE_NAMESPACE`, or bump
  `VOICE_PLAN_CACHE_VERSION` / `WHITEBOARD_CACHE_VERSION` when prompts or plan shaping change.

## Tests

`npm run smoke:lesson-cache` runs against a real Redis (default `redis://127.0.0.1:6390/15`;
start one with `redis-server --port 6390 --save "" --appendonly no`). It covers the eligibility rules,
key separation, hit/miss, degraded/failed/oversize results not stored, corrupt/expired/invalid
entries, a 50-request cold stampede (1 generation), lease expiry with a late owner, follower timeout,
Redis down (bounded overhead, then skipped), and the flag off.

## Known limits / not done

- Metrics are per process (in memory + logs), not a central metrics system.
- Phase 3 semantic caching isn't built (it needs embeddings + pgvector plus a labeled evaluation set).
- On Vercel each function instance holds its own connection; use a provider with enough connections
  or a pooled endpoint.
- Plans whose key includes intake chatter only hit when that chatter matches exactly, so the hit rate
  depends on how students phrase things during topic selection.
