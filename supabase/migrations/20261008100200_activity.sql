-- Orbit activity: one append-only events table fed by statement-level triggers, and notifications
-- fanned out from it in the same transaction.
--
-- The events table is the activity feed on a task, the workspace audit log, and (later) the cursor
-- automations and webhooks read from. Statement-level triggers with transition tables mean a bulk
-- edit of 500 tasks is one set-based insert, not 500 trigger calls.

create table public.events (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  verb text not null,
  entity_type text not null,
  entity_id uuid not null,
  task_id uuid references public.tasks (id) on delete cascade,
  -- null for workspace-level events (members, spaces), which only admins read.
  list_id uuid references public.nodes (id) on delete cascade,
  -- For updates: { field: { from, to } }. Custom fields appear as "custom.<field id>".
  changes jsonb not null default '{}',
  batch_id uuid,
  created_at timestamptz not null default now()
);

create index events_task_idx on public.events (task_id, id) where task_id is not null;
create index events_workspace_idx on public.events (workspace_id, id);

create table public.notifications (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- assigned, mention, comment, comment_assigned, status, due_date, priority
  kind text not null,
  actor_id uuid references auth.users (id) on delete set null,
  task_id uuid references public.tasks (id) on delete cascade,
  comment_id uuid references public.comments (id) on delete cascade,
  event_id bigint references public.events (id) on delete cascade,
  -- A snapshot for rendering without joins: task title and ref, from/to values, comment excerpt.
  data jsonb not null default '{}',
  created_at timestamptz not null default now(),
  read_at timestamptz,
  cleared_at timestamptz,
  snoozed_until timestamptz
);

create index notifications_inbox_idx on public.notifications (user_id, workspace_id, id desc) where cleared_at is null;

-- ---------------------------------------------------------------------------------------------
-- Diffing
-- ---------------------------------------------------------------------------------------------

create function private.jsonb_diff(a jsonb, b jsonb, prefix text default '') returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(prefix || k, jsonb_build_object('from', a -> k, 'to', b -> k)), '{}'::jsonb)
  from (select jsonb_object_keys(coalesce(a, '{}')) as k union select jsonb_object_keys(coalesce(b, '{}'))) keys
  where (a -> k) is distinct from (b -> k)
$$;

create function private.task_untracked_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array[
    'id', 'workspace_id', 'number', 'version', 'updated_at', 'created_at', 'created_by', 'rank',
    'search', 'description', 'description_text', 'has_description', 'custom', 'watcher_ids',
    'checklist_total', 'checklist_done', 'comment_count', 'attachment_count', 'completed_at',
    'status_category', 'deleted_by', 'delete_batch'
  ]
$$;

/** What changed on a task that a person would care about. Bookkeeping columns are left out. */
create function private.task_changes(o jsonb, n jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select
    private.jsonb_diff(
      o - private.task_untracked_keys(),
      n - private.task_untracked_keys()
    )
    || private.jsonb_diff(o -> 'custom', n -> 'custom', 'custom.')
    || case when (o -> 'description') is distinct from (n -> 'description')
         then '{"description": {"changed": true}}'::jsonb else '{}'::jsonb end
$$;


grant execute on function private.jsonb_diff(jsonb, jsonb, text), private.task_changes(jsonb, jsonb), private.task_untracked_keys() to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Event triggers
-- ---------------------------------------------------------------------------------------------

create function private.tasks_events_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
  select n.workspace_id, private.actor_id(), 'created', 'task', n.id, n.id, n.list_id,
    jsonb_build_object('title', n.title, 'parent_id', n.parent_id, 'assignee_ids', to_jsonb(n.assignee_ids), 'status_id', n.status_id),
    private.batch_id()
  from new_rows n;
  return null;
end $$;

create function private.tasks_events_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
  select n.workspace_id, private.actor_id(), 'updated', 'task', n.id, n.id, n.list_id, d.changes, private.batch_id()
  from new_rows n
  join old_rows o on o.id = n.id
  cross join lateral (select private.task_changes(to_jsonb(o), to_jsonb(n)) as changes) d
  where d.changes <> '{}'::jsonb;
  return null;
end $$;

create trigger tasks_events_insert after insert on public.tasks
  referencing new table as new_rows
  for each statement execute function private.tasks_events_insert();
create trigger tasks_events_update after update on public.tasks
  referencing old table as old_rows new table as new_rows
  for each statement execute function private.tasks_events_update();

create function private.comments_events_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
  select n.workspace_id, coalesce(private.actor_id(), n.created_by), 'commented', 'comment', n.id, n.task_id, n.list_id,
    jsonb_build_object(
      'comment_id', n.id,
      'parent_id', n.parent_id,
      'mentions', to_jsonb(n.mentions),
      'assignee_id', n.assignee_id,
      'excerpt', left(n.body_text, 200)
    ),
    private.batch_id()
  from new_rows n;
  return null;
end $$;

create trigger comments_events_insert after insert on public.comments
  referencing new table as new_rows
  for each statement execute function private.comments_events_insert();

create function private.attachments_events_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
  select n.workspace_id, coalesce(private.actor_id(), n.created_by), 'attached', 'attachment', n.id, n.task_id, n.list_id,
    jsonb_build_object('name', n.name, 'mime', n.mime, 'size', n.size),
    private.batch_id()
  from new_rows n
  where n.comment_id is null;
  return null;
end $$;

create trigger attachments_events_insert after insert on public.attachments
  referencing new table as new_rows
  for each statement execute function private.attachments_events_insert();

create function private.relations_events() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
    select n.workspace_id, private.actor_id(), 'linked', 'relation', n.id, n.from_task_id, n.from_list_id,
      jsonb_build_object('kind', n.kind, 'to_task_id', n.to_task_id), private.batch_id()
    from new_rows n;
  else
    insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
    select o.workspace_id, private.actor_id(), 'unlinked', 'relation', o.id, o.from_task_id, o.from_list_id,
      jsonb_build_object('kind', o.kind, 'to_task_id', o.to_task_id), private.batch_id()
    from old_rows o
    where exists (select 1 from public.tasks t where t.id = o.from_task_id);
  end if;
  return null;
end $$;

create trigger task_relations_events_insert after insert on public.task_relations
  referencing new table as new_rows
  for each statement execute function private.relations_events();
create trigger task_relations_events_delete after delete on public.task_relations
  referencing old table as old_rows
  for each statement execute function private.relations_events();

/** Workspace-level audit: spaces/folders/lists and membership. */
create function private.nodes_events() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, changes, batch_id)
    select n.workspace_id, private.actor_id(), 'created', n.kind::text, n.id,
      jsonb_build_object('name', n.name, 'parent_id', n.parent_id), private.batch_id()
    from new_rows n;
  else
    insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, changes, batch_id)
    select n.workspace_id, private.actor_id(), 'updated', n.kind::text, n.id, d.changes, private.batch_id()
    from new_rows n
    join old_rows o on o.id = n.id
    cross join lateral (
      select private.jsonb_diff(
        to_jsonb(o) - array['version', 'updated_at', 'ancestor_ids', 'private_path', 'rank', 'deleted_by', 'delete_batch'],
        to_jsonb(n) - array['version', 'updated_at', 'ancestor_ids', 'private_path', 'rank', 'deleted_by', 'delete_batch']
      ) as changes
    ) d
    where d.changes <> '{}'::jsonb;
  end if;
  return null;
end $$;

create trigger nodes_events_insert after insert on public.nodes
  referencing new table as new_rows
  for each statement execute function private.nodes_events();
create trigger nodes_events_update after update on public.nodes
  referencing old table as old_rows new table as new_rows
  for each statement execute function private.nodes_events();

create function private.members_events() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, changes)
    select n.workspace_id, coalesce(private.actor_id(), n.user_id), 'joined', 'member', n.user_id, jsonb_build_object('role', n.role)
    from new_rows n;
  elsif tg_op = 'UPDATE' then
    insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, changes)
    select n.workspace_id, private.actor_id(), 'updated', 'member', n.user_id,
      private.jsonb_diff(jsonb_build_object('role', o.role, 'capacity', o.capacity), jsonb_build_object('role', n.role, 'capacity', n.capacity))
    from new_rows n join old_rows o using (workspace_id, user_id)
    where o.role is distinct from n.role or o.capacity is distinct from n.capacity;
  else
    insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, changes)
    select o.workspace_id, private.actor_id(), 'removed', 'member', o.user_id, jsonb_build_object('role', o.role)
    from old_rows o
    where exists (select 1 from public.workspaces w where w.id = o.workspace_id);
  end if;
  return null;
end $$;

create trigger members_events_insert after insert on public.workspace_members
  referencing new table as new_rows for each statement execute function private.members_events();
create trigger members_events_update after update on public.workspace_members
  referencing old table as old_rows new table as new_rows for each statement execute function private.members_events();
create trigger members_events_delete after delete on public.workspace_members
  referencing old table as old_rows for each statement execute function private.members_events();

-- ---------------------------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------------------------

create function private.jsonb_uuid_array(value jsonb) returns uuid[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(x::uuid), '{}')
  from jsonb_array_elements_text(case when jsonb_typeof(value) = 'array' then value else '[]'::jsonb end) x
$$;

grant execute on function private.jsonb_uuid_array(jsonb) to authenticated, service_role;

/**
 * Who hears about an event, and why. One row per person; the most specific reason wins
 * (being assigned or mentioned beats "a task you watch changed").
 */
create function private.event_recipients(e public.events) returns table (user_id uuid, kind text)
language sql stable security definer set search_path = '' as $$
  with t as (
    select watcher_ids, assignee_ids from public.tasks where id = e.task_id
  ),
  candidates as (
    -- New assignees
    select u as user_id, 'assigned' as kind, 1 as priority
    from unnest(
      case
        when e.entity_type = 'task' and e.verb = 'created' then private.jsonb_uuid_array(e.changes -> 'assignee_ids')
        when e.entity_type = 'task' and e.verb = 'updated' and e.changes ? 'assignee_ids' then
          array(
            select x from unnest(private.jsonb_uuid_array(e.changes -> 'assignee_ids' -> 'to')) x
            except
            select y from unnest(private.jsonb_uuid_array(e.changes -> 'assignee_ids' -> 'from')) y
          )
        else '{}'::uuid[]
      end
    ) u
    union all
    -- Mentions and assigned comments
    select u, 'mention', 2
    from unnest(case when e.entity_type = 'comment' then private.jsonb_uuid_array(e.changes -> 'mentions') else '{}'::uuid[] end) u
    union all
    select (e.changes ->> 'assignee_id')::uuid, 'comment_assigned', 1
    where e.entity_type = 'comment' and e.changes ->> 'assignee_id' is not null
    union all
    -- Watchers
    select w, case
        when e.entity_type = 'comment' then 'comment'
        when e.changes ? 'status_id' then 'status'
        when e.changes ? 'due_at' then 'due_date'
        when e.changes ? 'priority' then 'priority'
      end, 3
    from t, unnest(t.watcher_ids) w
    where (e.entity_type = 'comment')
       or (e.entity_type = 'task' and e.verb = 'updated' and (e.changes ? 'status_id' or e.changes ? 'due_at' or e.changes ? 'priority'))
  )
  select distinct on (c.user_id) c.user_id, c.kind
  from candidates c
  join public.workspace_members m on m.workspace_id = e.workspace_id and m.user_id = c.user_id
  where c.user_id is distinct from e.actor_id and c.kind is not null
  order by c.user_id, c.priority
$$;

create function private.events_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (workspace_id, user_id, kind, actor_id, task_id, comment_id, event_id, data)
  select e.workspace_id, r.user_id, r.kind, e.actor_id, e.task_id,
    case when e.entity_type = 'comment' then e.entity_id end,
    e.id,
    jsonb_build_object(
      'title', t.title,
      'ref', w.task_prefix || '-' || t.number,
      'list_id', t.list_id,
      'changes', e.changes
    )
  from new_events e
  join public.tasks t on t.id = e.task_id
  join public.workspaces w on w.id = e.workspace_id
  cross join lateral private.event_recipients(e) r
  where e.task_id is not null and e.entity_type in ('task', 'comment');
  return null;
end $$;

create trigger events_notify after insert on public.events
  referencing new table as new_events
  for each statement execute function private.events_notify();

-- ---------------------------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------------------------

alter table public.events enable row level security;
alter table public.notifications enable row level security;

create policy "events: task activity by list, audit for admins" on public.events for select to authenticated
  using (
    list_id = any ((select private.my_node_ids(1))::uuid[])
    or (list_id is null and workspace_id = any ((select private.my_admin_workspace_ids())::uuid[]))
  );

revoke insert, update, delete on public.events from anon, authenticated;

create policy "notifications: mine" on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy "notifications: triage mine" on public.notifications for update to authenticated
  using (user_id = (select auth.uid()));
create policy "notifications: delete mine" on public.notifications for delete to authenticated
  using (user_id = (select auth.uid()));

revoke insert, update on public.notifications from anon, authenticated;
grant update (read_at, cleared_at, snoozed_until) on public.notifications to authenticated;
