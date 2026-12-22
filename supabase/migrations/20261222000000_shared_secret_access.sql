-- Optional access path for deployments that only have a publishable (anon) key.
--
-- The app sends `x-mindmahp-secret: <MINDMAHP_DB_SECRET>` on every request.
-- Policies let the anon role through only when the SHA-256 of that header
-- matches a hash stored in a private schema that the API never exposes.
-- Without the header (or with a wrong one) the publishable key sees nothing.
--
-- Set the hash once, outside version control:
--   insert into private.app_secrets (name, sha256_hex)
--   values ('mindmahp', encode(sha256(convert_to('<secret>', 'UTF8')), 'hex'))
--   on conflict (name) do update set sha256_hex = excluded.sha256_hex;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.app_secrets (
  name text primary key,
  sha256_hex text not null check (sha256_hex ~ '^[0-9a-f]{64}$')
);
revoke all on private.app_secrets from public, anon, authenticated;

create or replace function private.request_has_app_secret()
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from private.app_secrets s
    where s.name = 'mindmahp'
      and s.sha256_hex = encode(
        sha256(convert_to(
          coalesce(current_setting('request.headers', true)::json ->> 'x-mindmahp-secret', ''),
          'UTF8'
        )),
        'hex'
      )
  );
$$;
revoke all on function private.request_has_app_secret() from public;
grant usage on schema private to anon;
grant execute on function private.request_has_app_secret() to anon;

grant select, insert, update, delete on public.nodes, public.edges, public.conversations, public.settings to anon;

create policy "app secret" on public.nodes for all to anon
  using ((select private.request_has_app_secret())) with check ((select private.request_has_app_secret()));
create policy "app secret" on public.edges for all to anon
  using ((select private.request_has_app_secret())) with check ((select private.request_has_app_secret()));
create policy "app secret" on public.conversations for all to anon
  using ((select private.request_has_app_secret())) with check ((select private.request_has_app_secret()));
create policy "app secret" on public.settings for all to anon
  using ((select private.request_has_app_secret())) with check ((select private.request_has_app_secret()));

grant execute on function public.search_nodes(text, extensions.vector, int) to anon;
grant execute on function public.touch_nodes(uuid[]) to anon;
