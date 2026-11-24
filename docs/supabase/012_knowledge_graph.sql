-- Smart Tutor Knowledge Graph (GraphRAG) — pgvector nodes, edges, curriculum chunks.
-- Run in Supabase SQL Editor after 011_smart_tutor_sessions.sql.
-- Requires the vector extension (Database → Extensions → vector, or below).
-- Embeddings: local Xenova/all-MiniLM-L6-v2 → vector(384).

create extension if not exists "vector";

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
do $$ begin
  create type public.kg_node_kind as enum (
    'concept',
    'fact',
    'example',
    'misconception',
    'note'
  );
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.kg_node_source as enum (
    'curriculum',
    'session'
  );
exception
  when duplicate_object then null;
end $$;

do $$ begin
  create type public.kg_edge_relation as enum (
    'is_a',
    'part_of',
    'causes',
    'depends_on',
    'contrasts',
    'mentions',
    'example_of'
  );
exception
  when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- Nodes
-- ---------------------------------------------------------------------------
create table if not exists public.kg_nodes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  session_id text,
  kind public.kg_node_kind not null default 'concept',
  label text not null,
  summary text not null default '',
  source public.kg_node_source not null default 'session',
  embedding vector(384),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kg_nodes_label_length check (char_length(label) between 1 and 200),
  constraint kg_nodes_summary_length check (char_length(summary) <= 4000),
  constraint kg_nodes_session_id_length
    check (session_id is null or char_length(session_id) between 1 and 100),
  constraint kg_nodes_curriculum_shape check (
    (source = 'curriculum' and user_id is null and session_id is null)
    or (source = 'session' and user_id is not null and session_id is not null)
  )
);

create index if not exists kg_nodes_user_session_idx
  on public.kg_nodes (user_id, session_id)
  where source = 'session';

create index if not exists kg_nodes_source_idx
  on public.kg_nodes (source);

create index if not exists kg_nodes_label_lower_idx
  on public.kg_nodes (lower(label));

create index if not exists kg_nodes_embedding_hnsw_idx
  on public.kg_nodes
  using hnsw (embedding vector_cosine_ops)
  where embedding is not null;

drop trigger if exists kg_nodes_set_updated_at on public.kg_nodes;
create trigger kg_nodes_set_updated_at
  before update on public.kg_nodes
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Edges
-- ---------------------------------------------------------------------------
create table if not exists public.kg_edges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  session_id text,
  from_node_id uuid not null references public.kg_nodes (id) on delete cascade,
  to_node_id uuid not null references public.kg_nodes (id) on delete cascade,
  relation public.kg_edge_relation not null default 'mentions',
  evidence text not null default '',
  confidence real not null default 0.7,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kg_edges_evidence_length check (char_length(evidence) <= 1000),
  constraint kg_edges_confidence_range check (confidence >= 0 and confidence <= 1),
  constraint kg_edges_session_id_length
    check (session_id is null or char_length(session_id) between 1 and 100),
  constraint kg_edges_not_self check (from_node_id <> to_node_id)
);

create index if not exists kg_edges_user_session_idx
  on public.kg_edges (user_id, session_id);

create index if not exists kg_edges_from_idx on public.kg_edges (from_node_id);
create index if not exists kg_edges_to_idx on public.kg_edges (to_node_id);

drop trigger if exists kg_edges_set_updated_at on public.kg_edges;
create trigger kg_edges_set_updated_at
  before update on public.kg_edges
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Curriculum chunks (text + embedding; source_ref links physics chunk ids)
-- ---------------------------------------------------------------------------
create table if not exists public.kg_chunks (
  id uuid primary key default gen_random_uuid(),
  source_ref text not null,
  title text not null default '',
  topic text not null default '',
  text text not null,
  embedding vector(384),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kg_chunks_source_ref_length check (char_length(source_ref) between 1 and 200),
  constraint kg_chunks_title_length check (char_length(title) <= 300),
  constraint kg_chunks_topic_length check (char_length(topic) <= 200),
  constraint kg_chunks_text_length check (char_length(text) between 1 and 12000),
  constraint kg_chunks_source_ref_unique unique (source_ref)
);

create index if not exists kg_chunks_topic_idx on public.kg_chunks (topic);

create index if not exists kg_chunks_embedding_hnsw_idx
  on public.kg_chunks
  using hnsw (embedding vector_cosine_ops)
  where embedding is not null;

drop trigger if exists kg_chunks_set_updated_at on public.kg_chunks;
create trigger kg_chunks_set_updated_at
  before update on public.kg_chunks
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.kg_nodes enable row level security;
alter table public.kg_edges enable row level security;
alter table public.kg_chunks enable row level security;

-- Curriculum nodes: readable by authenticated; writes via service role only.
drop policy if exists "kg_nodes_select_curriculum" on public.kg_nodes;
create policy "kg_nodes_select_curriculum"
  on public.kg_nodes for select
  to authenticated
  using (source = 'curriculum');

drop policy if exists "kg_nodes_select_own" on public.kg_nodes;
create policy "kg_nodes_select_own"
  on public.kg_nodes for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "kg_nodes_insert_own" on public.kg_nodes;
create policy "kg_nodes_insert_own"
  on public.kg_nodes for insert
  to authenticated
  with check (auth.uid() = user_id and source = 'session');

drop policy if exists "kg_nodes_update_own" on public.kg_nodes;
create policy "kg_nodes_update_own"
  on public.kg_nodes for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and source = 'session');

drop policy if exists "kg_nodes_delete_own" on public.kg_nodes;
create policy "kg_nodes_delete_own"
  on public.kg_nodes for delete
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "kg_edges_select_own" on public.kg_edges;
create policy "kg_edges_select_own"
  on public.kg_edges for select
  to authenticated
  using (
    user_id is null
    or auth.uid() = user_id
  );

drop policy if exists "kg_edges_insert_own" on public.kg_edges;
create policy "kg_edges_insert_own"
  on public.kg_edges for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "kg_edges_update_own" on public.kg_edges;
create policy "kg_edges_update_own"
  on public.kg_edges for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "kg_edges_delete_own" on public.kg_edges;
create policy "kg_edges_delete_own"
  on public.kg_edges for delete
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "kg_chunks_select_authenticated" on public.kg_chunks;
create policy "kg_chunks_select_authenticated"
  on public.kg_chunks for select
  to authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- Match RPCs (service role / authenticated; filter session + curriculum)
-- ---------------------------------------------------------------------------
create or replace function public.match_kg_nodes(
  query_embedding vector(384),
  match_user_id uuid default null,
  match_session_id text default null,
  match_count int default 8
)
returns table (
  id uuid,
  user_id uuid,
  session_id text,
  kind public.kg_node_kind,
  label text,
  summary text,
  source public.kg_node_source,
  similarity float
)
language sql
stable
as $$
  select
    n.id,
    n.user_id,
    n.session_id,
    n.kind,
    n.label,
    n.summary,
    n.source,
    (1 - (n.embedding <=> query_embedding))::float as similarity
  from public.kg_nodes n
  where n.embedding is not null
    and (
      n.source = 'curriculum'
      or (
        match_user_id is not null
        and n.user_id = match_user_id
        and (
          match_session_id is null
          or n.session_id = match_session_id
        )
      )
    )
  order by n.embedding <=> query_embedding
  limit greatest(1, least(coalesce(match_count, 8), 32));
$$;

create or replace function public.match_kg_chunks(
  query_embedding vector(384),
  match_count int default 6
)
returns table (
  id uuid,
  source_ref text,
  title text,
  topic text,
  text text,
  similarity float
)
language sql
stable
as $$
  select
    c.id,
    c.source_ref,
    c.title,
    c.topic,
    c.text,
    (1 - (c.embedding <=> query_embedding))::float as similarity
  from public.kg_chunks c
  where c.embedding is not null
  order by c.embedding <=> query_embedding
  limit greatest(1, least(coalesce(match_count, 6), 24));
$$;

grant execute on function public.match_kg_nodes(vector, uuid, text, int) to authenticated, service_role;
grant execute on function public.match_kg_chunks(vector, int) to authenticated, service_role;
