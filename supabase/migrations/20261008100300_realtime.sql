-- Orbit live updates: Broadcast from Database on private channels.
--
-- Not postgres_changes: that re-runs RLS for every subscriber on every row change. Here the right
-- to join a channel is checked once (the policies on realtime.messages below), and statement-level
-- triggers send one message per list per statement, carrying the changed rows.
--
-- Topics
--   ws:<workspace>    structure changed (nodes, statuses, fields, views, groups, tags, members):
--                     { table, ids } only, so nothing private leaks; clients refetch through RLS
--   list:<list>       task rows (without the description) and "tasks_removed" ids
--   task:<task>       comments as rows; checklists, attachments, reactions, relations, activity
--                     as { table } so the open task panel refetches that part
--   user:<user>       notifications and access changes
--   presence:list:<list>, presence:task:<task>   client presence (the only topics clients send on)

-- ---------------------------------------------------------------------------------------------
-- Who may join which topic
-- ---------------------------------------------------------------------------------------------

create function private.can_use_topic(topic text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  parts text[] := string_to_array(topic, ':');
  kind text := parts[1];
  v_id uuid;
begin
  if kind = 'presence' then
    kind := parts[2];
    v_id := private.try_uuid(parts[3]);
  else
    v_id := private.try_uuid(parts[2]);
  end if;
  if v_id is null then
    return false;
  end if;
  return case kind
    when 'ws' then v_id = any (private.my_workspace_ids())
    when 'list' then v_id = any (private.my_node_ids(1))
    when 'task' then exists (select 1 from public.tasks t where t.id = v_id and t.list_id = any (private.my_node_ids(1)))
    when 'user' then v_id = auth.uid()
    else false
  end;
end $$;

grant execute on function private.can_use_topic(text) to authenticated;

create policy "orbit: join permitted topics" on realtime.messages for select to authenticated
  using (private.can_use_topic((select realtime.topic())));

-- Clients only ever send presence. Every data message comes from the database itself.
create policy "orbit: presence only" on realtime.messages for insert to authenticated
  with check (
    realtime.messages.extension = 'presence'
    and (select realtime.topic()) like 'presence:%'
    and private.can_use_topic((select realtime.topic()))
  );

-- ---------------------------------------------------------------------------------------------
-- Tasks → list:<id>
-- ---------------------------------------------------------------------------------------------

create function private.task_wire(t public.tasks) returns jsonb
language sql immutable set search_path = '' as $$
  select to_jsonb(t) - 'description' - 'description_text' - 'search'
$$;

create function private.broadcast_tasks() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  if tg_op = 'INSERT' then
    for r in
      select list_id, jsonb_agg(row_json) as rows
      from (
        select n.list_id, private.task_wire(n) as row_json,
          (row_number() over (partition by n.list_id order by n.id) - 1) / 50 as chunk
        from new_rows n
      ) x
      group by list_id, chunk
    loop
      perform realtime.send(jsonb_build_object('rows', r.rows), 'tasks', 'list:' || r.list_id, true);
    end loop;
  elsif tg_op = 'UPDATE' then
    for r in
      select list_id, jsonb_agg(row_json) as rows
      from (
        select n.list_id,
          private.task_wire(n) || jsonb_build_object('description_changed', o.description is distinct from n.description) as row_json,
          (row_number() over (partition by n.list_id order by n.id) - 1) / 50 as chunk
        from new_rows n join old_rows o on o.id = n.id
      ) x
      group by list_id, chunk
    loop
      perform realtime.send(jsonb_build_object('rows', r.rows), 'tasks', 'list:' || r.list_id, true);
    end loop;
    for r in
      select o.list_id, jsonb_agg(o.id) as ids
      from old_rows o join new_rows n on n.id = o.id
      where n.list_id <> o.list_id
      group by o.list_id
    loop
      perform realtime.send(jsonb_build_object('ids', r.ids), 'tasks_removed', 'list:' || r.list_id, true);
    end loop;
  else
    for r in select list_id, jsonb_agg(id) as ids from old_rows group by list_id loop
      perform realtime.send(jsonb_build_object('ids', r.ids), 'tasks_removed', 'list:' || r.list_id, true);
    end loop;
  end if;
  return null;
end $$;

create trigger tasks_broadcast_insert after insert on public.tasks
  referencing new table as new_rows for each statement execute function private.broadcast_tasks();
create trigger tasks_broadcast_update after update on public.tasks
  referencing old table as old_rows new table as new_rows for each statement execute function private.broadcast_tasks();
create trigger tasks_broadcast_delete after delete on public.tasks
  referencing old table as old_rows for each statement execute function private.broadcast_tasks();

-- ---------------------------------------------------------------------------------------------
-- Workspace structure → ws:<id> (ids only)
-- ---------------------------------------------------------------------------------------------

create function private.broadcast_ws() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  key text := coalesce(tg_argv[0], 'id');
  touched jsonb;
  r record;
begin
  if tg_op = 'DELETE' then
    select coalesce(jsonb_agg(to_jsonb(o)), '[]') into touched from old_rows o;
  else
    select coalesce(jsonb_agg(to_jsonb(n)), '[]') into touched from new_rows n;
  end if;
  for r in
    select (x ->> 'workspace_id')::uuid as ws, jsonb_agg(distinct x ->> key) as ids
    from jsonb_array_elements(touched) x
    where x ->> 'workspace_id' is not null
    group by 1
  loop
    perform realtime.send(jsonb_build_object('table', tg_table_name, 'op', lower(tg_op), 'ids', r.ids), 'changed', 'ws:' || r.ws, true);
  end loop;
  return null;
end $$;

do $$
declare
  t text;
  key text;
begin
  foreach t in array array['nodes', 'statuses', 'custom_fields', 'views', 'list_groups', 'tags', 'workspace_members', 'access_grants'] loop
    key := case t when 'workspace_members' then 'user_id' else 'id' end;
    execute format(
      'create trigger %1$s_broadcast_insert after insert on public.%1$s referencing new table as new_rows for each statement execute function private.broadcast_ws(%2$L)',
      t, key);
    execute format(
      'create trigger %1$s_broadcast_update after update on public.%1$s referencing old table as old_rows new table as new_rows for each statement execute function private.broadcast_ws(%2$L)',
      t, key);
    execute format(
      'create trigger %1$s_broadcast_delete after delete on public.%1$s referencing old table as old_rows for each statement execute function private.broadcast_ws(%2$L)',
      t, key);
  end loop;
end $$;

-- The workspaces table itself has no workspace_id column.
create function private.broadcast_workspace_row() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(jsonb_build_object('table', 'workspaces', 'op', 'update', 'ids', jsonb_build_array(new.id)), 'changed', 'ws:' || new.id, true);
  return null;
end $$;

create trigger workspaces_broadcast after update on public.workspaces
  for each row execute function private.broadcast_workspace_row();

-- Someone's access changed: tell them directly, so they refetch the tree and rejoin channels.
create function private.broadcast_access() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  touched jsonb;
  r record;
begin
  if tg_op = 'DELETE' then
    select coalesce(jsonb_agg(to_jsonb(o)), '[]') into touched from old_rows o;
  elsif tg_op = 'INSERT' then
    select coalesce(jsonb_agg(to_jsonb(n)), '[]') into touched from new_rows n;
  else
    select coalesce(jsonb_agg(x), '[]') into touched
    from (select to_jsonb(n) as x from new_rows n union all select to_jsonb(o) from old_rows o) u;
  end if;
  for r in select distinct (x ->> 'user_id')::uuid as uid from jsonb_array_elements(touched) x loop
    perform realtime.send(jsonb_build_object('kind', 'access'), 'access', 'user:' || r.uid, true);
  end loop;
  return null;
end $$;

create trigger access_grants_notify_insert after insert on public.access_grants
  referencing new table as new_rows for each statement execute function private.broadcast_access();
create trigger access_grants_notify_update after update on public.access_grants
  referencing old table as old_rows new table as new_rows for each statement execute function private.broadcast_access();
create trigger access_grants_notify_delete after delete on public.access_grants
  referencing old table as old_rows for each statement execute function private.broadcast_access();
create trigger members_notify_insert after insert on public.workspace_members
  referencing new table as new_rows for each statement execute function private.broadcast_access();
create trigger members_notify_update after update on public.workspace_members
  referencing old table as old_rows new table as new_rows for each statement execute function private.broadcast_access();
create trigger members_notify_delete after delete on public.workspace_members
  referencing old table as old_rows for each statement execute function private.broadcast_access();

-- ---------------------------------------------------------------------------------------------
-- Task details → task:<id>
-- ---------------------------------------------------------------------------------------------

create function private.broadcast_comments() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select task_id, jsonb_agg(to_jsonb(n)) as rows from new_rows n group by task_id loop
    perform realtime.send(jsonb_build_object('rows', r.rows), 'comments', 'task:' || r.task_id, true);
  end loop;
  return null;
end $$;

create trigger comments_broadcast_insert after insert on public.comments
  referencing new table as new_rows for each statement execute function private.broadcast_comments();
create trigger comments_broadcast_update after update on public.comments
  referencing new table as new_rows for each statement execute function private.broadcast_comments();

/** "Something about this task's <table> changed": the open panel refetches that section. */
create function private.broadcast_task_part() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  touched jsonb;
  r record;
begin
  if tg_op = 'DELETE' then
    select coalesce(jsonb_agg(to_jsonb(o)), '[]') into touched from old_rows o;
  else
    select coalesce(jsonb_agg(to_jsonb(n)), '[]') into touched from new_rows n;
  end if;
  for r in
    select distinct (x ->> 'task_id')::uuid as tid from jsonb_array_elements(touched) x where x ->> 'task_id' is not null
  loop
    perform realtime.send(jsonb_build_object('table', tg_table_name), 'part', 'task:' || r.tid, true);
  end loop;
  return null;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array['checklists', 'checklist_items', 'attachments', 'comment_reactions'] loop
    execute format(
      'create trigger %1$s_broadcast_insert after insert on public.%1$s referencing new table as new_rows for each statement execute function private.broadcast_task_part()', t);
    execute format(
      'create trigger %1$s_broadcast_update after update on public.%1$s referencing old table as old_rows new table as new_rows for each statement execute function private.broadcast_task_part()', t);
    execute format(
      'create trigger %1$s_broadcast_delete after delete on public.%1$s referencing old table as old_rows for each statement execute function private.broadcast_task_part()', t);
  end loop;
end $$;

create function private.broadcast_events() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select distinct task_id from new_events where task_id is not null loop
    perform realtime.send(jsonb_build_object('table', 'events'), 'part', 'task:' || r.task_id, true);
  end loop;
  return null;
end $$;

create trigger events_broadcast after insert on public.events
  referencing new table as new_events for each statement execute function private.broadcast_events();

/** Relations matter to both ends: both tasks' panels and both lists' Gantt arrows. */
create function private.broadcast_relations() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  touched jsonb;
  r record;
begin
  if tg_op = 'DELETE' then
    select coalesce(jsonb_agg(to_jsonb(o)), '[]') into touched from old_rows o;
  else
    select coalesce(jsonb_agg(to_jsonb(n)), '[]') into touched from new_rows n;
  end if;
  for r in
    select distinct topic from jsonb_array_elements(touched) x,
      lateral (values
        ('task:' || (x ->> 'from_task_id')), ('task:' || (x ->> 'to_task_id')),
        ('list:' || (x ->> 'from_list_id')), ('list:' || (x ->> 'to_list_id'))
      ) v(topic)
  loop
    perform realtime.send(jsonb_build_object('table', 'task_relations'), 'part', r.topic, true);
  end loop;
  return null;
end $$;

create trigger task_relations_broadcast_insert after insert on public.task_relations
  referencing new table as new_rows for each statement execute function private.broadcast_relations();
create trigger task_relations_broadcast_update after update on public.task_relations
  referencing old table as old_rows new table as new_rows for each statement execute function private.broadcast_relations();
create trigger task_relations_broadcast_delete after delete on public.task_relations
  referencing old table as old_rows for each statement execute function private.broadcast_relations();

-- ---------------------------------------------------------------------------------------------
-- Notifications → user:<id>
-- ---------------------------------------------------------------------------------------------

create function private.broadcast_notifications() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  for r in select user_id, count(*) as n from new_rows group by user_id loop
    perform realtime.send(jsonb_build_object('count', r.n), 'notifications', 'user:' || r.user_id, true);
  end loop;
  return null;
end $$;

create trigger notifications_broadcast after insert on public.notifications
  referencing new table as new_rows for each statement execute function private.broadcast_notifications();
