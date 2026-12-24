-- Inner dialogue: what a thought was about (a memory, himself, or picking up
-- an earlier thought), and the feeling he had while thinking it.
alter table public.thoughts
  add column if not exists kind text not null default 'memory'
    check (kind in ('memory', 'self', 'thread')),
  add column if not exists feeling text;

-- Feelings: Maverick's simulated mood over time. The newest row is how he
-- feels now. Worked out inside chats and thoughts he already has (no extra AI
-- calls). Kept apart from memories: a mood is never recalled as a fact.
create table if not exists public.moods (
  id uuid primary key default gen_random_uuid(),
  feeling text not null check (char_length(feeling) between 1 and 40),
  intensity smallint not null default 3 check (intensity between 1 and 5),
  reason text not null default '' check (char_length(reason) <= 300),
  source text not null default 'chat' check (source in ('chat', 'thought')),
  created_at timestamptz not null default now()
);
create index if not exists moods_created_idx on public.moods (created_at desc);

alter table public.moods enable row level security;
grant select, insert on public.moods to anon;
drop policy if exists "app secret" on public.moods;
create policy "app secret" on public.moods for all to anon
  using ((select private.request_has_app_secret())) with check ((select private.request_has_app_secret()));
