# SeeThrough — Redis and Semantic Lesson Caching

**Implementation specification | v1.0**  
**Audience:** Coding agent / backend engineer  
**Goal:** Reduce repeated AI generation, improve lesson response latency, and reduce inference costs without compromising correctness or student privacy.

## 1. Instructions to the coding agent

Implement this feature in the existing SeeThrough codebase. Do not create a separate application or rewrite the current AI generation pipeline.

Expected stack (verify against the repository first): Next.js / TypeScript frontend, Python backend, PostgreSQL / Supabase, LangChain / existing retrieval and vector infrastructure. Use the existing libraries, schemas, authentication, streaming protocol, and deployment conventions wherever possible.

Before changing code:

1. Locate every entry point that generates an AI explanation, whiteboard lesson, or follow-up response.
2. Identify the actual lesson response schema, streaming events, model configuration, prompt versions, and document retrieval pipeline.
3. Identify how authentication, workspace permissions, billing quotas, and user lesson history work.
4. Check existing Redis, embedding, vector database, configuration, and testing dependencies.
5. Record baseline latency and generation usage; explain which files will change.

The paths and function names below are proposed, not assertions about the existing repository. Adapt them after inspection. Keep unrelated features unchanged. Implement in small, independently testable increments.

## 2. Product requirements

- When a student requests a previously generated equivalent public lesson, reuse its complete validated whiteboard payload without calling the generation model again.
- Match identical questions first, then conservatively normalized questions, then semantically equivalent questions.
- Match the requested language, difficulty, lesson format, topic constraints, model/prompt configuration, and source context.
- Save and replay the complete reusable lesson: explanation, whiteboard elements, animations/steps, citations where applicable, and reusable practice questions.
- Preserve the existing frontend experience, including streaming, history, student progress, entitlement checks, and usage policies.
- If Redis or semantic search is unavailable, continue through the normal generation pipeline with bounded timeouts.
- Never return another student's private notes, repository contents, personal history, or generated personalized material.
- Record cache hits, misses, bypasses, errors, latency, and avoided generation calls.

### Non-goals

No new chat UI, model training, Kubernetes migration, mandatory microservices, or new vector database if the existing one supports the required filtered search. No caching of arbitrary chat history, sensitive user data, live news, or personalized assessments in the shared public cache. No claim that two questions are equivalent based on similarity alone.

## 3. Architecture

```mermaid
flowchart TD
    A[Authenticated lesson request] --> B[Authorize and check entitlement]
    B --> C[Resolve context and cache eligibility]
    C -->|Ineligible| G[Existing generation pipeline]
    C -->|Eligible| D[Redis exact lookup]
    D -->|Hit| R[Validate and replay lesson]
    D -->|Miss| L[Acquire per-key generation lease]
    L -->|Follower| W[Bounded wait and recheck]
    W -->|Hit| R
    W -->|Timeout| X[Controlled fallback or retry response]
    L -->|Owner| E[Recheck exact cache]
    E -->|Miss| S{Semantic cache enabled and eligible?}
    E -->|Hit| R
    S -->|Yes| V[Embed and filter candidate search]
    V --> Q{Equivalent and payload available?}
    Q -->|Yes| R
    Q -->|No| G
    S -->|No| G
    G --> P[Validate completed lesson]
    P --> F[Store eligible payload and optional semantic index]
    F --> R
    R --> H[Normal user-specific history and response handling]
```

For the ineligible or cache-unavailable path, skip cache writes. Release the lease in a `finally` block for both successful and failed owner paths. The cache is an optimization, not the authoritative store for user history or documents.

## 4. Rollout phases

| Phase | Deliverable | Release gate |
|---|---|---|
| 1 | Redis exact cache, eligibility, versioned keys, metrics | Unit and integration tests pass |
| 2 | Per-key request coalescing, concurrency and outage handling | Concurrent duplicate test and failure tests pass |
| 3 | Semantic candidate search and equivalence gate | Offline and shadow-mode quality evaluation passes |
| 4 | Staged rollout, load tests, cost report | No privacy regressions; performance and cost results documented |

Enable exact caching before semantic caching. Keep semantic caching disabled by default until evaluated.

## 5. Cache eligibility and isolation

| Request type | Initial policy |
|---|---|
| Standalone public concept (e.g., explain binary search) | Shared public exact cache; semantic eligible only after evaluation |
| General public math or programming question | Exact cache only initially; bypass uncertain normalization and semantic matching |
| Uploaded lecture, textbook, syllabus, or exam | Bypass in v1; optional private exact cache later |
| GitHub repository analysis | Bypass in v1; optional private exact cache later |
| Follow-up referencing previous messages | Bypass |
| Personal study plan, student mastery, or grading | Bypass |
| Time-sensitive or live-data question | Bypass |
| User requests a new example, regeneration, or alternative solution | Bypass |
| Requests containing personal data, secrets, or uncertain scope | Bypass |

Public classification must be conservative and derived on the backend. Do not trust a client-supplied `scope=public`. Public mode must not retrieve any private course, repository, profile, or conversation context. If classification is uncertain, skip caching.

If a later release adds private caching, use a separate namespace per authorized user or workspace, include exact immutable document/source versions, and recheck current authorization before each read and write. A workspace cache may only be shared among users authorized to access **all** contributing sources. Do not enable private semantic search in v1. Invalidate private entries on deletion or access revocation and do not rely on TTL alone for deletion obligations.

## 6. Redis setup and configuration

For local development:

```bash
docker run -d --name seethrough-redis \
  -p 127.0.0.1:6379:6379 \
  redis:7-alpine
```

Add the async Redis client (`redis` / redis-py) through the project's package manager and lockfile. If Docker Compose already exists, add a Redis service there instead. Containers on the same Compose network should use the service name, not localhost.

Proposed `.env.example` values (never commit production secrets):

```dotenv
REDIS_URL=redis://localhost:6379/0
CACHE_ENABLED=false
SEMANTIC_CACHE_ENABLED=false
SEMANTIC_CACHE_SHADOW_MODE=true
CACHE_NAMESPACE=seethrough:dev:lesson:v1
CACHE_TTL_SECONDS=86400
CACHE_MAX_PAYLOAD_BYTES=524288
CACHE_CONNECT_TIMEOUT_SECONDS=0.3
CACHE_COMMAND_TIMEOUT_SECONDS=0.3
CACHE_OPERATION_BUDGET_SECONDS=1
CACHE_LEASE_TTL_SECONDS=150
CACHE_WAIT_TIMEOUT_SECONDS=10
CACHE_GENERATION_DEADLINE_SECONDS=120
SEMANTIC_SIMILARITY_THRESHOLD=0.92
SEMANTIC_TOP_K=5
```

These are starting settings, not measured production defaults. Tune them to observed generation durations and infrastructure. The generation deadline must cover work done under the lease, with additional margin; either enforce the deadline or implement token-checked lease renewal. Set Redis memory limits and an eviction policy appropriate for a dedicated cache. Keep lease storage separate from an evictable cache if strong coalescing under memory pressure is required. Do not share a cache eviction policy with durable queues or sessions.

Use a private/authenticated Redis deployment and TLS in production (e.g., `rediss://` if supported by the selected provider). Reuse a bounded async connection pool; initialize once per process and close during application shutdown. Never connect from the browser or expose Redis credentials.

## 7. Exact cache design

### 7.1 Context and key

Build keys from a canonical, typed backend request context, not only the question. Include every input that affects generation:

- Exact or safely normalized question.
- Scope and public/private namespace (private disabled in v1).
- Language, difficulty, subject, teaching mode, requested output format, accessibility constraints, and other relevant preferences.
- Model/provider identity, generation configuration fingerprint, prompt version, retrieval configuration, and response schema version.
- Public source corpus identifier/version if used; private source/document version if enabled later.

Keep version IDs tied to the actual configurations rather than static placeholders. If any relevant context cannot be represented safely, bypass caching. Preserve question text in code, math, case-sensitive terminology, and whitespace-sensitive examples. Initially use exact text or simple trimming for ordinary standalone prose; enable other normalization only after tests prove it is safe.

```python
import hashlib
import json
from typing import Any


def fingerprint(value: dict[str, Any]) -> str:
    canonical = json.dumps(
        value, sort_keys=True, separators=(",", ":"),
        ensure_ascii=False, allow_nan=False,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def exact_key(namespace: str, context: dict[str, Any]) -> str:
    return f"{namespace}:exact:{fingerprint(context)}"
```

Use SHA-256 to keep keys bounded and avoid putting raw questions in Redis key names. Hashing is not encryption or an authorization mechanism. Use environment-specific namespaces.

### 7.2 Value and validation

Store a versioned JSON envelope containing the lesson payload, metadata fingerprint, creation and expiration timestamps, and internal cache entry ID. Use the existing typed lesson schema, not a new incompatible frontend contract.

```json
{
  "schema_version": 1,
  "entry_id": "example-uuid",
  "context_fingerprint": "sha256-of-generation-context",
  "created_at": "2026-12-13T00:00:00Z",
  "expires_at": "2026-12-14T00:00:00Z",
  "lesson": {
    "explanation": "...",
    "whiteboard": {"elements": [], "animations": []},
    "steps": [],
    "practice_questions": [],
    "citations": []
  }
}
```

The JSON above is illustrative; validate against the real schema. Cache only successfully completed, fully validated responses. Never cache partial streams, errors, refusal/error placeholders, or payloads containing account identifiers, session tokens, personalized information, or expiring private URLs. If content exceeds the configured size limit, skip caching; measure oversize bypasses.

Use `SET` with `EX` in one operation. Use a small randomized TTL jitter if traffic patterns make synchronized expiration a problem. Verify expiration on read as defense in depth. Incompatible, expired, or corrupted entries are misses; do not let them crash a request. Changing prompt, model, source corpus or schema version naturally creates a new key; older entries expire. Provide targeted administrative invalidation for faulty public lessons, including semantic aliases, and a feature flag for immediate rollback.

### 7.3 Async cache adapter (reference skeleton)

```python
import json
import logging
from redis.asyncio import Redis
from redis.exceptions import RedisError

logger = logging.getLogger(__name__)


class LessonCache:
    def __init__(self, client: Redis, ttl: int, max_bytes: int):
        self.client = client
        self.ttl = ttl
        self.max_bytes = max_bytes

    async def get(self, key: str):
        try:
            raw = await self.client.get(key)
            if raw is None:
                return None
            return json.loads(raw)
        except (RedisError, ValueError):
            logger.warning("lesson_cache_read_failed")
            return None

    async def put(self, key: str, envelope: dict) -> bool:
        try:
            raw = json.dumps(envelope, ensure_ascii=False, allow_nan=False)
            if len(raw.encode("utf-8")) > self.max_bytes:
                return False
            return bool(await self.client.set(key, raw, ex=self.ttl))
        except (RedisError, TypeError, ValueError):
            logger.warning("lesson_cache_write_failed")
            return False
```

This is reference code only. Production implementation should distinguish a true miss, unavailable Redis, and invalid payload in metrics; perform typed envelope validation, apply an overall operation timeout, and avoid repeated outage retries. Do not log raw questions or lesson contents. Instantiate the client with configured timeouts and explicit pool/retry settings suited to the installed library version.

## 8. Concurrent request deduplication

Problem: If 50 students ask the same uncached question concurrently, a naïve cache-aside implementation may trigger 50 expensive generations (cache stampede).

Implement best-effort single-flight coalescing across backend processes:

1. Check Redis for the exact key.
2. Try `SET <lease_key> <random_token> NX PX <lease_ms>`.
3. If acquired, double-check the cache before generation; another process may have just populated it.
4. The owner performs semantic lookup (if eligible) or generates a new validated lesson.
5. Followers poll for the completed cache entry with bounded exponential backoff and jitter. Stop at the wait deadline; use the existing job/progress mechanism if available, otherwise a controlled fallback subject to rate limits or a retryable response. Avoid an unbounded herd of fallback model calls.
6. On success, publish the completed result. Use an atomic token-checked write and release for exact-key publication if the lease might expire, so an old owner cannot overwrite a newer owner's result.
7. Release only your own lease, even if generation fails or is cancelled. Never blindly `DEL` another process's lock.

Token-safe release script:

```lua
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
end
return 0
```

Token-safe publication script (standalone Redis; if Redis Cluster, use matching hash tags so both keys share a slot):

```lua
if redis.call('GET', KEYS[1]) ~= ARGV[1] then
    return 0
end
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
redis.call('DEL', KEYS[1])
return 1
```

Use a unique random token per acquisition, such as a UUID. Treat a lost lease as a failed cache publication, not a failed lesson response. If Redis is unavailable, proceed without coalescing under normal model rate/concurrency limits. Coalescing is best effort, not exactly-once generation: failover, eviction, lease loss, or timeout can permit duplicate work. Different paraphrases use different exact keys and may generate concurrently; do not add a global semantic lock in v1.

## 9. Semantic caching (Phase 3)

### 9.1 Behavior

A cached public lesson for “Explain binary search” may answer “How does binary search work?” but must not automatically answer “Explain why binary search fails on unsorted arrays.”

Semantic matching is intentionally restricted to standalone, public, general concept explanations in the first release. Skip math exercises with differing values, code snippets, negation/contrast queries, multi-part tasks, requests for specific examples, or anything whose intent is ambiguous.

1. Check exact Redis cache before computing any embedding.
2. Embed the eligible question using the existing embedding provider.
3. Search the existing vector index for candidate cached public questions, filtered by compatible generation metadata **before** accepting candidates.
4. Reject expired entries, different embedding model versions, incompatible constraints, and candidates below the calibrated similarity threshold.
5. Run an equivalence gate checking requested task, subject, scope, constraints, and output requirements. Use deterministic checks and, when justified by measured cost and accuracy, a small structured-output model classifier. Require explicit equivalent intent; uncertainty means miss.
6. Fetch the original validated lesson from Redis. If missing/evicted, ignore the candidate and optionally remove its stale index record.
7. Reuse the same lesson, or generate a new one if no candidate passes. Optionally create an exact alias for a verified paraphrase with a TTL no longer than the original payload; aliases must resolve to the canonical entry so invalidation works.
8. On successful fresh public generation, upsert the embedding metadata only after successful Redis publication. Index writes are best effort.

Do not use semantic similarity as factual verification. Do not assume 0.92 is universally correct: cosine similarity is model- and dataset-dependent. Prioritize precision over hit rate.

### 9.2 Vector index

Use the existing vector database. If the project already uses PostgreSQL with pgvector, the following conceptual schema is suitable. Otherwise implement the same contract using the current provider. Do not place cached question embeddings in the course/repository retrieval index.

```sql
-- Replace EMBEDDING_DIM with the configured model dimension
-- before creating the migration; use project migration conventions.
CREATE TABLE lesson_cache_index (
    entry_id uuid PRIMARY KEY,
    redis_key text NOT NULL UNIQUE,
    question text NOT NULL,
    embedding vector(EMBEDDING_DIM) NOT NULL,
    embedding_model text NOT NULL,
    compatibility_hash text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);
CREATE INDEX lesson_cache_compatibility_idx
    ON lesson_cache_index (compatibility_hash, embedding_model, expires_at);
```

`compatibility_hash` excludes the question itself but includes all non-question generation context. Store only sanitized, eligible public question text. Restrict table access to the backend (not anonymous/authenticated browser clients); configure grants and RLS according to existing database conventions. No service-role key in frontend code.

Parameterized query example (adapt placeholders and vector binding to the existing database driver):

```sql
SELECT entry_id, redis_key, question, expires_at,
       1 - (embedding <=> :query_vector) AS similarity
FROM lesson_cache_index
WHERE compatibility_hash = :compatibility_hash
  AND embedding_model = :embedding_model
  AND expires_at > now()
ORDER BY embedding <=> :query_vector
LIMIT :top_k;
```

Start with exact nearest-neighbor vector search at small scale. Add HNSW only if measured search latency warrants it, and evaluate filtered recall. Regularly purge expired index entries; Redis may evict before expiry, so every candidate must resolve to a live payload. Bound index size and question retention; implement explicit canonical lesson invalidation. Keep original payloads in Redis rather than duplicating them into the vector index.

### 9.3 Quality evaluation and release gate

Build a labeled set of at least 200 question pairs to start, including equivalent paraphrases and difficult negative examples. Use separate tuning and held-out test sets. Include:

| Cached question | Incoming question | Expected |
|---|---|---|
| Explain binary search | How does binary search work? | Accept when metadata agrees |
| Explain binary search | Explain linear search | Reject |
| Explain binary search | Why does binary search fail on unsorted arrays? | Reject |
| Explain binary search for beginners | Explain its time-complexity proof rigorously | Reject |
| Explain Newton's second law | Explain Newton's third law | Reject |
| Solve x + 2 = 5 | Solve x + 2 = 6 | Reject |
| Explain DNA replication in English | Explain it in Mandarin | Reject |
| Explain lecture 3 from course A | Explain lecture 3 from course B | Bypass / reject |

Measure accepted-match precision, equivalent-pair recall, false hit rate, extra embedding/classifier cost and latency, and net avoided generation cost. Target at least 99% precision on held-out accepted candidates, with meaningful sample counts, and zero observed cross-scope or high-risk false hits. These are release targets, not guarantees; expand the evaluation if there are too few accepted examples. Start in shadow mode (log only aggregate decisions, never serve semantic hits), review disagreements, then enable for a small share of eligible requests. Disable immediately if quality degrades.

## 10. Integration and API behavior

Implement a single cache-aware orchestration service around the existing generation entry point. Do not scatter Redis logic through route handlers or frontend code.

```text
handle_lesson_request(request, authenticated_user):
    authorize_and_check_entitlement()
    context = resolve_effective_generation_context()
    if not cache_eligible(context):
        return normal_generate_and_deliver()
    try exact lookup and validate
    if hit:
        return normal_replay_and_deliver()
    coalesce by exact key where available
    if semantic enabled and eligible:
        try semantic lookup and validate equivalence
        if hit:
            return normal_replay_and_deliver()
    generate using existing pipeline
    validate completed result
    best-effort cache publication and optional indexing
    return normal_delivery()
```

The owner/follower implementation must encompass lookup, generation, and publication as specified in section 8. For streaming APIs, preserve the event contract: a cache hit should emit equivalent initial, lesson/whiteboard, and completion events (or use an already supported complete-response path). On a miss, continue streaming normally and accumulate the finalized payload; publish only after successful completion. A cancelled or failed stream must not create a partial entry. Background index work must use an existing durable job mechanism or a bounded awaited best-effort operation, not an untracked task.

Keep history entries, student progress, lesson IDs, user-specific state and billing events distinct per request, even when the reusable content is identical. Cached responses must not circumvent access checks, rate limits or subscription rules. Keep existing user-visible quota behavior unless product requirements explicitly change it. Internal generation counters must distinguish hits from model calls. No frontend redesign is required.

## 11. Proposed file organization

```text
backend/
  services/
    lesson_cache.py          # Redis adapter, envelope validation
    cache_policy.py          # eligibility and scope rules
    cache_keys.py            # canonical context and versioned keys
    cache_coalescing.py      # token-based lease and follower waiting
    semantic_cache.py       # embeddings, candidate filters, gate
    lesson_generation.py    # integration with existing generation flow
  config/                   # existing config / environment validation
  migrations/               # vector index only if needed
  tests/
    unit/
    integration/
    performance/
docs/
  caching-architecture.md
  caching-benchmarks.md
```

Merge with existing modules instead of introducing redundant files. Update dependency lockfiles, `.env.example`, local dev configuration, and deployment documentation.

## 12. Metrics and observability

Instrument using existing monitoring. Avoid high-cardinality labels such as user IDs, question text, cache keys or repository names.

| Metric | Meaning |
|---|---|
| `lesson_cache_requests_total{result}` | One final outcome per eligible request: exact_hit, semantic_hit, miss, error_fallback; separately count bypasses |
| `lesson_cache_lookup_duration_seconds{stage}` | Exact lookup, vector lookup and equivalence gate latency |
| `lesson_request_duration_seconds{path}` | End-to-end latency by cached/generated path |
| `lesson_generation_calls_total` | Actual generation attempts |
| `lesson_cache_avoided_generations_total` | Requests served without a generation attempt |
| `lesson_cache_coalesced_total` | Followers receiving the owner's completed lesson |
| `lesson_cache_errors_total{operation}` | Redis/vector failures and timeouts |
| `lesson_cache_rejections_total{reason}` | Candidate mismatch, stale, invalid or ineligible |
| `lesson_cache_generation_cost_usd_total` | Actual or explicitly estimated model cost |
| `lesson_cache_semantic_cost_usd_total` | Embedding and equivalence-check costs |

Report exact and semantic hit rates separately. Eligible hit rate = (exact hits + semantic hits) / eligible requests, including fallback requests. Report bypass rate separately. Measure p50/p95/p99 end-to-end and time to first useful whiteboard output. Compare against an uncached baseline using the same workload and environment. Avoid claims of overall p95 improvement based only on cached-hit latency.

## 13. Testing requirements

Use the repository's existing test stack (e.g., pytest and pytest-asyncio). Mock generation for deterministic unit tests and run integration tests against an actual isolated Redis instance in CI. Use a real test vector database or provider fixture for semantic integration tests.

- Identical question and context: second request is a hit; generation called once.
- Different language, difficulty, model, prompt, corpus version or format: different keys.
- Case-sensitive code, formulas, negation, and changed numeric inputs: no unsafe normalization or semantic reuse.
- Private documents, user history, expired permissions and uncertain scope: bypass; no cross-account leak.
- Redis expiration, corrupt payload, incompatible schema and oversized payload: safe miss/bypass.
- Redis disconnected or timed out: normal generation succeeds; time overhead bounded.
- Concurrent identical cold requests: one generation in healthy test conditions; followers receive valid output or documented bounded fallback.
- Lock expiration, owner crash/cancellation, late owner publication and token-safe release: no stale overwrite or accidental release of another owner's lease.
- Partial stream, provider error or invalid generated lesson: no cache publication.
- Cache hit: same lesson contract/stream events; separate history and correct billing/entitlement behavior.
- Semantic positive and hard negative examples; thresholds, metadata, expired candidate and evicted payload handling.
- Canonical invalidation and feature flags: no stale semantic aliases, rollback works.
- Authentication and rate limiting cannot be bypassed by cache hit.
- Index write failure: does not break lesson delivery.

## 14. Performance benchmark plan

Use k6, Locust, or the existing load-test tooling against staging. Use a synthetic lesson generator with fixed latency for deterministic concurrency tests; separately run a small controlled real-model workload with a strict spend cap. Never load-test production without authorization.

| Scenario | Suggested initial workload |
|---|---|
| Baseline | Cache disabled, mixed repeated and unique requests |
| Warm exact cache | Same workload, cache primed |
| Cold stampede | 50 simultaneous identical eligible requests |
| Semantic workload | Labeled paraphrases mixed with hard negatives |
| Mixed traffic | 50 then 100 concurrent simulated users, subject to capacity |
| Dependency failure | Redis offline, slow, and restarted |

Record test environment, request count, concurrency, model, cache state, hit/miss breakdown, p50/p95/p99, error rate, model calls, embedding calls, and estimated or actual costs. Repeat tests and disclose variability. Report Redis hosting and semantic-index costs separately.

```text
Eligible cache hit rate = eligible hits / eligible requests
Generation call reduction = (baseline calls - cached calls) / baseline calls
Latency reduction = (baseline p95 - cached p95) / baseline p95
Net cost savings = baseline total cost - cached total cost
```

Initial engineering targets (not promises): warm exact lookup p95 under 50 ms in same-region staging; one generation for 50 identical cold requests in a healthy controlled test; no observed cross-user leakage; positive net cost savings for a representative workload. Tune latency targets to actual deployment topology. Do not force an arbitrary hit-rate target at the expense of correctness.

## 15. Deployment and rollback

1. Provision isolated Redis and configure credentials privately.
2. Deploy code with both flags off; ensure existing behavior is unchanged.
3. Enable exact cache in development/staging and run all tests.
4. Roll out exact caching gradually to eligible public requests; monitor errors, latency, cost and correctness.
5. Deploy semantic index, run offline evaluation and shadow traffic, then gradually enable serving only if quality gate passes.
6. Roll back by disabling semantic and/or exact cache flags. If a bad payload is discovered, invalidate the canonical entry and its aliases/index records. Bump namespace or configuration versions when appropriate. Avoid global `FLUSHALL` on shared Redis.

Document how to disable flags, rotate credentials, purge entries and inspect metrics. A dependency outage must not make lesson generation unavailable solely because caching is enabled.

## 16. Definition of done

- [ ] Existing code and response contracts inspected; assumptions reconciled.
- [ ] Redis configured locally and in staging with secure production guidance.
- [ ] Exact cache integrated into the existing generation service.
- [ ] Versioned keys and conservative public-only eligibility enforced.
- [ ] Full validated whiteboard lessons cached with TTL and size limit.
- [ ] Graceful fallback and bounded concurrent request coalescing implemented.
- [ ] Tests cover privacy, correctness, expiration, failure, streaming and concurrency.
- [ ] Metrics and reproducible before/after benchmarks available.
- [ ] Semantic cache implemented behind a disabled-by-default flag using existing vector infrastructure.
- [ ] Semantic evaluation and shadow-mode quality gates documented and passed before serving hits.
- [ ] Setup instructions, architecture decisions, limitations and rollback procedure documented.

## 17. Engineering and resume evidence

After implementation, add a short technical case study with baseline, design choices, alternatives, trade-offs, actual results and known limitations. Do not report target numbers as accomplishments.

Potential resume bullet (replace placeholders only with verified measurements):

> Implemented a context-aware Redis and vector-based semantic cache for AI-generated whiteboard lessons, with TTL-based invalidation, request coalescing and privacy isolation; reduced generation calls by X% and p95 end-to-end latency by Y% on a Z-request benchmark.

If only phase 1 or 2 is implemented, omit semantic caching from the bullet. Distinguish simulated concurrency from actual production users.

## 18. References

- Redis cache-aside in Python: https://redis.io/docs/latest/develop/use-cases/cache-aside/redis-py/
- Redis SET command (NX, EX, PX): https://redis.io/docs/latest/commands/set/
- redis-py async client and connection options: https://redis.readthedocs.io/en/stable/connections.html
- pgvector similarity search, filtering and indexing: https://github.com/pgvector/pgvector

