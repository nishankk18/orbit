-- A repeating task with no dates started its next occurrence from today in UTC, so completing one
-- between UTC midnight and local midnight (e.g. evenings in New York) scheduled it a day late.
-- Use the repeat rule's own time zone for "today". Same signature, so grants are kept.
create or replace function private.spawn_next_occurrence(p_task uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t public.tasks;
  rec jsonb;
  base timestamptz;
  all_day boolean;
  next_at timestamptz;
  delta interval;
  new_id uuid := gen_random_uuid();
  c record;
  new_checklist uuid;
begin
  select * into t from public.tasks where id = p_task;
  if not found or t.recurrence is null then
    return null;
  end if;
  -- Nothing repeats out of Trash.
  if t.deleted_at is not null or exists (select 1 from public.nodes where id = t.list_id and deleted_at is not null) then
    return null;
  end if;
  rec := t.recurrence - 'spawned';
  base := coalesce(t.due_at, t.start_at, (
    select date_trunc('day', now() at time zone z) at time zone 'UTC'
    from (select case when exists (select 1 from pg_catalog.pg_timezone_names where name = rec ->> 'tz')
                      then rec ->> 'tz' else 'UTC' end as z) zz));
  all_day := case when t.due_at is not null then t.due_all_day when t.start_at is not null then t.start_all_day else true end;
  next_at := private.next_occurrence(rec, base, all_day);
  if next_at is null then
    return null;
  end if;
  if rec ? 'until' and next_at > (rec ->> 'until')::timestamptz then
    return null;
  end if;
  if rec ? 'count' then
    if (rec ->> 'count')::integer <= 1 then
      return null;
    end if;
    rec := rec || jsonb_build_object('count', (rec ->> 'count')::integer - 1);
  end if;
  delta := next_at - base;

  insert into public.tasks (
    id, list_id, parent_id, group_id, title, description, description_text, priority,
    start_at, start_all_day, due_at, due_all_day, estimate_min, points, rank,
    assignee_ids, watcher_ids, tag_ids, custom, recurrence, created_by
  ) values (
    new_id, t.list_id, t.parent_id, t.group_id, t.title, t.description, t.description_text, t.priority,
    case when t.start_at is not null then t.start_at + delta end, t.start_all_day,
    case when t.due_at is not null then t.due_at + delta when t.start_at is null then next_at end,
    t.due_all_day, t.estimate_min, t.points, t.rank || 'V',
    t.assignee_ids, t.watcher_ids, t.tag_ids, t.custom, rec, t.created_by
  );

  for c in select * from public.checklists where task_id = t.id order by rank loop
    insert into public.checklists (task_id, name, rank) values (new_id, c.name, c.rank) returning id into new_checklist;
    insert into public.checklist_items (checklist_id, title, done, assignee_id, rank)
    select new_checklist, title, false, assignee_id, rank from public.checklist_items where checklist_id = c.id;
  end loop;
  return new_id;
end $$;
