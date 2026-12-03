-- Time tracking: timers and manual entries on tasks.
--
-- An entry belongs to a task and a person. ended_at null means the timer is still running; a
-- partial unique index keeps it to one running timer per person. Entries carry the task's
-- workspace and list (kept in step when the task moves) so policies never join, like comments.
-- tasks.time_tracked_min is the denormalised total of finished entries: it rides the existing
-- list broadcast, so the "Time tracked" column updates live and the view engine needs no extra data.

alter table public.tasks add column time_tracked_min integer not null default 0;

create table public.time_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  list_id uuid not null references public.nodes (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  minutes integer generated always as (
    case when ended_at is null then null else round(extract(epoch from (ended_at - started_at)) / 60)::integer end
  ) stored,
  billable boolean not null default false,
  note text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);

create unique index time_entries_one_running on public.time_entries (user_id) where ended_at is null;
create index time_entries_task_idx on public.time_entries (task_id, started_at);
create index time_entries_user_idx on public.time_entries (user_id, started_at);
create index time_entries_ws_idx on public.time_entries (workspace_id, started_at);
create index time_entries_list_idx on public.time_entries (list_id);

-- ---------------------------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------------------------

create function private.time_entries_before_write() returns trigger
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
  if new.started_at > now() + interval '1 day' then
    raise exception 'Time cannot be logged in the future.' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger time_entries_before_write before insert or update on public.time_entries
  for each row execute function private.time_entries_before_write();

/** Keep tasks.time_tracked_min equal to the sum of the task's finished entries. */
create function private.time_entries_total() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := coalesce(new.task_id, old.task_id);
  total integer;
begin
  select coalesce(sum(minutes), 0) into total from public.time_entries where task_id = t;
  update public.tasks set time_tracked_min = total where id = t and time_tracked_min is distinct from total;
  return null;
end $$;

create trigger time_entries_total after insert or delete or update of started_at, ended_at on public.time_entries
  for each row execute function private.time_entries_total();

/** Entries follow their task to another list (subtasks moved along with it fire this too). */
create function private.time_entries_follow_task() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.time_entries set list_id = new.list_id where task_id = new.id;
  return null;
end $$;

create trigger tasks_time_entries_follow after update of list_id on public.tasks
  for each row when (old.list_id is distinct from new.list_id)
  execute function private.time_entries_follow_task();

-- The total is bookkeeping: changing it must not write an activity event or notify watchers.
create or replace function private.task_untracked_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'id', 'workspace_id', 'number', 'version', 'updated_at', 'created_at', 'created_by', 'rank',
    'search', 'description', 'description_text', 'has_description', 'custom', 'watcher_ids',
    'checklist_total', 'checklist_done', 'comment_count', 'attachment_count', 'completed_at',
    'status_category', 'deleted_by', 'delete_batch', 'time_tracked_min'
  ]
$$;

-- ---------------------------------------------------------------------------------------------
-- Live updates: the open task panel refetches its Time section (task:<id>), and the person's
-- other tabs and devices refresh their running timer and timesheet (user:<id>).
-- ---------------------------------------------------------------------------------------------

create function private.broadcast_time_entries() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  touched jsonb;
  r record;
begin
  if tg_op = 'DELETE' then
    select coalesce(jsonb_agg(jsonb_build_object('task_id', o.task_id, 'user_id', o.user_id)), '[]') into touched from old_rows o;
  else
    select coalesce(jsonb_agg(jsonb_build_object('task_id', n.task_id, 'user_id', n.user_id)), '[]') into touched from new_rows n;
  end if;
  for r in select distinct x ->> 'task_id' as tid from jsonb_array_elements(touched) x loop
    perform realtime.send(jsonb_build_object('table', 'time_entries'), 'part', 'task:' || r.tid, true);
  end loop;
  for r in select distinct x ->> 'user_id' as uid from jsonb_array_elements(touched) x loop
    perform realtime.send('{}'::jsonb, 'time', 'user:' || r.uid, true);
  end loop;
  return null;
end $$;

create trigger time_entries_broadcast_insert after insert on public.time_entries
  referencing new table as new_rows for each statement execute function private.broadcast_time_entries();
create trigger time_entries_broadcast_update after update on public.time_entries
  referencing new table as new_rows for each statement execute function private.broadcast_time_entries();
create trigger time_entries_broadcast_delete after delete on public.time_entries
  referencing old table as old_rows for each statement execute function private.broadcast_time_entries();

-- ---------------------------------------------------------------------------------------------
-- RLS: read what you can see; add your own on lists you can edit; change your own (with edit
-- access), or anyone's as a workspace owner or admin.
-- ---------------------------------------------------------------------------------------------

alter table public.time_entries enable row level security;

create policy "time: read" on public.time_entries for select to authenticated
  using (list_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "time: add mine" on public.time_entries for insert to authenticated
  with check (user_id = (select auth.uid()) and list_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "time: edit mine or as admin" on public.time_entries for update to authenticated
  using (
    (user_id = (select auth.uid()) and list_id = any ((select private.my_node_ids(3))::uuid[]))
    or workspace_id = any ((select private.my_admin_workspace_ids())::uuid[])
  );
create policy "time: delete mine or as admin" on public.time_entries for delete to authenticated
  using (
    (user_id = (select auth.uid()) and list_id = any ((select private.my_node_ids(3))::uuid[]))
    or workspace_id = any ((select private.my_admin_workspace_ids())::uuid[])
  );

revoke insert, update, delete on public.time_entries from anon, authenticated;
revoke select on public.time_entries from anon;
grant select on public.time_entries to authenticated;
grant insert (id, task_id, started_at, ended_at, billable, note) on public.time_entries to authenticated;
grant update (started_at, ended_at, billable, note) on public.time_entries to authenticated;
grant delete on public.time_entries to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Timer RPCs
-- ---------------------------------------------------------------------------------------------

/** Start a timer on a task, stopping whatever timer the caller had running. */
create function public.start_timer(p_task uuid) returns public.time_entries
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  e public.time_entries;
begin
  if auth.uid() is null then
    raise exception 'Sign in to track time.' using errcode = '42501';
  end if;
  select list_id, deleted_at into t from public.tasks where id = p_task;
  if t.list_id is null or private.node_perm(t.list_id) < 1 then
    raise exception 'That task no longer exists.' using errcode = '23503';
  end if;
  if private.node_perm(t.list_id) < 3 then
    raise exception 'You need edit access to this list to track time.' using errcode = '42501';
  end if;
  update public.time_entries set ended_at = greatest(now(), started_at)
  where user_id = auth.uid() and ended_at is null;
  insert into public.time_entries (task_id, user_id, started_at) values (p_task, auth.uid(), now())
  returning * into e;
  return e;
end $$;

/** Stop the caller's running timer. Returns the finished entry, or null if none was running. */
create function public.stop_timer() returns public.time_entries
language plpgsql security definer set search_path = '' as $$
declare
  e public.time_entries;
begin
  update public.time_entries set ended_at = greatest(now(), started_at)
  where user_id = auth.uid() and ended_at is null
  returning * into e;
  return e;
end $$;

revoke execute on function public.start_timer(uuid), public.stop_timer() from public, anon;
grant execute on function public.start_timer(uuid), public.stop_timer() to authenticated, service_role;
