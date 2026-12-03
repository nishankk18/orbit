-- Search that finds everything: comments and checklist items join tasks and places in
-- search_workspace(), and an exact title match always comes first. Subtasks were never filtered
-- out; task numbers ("ORB-12", "#12", "12") already matched.
--
-- Comment and checklist hits come back as kind 'comment' / 'checklist' with id = the task they
-- belong to (what the palette opens), title = that task's title, and snippet = the matching text.
-- The function stays security invoker, so the comments, checklist_items and tasks read policies
-- decide what each person finds, exactly as for tasks.

create index comments_search_idx on public.comments using gin (to_tsvector('simple', body_text)) where deleted_at is null;
create index comments_body_trgm_idx on public.comments using gin (body_text extensions.gin_trgm_ops) where deleted_at is null;
create index checklist_items_search_idx on public.checklist_items using gin (to_tsvector('simple', title));
create index checklist_items_title_trgm_idx on public.checklist_items using gin (title extensions.gin_trgm_ops);

-- The result gains a column, which create or replace cannot do.
drop function public.search_workspace(uuid, text, integer);

create function public.search_workspace(p_workspace uuid, p_query text, p_limit integer default 20)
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
  -- One hit per task (its best comment), scored below a title match of similar strength.
  select * from (
    select * from (
      select distinct on (t.id) 'comment'::text, t.id, t.title, t.number, t.list_id, t.parent_id, t.status_id,
        (0.2 + 0.5 * coalesce(ts_rank(to_tsvector('simple', c.body_text), prefix_query), 0)
          + case when c.body_text ilike pattern then 0.3 else 0 end)::real as score,
        substr(c.body_text, greatest(strpos(lower(c.body_text), first_word) - 30, 1), 160)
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
        (0.2 + 0.5 * coalesce(ts_rank(to_tsvector('simple', ci.title), prefix_query), 0)
          + case when ci.title ilike pattern then 0.3 else 0 end)::real as score,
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

revoke execute on function public.search_workspace(uuid, text, integer) from public, anon;
grant execute on function public.search_workspace(uuid, text, integer) to authenticated, service_role;
