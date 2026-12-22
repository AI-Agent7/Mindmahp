-- Mindmahp: the bot's mindmap (nodes + links), conversations and settings.
-- Every table has RLS on and no policies: only the server (service role) can
-- read or write. The browser never talks to Supabase directly.

create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- array_to_string is only STABLE, so wrap it for use in a generated column.
create or replace function public.immutable_tags_text(tags text[])
returns text language sql immutable parallel safe set search_path = '' as $$
  select array_to_string(tags, ' ')
$$;

-- ─── Nodes: one idea, person, fact, preference... per row ──────────────────
create table public.nodes (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(label) between 1 and 120),
  summary text not null default '' check (char_length(summary) <= 4000),
  kind text not null default 'concept'
    check (kind in ('concept','person','project','fact','preference','event','idea','task','place','resource')),
  tags text[] not null default '{}',
  importance smallint not null default 3 check (importance between 1 and 5),
  pinned boolean not null default false,
  embedding extensions.vector(1536),
  fts tsvector generated always as (
    setweight(to_tsvector('english', coalesce(label, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(summary, '')), 'B') ||
    setweight(to_tsvector('english', public.immutable_tags_text(tags)), 'C')
  ) stored,
  access_count integer not null default 0,
  last_accessed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Labels are unique, ignoring case, so the bot can't create duplicates.
create unique index nodes_label_unique on public.nodes (lower(label));
create index nodes_fts_idx on public.nodes using gin (fts);
create index nodes_label_trgm_idx on public.nodes using gin (label extensions.gin_trgm_ops);
create index nodes_embedding_idx on public.nodes
  using hnsw (embedding extensions.vector_cosine_ops);

-- ─── Edges: directed, labelled links between nodes ─────────────────────────
create table public.edges (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.nodes(id) on delete cascade,
  target_id uuid not null references public.nodes(id) on delete cascade,
  relation text not null default 'related_to'
    check (char_length(relation) between 1 and 60),
  weight real not null default 1 check (weight > 0 and weight <= 10),
  created_at timestamptz not null default now(),
  check (source_id <> target_id),
  unique (source_id, target_id, relation)
);
create index edges_source_idx on public.edges (source_id);
create index edges_target_idx on public.edges (target_id);

-- ─── Conversations: UI messages kept as json (not jsonb) so key order, and
-- therefore prompt caching, is preserved. ─────────────────────────────────
create table public.conversations (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  title text not null default 'New chat',
  messages json not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index conversations_updated_idx on public.conversations (updated_at desc);

-- ─── Settings: a single row of user-level customisation ────────────────────
create table public.settings (
  id text primary key default 'default' check (id = 'default'),
  bot_name text not null default 'Mindmahp',
  instructions text not null default '',
  model text not null default 'anthropic/claude-sonnet-5.5',
  auto_memory boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values ('default') on conflict do nothing;

-- ─── updated_at bookkeeping ────────────────────────────────────────────────
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger nodes_touch before update on public.nodes
  for each row
  when (old.label is distinct from new.label
     or old.summary is distinct from new.summary
     or old.kind is distinct from new.kind
     or old.tags is distinct from new.tags
     or old.importance is distinct from new.importance
     or old.pinned is distinct from new.pinned)
  execute function public.touch_updated_at();
create trigger conversations_touch before update on public.conversations
  for each row execute function public.touch_updated_at();
create trigger settings_touch before update on public.settings
  for each row execute function public.touch_updated_at();

-- ─── Hybrid search: vector similarity + full text + fuzzy label match,
-- fused with Reciprocal Rank Fusion. query_embedding may be null, in which
-- case only the lexical signals are used. ──────────────────────────────────
create or replace function public.search_nodes(
  query_text text,
  query_embedding extensions.vector(1536) default null,
  match_count int default 8
)
returns table (
  id uuid,
  label text,
  summary text,
  kind text,
  tags text[],
  importance smallint,
  score double precision
)
language sql stable set search_path = '' as $$
  with
  -- OR the words together so natural-language queries match partially;
  -- ts_rank_cd still ranks rows matching more words higher.
  q as (select websearch_to_tsquery('english', regexp_replace(trim(query_text), '\s+', ' or ', 'g')) as tsq),
  semantic as (
    select n.id, row_number() over (order by n.embedding operator(extensions.<=>) query_embedding) as rank
    from public.nodes n
    where query_embedding is not null and n.embedding is not null
    order by n.embedding operator(extensions.<=>) query_embedding
    limit match_count * 3
  ),
  fulltext as (
    select n.id, row_number() over (
      order by ts_rank_cd(n.fts, q.tsq) desc
    ) as rank
    from public.nodes n, q
    where n.fts @@ q.tsq
    limit match_count * 3
  ),
  fuzzy as (
    select n.id, row_number() over (
      order by extensions.word_similarity(query_text, n.label) desc
    ) as rank
    from public.nodes n
    where extensions.word_similarity(query_text, n.label) > 0.35
    limit match_count * 3
  ),
  fused as (
    select coalesce(s.id, f.id, z.id) as id,
      coalesce(1.0 / (60 + s.rank), 0) * 1.2 +
      coalesce(1.0 / (60 + f.rank), 0) +
      coalesce(1.0 / (60 + z.rank), 0) * 0.8 as score
    from semantic s
    full outer join fulltext f on f.id = s.id
    full outer join fuzzy z on z.id = coalesce(s.id, f.id)
  )
  select n.id, n.label, n.summary, n.kind, n.tags, n.importance,
    -- small boost for important and pinned memories
    fused.score * (1 + (n.importance - 3) * 0.05 + case when n.pinned then 0.1 else 0 end) as score
  from fused join public.nodes n on n.id = fused.id
  order by score desc
  limit match_count;
$$;

-- Mark nodes as recalled (feeds future ranking and the UI's "recent" glow).
create or replace function public.touch_nodes(node_ids uuid[])
returns void language sql volatile set search_path = '' as $$
  update public.nodes
  set access_count = access_count + 1, last_accessed_at = now()
  where id = any(node_ids);
$$;

-- ─── Lock it down: server-only access ──────────────────────────────────────
alter table public.nodes enable row level security;
alter table public.edges enable row level security;
alter table public.conversations enable row level security;
alter table public.settings enable row level security;

revoke all on function public.search_nodes(text, extensions.vector, int) from public, anon, authenticated;
revoke all on function public.touch_nodes(uuid[]) from public, anon, authenticated;
revoke all on function public.touch_updated_at() from public, anon, authenticated;
grant execute on function public.search_nodes(text, extensions.vector, int) to service_role;
grant execute on function public.touch_nodes(uuid[]) to service_role;
