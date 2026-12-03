-- No-code automations: "when <trigger> and <conditions> then <actions>" rules on a space, folder or
-- list. They run inside Postgres, in the same transaction as the change that triggers them, so
-- there is no queue to fall behind and nothing to meter: no run caps.
--
--   trigger     { type: task_created | status_changed | assignee_added | priority_changed |
--                 due_date_arrives, status_id?, done?, user_id?, priority? }
--   conditions  [{ field: status | priority | assignee | tag | due | subtask, op, value? }], all must hold
--   actions     [{ type: set_status | set_priority | add_assignee | remove_assignee | set_due |
--                 move_to_list | add_comment | add_tag | create_subtask, ... }], run in order
--
-- Loop guard: while an automation's actions run, orbit.automation is set and no automation fires,
-- so actions never trigger other automations (or themselves).

create table public.automations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  scope_node_id uuid not null references public.nodes (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  enabled boolean not null default true,
  trigger jsonb not null,
  conditions jsonb not null default '[]',
  actions jsonb not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  run_count integer not null default 0,
  last_run_at timestamptz
);

create index automations_scope_idx on public.automations (scope_node_id);
create index automations_enabled_idx on public.automations (workspace_id) where enabled;

/** The run history: the last 100 runs of each automation. */
create table public.automation_runs (
  id bigint generated always as identity primary key,
  automation_id uuid not null references public.automations (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  task_id uuid references public.tasks (id) on delete set null,
  ok boolean not null,
  error text,
  created_at timestamptz not null default now()
);

create index automation_runs_idx on public.automation_runs (automation_id, id desc);
create index automation_runs_task_idx on public.automation_runs (task_id) where task_id is not null;

/** "Due date arrives" fires once per task and due date; moving the date arms it again. */
create table public.automation_due_fired (
  automation_id uuid not null references public.automations (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  due_at timestamptz not null,
  primary key (automation_id, task_id, due_at)
);

create index automation_due_fired_task_idx on public.automation_due_fired (task_id);

-- Comments an automation posts have no person as author.
alter table public.comments add column automation_id uuid references public.automations (id) on delete set null;

-- ---------------------------------------------------------------------------------------------
-- Validation
-- ---------------------------------------------------------------------------------------------

create function private.automations_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  scope public.nodes;
  x jsonb;
  ws uuid;
  bad text;
begin
  select * into scope from public.nodes where id = new.scope_node_id and deleted_at is null;
  if not found then
    raise exception 'That space, folder or list no longer exists.' using errcode = '23503';
  end if;
  if tg_op = 'INSERT' then
    new.workspace_id := scope.workspace_id;
    new.created_by := coalesce(private.actor_id(), new.created_by);
    new.created_at := now();
    new.run_count := 0;
    new.last_run_at := null;
  elsif scope.workspace_id <> old.workspace_id then
    raise exception 'Automations stay in their workspace.' using errcode = '22023';
  end if;
  ws := scope.workspace_id;
  new.name := btrim(new.name);
  new.updated_at := now();

  -- Trigger
  x := new.trigger;
  if jsonb_typeof(x) <> 'object' or coalesce(x ->> 'type', '') not in ('task_created', 'status_changed', 'assignee_added', 'priority_changed', 'due_date_arrives') then
    raise exception 'Choose what starts this automation.' using errcode = '22023';
  end if;
  if x ? 'status_id' and not exists (select 1 from public.statuses where id = private.try_uuid(x ->> 'status_id') and workspace_id = ws) then
    raise exception 'That status no longer exists.' using errcode = '22023';
  end if;
  if x ? 'priority' and coalesce(x ->> 'priority', '') not in ('0', '1', '2', '3', '4') then
    raise exception 'Choose a priority.' using errcode = '22023';
  end if;
  if x ? 'user_id' and not exists (select 1 from public.workspace_members where user_id = private.try_uuid(x ->> 'user_id') and workspace_id = ws) then
    raise exception 'That person is not in this workspace.' using errcode = '22023';
  end if;

  -- Conditions
  if jsonb_typeof(new.conditions) <> 'array' or jsonb_array_length(new.conditions) > 20 then
    raise exception 'An automation can have up to 20 conditions.' using errcode = '22023';
  end if;
  for x in select value from jsonb_array_elements(new.conditions) loop
    bad := case x ->> 'field'
      when 'status' then case when x ->> 'op' in ('is', 'is_not') and exists (select 1 from public.statuses where id = private.try_uuid(x ->> 'value') and workspace_id = ws) then null else 'status' end
      when 'priority' then case when x ->> 'op' in ('is', 'is_not') and x ->> 'value' in ('0', '1', '2', '3', '4') then null else 'priority' end
      when 'assignee' then case when x ->> 'op' in ('empty', 'not_empty') or (x ->> 'op' in ('includes', 'excludes') and exists (select 1 from public.workspace_members where user_id = private.try_uuid(x ->> 'value') and workspace_id = ws)) then null else 'assignee' end
      when 'tag' then case when x ->> 'op' in ('includes', 'excludes') and exists (select 1 from public.tags where id = private.try_uuid(x ->> 'value') and workspace_id = ws) then null else 'tag' end
      when 'due' then case when x ->> 'op' in ('empty', 'not_empty') then null else 'due date' end
      when 'subtask' then case when x ->> 'op' in ('is', 'is_not') then null else 'subtask' end
      else 'unknown'
    end;
    if bad is not null then
      raise exception 'One of the conditions is incomplete (%).', bad using errcode = '22023';
    end if;
  end loop;

  -- Actions
  if jsonb_typeof(new.actions) <> 'array' or jsonb_array_length(new.actions) not between 1 and 20 then
    raise exception 'Add between 1 and 20 actions.' using errcode = '22023';
  end if;
  for x in select value from jsonb_array_elements(new.actions) loop
    bad := case x ->> 'type'
      when 'set_status' then case when exists (select 1 from public.statuses where id = private.try_uuid(x ->> 'status_id') and workspace_id = ws) then null else 'Choose a status to set.' end
      when 'set_priority' then case when x ->> 'priority' in ('0', '1', '2', '3', '4') then null else 'Choose a priority to set.' end
      when 'add_assignee' then case when exists (select 1 from public.workspace_members where user_id = private.try_uuid(x ->> 'user_id') and workspace_id = ws) then null else 'Choose someone to assign.' end
      when 'remove_assignee' then case when exists (select 1 from public.workspace_members where user_id = private.try_uuid(x ->> 'user_id') and workspace_id = ws) then null else 'Choose someone to unassign.' end
      when 'set_due' then case when x ->> 'days' ~ '^\d{1,4}$' and (x ->> 'days')::integer <= 3650 then null else 'Set the due date between 0 and 3650 days ahead.' end
      when 'move_to_list' then case when exists (
          select 1 from public.nodes where id = private.try_uuid(x ->> 'list_id') and workspace_id = ws and kind = 'list' and deleted_at is null
        ) and (auth.uid() is null or private.node_perm(private.try_uuid(x ->> 'list_id')) >= 3) then null else 'Choose a list you can edit to move tasks to.' end
      when 'add_comment' then case when char_length(btrim(coalesce(x ->> 'text', ''))) between 1 and 5000 then null else 'Write the comment to add (up to 5,000 characters).' end
      when 'add_tag' then case when exists (select 1 from public.tags where id = private.try_uuid(x ->> 'tag_id') and workspace_id = ws) then null else 'Choose a tag to add.' end
      when 'create_subtask' then case when char_length(btrim(coalesce(x ->> 'title', ''))) between 1 and 500 then null else 'Name the subtask to create.' end
      else 'Choose what this automation does.'
    end;
    if bad is not null then
      raise exception '%', bad using errcode = '22023';
    end if;
  end loop;
  return new;
end $$;

-- Column-specific on update, so recording runs (run_count, last_run_at) never re-validates.
create trigger automations_before_write before insert or update of scope_node_id, name, trigger, conditions, actions on public.automations
  for each row execute function private.automations_before_write();

/** Comments posted by an automation are signed "Orbit automation", not by whoever set it off. */
create function private.comments_system_author() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.automation_id is not null then
    new.created_by := null;
  end if;
  return new;
end $$;

-- Named to run after comments_before_write, which sets created_by.
create trigger comments_system_author before insert on public.comments
  for each row execute function private.comments_system_author();

-- ---------------------------------------------------------------------------------------------
-- Matching
-- ---------------------------------------------------------------------------------------------

/** Whether a change from o to n (o is null for a new task) is what the trigger waits for. */
create function private.automation_trigger_matches(trg jsonb, o public.tasks, n public.tasks) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(case trg ->> 'type'
    when 'task_created' then o.id is null
    when 'status_changed' then o.id is not null
      and n.status_id is distinct from o.status_id
      and (trg ->> 'status_id' is null or n.status_id = (trg ->> 'status_id')::uuid)
      and (not coalesce((trg ->> 'done')::boolean, false)
           or (n.status_category in ('done', 'closed') and o.status_category not in ('done', 'closed')))
    when 'assignee_added' then o.id is not null and exists (
      select 1 from unnest(n.assignee_ids) u
      where not (u = any (o.assignee_ids)) and (trg ->> 'user_id' is null or u = (trg ->> 'user_id')::uuid)
    )
    when 'priority_changed' then o.id is not null
      and n.priority <> o.priority
      and (trg ->> 'priority' is null or n.priority = (trg ->> 'priority')::smallint)
    else false
  end, false)
$$;

/** Whether a task meets every condition (an empty list always does). */
create function private.automation_conditions_match(conds jsonb, t public.tasks) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(bool_and(coalesce(case c ->> 'field'
    when 'status' then (t.status_id is not distinct from private.try_uuid(c ->> 'value')) = (c ->> 'op' = 'is')
    when 'priority' then (t.priority::text = c ->> 'value') = (c ->> 'op' = 'is')
    when 'assignee' then case c ->> 'op'
      when 'empty' then cardinality(t.assignee_ids) = 0
      when 'not_empty' then cardinality(t.assignee_ids) > 0
      when 'includes' then private.try_uuid(c ->> 'value') = any (t.assignee_ids)
      when 'excludes' then not (private.try_uuid(c ->> 'value') = any (t.assignee_ids))
    end
    when 'tag' then (private.try_uuid(c ->> 'value') = any (t.tag_ids)) = (c ->> 'op' = 'includes')
    when 'due' then (t.due_at is not null) = (c ->> 'op' = 'not_empty')
    when 'subtask' then (t.parent_id is not null) = (c ->> 'op' = 'is')
  end, false)), true)
  from jsonb_array_elements(coalesce(conds, '[]')) c
$$;

-- ---------------------------------------------------------------------------------------------
-- Running
-- ---------------------------------------------------------------------------------------------

/** Apply an automation's actions to one task, in order. Raises on the first one that fails. */
create function private.automation_apply(a public.automations, p_task uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  act jsonb;
  t public.tasks;
  ref uuid;
  tz text;
  body text;
begin
  for act in select value from jsonb_array_elements(a.actions) loop
    select * into t from public.tasks where tasks.id = p_task;
    if not found or t.deleted_at is not null then
      return;
    end if;
    case act ->> 'type'
      when 'set_status' then
        update public.tasks set status_id = (act ->> 'status_id')::uuid
        where tasks.id = p_task and status_id is distinct from (act ->> 'status_id')::uuid;
      when 'set_priority' then
        update public.tasks set priority = (act ->> 'priority')::smallint
        where tasks.id = p_task and priority <> (act ->> 'priority')::smallint;
      when 'add_assignee' then
        ref := (act ->> 'user_id')::uuid;
        update public.tasks set assignee_ids = assignee_ids || ref where tasks.id = p_task and not (ref = any (assignee_ids));
      when 'remove_assignee' then
        ref := (act ->> 'user_id')::uuid;
        update public.tasks set assignee_ids = array_remove(assignee_ids, ref) where tasks.id = p_task and ref = any (assignee_ids);
      when 'set_due' then
        -- "In N days" counts from today where the automation's author lives; all-day dates are UTC midnight.
        select timezone into tz from public.profiles where profiles.id = a.created_by;
        update public.tasks
        set due_at = (((now() at time zone coalesce(tz, 'UTC'))::date + (act ->> 'days')::integer)::timestamp at time zone 'UTC'),
            due_all_day = true
        where tasks.id = p_task;
      when 'move_to_list' then
        update public.tasks set list_id = (act ->> 'list_id')::uuid
        where tasks.id = p_task and list_id <> (act ->> 'list_id')::uuid;
      when 'add_comment' then
        body := btrim(act ->> 'text');
        insert into public.comments (task_id, body, body_text, automation_id)
        values (p_task, jsonb_build_object('type', 'doc', 'content', jsonb_build_array(jsonb_build_object(
          'type', 'paragraph', 'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', body))))), body, a.id);
      when 'add_tag' then
        ref := (act ->> 'tag_id')::uuid;
        update public.tasks set tag_ids = tag_ids || ref where tasks.id = p_task and not (ref = any (tag_ids));
      when 'create_subtask' then
        insert into public.tasks (list_id, parent_id, title, created_by, rank)
        values (t.list_id, p_task, left(btrim(act ->> 'title'), 500), a.created_by,
          coalesce((select max(s.rank) from public.tasks s where s.parent_id = p_task), 'a0') || 'V');
      else
        raise exception 'Unknown action %.', act ->> 'type';
    end case;
  end loop;
end $$;

/**
 * Run one automation on one task if the task (as it is now) meets its conditions, and log the run.
 * A failing action rolls back that automation's actions only, never the change that set it off.
 */
create function private.automation_run(a public.automations, p_task uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  t public.tasks;
  err text;
begin
  select * into t from public.tasks where id = p_task;
  if not found or t.deleted_at is not null or not private.automation_conditions_match(a.conditions, t) then
    return false;
  end if;
  perform set_config('orbit.automation', a.id::text, true);
  begin
    perform private.automation_apply(a, p_task);
  exception when others then
    err := sqlerrm;
  end;
  perform set_config('orbit.automation', '', true);
  insert into public.automation_runs (automation_id, workspace_id, task_id, ok, error)
  values (a.id, a.workspace_id, p_task, err is null, err);
  return true;
end $$;

/** Count runs once per statement and keep each automation's last 100 in the log. */
create function private.automations_record(ran uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if cardinality(ran) = 0 then
    return;
  end if;
  update public.automations a set run_count = a.run_count + x.c, last_run_at = now()
  from (select r, count(*)::integer as c from unnest(ran) r group by r) x
  where a.id = x.r;
  delete from public.automation_runs ar
  using (select distinct r from unnest(ran) r) x
  where ar.automation_id = x.r
    and ar.id <= (select id from public.automation_runs where automation_id = x.r order by id desc offset 100 limit 1);
end $$;

/** Whether automations may fire now: not inside another automation, not during bookkeeping. */
create function private.automations_paused() returns boolean
language sql stable set search_path = '' as $$
  select coalesce(current_setting('orbit.automation', true), '') <> '' or current_setting('orbit.quiet', true) = 'on'
$$;

create function private.tasks_run_automations() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  ran uuid[] := '{}';
begin
  if private.automations_paused() then
    return null;
  end if;
  -- Statements in a branch that does not run are never planned, so each may name its own
  -- transition tables.
  if tg_op = 'INSERT' then
    for r in
      select a, n.id as task_id
      from new_rows n
      join public.nodes l on l.id = n.list_id
      join public.automations a on a.workspace_id = n.workspace_id and a.enabled and a.scope_node_id = any (l.ancestor_ids || l.id)
      where n.deleted_at is null and private.automation_trigger_matches(a.trigger, null, n)
      order by n.number, a.created_at, a.id
    loop
      if private.automation_run(r.a, r.task_id) then
        ran := ran || (r.a).id;
      end if;
    end loop;
  else
    for r in
      select a, n.id as task_id
      from new_rows n
      join old_rows o on o.id = n.id
      join public.nodes l on l.id = n.list_id
      join public.automations a on a.workspace_id = n.workspace_id and a.enabled and a.scope_node_id = any (l.ancestor_ids || l.id)
      where n.deleted_at is null and o.deleted_at is null and private.automation_trigger_matches(a.trigger, o, n)
      order by n.number, a.created_at, a.id
    loop
      if private.automation_run(r.a, r.task_id) then
        ran := ran || (r.a).id;
      end if;
    end loop;
  end if;
  perform private.automations_record(ran);
  return null;
end $$;

-- Named to fire after the events and broadcast triggers, so the change that set an automation
-- off is recorded (and sent) before what the automation does.
create trigger tasks_run_automations_insert after insert on public.tasks
  referencing new table as new_rows
  for each statement execute function private.tasks_run_automations();
create trigger tasks_run_automations_update after update on public.tasks
  referencing old table as old_rows new table as new_rows
  for each statement execute function private.tasks_run_automations();

/** pg_cron, every 15 minutes: "due date arrives" for open tasks whose due date has passed. */
create function private.run_due_automations() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  ran uuid[] := '{}';
begin
  if private.automations_paused() then
    return 0;
  end if;
  for r in
    select a, t.id as task_id, t.due_at
    from public.automations a
    join public.nodes l on l.workspace_id = a.workspace_id and l.kind = 'list' and l.deleted_at is null
      and (l.id = a.scope_node_id or a.scope_node_id = any (l.ancestor_ids))
    join public.tasks t on t.list_id = l.id
    where a.enabled and a.trigger ->> 'type' = 'due_date_arrives'
      and t.deleted_at is null and t.archived_at is null and t.status_category in ('todo', 'active')
      -- Not every task that was already overdue when the automation was made.
      and t.due_at <= now() and t.due_at > a.created_at - interval '1 day'
      and not exists (select 1 from public.automation_due_fired f where f.automation_id = a.id and f.task_id = t.id and f.due_at = t.due_at)
    order by t.due_at, a.created_at
    limit 5000
  loop
    insert into public.automation_due_fired values ((r.a).id, r.task_id, r.due_at) on conflict do nothing;
    if private.automation_run(r.a, r.task_id) then
      ran := ran || (r.a).id;
    end if;
  end loop;
  perform private.automations_record(ran);
  return cardinality(ran);
end $$;

select cron.schedule('orbit-due-automations', '*/15 * * * *', 'select private.run_due_automations()');

-- ---------------------------------------------------------------------------------------------
-- Access: people who can edit in a scope see its automations and their runs; only people with
-- full access to the scope create, change or delete them.
-- ---------------------------------------------------------------------------------------------

alter table public.automations enable row level security;
alter table public.automation_runs enable row level security;
alter table public.automation_due_fired enable row level security;

create policy "automations: read" on public.automations for select to authenticated
  using (scope_node_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "automations: create" on public.automations for insert to authenticated
  with check (scope_node_id = any ((select private.my_node_ids(4))::uuid[]));
create policy "automations: edit" on public.automations for update to authenticated
  using (scope_node_id = any ((select private.my_node_ids(4))::uuid[]))
  with check (scope_node_id = any ((select private.my_node_ids(4))::uuid[]));
create policy "automations: delete" on public.automations for delete to authenticated
  using (scope_node_id = any ((select private.my_node_ids(4))::uuid[]));

-- The run's task (title, number) is read through the tasks policy, so a run on a task in a
-- private list shows no task to people outside it.
create policy "automation runs: read" on public.automation_runs for select to authenticated
  using (exists (select 1 from public.automations a where a.id = automation_id));

revoke all on public.automations, public.automation_runs, public.automation_due_fired from anon, authenticated;
grant select, delete on public.automations to authenticated;
grant insert (id, scope_node_id, name, enabled, trigger, conditions, actions) on public.automations to authenticated;
grant update (name, enabled, trigger, conditions, actions) on public.automations to authenticated;
grant select on public.automation_runs to authenticated;

revoke execute on function
  private.automations_before_write(),
  private.comments_system_author(),
  private.automation_trigger_matches(jsonb, public.tasks, public.tasks),
  private.automation_conditions_match(jsonb, public.tasks),
  private.automation_apply(public.automations, uuid),
  private.automation_run(public.automations, uuid),
  private.automations_record(uuid[]),
  private.automations_paused(),
  private.tasks_run_automations(),
  private.run_due_automations()
from public, anon, authenticated, service_role;
