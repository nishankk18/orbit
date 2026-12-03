-- Security review of Phase 1. Every section closes one hole; supabase/tests/database/security.test.sql
-- reproduces each of them (it failed before this migration and passes after).

-- ---------------------------------------------------------------------------------------------
-- Someone else's permission on a node: fan-out (notifications) decides on other people's behalf,
-- so it cannot use node_perms(), which is always the caller's.
-- ---------------------------------------------------------------------------------------------

/** p_user's permission on p_node by the same rules as private.node_perms(). */
create function private.user_node_perm(p_user uuid, p_node uuid) returns smallint
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select (case
      when m.role in ('owner', 'admin') then 4
      when m.role = 'member' then
        case when not exists (
            select 1 from unnest(n.private_path) p
            where not exists (select 1 from public.access_grants g where g.user_id = p_user and g.node_id = p)
          )
          then greatest(3, coalesce((select max(g.perm) from public.access_grants g where g.user_id = p_user and g.node_id = any (n.ancestor_ids || n.id)), 0))
          else 0
        end
      else coalesce((select max(g.perm) from public.access_grants g where g.user_id = p_user and g.node_id = any (n.ancestor_ids || n.id)), 0)
    end)
    from public.nodes n
    join public.workspace_members m on m.workspace_id = n.workspace_id and m.user_id = p_user
    where n.id = p_node
  ), 0)::smallint
$$;

/** Nodes I can read, and their ancestors: where the statuses, tags and fields of my lists live. */
create function private.my_scope_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct x), '{}')
  from public.nodes n, unnest(n.ancestor_ids || n.id) x
  where n.id = any (private.my_node_ids(1))
$$;

-- ---------------------------------------------------------------------------------------------
-- Notifications: watchers, assignees and mentioned people hear about a task only while they can
-- see it. Before, a member who lost access (or never had it: a watcher of a list that became
-- private, a guest mentioned anywhere) still got the title, the changes and comment excerpts.
-- ---------------------------------------------------------------------------------------------

create or replace function private.event_recipients(e public.events) returns table (user_id uuid, kind text)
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
    and private.user_node_perm(c.user_id, e.list_id) >= 1
  order by c.user_id, c.priority
$$;

-- ---------------------------------------------------------------------------------------------
-- Guests shared a single list read the statuses, tags and fields it inherits from its space (they
-- saw tasks whose status they could not read). Members are unaffected: the ancestors of anything
-- a member can read are readable to them already.
-- ---------------------------------------------------------------------------------------------

drop policy "statuses: read" on public.statuses;
create policy "statuses: read" on public.statuses for select to authenticated
  using (scope_id = any ((select private.my_scope_ids())::uuid[]));

drop policy "tags: read" on public.tags;
create policy "tags: read" on public.tags for select to authenticated
  using (space_id = any ((select private.my_scope_ids())::uuid[]));

drop policy "fields: read" on public.custom_fields;
create policy "fields: read" on public.custom_fields for select to authenticated
  using (
    workspace_id = any ((select private.my_workspace_ids())::uuid[])
    and (scope_id is null or scope_id = any ((select private.my_scope_ids())::uuid[]))
  );

-- ---------------------------------------------------------------------------------------------
-- Views: an update has to leave a view that could have been created that way. Before, a guest with
-- comment access saved a private view and then shared it on a list they cannot edit, and anyone
-- able to edit a shared view could make it theirs (owner_id) and hide it from everyone.
-- ---------------------------------------------------------------------------------------------

drop policy "views: edit" on public.views;
create policy "views: edit" on public.views for update to authenticated
  using (
    owner_id = (select auth.uid())
    or (not is_private and (
      node_id = any ((select private.my_node_ids(3))::uuid[])
      or (node_id is null and workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]))
    ))
  )
  with check (
    (is_private and owner_id = (select auth.uid()) and (node_id is null or node_id = any ((select private.my_node_ids(1))::uuid[])))
    or (not is_private and (
      node_id = any ((select private.my_node_ids(3))::uuid[])
      or (node_id is null and workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]))
    ))
  );

-- Where a view lives and whose it is are fixed once it exists.
revoke update on public.views from authenticated;
grant update (name, type, config, is_private, rank) on public.views to authenticated;

-- custom_fields.created_by was whatever the client sent.
create function private.custom_fields_author() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;

create trigger custom_fields_author before insert or update on public.custom_fields
  for each row execute function private.custom_fields_author();

-- ---------------------------------------------------------------------------------------------
-- Moving a node out from under a private ancestor shows it to everyone, exactly like clearing
-- is_private, so it needs the same full access. Before, a member with ordinary (edit) access to
-- a private space could move its lists into a public space.
-- ---------------------------------------------------------------------------------------------

create or replace function private.nodes_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  p public.nodes;
  acting boolean := auth.uid() is not null;
begin
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.workspace_id := old.workspace_id;
    new.kind := old.kind;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.version := old.version + 1;
    new.updated_at := now();
    if acting and new.is_private is distinct from old.is_private and private.node_perm(old.id) < 4 then
      raise exception 'Only admins and people with full access can change who sees this.' using errcode = '42501';
    end if;
  else
    new.created_by := coalesce(private.actor_id(), new.created_by);
    new.version := 1;
    new.deleted_at := null;
    new.deleted_by := null;
    new.delete_batch := null;
  end if;

  if new.parent_id is null then
    if new.kind <> 'space' then
      raise exception 'Folders and lists must live inside a space.' using errcode = '23514';
    end if;
    new.ancestor_ids := '{}';
  else
    select * into p from public.nodes where id = new.parent_id;
    if not found then
      raise exception 'The parent item no longer exists.' using errcode = '23503';
    end if;
    if tg_op = 'UPDATE' and p.workspace_id <> old.workspace_id then
      raise exception 'Items cannot move between workspaces.' using errcode = '23514';
    end if;
    if new.kind = 'space' then
      raise exception 'Spaces cannot be nested.' using errcode = '23514';
    end if;
    if p.kind = 'list' then
      raise exception 'Lists cannot contain other items.' using errcode = '23514';
    end if;
    if new.id = p.id or new.id = any (p.ancestor_ids) then
      raise exception 'An item cannot be moved inside itself.' using errcode = '23514';
    end if;
    if acting and (tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id) and private.node_perm(p.id) < 3 then
      raise exception 'You do not have permission to add items there.' using errcode = '42501';
    end if;
    new.workspace_id := p.workspace_id;
    new.ancestor_ids := p.ancestor_ids || p.id;
  end if;

  new.private_path := case when new.parent_id is null then '{}'::uuid[] else p.private_path end
    || case when new.is_private then array[new.id] else '{}'::uuid[] end;

  if acting and tg_op = 'UPDATE' and new.parent_id is distinct from old.parent_id
     and not (old.private_path <@ new.private_path) and private.node_perm(old.id) < 4 then
    raise exception 'Only admins and people with full access can move this out of a private space.' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Repeat rules. A rule the scheduler could not evaluate (an unknown time zone, a non-integer
-- interval) made the every-5-minutes job fail as a whole, so one person's task stopped "on
-- schedule" repeats for every workspace. Rules are now checked when they are written, and the
-- job spawns each task on its own so a bad row stored earlier only skips itself.
-- ---------------------------------------------------------------------------------------------

create function private.json_int_between(v jsonb, lo integer, hi integer) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(v) = 'number' and (v #>> '{}') ~ '^-?[0-9]{1,9}$' and (v #>> '{}')::integer between lo and hi
$$;

/** Whether private.next_occurrence() can evaluate a rule (mirrors Recurrence in src/lib/types.ts). */
create function private.valid_recurrence(rec jsonb) returns boolean
language plpgsql stable set search_path = '' as $$
declare
  v jsonb;
begin
  if rec is null or rec = 'null'::jsonb then
    return true;
  end if;
  if jsonb_typeof(rec) <> 'object' or octet_length(rec::text) > 2000 then
    return false;
  end if;
  v := rec -> 'freq';
  if v is not null and v <> 'null'::jsonb and not (jsonb_typeof(v) = 'string' and v #>> '{}' in ('day', 'week', 'month', 'year')) then
    return false;
  end if;
  v := rec -> 'interval';
  if v is not null and v <> 'null'::jsonb and not private.json_int_between(v, 1, 1000) then
    return false;
  end if;
  v := rec -> 'weekdays';
  if v is not null and v <> 'null'::jsonb and not (
    jsonb_typeof(v) = 'array' and jsonb_array_length(v) <= 7
    and not exists (select 1 from jsonb_array_elements(v) d where not private.json_int_between(d, 1, 7))
  ) then
    return false;
  end if;
  v := rec -> 'monthday';
  if v is not null and v <> 'null'::jsonb and not (private.json_int_between(v, -1, 31) and v <> '0'::jsonb) then
    return false;
  end if;
  v := rec -> 'nth';
  if v is not null and v <> 'null'::jsonb and not (
    jsonb_typeof(v) = 'object'
    and private.json_int_between(v -> 'n', -1, 5) and (v -> 'n') <> '0'::jsonb
    and private.json_int_between(v -> 'weekday', 1, 7)
  ) then
    return false;
  end if;
  v := rec -> 'mode';
  if v is not null and v <> 'null'::jsonb and not (jsonb_typeof(v) = 'string' and v #>> '{}' in ('on_complete', 'on_schedule')) then
    return false;
  end if;
  v := rec -> 'count';
  if v is not null and v <> 'null'::jsonb and not private.json_int_between(v, 0, 100000) then
    return false;
  end if;
  v := rec -> 'spawned';
  if v is not null and v <> 'null'::jsonb and jsonb_typeof(v) <> 'boolean' then
    return false;
  end if;
  v := rec -> 'tz';
  if v is not null and v <> 'null'::jsonb then
    if jsonb_typeof(v) <> 'string' or char_length(v #>> '{}') > 64 then
      return false;
    end if;
    if v #>> '{}' <> '' then
      begin
        perform now() at time zone (v #>> '{}');
      exception when others then
        return false;
      end;
    end if;
  end if;
  v := rec -> 'until';
  if v is not null and v <> 'null'::jsonb then
    if jsonb_typeof(v) <> 'string' then
      return false;
    end if;
    begin
      perform (v #>> '{}')::timestamptz;
    exception when others then
      return false;
    end;
  end if;
  return true;
end $$;

create function private.tasks_check_recurrence() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (tg_op = 'INSERT' or new.recurrence is distinct from old.recurrence) and not private.valid_recurrence(new.recurrence) then
    raise exception 'That repeat rule is not valid.' using errcode = '22023';
  end if;
  return new;
end $$;

-- Named to run after tasks_before_insert / tasks_before_update (triggers fire in name order).
create trigger tasks_check_recurrence before insert or update of recurrence on public.tasks
  for each row execute function private.tasks_check_recurrence();

create or replace function private.spawn_scheduled_recurrences() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer := 0;
  r record;
begin
  for r in
    select id from public.tasks
    where recurrence is not null
      and deleted_at is null
      and archived_at is null
      and recurrence ->> 'mode' = 'on_schedule'
      and coalesce(recurrence ->> 'spawned', '') <> 'true'
      and coalesce(due_at, start_at) <= now()
    order by coalesce(due_at, start_at)
    limit 5000
  loop
    begin
      update public.tasks set recurrence = recurrence || '{"spawned": true}' where id = r.id;
      n := n + 1;
    exception when others then
      raise warning 'Repeating task % could not create its next occurrence: %', r.id, sqlerrm;
    end;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Bounded inputs. Every RPC that takes an array or free text caps it, and the free-form columns
-- clients write have a size limit, so one request cannot tie up the database.
-- ---------------------------------------------------------------------------------------------

alter table public.tasks
  add constraint tasks_description_size check (description is null or octet_length(description::text) <= 2000000),
  add constraint tasks_description_text_size check (char_length(description_text) <= 200000),
  add constraint tasks_custom_size check (octet_length(custom::text) <= 1000000);
alter table public.comments add constraint comments_body_size check (octet_length(body::text) <= 200000);
alter table public.views add constraint views_config_size check (octet_length(config::text) <= 200000);
alter table public.custom_fields
  add constraint custom_fields_config_size check (octet_length(config::text) <= 200000),
  add constraint custom_fields_description_size check (char_length(description) <= 2000);
alter table public.nodes
  add constraint nodes_description_size check (char_length(description) <= 200000),
  add constraint nodes_settings_size check (octet_length(settings::text) <= 100000);
alter table public.workspaces add constraint workspaces_settings_size check (octet_length(settings::text) <= 100000);

create or replace function public.update_tasks(p_ids uuid[], p_patch jsonb, p_batch uuid default null)
returns setof public.tasks
language plpgsql security definer set search_path = '' as $$
declare
  allowed uuid[] := private.my_node_ids(3);
  target_list uuid;
  target_parent uuid;
  k text;
  v jsonb;
  f record;
  ws uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in to edit tasks.' using errcode = '42501';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'Nothing to change.' using errcode = '22023';
  end if;
  if cardinality(p_ids) > 10000 then
    raise exception 'Edit at most 10,000 tasks at a time.' using errcode = '54000';
  end if;
  if octet_length(p_patch::text) > 2500000 or octet_length(coalesce(p_patch -> 'description', 'null')::text) > 2000000 then
    raise exception 'That change is too large. Descriptions can be up to 2 MB.' using errcode = '54000';
  end if;
  if exists (select 1 from public.tasks t where t.id = any (p_ids) and not (t.list_id = any (allowed))) then
    raise exception 'You do not have permission to edit one or more of these tasks.' using errcode = '42501';
  end if;

  if p_patch ? 'list_id' then
    target_list := (p_patch ->> 'list_id')::uuid;
    if target_list is null or not (target_list = any (allowed)) then
      raise exception 'You cannot move tasks to that list.' using errcode = '42501';
    end if;
  end if;
  if p_patch ? 'parent_id' and p_patch ->> 'parent_id' is not null then
    target_parent := (p_patch ->> 'parent_id')::uuid;
    if not exists (select 1 from public.tasks where id = target_parent and list_id = any (allowed)) then
      raise exception 'You cannot add subtasks to that task.' using errcode = '42501';
    end if;
  end if;

  if p_patch ? 'custom' then
    select workspace_id into ws from public.tasks where id = any (p_ids) limit 1;
    for k, v in select key, value from jsonb_each(p_patch -> 'custom') loop
      select type, config into f from public.custom_fields
      where id = private.try_uuid(k) and workspace_id = ws;
      if not found then
        raise exception 'Unknown custom field %.', k using errcode = '22023';
      end if;
      if not private.valid_field_value(f.type, f.config, v) then
        raise exception 'That value does not fit the field type (%).', f.type using errcode = '22023';
      end if;
    end loop;
  end if;

  perform set_config('orbit.batch', coalesce(p_batch, gen_random_uuid())::text, true);

  return query
  update public.tasks t set
    title = case when p_patch ? 'title' then left(coalesce(p_patch ->> 'title', ''), 500) else t.title end,
    description = case when p_patch ? 'description' then nullif(p_patch -> 'description', 'null'::jsonb) else t.description end,
    description_text = case when p_patch ? 'description_text' then left(coalesce(p_patch ->> 'description_text', ''), 200000)
                            when p_patch ? 'description' and p_patch -> 'description' = 'null'::jsonb then ''
                            else t.description_text end,
    status_id = case when p_patch ? 'status_id' then (p_patch ->> 'status_id')::uuid else t.status_id end,
    priority = case when p_patch ? 'priority' then coalesce((p_patch ->> 'priority')::smallint, 0) else t.priority end,
    start_at = case when p_patch ? 'start_at' then (p_patch ->> 'start_at')::timestamptz else t.start_at end,
    start_all_day = case when p_patch ? 'start_all_day' then coalesce((p_patch ->> 'start_all_day')::boolean, true) else t.start_all_day end,
    due_at = case when p_patch ? 'due_at' then (p_patch ->> 'due_at')::timestamptz else t.due_at end,
    due_all_day = case when p_patch ? 'due_all_day' then coalesce((p_patch ->> 'due_all_day')::boolean, true) else t.due_all_day end,
    estimate_min = case when p_patch ? 'estimate_min' then (p_patch ->> 'estimate_min')::integer else t.estimate_min end,
    points = case when p_patch ? 'points' then (p_patch ->> 'points')::numeric else t.points end,
    rank = case when p_patch ? 'rank' then coalesce(p_patch ->> 'rank', t.rank) else t.rank end,
    group_id = case when p_patch ? 'group_id' then (p_patch ->> 'group_id')::uuid else t.group_id end,
    parent_id = case when p_patch ? 'parent_id' then (p_patch ->> 'parent_id')::uuid else t.parent_id end,
    list_id = coalesce(target_list, t.list_id),
    recurrence = case when p_patch ? 'recurrence' then nullif(p_patch -> 'recurrence', 'null'::jsonb) else t.recurrence end,
    archived_at = case
      when p_patch ? 'archived' then case when coalesce((p_patch ->> 'archived')::boolean, false) then coalesce(t.archived_at, now()) end
      else t.archived_at end,
    custom = case when p_patch ? 'custom' then private.merge_custom(t.custom, p_patch -> 'custom') else t.custom end,
    assignee_ids = private.apply_ids(t.assignee_ids, p_patch, 'assignee_ids'),
    tag_ids = private.apply_ids(t.tag_ids, p_patch, 'tag_ids'),
    watcher_ids = private.apply_ids(t.watcher_ids, p_patch, 'watcher_ids')
  where t.id = any (p_ids)
  returning t.*;
end $$;

create or replace function public.search_workspace(p_workspace uuid, p_query text, p_limit integer default 20)
returns table (kind text, id uuid, title text, number integer, list_id uuid, parent_id uuid, status_id uuid, score real)
language plpgsql stable set search_path = public, extensions as $$
#variable_conflict use_column
declare
  -- Nobody types more than this into a search box; trigram matching cost grows with the query.
  q text := left(btrim(coalesce(p_query, '')), 200);
  -- % and _ are what the person typed, not wildcards.
  pattern text := '%' || replace(replace(replace(left(btrim(coalesce(p_query, '')), 200), '\', '\\'), '%', '\%'), '_', '\_') || '%';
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
        + coalesce(ts_rank(t.search, prefix_query), 0)
        + similarity(t.title, q))::real as score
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
      (similarity(n.name, q) + case when n.name ilike q || '%' then 1 else 0 end)::real
    from public.nodes n
    where n.workspace_id = p_workspace and n.deleted_at is null
      and (n.name ilike pattern or n.name % q)
    order by 8 desc
    limit 8
  ) nodes_found
  order by score desc
  limit lim;
end $$;

create or replace function public.trash_tasks(p_ids uuid[])
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  batch uuid := gen_random_uuid();
begin
  if cardinality(p_ids) > 10000 then
    raise exception 'Delete at most 10,000 tasks at a time.' using errcode = '54000';
  end if;
  if exists (select 1 from public.tasks t where t.id = any (p_ids) and not (t.list_id = any (private.my_node_ids(3)))) then
    raise exception 'You do not have permission to delete one or more of these tasks.' using errcode = '42501';
  end if;
  perform set_config('orbit.batch', batch::text, true);
  with recursive tree as (
    select id from public.tasks where id = any (p_ids) and deleted_at is null
    union
    select t.id from public.tasks t join tree on t.parent_id = tree.id where t.deleted_at is null
  )
  update public.tasks set deleted_at = now(), deleted_by = auth.uid(), delete_batch = batch
  where id in (select id from tree);
  return batch;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Trash. Deleting a folder took the private lists inside it along, including ones the person
-- deleting could not see, and purge_batch then let them destroy those for good. Purging also took
-- along what someone else had put in Trash earlier (subtasks, nested lists), and kept working for
-- people who had since been removed. Restoring a list whose folder was still in Trash left it
-- unreachable.
-- ---------------------------------------------------------------------------------------------

create or replace function public.trash_nodes(p_ids uuid[])
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  batch uuid := gen_random_uuid();
  editable uuid[] := private.my_node_ids(3);
  n record;
begin
  if cardinality(p_ids) > 1000 then
    raise exception 'Delete at most 1,000 items at a time.' using errcode = '54000';
  end if;
  for n in select id, kind, created_by from public.nodes where id = any (p_ids) loop
    if n.kind = 'space' and private.node_perm(n.id) < 4 and n.created_by is distinct from auth.uid() then
      raise exception 'Only admins and the space''s creator can delete a space.' using errcode = '42501';
    elsif private.node_perm(n.id) < 3 then
      raise exception 'You do not have permission to delete that.' using errcode = '42501';
    end if;
  end loop;
  if exists (
    select 1 from public.nodes d
    where d.deleted_at is null and d.ancestor_ids && p_ids and not (d.id = any (editable))
  ) then
    raise exception 'This holds private items you do not have access to. Ask an admin or their owner to delete it.' using errcode = '42501';
  end if;
  perform set_config('orbit.batch', batch::text, true);
  update public.nodes set deleted_at = now(), deleted_by = auth.uid(), delete_batch = batch
  where deleted_at is null and (id = any (p_ids) or ancestor_ids && p_ids);
  update public.tasks set deleted_at = now(), deleted_by = auth.uid(), delete_batch = batch
  where deleted_at is null and list_id in (select id from public.nodes where delete_batch = batch);
  return batch;
end $$;

create or replace function public.restore_batch(p_batch uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.nodes where delete_batch = p_batch and private.node_perm(id) < 3)
     or exists (select 1 from public.tasks where delete_batch = p_batch and not (list_id = any (private.my_node_ids(3)))) then
    raise exception 'You do not have permission to restore this.' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.nodes n join public.nodes p on p.id = n.parent_id
    where n.delete_batch = p_batch and p.deleted_at is not null and p.delete_batch is distinct from p_batch
  ) then
    raise exception 'The folder or space this was in is in Trash. Restore that first.' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.tasks t join public.nodes l on l.id = t.list_id
    where t.delete_batch = p_batch and l.deleted_at is not null and l.delete_batch is distinct from p_batch
  ) then
    raise exception 'The list these tasks were in is in Trash. Restore the list first.' using errcode = '22023';
  end if;
  perform set_config('orbit.batch', p_batch::text, true);
  -- A subtask restored without its parent stands on its own.
  update public.tasks t set parent_id = null
  where t.delete_batch = p_batch
    and t.parent_id is not null
    and exists (
      select 1 from public.tasks p
      where p.id = t.parent_id and p.deleted_at is not null and p.delete_batch is distinct from p_batch
    );
  update public.nodes set deleted_at = null, deleted_by = null, delete_batch = null where delete_batch = p_batch;
  update public.tasks set deleted_at = null, deleted_by = null, delete_batch = null where delete_batch = p_batch;
end $$;

/**
 * Delete forever. Admins can purge anything in Trash. Anyone else only what they deleted
 * themselves, while they can still edit it, and only if purging takes nothing else along (the
 * foreign keys cascade to nested nodes, their tasks and subtasks, whoever deleted those).
 */
create or replace function public.purge_batch(p_batch uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  ws uuid;
  me uuid := auth.uid();
  editable uuid[];
begin
  select workspace_id into ws from public.tasks where delete_batch = p_batch limit 1;
  if ws is null then
    select workspace_id into ws from public.nodes where delete_batch = p_batch limit 1;
  end if;
  if ws is null then
    return;
  end if;
  if not (ws = any (private.my_admin_workspace_ids())) then
    editable := private.my_node_ids(3);
    if exists (
      with recursive doomed_nodes as (
        select id from public.nodes where delete_batch = p_batch
        union
        select n.id from public.nodes n join doomed_nodes d on n.parent_id = d.id
      ),
      doomed_tasks as (
        select id from public.tasks where delete_batch = p_batch or list_id in (select id from doomed_nodes)
        union
        select t.id from public.tasks t join doomed_tasks d on t.parent_id = d.id
      )
      select 1 from public.nodes n join doomed_nodes d on d.id = n.id
      where n.deleted_at is null or n.deleted_by is distinct from me or not (n.id = any (editable))
      union all
      select 1 from public.tasks t join doomed_tasks d on d.id = t.id
      where t.deleted_at is null or t.deleted_by is distinct from me or not (t.list_id = any (editable))
    ) then
      raise exception 'Only admins can permanently delete what someone else put in Trash.' using errcode = '42501';
    end if;
  end if;
  delete from public.tasks where delete_batch = p_batch;
  delete from public.nodes where delete_batch = p_batch;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Members and invites: check the caller's rights before saying anything about the person they
-- named (an outsider could tell members from non-members by the error), validate capacity and
-- guest grants, and take a removed member's notifications (snapshots of task titles, changes and
-- comment excerpts) with them.
-- ---------------------------------------------------------------------------------------------

create or replace function public.set_member_role(p_workspace uuid, p_user uuid, p_role public.workspace_role)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  my_role public.workspace_role := private.workspace_role(p_workspace);
  their_role public.workspace_role;
begin
  if my_role is null or my_role not in ('owner', 'admin') then
    raise exception 'Only admins can change roles.' using errcode = '42501';
  end if;
  select role into their_role from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
  if their_role is null then
    raise exception 'That person is not in this workspace.' using errcode = 'P0002';
  end if;
  if (their_role = 'owner' or p_role = 'owner') and my_role <> 'owner' then
    raise exception 'Only an owner can change ownership.' using errcode = '42501';
  end if;
  if their_role = 'owner' and p_role <> 'owner'
     and (select count(*) from public.workspace_members where workspace_id = p_workspace and role = 'owner') = 1 then
    raise exception 'A workspace needs at least one owner. Make someone else an owner first.' using errcode = '22023';
  end if;
  update public.workspace_members set role = p_role where workspace_id = p_workspace and user_id = p_user;
end $$;

create or replace function public.remove_member(p_workspace uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  my_role public.workspace_role := private.workspace_role(p_workspace);
  their_role public.workspace_role;
begin
  if my_role is null then
    raise exception 'Only admins can remove people.' using errcode = '42501';
  end if;
  select role into their_role from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
  if p_user = auth.uid() then
    if their_role = 'owner'
       and (select count(*) from public.workspace_members where workspace_id = p_workspace and role = 'owner') = 1 then
      raise exception 'Make someone else an owner before you leave.' using errcode = '22023';
    end if;
  elsif my_role not in ('owner', 'admin') then
    raise exception 'Only admins can remove people.' using errcode = '42501';
  elsif their_role is null then
    return;
  elsif their_role = 'owner' then
    raise exception 'Owners cannot be removed. Change their role first.' using errcode = '42501';
  end if;
  delete from public.access_grants where workspace_id = p_workspace and user_id = p_user;
  delete from public.favorites where workspace_id = p_workspace and user_id = p_user;
  delete from public.notifications where workspace_id = p_workspace and user_id = p_user;
  delete from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
end $$;

create or replace function public.set_member_capacity(p_workspace uuid, p_user uuid, p_capacity jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (p_workspace = any (private.my_admin_workspace_ids())) and p_user is distinct from auth.uid() then
    raise exception 'Only admins can change someone else''s capacity.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_capacity) <> 'object' or exists (
    select 1 from jsonb_each(p_capacity) d
    where d.key not in ('1', '2', '3', '4', '5', '6', '7') or not private.json_int_between(d.value, 0, 1440)
  ) then
    raise exception 'Capacity is minutes (0 to 1440) per ISO weekday 1 to 7.' using errcode = '22023';
  end if;
  update public.workspace_members set capacity = p_capacity where workspace_id = p_workspace and user_id = p_user;
end $$;

create or replace function public.create_invite(p_workspace uuid, p_email text, p_role public.workspace_role default 'member', p_grants jsonb default '[]')
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_token text := encode(extensions.gen_random_bytes(24), 'hex');
  v_email extensions.citext := lower(btrim(coalesce(p_email, '')));
  invite_id uuid;
  g jsonb;
begin
  if not (p_workspace = any (private.my_admin_workspace_ids())) then
    raise exception 'Only workspace admins can invite people.' using errcode = '42501';
  end if;
  if char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'That does not look like an email address.' using errcode = '22023';
  end if;
  if p_role = 'owner' then
    raise exception 'Invite people as admins and transfer ownership once they join.' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.workspace_members m join public.profiles p on p.id = m.user_id
    where m.workspace_id = p_workspace and p.email = v_email
  ) then
    raise exception 'That person is already in this workspace.' using errcode = '23505';
  end if;
  if p_role = 'guest' then
    if jsonb_typeof(p_grants) <> 'array' or jsonb_array_length(p_grants) = 0 then
      raise exception 'Choose at least one space, folder or list to share with a guest.' using errcode = '22023';
    end if;
    if jsonb_array_length(p_grants) > 200 then
      raise exception 'Share at most 200 items with one guest.' using errcode = '22023';
    end if;
    for g in select * from jsonb_array_elements(p_grants) loop
      if jsonb_typeof(g) <> 'object' or not exists (
        select 1 from public.nodes where id = private.try_uuid(g ->> 'node_id') and workspace_id = p_workspace
      ) then
        raise exception 'One of the shared items is not in this workspace.' using errcode = '22023';
      end if;
      if g ? 'perm' and not private.json_int_between(g -> 'perm', 1, 3) then
        raise exception 'Guests can view (1), comment (2) or edit (3).' using errcode = '22023';
      end if;
    end loop;
  end if;

  delete from public.invites where workspace_id = p_workspace and invites.email = v_email and accepted_at is null;
  insert into public.invites (workspace_id, email, role, grants, token_hash, invited_by)
  values (
    p_workspace, v_email, p_role,
    case when p_role = 'guest' then p_grants else '[]'::jsonb end,
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    auth.uid()
  )
  returning id into invite_id;

  return jsonb_build_object('id', invite_id, 'token', v_token, 'email', v_email);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Attachments belong to their task: the stored path is the task's folder (storage policies are
-- by path, so a row pointing elsewhere would show one task's file on another), and a comment or
-- Files field it hangs off is on the same task / in the same workspace.
-- ---------------------------------------------------------------------------------------------

create function private.attachments_validate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if left(new.storage_path, 74) <> new.workspace_id || '/' || new.task_id || '/'
     or char_length(new.storage_path) <= 74 or new.storage_path like '%/../%' then
    raise exception 'Files are stored in their task''s folder.' using errcode = '23514';
  end if;
  if new.comment_id is not null and not exists (select 1 from public.comments where id = new.comment_id and task_id = new.task_id) then
    raise exception 'That comment is on another task.' using errcode = '23514';
  end if;
  if new.field_id is not null and not exists (select 1 from public.custom_fields where id = new.field_id and workspace_id = new.workspace_id) then
    raise exception 'That field is not in this workspace.' using errcode = '23514';
  end if;
  return new;
end $$;

-- Named to run after attachments_derive, which fills in workspace_id.
create trigger attachments_validate before insert or update on public.attachments
  for each row execute function private.attachments_validate();

-- ---------------------------------------------------------------------------------------------
-- Storage. The public avatars bucket took any file type (an HTML or SVG "avatar" is a page on the
-- storage origin); and an uploader kept deleting rights over their files after losing access.
-- ---------------------------------------------------------------------------------------------

update storage.buckets set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
where id = 'avatars';

drop policy "attachments: remove my own or as an editor" on storage.objects;
create policy "attachments: remove my own or as an editor" on storage.objects for delete to authenticated
  using (
    bucket_id = 'attachments'
    and (
      (owner_id = (select auth.uid())::text and private.task_list_from_path(name) = any ((select private.my_node_ids(2))::uuid[]))
      or private.task_list_from_path(name) = any ((select private.my_node_ids(3))::uuid[])
    )
  );

-- ---------------------------------------------------------------------------------------------
-- Values rendered into markup: colours land in style attributes (`background: <colour>` with
-- url(...) loads whatever a coworker chose for everyone who looks), avatars and logos in src.
-- ---------------------------------------------------------------------------------------------

create function private.hex_color(c text) returns boolean
language sql immutable set search_path = '' as $$ select c ~ '^#[0-9A-Fa-f]{3,8}$' $$;

alter table public.profiles
  add constraint profiles_color_hex check (color ~ '^#[0-9A-Fa-f]{3,8}$'),
  add constraint profiles_avatar_url_web check (avatar_url is null or (avatar_url ~* '^https?://' and char_length(avatar_url) <= 2000));
alter table public.workspaces
  add constraint workspaces_color_hex check (color ~ '^#[0-9A-Fa-f]{3,8}$'),
  add constraint workspaces_logo_url_web check (logo_url is null or (logo_url ~* '^https?://' and char_length(logo_url) <= 2000));
alter table public.nodes add constraint nodes_color_hex check (color is null or color ~ '^#[0-9A-Fa-f]{3,8}$');
alter table public.statuses add constraint statuses_color_hex check (color ~ '^#[0-9A-Fa-f]{3,8}$');
alter table public.list_groups add constraint list_groups_color_hex check (color ~ '^#[0-9A-Fa-f]{3,8}$');
alter table public.tags add constraint tags_color_hex check (color ~ '^#[0-9A-Fa-f]{3,8}$');

create function private.custom_fields_check_options() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(new.config -> 'options') = 'array' and exists (
    select 1 from jsonb_array_elements(new.config -> 'options') o
    where jsonb_typeof(o) = 'object' and o ? 'color' and o -> 'color' <> 'null'::jsonb
      and not (jsonb_typeof(o -> 'color') = 'string' and private.hex_color(o ->> 'color'))
  ) then
    raise exception 'Option colours are hex colours like #6366f1.' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger custom_fields_check_options before insert or update of config on public.custom_fields
  for each row execute function private.custom_fields_check_options();

-- New sign-ups copy their avatar from the identity provider: keep it only if it is a web address.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  palette text[] := array['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#8b5cf6', '#14b8a6', '#f97316', '#84cc16'];
  meta jsonb := coalesce(new.raw_user_meta_data, '{}');
  avatar text := nullif(meta ->> 'avatar_url', '');
begin
  insert into public.profiles (id, email, display_name, avatar_url, color)
  values (
    new.id,
    new.email,
    left(coalesce(nullif(meta ->> 'full_name', ''), nullif(meta ->> 'name', ''), split_part(coalesce(new.email, 'New user'), '@', 1)), 80),
    case when avatar ~* '^https?://' and char_length(avatar) <= 2000 then avatar end,
    palette[1 + abs(hashtext(new.id::text)) % array_length(palette, 1)]
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Function privileges. `alter default privileges in schema private revoke execute ... from public`
-- (foundation) cannot take away the global default, so every private function, the scheduler and
-- Trash purge among them, was executable by every role, and set_watching (added after the
-- blanket revoke in the functions migration) by signed-out visitors. Policies and storage /
-- realtime authorisation run as the signed-in user and need only the helpers below; triggers and
-- security definer functions do not need the caller to hold EXECUTE at all.
-- ---------------------------------------------------------------------------------------------

revoke execute on all functions in schema private from public, anon, authenticated, service_role;
grant execute on function
  private.my_workspace_ids(),
  private.my_staff_workspace_ids(),
  private.my_admin_workspace_ids(),
  private.my_node_ids(integer),
  private.my_scope_ids(),
  private.can_use_topic(text),
  private.task_list_from_path(text)
to authenticated, service_role;

revoke execute on all functions in schema public from public, anon;
grant execute on function public.invite_preview(text) to anon, authenticated;
grant execute on function public.set_watching(uuid, boolean) to authenticated;
