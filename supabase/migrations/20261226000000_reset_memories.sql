-- "Clear memories" button: wipes memories (nodes) and their connections
-- (edges) in one transaction, after saving a full copy in the private
-- schema, which the API never exposes. Thoughts, journal, moods, chats and
-- settings are not touched.
--
-- Callable only with the app secret header (same check as the table
-- policies), so only the signed-in app server can run it.
--
-- To restore a reset (newest first: select id, made_at from private.memory_resets):
--   insert into public.nodes (id,label,summary,kind,tags,importance,pinned,embedding,access_count,last_accessed_at,created_at,updated_at)
--     select id,label,summary,kind,tags,importance,pinned,embedding,access_count,last_accessed_at,created_at,updated_at
--     from jsonb_populate_recordset(null::public.nodes, (select nodes from private.memory_resets where id = <id>));
--   insert into public.edges select * from jsonb_populate_recordset(null::public.edges, (select edges from private.memory_resets where id = <id>));

create table if not exists private.memory_resets (
  id bigint generated always as identity primary key,
  made_at timestamptz not null default now(),
  node_count int not null,
  edge_count int not null,
  nodes jsonb not null,
  edges jsonb not null
);
alter table private.memory_resets enable row level security;
revoke all on private.memory_resets from public, anon, authenticated;

create or replace function public.reset_memories()
returns json
language plpgsql security definer set search_path = '' as $$
declare
  n int;
  e int;
  rid bigint;
begin
  if not (select private.request_has_app_secret()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into private.memory_resets (node_count, edge_count, nodes, edges)
  select
    (select count(*) from public.nodes),
    (select count(*) from public.edges),
    coalesce((select jsonb_agg(to_jsonb(x) - 'fts') from public.nodes x), '[]'::jsonb),
    coalesce((select jsonb_agg(to_jsonb(y)) from public.edges y), '[]'::jsonb)
  returning id, node_count, edge_count into rid, n, e;
  delete from public.edges where true;
  delete from public.nodes where true;
  return json_build_object('resetId', rid, 'memories', n, 'links', e);
end;
$$;
revoke all on function public.reset_memories() from public;
grant execute on function public.reset_memories() to anon;
