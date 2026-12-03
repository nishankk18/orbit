-- Time tracking review fixes.
--
-- 1. The task total lost updates when two entries on one task finished at once (each trigger summed
--    under its own snapshot, the later write won). Lock the task row first, then sum: under READ
--    COMMITTED the sum then sees the other transaction's committed entry.
-- 2. An entry could end arbitrarily far in the future (only the start was bounded), inflating
--    tracked time and timesheets. Bound the end the same way as the start.

create or replace function private.time_entries_total() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := coalesce(new.task_id, old.task_id);
  total integer;
begin
  perform 1 from public.tasks where id = t for update;
  select coalesce(sum(minutes), 0) into total from public.time_entries where task_id = t;
  update public.tasks set time_tracked_min = total where id = t and time_tracked_min is distinct from total;
  return null;
end $$;

create or replace function private.time_entries_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t record;
begin
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.task_id := old.task_id;
    new.user_id := old.user_id;
    new.workspace_id := old.workspace_id;
    -- Always the task's list: tasks_time_entries_follow moves entries by updating this.
    new.list_id := coalesce((select list_id from public.tasks where id = old.task_id), old.list_id);
    new.created_at := old.created_at;
  else
    select workspace_id, list_id, deleted_at into t from public.tasks where id = new.task_id;
    if t.workspace_id is null then
      raise exception 'That task no longer exists.' using errcode = '23503';
    end if;
    if t.deleted_at is not null then
      raise exception 'That task is in Trash.' using errcode = '23514';
    end if;
    new.workspace_id := t.workspace_id;
    new.list_id := t.list_id;
    new.user_id := coalesce(auth.uid(), new.user_id);
    new.created_at := now();
  end if;
  if new.started_at > now() + interval '1 day' or new.ended_at > now() + interval '1 day' then
    raise exception 'Time cannot be logged in the future.' using errcode = '23514';
  end if;
  return new;
end $$;
