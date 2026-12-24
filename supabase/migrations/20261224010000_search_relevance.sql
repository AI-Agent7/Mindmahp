-- search_nodes_v2 is search_nodes that also reports how the query matched each memory, so the app can
-- keep only memories that really relate to the question (with a small mind,
-- vector search otherwise ranks every memory, related or not).
create or replace function public.search_nodes_v2(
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
  score double precision,
  similarity double precision,
  text_match boolean
)
language sql stable set search_path = '' as $$
  with
  q as (select websearch_to_tsquery('english', regexp_replace(trim(query_text), '\s+', ' or ', 'g')) as tsq),
  semantic as (
    select n.id,
      1 - (n.embedding operator(extensions.<=>) query_embedding) as sim,
      row_number() over (order by n.embedding operator(extensions.<=>) query_embedding) as rank
    from public.nodes n
    where query_embedding is not null and n.embedding is not null
    order by n.embedding operator(extensions.<=>) query_embedding
    limit match_count * 3
  ),
  fulltext as (
    select n.id, row_number() over (order by ts_rank_cd(n.fts, q.tsq) desc) as rank
    from public.nodes n, q
    where n.fts @@ q.tsq
    limit match_count * 3
  ),
  fuzzy as (
    select n.id, row_number() over (order by extensions.word_similarity(query_text, n.label) desc) as rank
    from public.nodes n
    where extensions.word_similarity(query_text, n.label) > 0.35
    limit match_count * 3
  ),
  fused as (
    select coalesce(s.id, f.id, z.id) as id,
      coalesce(1.0 / (60 + s.rank), 0) * 1.2 +
      coalesce(1.0 / (60 + f.rank), 0) +
      coalesce(1.0 / (60 + z.rank), 0) * 0.8 as score,
      s.sim,
      (f.id is not null or z.id is not null) as text_match
    from semantic s
    full outer join fulltext f on f.id = s.id
    full outer join fuzzy z on z.id = coalesce(s.id, f.id)
  )
  select n.id, n.label, n.summary, n.kind, n.tags, n.importance,
    fused.score * (1 + (n.importance - 3) * 0.05 + case when n.pinned then 0.1 else 0 end) as score,
    fused.sim as similarity,
    fused.text_match
  from fused join public.nodes n on n.id = fused.id
  order by score desc
  limit match_count;
$$;

revoke all on function public.search_nodes_v2(text, extensions.vector, int) from public, anon, authenticated;
grant execute on function public.search_nodes_v2(text, extensions.vector, int) to service_role;
grant execute on function public.search_nodes_v2(text, extensions.vector, int) to anon;
