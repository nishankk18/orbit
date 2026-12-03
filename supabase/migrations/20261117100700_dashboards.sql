-- Overview dashboard: which tasks had their due date pushed later recently, for the "Project health"
-- chip. Security invoker, so the events policy decides what the caller sees: a list they cannot
-- read contributes nothing, whatever ids they pass.

create index events_list_created_idx on public.events (list_id, created_at) where task_id is not null;

create function public.slipped_task_ids(p_list_ids uuid[], p_days integer default 14)
returns setof uuid
language sql stable security invoker set search_path = '' as $$
  select distinct e.task_id
  from public.events e
  where e.list_id = any (p_list_ids)
    and e.task_id is not null
    and e.verb = 'updated'
    and e.entity_type = 'task'
    and e.created_at >= now() - make_interval(days => least(greatest(coalesce(p_days, 14), 1), 90))
    and jsonb_typeof(e.changes -> 'due_at' -> 'from') = 'string'
    and jsonb_typeof(e.changes -> 'due_at' -> 'to') = 'string'
    and (e.changes -> 'due_at' ->> 'to')::timestamptz > (e.changes -> 'due_at' ->> 'from')::timestamptz
$$;

revoke execute on function public.slipped_task_ids(uuid[], integer) from public, anon;
grant execute on function public.slipped_task_ids(uuid[], integer) to authenticated, service_role;
