-- Durable background jobs (repository analysis, long-form lessons).
-- Run in Supabase SQL Editor after 001–011. Server-only: RLS is on with no
-- policies, so only the service role (API routes + workers) can touch these.
-- Every state change goes through a function below so each transition is one
-- atomic, conditional statement (no read-modify-write races from the app).

create extension if not exists pgcrypto;

create table if not exists public.async_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid,
  kind text not null check (kind in ('lesson', 'repository', 'document')),
  status text not null check (status in (
    'queued', 'running', 'retrying', 'succeeded', 'failed', 'cancelled')),
  stage text,
  progress smallint not null default 0 check (progress between 0 and 100),
  input_ref jsonb not null check (jsonb_typeof(input_ref) = 'object'),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 128),
  request_hash text not null,
  attempt_count integer not null default 0,
  max_attempts integer not null default 4 check (max_attempts between 1 and 10),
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

create index if not exists async_jobs_user_created_idx
  on public.async_jobs (user_id, created_at desc);
create index if not exists async_jobs_recovery_idx
  on public.async_jobs (status, lease_expires_at);
create index if not exists async_jobs_outstanding_idx
  on public.async_jobs (user_id)
  where status in ('queued', 'running', 'retrying');

create table if not exists public.job_outbox (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.async_jobs (id) on delete cascade,
  available_at timestamptz not null default now(),
  published_at timestamptz,
  attempts integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists job_outbox_pending_idx
  on public.job_outbox (available_at) where published_at is null;
create index if not exists job_outbox_job_idx on public.job_outbox (job_id);

-- Final artifacts. One row per job; first successful write wins.
create table if not exists public.async_job_results (
  job_id uuid primary key references public.async_jobs (id) on delete cascade,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

-- Dispatcher / worker liveness, so the API can refuse work nobody will run.
create table if not exists public.job_runtime_heartbeats (
  name text primary key,
  role text not null,
  seen_at timestamptz not null default now()
);

alter table public.async_jobs enable row level security;
alter table public.job_outbox enable row level security;
alter table public.async_job_results enable row level security;
alter table public.job_runtime_heartbeats enable row level security;

drop trigger if exists async_jobs_set_updated_at on public.async_jobs;
create trigger async_jobs_set_updated_at
  before update on public.async_jobs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Submit: idempotency + admission control + job and outbox in one transaction.
-- outcome: created | existing | conflict | too_many_outstanding | rate_limited | no_dispatcher
create or replace function public.job_submit(
  p_user_id uuid,
  p_kind text,
  p_input jsonb,
  p_idempotency_key text,
  p_request_hash text,
  p_max_outstanding integer,
  p_max_per_minute integer,
  p_max_attempts integer,
  p_dispatcher_fresh_seconds integer
) returns table (outcome text, job_id uuid, status text)
language plpgsql
set search_path = public
as $$
declare
  existing record;
  new_id uuid;
begin
  -- Serialise admission per user+kind so quota checks can't race.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_kind, 0));

  select j.id, j.status, j.request_hash into existing
  from async_jobs j
  where j.user_id = p_user_id and j.kind = p_kind and j.idempotency_key = p_idempotency_key;
  if found then
    if existing.request_hash = p_request_hash then
      return query select 'existing'::text, existing.id, existing.status;
    else
      return query select 'conflict'::text, existing.id, existing.status;
    end if;
    return;
  end if;

  if p_dispatcher_fresh_seconds > 0 and not exists (
    select 1 from job_runtime_heartbeats h
    where h.role = 'dispatcher'
      and h.seen_at > now() - make_interval(secs => p_dispatcher_fresh_seconds)
  ) then
    return query select 'no_dispatcher'::text, null::uuid, null::text;
    return;
  end if;

  if (select count(*) from async_jobs j
      where j.user_id = p_user_id and j.status in ('queued', 'running', 'retrying')) >= p_max_outstanding then
    return query select 'too_many_outstanding'::text, null::uuid, null::text;
    return;
  end if;

  if (select count(*) from async_jobs j
      where j.user_id = p_user_id and j.created_at > now() - interval '1 minute') >= p_max_per_minute then
    return query select 'rate_limited'::text, null::uuid, null::text;
    return;
  end if;

  insert into async_jobs (user_id, kind, status, stage, input_ref, idempotency_key, request_hash, max_attempts)
  values (p_user_id, p_kind, 'queued', 'queued', p_input, p_idempotency_key, p_request_hash, p_max_attempts)
  returning id into new_id;

  insert into job_outbox (job_id) values (new_id);

  return query select 'created'::text, new_id, 'queued'::text;
end;
$$;

-- ---------------------------------------------------------------------------
-- Dispatcher: claim due outbox rows. The claim pushes available_at forward, so a
-- dispatcher that dies after claiming (or after publishing, before marking)
-- releases them automatically; the worker tolerates the duplicate.
create or replace function public.job_outbox_claim(p_limit integer, p_claim_seconds integer)
returns table (outbox_id uuid, job_id uuid, kind text)
language plpgsql
set search_path = public
as $$
begin
  return query
  with due as (
    select o.id
    from job_outbox o
    where o.published_at is null and o.available_at <= now()
    order by o.available_at
    limit p_limit
    for update skip locked
  ), claimed as (
    update job_outbox o
    set available_at = now() + make_interval(secs => p_claim_seconds),
        attempts = o.attempts + 1
    from due
    where o.id = due.id
    returning o.id, o.job_id
  )
  select c.id, c.job_id, j.kind
  from claimed c join async_jobs j on j.id = c.job_id;
end;
$$;

create or replace function public.job_outbox_mark_published(p_ids uuid[])
returns integer
language sql
set search_path = public
as $$
  with u as (
    update job_outbox set published_at = now()
    where id = any(p_ids) and published_at is null
    returning 1
  )
  select count(*)::integer from u;
$$;

-- Outbox rows for jobs that are already terminal are dropped, not published.
create or replace function public.job_outbox_discard_terminal()
returns integer
language sql
set search_path = public
as $$
  with u as (
    update job_outbox o set published_at = now()
    from async_jobs j
    where o.job_id = j.id and o.published_at is null
      and j.status in ('succeeded', 'failed', 'cancelled')
    returning 1
  )
  select count(*)::integer from u;
$$;

-- ---------------------------------------------------------------------------
-- Worker claim. Returns one row with a fresh run token when the delivery may
-- run; no row for duplicates, terminal jobs, not-yet-due retries or a live lease.
create or replace function public.job_claim(p_job_id uuid, p_kind text, p_lease_seconds integer)
returns table (run_token uuid, attempt integer, user_id uuid, input_ref jsonb)
language plpgsql
set search_path = public
as $$
declare
  j async_jobs%rowtype;
  token uuid := gen_random_uuid();
begin
  select * into j from async_jobs where id = p_job_id for update;
  if not found or j.kind <> p_kind then
    return;
  end if;
  if j.status in ('succeeded', 'failed', 'cancelled') then
    return;
  end if;
  if j.status = 'running' and j.lease_expires_at > now() then
    return; -- another worker holds a live lease
  end if;
  if j.status = 'retrying' and j.next_retry_at > now() then
    return; -- early redelivery; the scheduled outbox row will bring it back
  end if;
  if j.cancel_requested_at is not null then
    update async_jobs set status = 'cancelled', stage = 'cancelled', completed_at = now(),
      run_token = null, lease_expires_at = null
    where id = p_job_id;
    return;
  end if;
  if j.attempt_count >= j.max_attempts then
    update async_jobs set status = 'failed', error_code = 'attempts_exhausted',
      completed_at = now(), run_token = null, lease_expires_at = null
    where id = p_job_id;
    return;
  end if;

  update async_jobs set
    status = 'running',
    stage = 'starting',
    run_token = token,
    attempt_count = j.attempt_count + 1,
    lease_expires_at = now() + make_interval(secs => p_lease_seconds),
    heartbeat_at = now(),
    next_retry_at = null,
    started_at = coalesce(j.started_at, now())
  where id = p_job_id;

  return query select token, j.attempt_count + 1, j.user_id, j.input_ref;
end;
$$;

-- Stage/progress + lease renewal. ok=false means this run lost the job.
create or replace function public.job_heartbeat(
  p_job_id uuid, p_run_token uuid, p_stage text, p_progress integer, p_lease_seconds integer
) returns table (ok boolean, cancel_requested boolean)
language plpgsql
set search_path = public
as $$
declare
  c timestamptz;
begin
  update async_jobs set
    stage = coalesce(p_stage, stage),
    progress = greatest(progress, least(99, coalesce(p_progress, progress))),
    heartbeat_at = now(),
    lease_expires_at = now() + make_interval(secs => p_lease_seconds)
  where id = p_job_id and run_token = p_run_token and status = 'running'
  returning cancel_requested_at into c;
  if not found then
    return query select false, false;
    return;
  end if;
  return query select true, c is not null;
end;
$$;

-- Success: store the artifact (first write wins) and finish, only for the current run.
create or replace function public.job_succeed(p_job_id uuid, p_run_token uuid, p_result jsonb)
returns boolean
language plpgsql
set search_path = public
as $$
begin
  perform 1 from async_jobs
  where id = p_job_id and run_token = p_run_token and status = 'running'
  for update;
  if not found then
    return false;
  end if;
  insert into async_job_results (job_id, payload) values (p_job_id, p_result)
  on conflict (job_id) do nothing;
  update async_jobs set
    status = 'succeeded', stage = 'done', progress = 100,
    result_ref = jsonb_build_object('table', 'async_job_results', 'job_id', p_job_id),
    error_code = null, run_token = null, lease_expires_at = null, completed_at = now()
  where id = p_job_id;
  return true;
end;
$$;

-- Retryable error: schedule the next attempt (job state + due outbox row together),
-- or fail when the budget is spent. Returns the resulting status, or null if the run lost the job.
create or replace function public.job_retry(
  p_job_id uuid, p_run_token uuid, p_delay_seconds numeric, p_error_code text
) returns text
language plpgsql
set search_path = public
as $$
declare
  j async_jobs%rowtype;
  due timestamptz := now() + make_interval(secs => greatest(0, p_delay_seconds));
begin
  select * into j from async_jobs
  where id = p_job_id and run_token = p_run_token and status = 'running'
  for update;
  if not found then
    return null;
  end if;
  if j.attempt_count >= j.max_attempts then
    update async_jobs set status = 'failed', error_code = p_error_code,
      run_token = null, lease_expires_at = null, completed_at = now()
    where id = p_job_id;
    return 'failed';
  end if;
  update async_jobs set status = 'retrying', stage = 'waiting_to_retry', error_code = p_error_code,
    next_retry_at = due, run_token = null, lease_expires_at = null
  where id = p_job_id;
  insert into job_outbox (job_id, available_at) values (p_job_id, due);
  return 'retrying';
end;
$$;

create or replace function public.job_fail(p_job_id uuid, p_run_token uuid, p_error_code text)
returns boolean
language sql
set search_path = public
as $$
  with u as (
    update async_jobs set status = 'failed', error_code = p_error_code,
      run_token = null, lease_expires_at = null, completed_at = now()
    where id = p_job_id and run_token = p_run_token and status = 'running'
    returning 1
  )
  select exists (select 1 from u);
$$;

-- Worker acknowledges a cancellation request at a safe boundary.
create or replace function public.job_mark_cancelled(p_job_id uuid, p_run_token uuid)
returns boolean
language sql
set search_path = public
as $$
  with u as (
    update async_jobs set status = 'cancelled', stage = 'cancelled',
      run_token = null, lease_expires_at = null, completed_at = now()
    where id = p_job_id and run_token = p_run_token and status = 'running'
    returning 1
  )
  select exists (select 1 from u);
$$;

-- User cancellation. Queued/retrying jobs stop now; running jobs get a request
-- the worker honours at its next stage boundary. Returns the status after the call,
-- or null when the job doesn't exist or isn't this user's.
create or replace function public.job_cancel(p_job_id uuid, p_user_id uuid)
returns text
language plpgsql
set search_path = public
as $$
declare
  j async_jobs%rowtype;
begin
  select * into j from async_jobs where id = p_job_id and user_id = p_user_id for update;
  if not found then
    return null;
  end if;
  if j.status in ('queued', 'retrying') then
    update async_jobs set status = 'cancelled', stage = 'cancelled', cancel_requested_at = now(),
      completed_at = now(), next_retry_at = null
    where id = p_job_id;
    return 'cancelled';
  end if;
  if j.status = 'running' then
    update async_jobs set cancel_requested_at = coalesce(cancel_requested_at, now())
    where id = p_job_id;
    return 'running';
  end if;
  return j.status;
end;
$$;

-- ---------------------------------------------------------------------------
-- Recovery sweep: expired leases (worker crashed / hung) and queued or due-retry
-- jobs with nothing pending in the outbox (message lost). Bounded per call.
create or replace function public.job_reconcile(p_stale_seconds integer, p_limit integer)
returns table (expired_leases integer, requeued integer, failed integer)
language plpgsql
set search_path = public
as $$
declare
  r record;
  n_expired integer := 0;
  n_requeued integer := 0;
  n_failed integer := 0;
begin
  for r in
    select id, attempt_count, max_attempts, cancel_requested_at from async_jobs
    where status = 'running' and lease_expires_at < now()
    order by lease_expires_at
    limit p_limit
    for update skip locked
  loop
    n_expired := n_expired + 1;
    if r.cancel_requested_at is not null then
      update async_jobs set status = 'cancelled', stage = 'cancelled', run_token = null,
        lease_expires_at = null, completed_at = now()
      where id = r.id;
    elsif r.attempt_count >= r.max_attempts then
      update async_jobs set status = 'failed', error_code = 'worker_lost', run_token = null,
        lease_expires_at = null, completed_at = now()
      where id = r.id;
      n_failed := n_failed + 1;
    else
      update async_jobs set status = 'retrying', stage = 'waiting_to_retry', error_code = 'worker_lost',
        run_token = null, lease_expires_at = null, next_retry_at = now()
      where id = r.id;
      insert into job_outbox (job_id) values (r.id);
    end if;
  end loop;

  -- A message is presumed lost only when nothing is pending AND the latest
  -- publication is older than the threshold. A job merely waiting behind a
  -- backlog is republished at most once per threshold (duplicates are no-ops).
  for r in
    select j.id from async_jobs j
    where j.status in ('queued', 'retrying')
      and (j.status = 'queued' or j.next_retry_at < now() - make_interval(secs => p_stale_seconds))
      and j.updated_at < now() - make_interval(secs => p_stale_seconds)
      and not exists (
        select 1 from job_outbox o
        where o.job_id = j.id
          and (o.published_at is null or o.published_at > now() - make_interval(secs => p_stale_seconds))
      )
    order by j.updated_at
    limit p_limit
    for update of j skip locked
  loop
    insert into job_outbox (job_id) values (r.id);
    update async_jobs set updated_at = now() where id = r.id;
    n_requeued := n_requeued + 1;
  end loop;

  return query select n_expired, n_requeued, n_failed;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads, always scoped to the owner.
create or replace function public.job_get(p_job_id uuid, p_user_id uuid)
returns table (
  id uuid, kind text, status text, stage text, progress smallint, attempt_count integer,
  max_attempts integer, error_code text, next_retry_at timestamptz, cancel_requested_at timestamptz,
  created_at timestamptz, started_at timestamptz, completed_at timestamptz, updated_at timestamptz,
  result jsonb
)
language sql
stable
set search_path = public
as $$
  select j.id, j.kind, j.status, j.stage, j.progress, j.attempt_count, j.max_attempts, j.error_code,
         j.next_retry_at, j.cancel_requested_at, j.created_at, j.started_at, j.completed_at, j.updated_at,
         case when j.status = 'succeeded' then r.payload else null end
  from async_jobs j
  left join async_job_results r on r.job_id = j.id
  where j.id = p_job_id and j.user_id = p_user_id;
$$;

create or replace function public.job_list(p_user_id uuid, p_kind text, p_active_only boolean, p_limit integer)
returns table (
  id uuid, kind text, status text, stage text, progress smallint,
  error_code text, created_at timestamptz, completed_at timestamptz
)
language sql
stable
set search_path = public
as $$
  select j.id, j.kind, j.status, j.stage, j.progress, j.error_code, j.created_at, j.completed_at
  from async_jobs j
  where j.user_id = p_user_id
    and (p_kind is null or j.kind = p_kind)
    and (not p_active_only or j.status in ('queued', 'running', 'retrying'))
  order by j.created_at desc
  limit least(greatest(p_limit, 1), 50);
$$;

create or replace function public.job_runtime_heartbeat(p_name text, p_role text)
returns void
language sql
set search_path = public
as $$
  insert into job_runtime_heartbeats (name, role, seen_at) values (p_name, p_role, now())
  on conflict (name) do update set role = excluded.role, seen_at = now();
$$;

-- Operator view: queue depth/age per kind and status.
create or replace function public.job_stats()
returns table (kind text, status text, jobs bigint, oldest_age_seconds numeric)
language sql
stable
set search_path = public
as $$
  select j.kind, j.status, count(*),
         round(extract(epoch from now() - min(j.created_at))::numeric, 1)
  from async_jobs j
  where j.status in ('queued', 'running', 'retrying')
     or j.completed_at > now() - interval '1 hour'
  group by j.kind, j.status;
$$;

-- Dashboard snapshot for /stats in one call: live states, last-hour outcomes,
-- timings, top error codes and runtime heartbeats.
create or replace function public.job_overview()
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'now', now(),
    'active', coalesce((
      select jsonb_object_agg(kind || ':' || status, n)
      from (select kind, status, count(*) n from async_jobs
            where status in ('queued', 'running', 'retrying') group by kind, status) a
    ), '{}'::jsonb),
    'oldest_queued_seconds', coalesce((
      select jsonb_object_agg(kind, secs)
      from (select kind, round(extract(epoch from now() - min(created_at))::numeric, 1) secs
            from async_jobs where status = 'queued' group by kind) q
    ), '{}'::jsonb),
    'last_hour', coalesce((
      select jsonb_object_agg(kind || ':' || status, n)
      from (select kind, status, count(*) n from async_jobs
            where completed_at > now() - interval '1 hour' group by kind, status) h
    ), '{}'::jsonb),
    'timing_last_hour', coalesce((
      select jsonb_object_agg(kind, jsonb_build_object(
        'n', n, 'wait_p50', wait_p50, 'exec_p50', exec_p50, 'exec_p95', exec_p95))
      from (
        select kind, count(*) n,
          round((percentile_cont(0.5) within group (order by extract(epoch from started_at - created_at)))::numeric, 2) wait_p50,
          round((percentile_cont(0.5) within group (order by extract(epoch from completed_at - started_at)))::numeric, 2) exec_p50,
          round((percentile_cont(0.95) within group (order by extract(epoch from completed_at - started_at)))::numeric, 2) exec_p95
        from async_jobs
        where status = 'succeeded' and completed_at > now() - interval '1 hour' and started_at is not null
        group by kind
      ) t
    ), '{}'::jsonb),
    'errors_last_hour', coalesce((
      select jsonb_object_agg(error_code, n)
      from (select error_code, count(*) n from async_jobs
            where status = 'failed' and completed_at > now() - interval '1 hour' and error_code is not null
            group by error_code) e
    ), '{}'::jsonb),
    'outbox_pending', (select count(*) from job_outbox where published_at is null),
    'runtimes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', name, 'role', role,
        'age_seconds', round(extract(epoch from now() - seen_at)::numeric, 1)) order by role, name)
      from job_runtime_heartbeats where seen_at > now() - interval '1 day'
    ), '[]'::jsonb)
  );
$$;

-- Server-only: browser roles get nothing (service role bypasses RLS and grants).
revoke all on public.async_jobs, public.job_outbox, public.async_job_results,
  public.job_runtime_heartbeats from anon, authenticated;
revoke execute on function
  public.job_submit(uuid, text, jsonb, text, text, integer, integer, integer, integer),
  public.job_outbox_claim(integer, integer),
  public.job_outbox_mark_published(uuid[]),
  public.job_outbox_discard_terminal(),
  public.job_claim(uuid, text, integer),
  public.job_heartbeat(uuid, uuid, text, integer, integer),
  public.job_succeed(uuid, uuid, jsonb),
  public.job_retry(uuid, uuid, numeric, text),
  public.job_fail(uuid, uuid, text),
  public.job_mark_cancelled(uuid, uuid),
  public.job_cancel(uuid, uuid),
  public.job_reconcile(integer, integer),
  public.job_get(uuid, uuid),
  public.job_list(uuid, text, boolean, integer),
  public.job_runtime_heartbeat(text, text),
  public.job_stats(),
  public.job_overview()
from public, anon, authenticated;
