-- Migrate GraphRAG embeddings to local MiniLM vector(384).
-- Use if you already applied an older 012 with vector(1536) or vector(768).
-- Fresh installs: skip this and just run the current 012 (already 384-d).

drop index if exists public.kg_nodes_embedding_hnsw_idx;
drop index if exists public.kg_chunks_embedding_hnsw_idx;

update public.kg_nodes set embedding = null where embedding is not null;
update public.kg_chunks set embedding = null where embedding is not null;

alter table public.kg_nodes
  alter column embedding type vector(384)
  using null;

alter table public.kg_chunks
  alter column embedding type vector(384)
  using null;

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

create index if not exists kg_nodes_embedding_hnsw_idx
  on public.kg_nodes
  using hnsw (embedding vector_cosine_ops)
  where embedding is not null;

create index if not exists kg_chunks_embedding_hnsw_idx
  on public.kg_chunks
  using hnsw (embedding vector_cosine_ops)
  where embedding is not null;

grant execute on function public.match_kg_nodes(vector, uuid, text, int) to authenticated, service_role;
grant execute on function public.match_kg_chunks(vector, int) to authenticated, service_role;
