-- Review fixes for search_workspace() (20261117100200_search_everything.sql):
-- * A task found by its title now always ranks above one found only by a comment or checklist item.
--   Body hits scored up to ~0.55, above most title matches (searching "review" listed two comment
--   and checklist hits before the task called "Security review ..."), and in TaskPicker, which
--   keeps only tasks, they could push real title matches out of the 20-row limit.
-- * A comment snippet that starts mid-text begins with "…".
-- Same signature and return type, so create or replace keeps the existing grants.

create or replace function public.search_workspace(p_workspace uuid, p_query text, p_limit integer default 20)
returns table (kind text, id uuid, title text, number integer, list_id uuid, parent_id uuid, status_id uuid, score real, snippet text)
language plpgsql stable set search_path = public, extensions as $$
#variable_conflict use_column
declare
  -- Nobody types more than this into a search box; trigram matching cost grows with the query.
  q text := left(btrim(coalesce(p_query, '')), 200);
  -- % and _ are what the person typed, not wildcards.
  pattern text := '%' || replace(replace(replace(left(btrim(coalesce(p_query, '')), 200), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  -- Snippets start a little before the first word typed, so the match is in view.
  first_word text := lower(split_part(left(btrim(coalesce(p_query, '')), 200), ' ', 1));
  lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  prefix_query tsquery;
  ref_number integer;
begin
  if q = '' then
    return;
  end if;
  select to_tsquery('simple', string_agg(w || ':*', ' & '))
  into prefix_query
  from (
    select regexp_replace(lower(x), '[^[:alnum:]]', '', 'g') as w
    from regexp_split_to_table(q, '\s+') x
  ) words
  where w <> '';
  if q ~ '^([A-Za-z][A-Za-z0-9]*-)?#?[0-9]{1,9}$' then
    ref_number := substring(q from '([0-9]+)$')::integer;
  end if;

  return query
  select * from (
    select 'task'::text, t.id, t.title, t.number, t.list_id, t.parent_id, t.status_id,
      (case when t.number = ref_number then 10 else 0 end
        + case when lower(t.title) = lower(q) then 20 else 0 end
        + coalesce(ts_rank(t.search, prefix_query), 0)
        + similarity(t.title, q))::real as score,
      null::text
    from public.tasks t
    where t.workspace_id = p_workspace
      and t.deleted_at is null
      and (
        t.number = ref_number
        or (prefix_query is not null and t.search @@ prefix_query)
        or t.title % q
        or t.title ilike pattern
      )
    order by score desc
    limit lim
  ) tasks_found
  union all
  select * from (
    select n.kind::text, n.id, n.name, null::integer, n.parent_id, null::uuid, null::uuid,
      (similarity(n.name, q) + case when n.name ilike q || '%' then 1 else 0 end)::real,
      null::text
    from public.nodes n
    where n.workspace_id = p_workspace and n.deleted_at is null
      and (n.name ilike pattern or n.name % q)
    order by 8 desc
    limit 8
  ) nodes_found
  union all
  -- One hit per task (its best comment). Body hits score below zero, so every title hit (>= 0) ranks first.
  select * from (
    select * from (
      select distinct on (t.id) 'comment'::text, t.id, t.title, t.number, t.list_id, t.parent_id, t.status_id,
        (0.5 * coalesce(ts_rank(to_tsvector('simple', c.body_text), prefix_query), 0)
          + case when c.body_text ilike pattern then 0.3 else 0 end - 1)::real as score,
        case when strpos(lower(c.body_text), first_word) > 31 then '…' else '' end
          || substr(c.body_text, greatest(strpos(lower(c.body_text), first_word) - 30, 1), 160)
      from public.comments c
      join public.tasks t on t.id = c.task_id
      where c.workspace_id = p_workspace
        and c.deleted_at is null
        and t.deleted_at is null
        and ((prefix_query is not null and to_tsvector('simple', c.body_text) @@ prefix_query) or c.body_text ilike pattern)
      order by t.id, score desc
    ) per_task
    order by score desc
    limit 10
  ) comments_found
  union all
  select * from (
    select * from (
      select distinct on (t.id) 'checklist'::text, t.id, t.title, t.number, t.list_id, t.parent_id, t.status_id,
        (0.5 * coalesce(ts_rank(to_tsvector('simple', ci.title), prefix_query), 0)
          + case when ci.title ilike pattern then 0.3 else 0 end - 1)::real as score,
        ci.title
      from public.checklist_items ci
      join public.tasks t on t.id = ci.task_id
      where ci.workspace_id = p_workspace
        and t.deleted_at is null
        and ((prefix_query is not null and to_tsvector('simple', ci.title) @@ prefix_query) or ci.title ilike pattern)
      order by t.id, score desc
    ) per_task
    order by score desc
    limit 10
  ) checklist_found
  order by score desc
  limit lim;
end $$;
