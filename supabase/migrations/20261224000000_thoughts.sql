-- Maverick's inner thoughts: musings he has on his own between chats.
-- Kept apart from nodes on purpose: a thought is never recalled as a fact.
create table public.thoughts (
  id uuid primary key default gen_random_uuid(),
  text text not null check (char_length(text) between 1 and 4000),
  node_ids uuid[] not null default '{}',
  trigger text not null default 'idle' check (trigger in ('idle', 'scheduled')),
  created_at timestamptz not null default now()
);
create index thoughts_created_idx on public.thoughts (created_at desc);

alter table public.thoughts enable row level security;

grant select, insert, delete on public.thoughts to anon;
create policy "app secret" on public.thoughts for all to anon
  using ((select private.request_has_app_secret())) with check ((select private.request_has_app_secret()));
