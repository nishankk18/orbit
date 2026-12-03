-- Hardening after the security review. Every section closes one hole;
-- supabase/tests/database/hardening.test.sql reproduces each of them (it failed before this
-- migration and passes after).

-- ---------------------------------------------------------------------------------------------
-- A task's comments and activity move with it. comments_before_write pinned list_id on every
-- update, so the re-filing in tasks_after_update was undone: the comments of a task moved into a
-- private list stayed readable to everyone who could see the list it left (and invisible to the
-- people who can see it now). Events were never re-filed at all.
-- ---------------------------------------------------------------------------------------------

/**
 * Comments: the author edits the text; the author, an admin or someone with full access deletes,
 * and deleting removes the text (soft deleted rows stay readable to the whole list, so keeping it
 * would only hide it from the UI). A deleted comment stays deleted.
 */
create or replace function private.comments_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  me uuid := auth.uid();
begin
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.task_id := old.task_id;
    new.workspace_id := old.workspace_id;
    new.parent_id := old.parent_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    -- Always the task's list, so the copy follows the task when it moves.
    select list_id into new.list_id from public.tasks where id = old.task_id;
    new.mentions := private.uniq(new.mentions);

    if old.deleted_at is not null then
      if new.deleted_at is null then
        raise exception 'A deleted comment cannot be restored.' using errcode = '22023';
      end if;
      new.deleted_at := old.deleted_at;
      new.body := old.body;
      new.body_text := old.body_text;
      new.mentions := old.mentions;
      new.edited_at := old.edited_at;
      return new;
    end if;

    if new.body is distinct from old.body or new.body_text is distinct from old.body_text or new.mentions is distinct from old.mentions then
      if me is not null and old.created_by is distinct from me then
        raise exception 'Only the author can edit a comment.' using errcode = '42501';
      end if;
      new.edited_at := now();
    end if;

    if new.deleted_at is not null then
      if me is not null and old.created_by is distinct from me and private.node_perm(new.list_id) < 4 then
        raise exception 'Only the author or someone with full access can delete a comment.' using errcode = '42501';
      end if;
      new.body := '{"type": "doc", "content": []}';
      new.body_text := '';
      new.mentions := '{}';
      new.edited_at := old.edited_at;
    end if;

    if new.resolved_at is not null and old.resolved_at is null then
      new.resolved_by := private.actor_id();
    elsif new.resolved_at is null then
      new.resolved_by := null;
    end if;
  else
    select workspace_id, list_id into t from public.tasks where id = new.task_id;
    if t.workspace_id is null then
      raise exception 'That task no longer exists.' using errcode = '23503';
    end if;
    new.workspace_id := t.workspace_id;
    new.list_id := t.list_id;
    new.created_by := coalesce(private.actor_id(), new.created_by);
    new.created_at := now();
    new.edited_at := null;
    new.resolved_at := null;
    new.resolved_by := null;
    new.deleted_at := null;
    if new.parent_id is not null and not exists (
      select 1 from public.comments where id = new.parent_id and task_id = new.task_id
    ) then
      raise exception 'Replies must be on the same task.' using errcode = '23514';
    end if;
    new.mentions := private.uniq(new.mentions);
  end if;
  return new;
end $$;

/** The text of a deleted comment also leaves the activity feed and people's inboxes. */
create function private.comments_after_soft_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.events set changes = changes - 'excerpt'
  where task_id = new.task_id and entity_type = 'comment' and entity_id = new.id and changes ? 'excerpt';
  update public.notifications set data = jsonb_set(data, '{changes}', (data -> 'changes') - 'excerpt')
  where comment_id = new.id and data -> 'changes' ? 'excerpt';
  return null;
end $$;

create trigger comments_after_soft_delete after update of deleted_at on public.comments
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function private.comments_after_soft_delete();

/** Keep everything that hangs off a task in the task's list when it moves, its activity included. */
create or replace function private.tasks_after_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.list_id is distinct from old.list_id then
    update public.tasks set list_id = new.list_id where parent_id = new.id and list_id is distinct from new.list_id;
    update public.checklists set list_id = new.list_id where task_id = new.id;
    update public.checklist_items set list_id = new.list_id where task_id = new.id;
    update public.comments set list_id = new.list_id where task_id = new.id;
    update public.comment_reactions set list_id = new.list_id where task_id = new.id;
    update public.attachments set list_id = new.list_id where task_id = new.id;
    update public.task_relations set from_list_id = new.list_id where from_task_id = new.id;
    update public.task_relations set to_list_id = new.list_id where to_task_id = new.id;
    update public.events set list_id = new.list_id where task_id = new.id and list_id is distinct from new.list_id;
  end if;
  if coalesce((new.recurrence ->> 'spawned')::boolean, false)
     and not coalesce((old.recurrence ->> 'spawned')::boolean, false) then
    perform private.spawn_next_occurrence(new.id);
  end if;
  return null;
end $$;

-- Re-file what earlier moves left behind.
update public.comments c set list_id = t.list_id from public.tasks t where t.id = c.task_id and c.list_id <> t.list_id;
update public.events e set list_id = t.list_id from public.tasks t where t.id = e.task_id and e.list_id is distinct from t.list_id;

-- ---------------------------------------------------------------------------------------------
-- Trash. Lists and folders in Trash still counted as editable (my_node_ids keeps deleted nodes so
-- Trash works), so tasks could be moved or created into them and lists into trashed folders:
-- out of sight, in search, and purged with the container without ever being in Trash themselves.
-- Completing a repeating task in Trash put its next occurrence there the same way.
-- ---------------------------------------------------------------------------------------------

create function private.tasks_check_list() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (tg_op = 'INSERT' or new.list_id is distinct from old.list_id)
     and exists (select 1 from public.nodes where id = new.list_id and deleted_at is not null) then
    raise exception 'That list is in Trash. Restore it first.' using errcode = '22023';
  end if;
  return new;
end $$;

-- Named to run after tasks_before_insert / tasks_before_update, which settle list_id.
create trigger tasks_check_list before insert or update on public.tasks
  for each row execute function private.tasks_check_list();

create function private.nodes_check_parent() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.parent_id is not null and (tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id)
     and exists (select 1 from public.nodes where id = new.parent_id and deleted_at is not null) then
    raise exception 'That folder or space is in Trash. Restore it first.' using errcode = '22023';
  end if;
  return new;
end $$;

-- Named to run after nodes_before_write.
create trigger nodes_check_parent before insert or update on public.nodes
  for each row execute function private.nodes_check_parent();

/** Create the next occurrence of a recurring task (a copy with shifted dates and fresh checklists). */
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
  base := coalesce(t.due_at, t.start_at, date_trunc('day', now() at time zone 'UTC') at time zone 'UTC');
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

-- ---------------------------------------------------------------------------------------------
-- Structure rows: only what the app edits is editable. Clients could rewrite a status's id
-- (orphaning saved views that name it), move a status, tag or group to another node (leaving the
-- tasks that use it pointing across lists or spaces), change a field's type under its values, or
-- re-point a favourite.
-- ---------------------------------------------------------------------------------------------

revoke update on public.statuses, public.list_groups, public.tags, public.custom_fields, public.favorites from authenticated;
grant update (name, color, category, rank) on public.statuses to authenticated;
grant update (name, color, rank) on public.list_groups to authenticated;
grant update (name, color) on public.tags to authenticated;
grant update (name, description, config, rank, scope_id) on public.custom_fields to authenticated;
grant update (rank) on public.favorites to authenticated;

-- ---------------------------------------------------------------------------------------------
-- A list moved to another space keeps its tasks' statuses from the old one: unreadable to people
-- who cannot see that space, and missing from every status picker and board column. They now
-- take the new place's status of the same name (else category), the way set_own_statuses maps
-- them, quietly: nobody changed these tasks, so no activity and no notifications.
-- ---------------------------------------------------------------------------------------------

create function private.nodes_after_move() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  quiet text := current_setting('orbit.quiet', true);
  scope uuid;
begin
  if new.kind = 'list' and new.ancestor_ids is distinct from old.ancestor_ids then
    scope := private.status_scope(new.id);
    perform set_config('orbit.quiet', 'on', true);
    update public.tasks t set status_id = private.resolve_status(t.status_id, t.list_id)
    where t.list_id = new.id
      and (t.status_id is null or not exists (select 1 from public.statuses s where s.id = t.status_id and s.scope_id = scope));
    perform set_config('orbit.quiet', coalesce(quiet, ''), true);
  end if;
  return null;
end $$;

-- nodes_after_update re-saves the children of a moved folder (set parent_id = parent_id), so this
-- runs for every list beneath it too.
create trigger nodes_after_move after update of parent_id on public.nodes
  for each row execute function private.nodes_after_move();

create or replace function private.tasks_events_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Bookkeeping that follows a structural change (orbit.quiet) is not something anyone did to
  -- these tasks.
  if current_setting('orbit.quiet', true) = 'on' then
    return null;
  end if;
  insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
  select n.workspace_id, private.actor_id(), 'updated', 'task', n.id, n.id, n.list_id, d.changes, private.batch_id()
  from new_rows n
  join old_rows o on o.id = n.id
  cross join lateral (select private.task_changes(to_jsonb(o), to_jsonb(n)) as changes) d
  where d.changes <> '{}'::jsonb;
  return null;
end $$;

/** Give a folder or list its own statuses (copied from what it inherits), or go back to inheriting. */
create or replace function public.set_own_statuses(p_node uuid, p_enabled boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  n public.nodes;
  inherited uuid;
  quiet text := current_setting('orbit.quiet', true);
begin
  select * into n from public.nodes where id = p_node;
  if not found or n.kind = 'space' then
    raise exception 'Spaces always have their own statuses.' using errcode = '22023';
  end if;
  if private.node_perm(p_node) < 3 then
    raise exception 'You do not have permission to change these statuses.' using errcode = '42501';
  end if;
  if coalesce((n.settings ->> 'own_statuses')::boolean, false) = p_enabled then
    return;
  end if;

  if p_enabled then
    inherited := private.status_scope(p_node);
    insert into public.statuses (workspace_id, scope_id, name, color, category, rank)
    select workspace_id, p_node, name, color, category, rank from public.statuses where scope_id = inherited;
  end if;

  update public.nodes set settings = settings || jsonb_build_object('own_statuses', p_enabled) where id = p_node;

  perform set_config('orbit.quiet', 'on', true);
  update public.tasks set status_id = private.resolve_status(status_id, list_id)
  where list_id in (select id from public.nodes where id = p_node or ancestor_ids @> array[p_node]);
  perform set_config('orbit.quiet', coalesce(quiet, ''), true);

  if not p_enabled then
    delete from public.statuses where scope_id = p_node;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Shared Everything views are the team's: guests read only the ones they saved themselves (their
-- grants are on nodes, and these views belong to none).
-- ---------------------------------------------------------------------------------------------

drop policy "views: read" on public.views;
create policy "views: read" on public.views for select to authenticated
  using (
    workspace_id = any ((select private.my_workspace_ids())::uuid[])
    and (not is_private or owner_id = (select auth.uid()))
    and (
      node_id = any ((select private.my_node_ids(1))::uuid[])
      or (node_id is null and (owner_id = (select auth.uid()) or workspace_id = any ((select private.my_staff_workspace_ids())::uuid[])))
    )
  );

-- ---------------------------------------------------------------------------------------------
-- Purging decided "admin" by whichever workspace the batch's first row was in. One trash_nodes
-- call can take items from several workspaces, so an admin of one could purge, along with it,
-- what someone else had put in Trash in a workspace where they are only a member.
-- ---------------------------------------------------------------------------------------------

/**
 * Delete forever. Admins can purge anything in Trash in the workspaces they administer. Anyone
 * else only what they deleted themselves, while they can still edit it, and only if purging takes
 * nothing else along (the foreign keys cascade to nested nodes, their tasks and subtasks).
 */
create or replace function public.purge_batch(p_batch uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  admin_of uuid[] := private.my_admin_workspace_ids();
  touched uuid[];
  editable uuid[];
begin
  select array_agg(distinct ws) into touched
  from (
    select workspace_id as ws from public.tasks where delete_batch = p_batch
    union
    select workspace_id from public.nodes where delete_batch = p_batch
  ) b;
  if touched is null then
    return;
  end if;
  if not (touched <@ admin_of) then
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
      where not (n.workspace_id = any (admin_of))
        and (n.deleted_at is null or n.deleted_by is distinct from me or not (n.id = any (editable)))
      union all
      select 1 from public.tasks t join doomed_tasks d on d.id = t.id
      where not (t.workspace_id = any (admin_of))
        and (t.deleted_at is null or t.deleted_by is distinct from me or not (t.list_id = any (editable)))
    ) then
      raise exception 'Only admins can permanently delete what someone else put in Trash.' using errcode = '42501';
    end if;
  end if;
  delete from public.tasks where delete_batch = p_batch;
  delete from public.nodes where delete_batch = p_batch;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Table privileges row level security does not cover. Supabase's defaults grant clients every
-- privilege on public tables; TRUNCATE ignores row level security (one statement would empty a
-- table for every workspace), TRIGGER and REFERENCES let a role hang its own triggers and foreign
-- keys on our tables, MAINTAIN takes table locks. No client path issues these today; nothing
-- should be able to.
-- ---------------------------------------------------------------------------------------------

revoke truncate, trigger, references, maintain on all tables in schema public from anon, authenticated;
alter default privileges for role postgres in schema public
  revoke truncate, trigger, references, maintain on tables from anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Invite tokens are 48 characters. Anyone signed out can call invite_preview, so a megabyte of
-- "token" is hashed only up to a sensible length.
-- ---------------------------------------------------------------------------------------------

create or replace function public.invite_preview(p_token text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'workspace_id', w.id,
    'workspace_name', w.name,
    'workspace_color', w.color,
    'inviter_name', p.display_name,
    'email', i.email,
    'role', i.role,
    'expired', i.expires_at < now(),
    'accepted', i.accepted_at is not null
  )
  from public.invites i
  join public.workspaces w on w.id = i.workspace_id
  left join public.profiles p on p.id = i.invited_by
  where octet_length(p_token) <= 256
    and i.token_hash = encode(extensions.digest(left(coalesce(p_token, ''), 256), 'sha256'), 'hex')
$$;

create or replace function public.accept_invite(p_token text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  my_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  inv public.invites;
  ws_slug text;
begin
  if uid is null then
    raise exception 'Sign in to accept the invite.' using errcode = '42501';
  end if;
  if octet_length(coalesce(p_token, '')) > 256 then
    raise exception 'This invite link is not valid.' using errcode = 'P0002';
  end if;
  select * into inv from public.invites
  where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
  for update;
  if not found then
    raise exception 'This invite link is not valid.' using errcode = 'P0002';
  end if;
  if inv.accepted_at is not null and inv.accepted_by is distinct from uid then
    raise exception 'This invite has already been used.' using errcode = '22023';
  end if;
  if inv.expires_at < now() then
    raise exception 'This invite has expired. Ask for a new one.' using errcode = '22023';
  end if;
  if lower(inv.email::text) <> my_email then
    raise exception 'This invite was sent to %. Sign in with that address to accept it.', inv.email using errcode = '42501';
  end if;

  insert into public.workspace_members (workspace_id, user_id, role, invited_by)
  values (inv.workspace_id, uid, inv.role, inv.invited_by)
  on conflict (workspace_id, user_id) do update
    set role = case
      -- Never downgrade someone who already has more access.
      when public.workspace_members.role = 'guest' then excluded.role
      else public.workspace_members.role
    end;

  if inv.role = 'guest' then
    insert into public.access_grants (workspace_id, node_id, user_id, perm, created_by)
    select inv.workspace_id, (g ->> 'node_id')::uuid, uid, least(greatest(coalesce((g ->> 'perm')::smallint, 1), 1), 3), inv.invited_by
    from jsonb_array_elements(inv.grants) g
    where exists (select 1 from public.nodes n where n.id = (g ->> 'node_id')::uuid)
    on conflict (node_id, user_id) do update set perm = greatest(public.access_grants.perm, excluded.perm);
  end if;

  update public.invites set accepted_at = coalesce(accepted_at, now()), accepted_by = uid where id = inv.id;
  select slug into ws_slug from public.workspaces where id = inv.workspace_id;
  return jsonb_build_object('workspace_id', inv.workspace_id, 'slug', ws_slug);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Indexes for the foreign keys that cascade (or set null) when tasks, comments, events, nodes,
-- statuses, groups and fields go away. Without them every purged task or list scanned the whole
-- notifications, events, reactions, ... tables once per row, so emptying a big Trash (or the
-- nightly purge) could hold locks for minutes. Partial "is not null" indexes serve the
-- foreign key checks too.
-- ---------------------------------------------------------------------------------------------

create index tasks_list_idx on public.tasks (list_id);
create index tasks_status_idx on public.tasks (status_id) where status_id is not null;
create index tasks_group_idx on public.tasks (group_id) where group_id is not null;
create index nodes_parent_idx on public.nodes (parent_id) where parent_id is not null;
create index checklists_list_idx on public.checklists (list_id);
create index checklist_items_list_idx on public.checklist_items (list_id);
create index comments_list_idx on public.comments (list_id);
create index comments_parent_idx on public.comments (parent_id) where parent_id is not null;
create index comment_reactions_task_idx on public.comment_reactions (task_id);
create index comment_reactions_list_idx on public.comment_reactions (list_id);
create index attachments_list_idx on public.attachments (list_id);
create index attachments_comment_idx on public.attachments (comment_id) where comment_id is not null;
create index attachments_field_idx on public.attachments (field_id) where field_id is not null;
create index events_list_idx on public.events (list_id) where list_id is not null;
create index notifications_task_idx on public.notifications (task_id) where task_id is not null;
create index notifications_comment_idx on public.notifications (comment_id) where comment_id is not null;
create index notifications_event_idx on public.notifications (event_id) where event_id is not null;
create index custom_fields_scope_only_idx on public.custom_fields (scope_id) where scope_id is not null;
create index views_node_only_idx on public.views (node_id) where node_id is not null;

-- ---------------------------------------------------------------------------------------------
-- Function privileges: functions created above got the global default (EXECUTE for everyone).
-- Same rule as the security review: clients call only the policy helpers directly.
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
