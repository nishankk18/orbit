-- Orbit RPCs: workspace setup, invites and members, the one write path for tasks, trash, statuses,
-- search and recurring tasks.
--
-- RPCs that need to do more than the caller's row-level rights allow (create a workspace, accept
-- an invite, merge custom field values) are security definer and check permissions themselves,
-- always through the same private helpers the policies use.

-- ---------------------------------------------------------------------------------------------
-- Invites
-- ---------------------------------------------------------------------------------------------

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  email extensions.citext not null,
  role public.workspace_role not null default 'member' check (role <> 'owner'),
  -- Guests only: [{ "node_id": uuid, "perm": 1..3 }]
  grants jsonb not null default '[]',
  token_hash text not null unique,
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null
);

create unique index invites_pending_idx on public.invites (workspace_id, email) where accepted_at is null;

alter table public.invites enable row level security;

create policy "invites: admins see pending" on public.invites for select to authenticated
  using (workspace_id = any ((select private.my_admin_workspace_ids())::uuid[]));
create policy "invites: admins revoke" on public.invites for delete to authenticated
  using (workspace_id = any ((select private.my_admin_workspace_ids())::uuid[]));

revoke insert, update, select on public.invites from anon, authenticated;
grant select (id, workspace_id, email, role, grants, invited_by, created_at, expires_at, accepted_at, accepted_by)
  on public.invites to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Workspaces
-- ---------------------------------------------------------------------------------------------

create function public.create_workspace(p_name text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  clean text := btrim(coalesce(p_name, ''));
  base text;
  candidate text;
  prefix text;
  ws uuid;
  space uuid;
  list uuid;
begin
  if uid is null then
    raise exception 'Sign in to create a workspace.' using errcode = '42501';
  end if;
  if char_length(clean) < 1 or char_length(clean) > 80 then
    raise exception 'Workspace names are 1 to 80 characters.' using errcode = '22023';
  end if;

  base := left(btrim(regexp_replace(lower(clean), '[^a-z0-9]+', '-', 'g'), '-'), 40);
  if char_length(base) < 2 then
    base := 'workspace';
  end if;
  candidate := base;
  while exists (select 1 from public.workspaces where slug = candidate::extensions.citext) loop
    candidate := base || '-' || substr(md5(random()::text), 1, 5);
  end loop;

  prefix := upper(left(regexp_replace(clean, '[^A-Za-z]', '', 'g'), 3));
  if prefix = '' then
    prefix := 'ORB';
  end if;

  insert into public.workspaces (name, slug, task_prefix, created_by)
  values (clean, candidate, prefix, uid)
  returning id into ws;

  insert into public.workspace_members (workspace_id, user_id, role) values (ws, uid, 'owner');

  insert into public.nodes (workspace_id, kind, name, color, icon, rank)
  values (ws, 'space', 'Team Space', '#6366f1', 'orbit', 'a0')
  returning id into space;

  insert into public.nodes (workspace_id, parent_id, kind, name, rank)
  values (ws, space, 'list', 'Getting started', 'a0')
  returning id into list;

  return jsonb_build_object('workspace_id', ws, 'slug', candidate, 'space_id', space, 'list_id', list);
end $$;

create function public.create_invite(p_workspace uuid, p_email text, p_role public.workspace_role default 'member', p_grants jsonb default '[]')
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
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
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
    for g in select * from jsonb_array_elements(p_grants) loop
      if not exists (select 1 from public.nodes where id = (g ->> 'node_id')::uuid and workspace_id = p_workspace) then
        raise exception 'One of the shared items is not in this workspace.' using errcode = '22023';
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

/** What an invite link is for, shown before the visitor signs in. */
create function public.invite_preview(p_token text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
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
  where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
$$;

create function public.accept_invite(p_token text)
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
-- Members
-- ---------------------------------------------------------------------------------------------

create function public.set_member_role(p_workspace uuid, p_user uuid, p_role public.workspace_role)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  my_role public.workspace_role := private.workspace_role(p_workspace);
  their_role public.workspace_role;
begin
  select role into their_role from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
  if their_role is null then
    raise exception 'That person is not in this workspace.' using errcode = 'P0002';
  end if;
  if my_role is null or my_role not in ('owner', 'admin') then
    raise exception 'Only admins can change roles.' using errcode = '42501';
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

create function public.set_member_capacity(p_workspace uuid, p_user uuid, p_capacity jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (p_workspace = any (private.my_admin_workspace_ids())) and p_user is distinct from auth.uid() then
    raise exception 'Only admins can change someone else''s capacity.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_capacity) <> 'object' then
    raise exception 'Capacity is minutes per weekday.' using errcode = '22023';
  end if;
  update public.workspace_members set capacity = p_capacity where workspace_id = p_workspace and user_id = p_user;
end $$;

create function public.remove_member(p_workspace uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  my_role public.workspace_role := private.workspace_role(p_workspace);
  their_role public.workspace_role;
begin
  select role into their_role from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
  if their_role is null then
    return;
  end if;
  if p_user = auth.uid() then
    if their_role = 'owner'
       and (select count(*) from public.workspace_members where workspace_id = p_workspace and role = 'owner') = 1 then
      raise exception 'Make someone else an owner before you leave.' using errcode = '22023';
    end if;
  elsif my_role is null or my_role not in ('owner', 'admin') then
    raise exception 'Only admins can remove people.' using errcode = '42501';
  elsif their_role = 'owner' then
    raise exception 'Owners cannot be removed. Change their role first.' using errcode = '42501';
  end if;
  delete from public.access_grants where workspace_id = p_workspace and user_id = p_user;
  delete from public.favorites where workspace_id = p_workspace and user_id = p_user;
  delete from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Custom field values
-- ---------------------------------------------------------------------------------------------

create function private.valid_field_value(p_type text, p_config jsonb, p_value jsonb)
returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_value is null or p_value = 'null'::jsonb then true
    when p_type in ('text', 'long_text', 'url', 'email', 'phone') then jsonb_typeof(p_value) = 'string' and char_length(p_value #>> '{}') <= 10000
    when p_type in ('number', 'currency', 'percent') then jsonb_typeof(p_value) = 'number'
    when p_type = 'rating' then jsonb_typeof(p_value) = 'number' and (p_value #>> '{}')::numeric between 0 and coalesce((p_config ->> 'max')::numeric, 5)
    when p_type = 'progress' then jsonb_typeof(p_value) = 'number' and (p_value #>> '{}')::numeric between 0 and 100
    when p_type = 'checkbox' then jsonb_typeof(p_value) = 'boolean'
    when p_type = 'date' then jsonb_typeof(p_value) = 'object' and p_value ? 'at'
    when p_type = 'dropdown' then jsonb_typeof(p_value) = 'string'
      and exists (select 1 from jsonb_array_elements(coalesce(p_config -> 'options', '[]')) o where o ->> 'id' = p_value #>> '{}')
    when p_type = 'labels' then jsonb_typeof(p_value) = 'array'
      and not exists (
        select 1 from jsonb_array_elements_text(p_value) v
        where not exists (select 1 from jsonb_array_elements(coalesce(p_config -> 'options', '[]')) o where o ->> 'id' = v)
      )
    when p_type in ('people', 'relationship') then jsonb_typeof(p_value) = 'array'
      and not exists (select 1 from jsonb_array_elements_text(p_value) v where private.try_uuid(v) is null)
    when p_type = 'location' then jsonb_typeof(p_value) = 'object' and p_value ? 'address'
    -- Computed or stored elsewhere.
    when p_type in ('formula', 'rollup', 'files') then false
    else false
  end
$$;

/** Merge a patch of field values into custom: a null value clears the field. */
create function private.merge_custom(cur jsonb, patch jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select (coalesce(cur, '{}') || coalesce(patch, '{}'))
    - coalesce((select array_agg(key) from jsonb_each(coalesce(patch, '{}')) where value = 'null'::jsonb), '{}'::text[])
$$;

/** Set, add to or remove from a uuid[] column according to a patch: key, key_add, key_remove. */
create function private.apply_ids(cur uuid[], patch jsonb, key text) returns uuid[]
language plpgsql immutable set search_path = '' as $$
declare
  result uuid[] := cur;
begin
  if patch ? key then
    return private.uniq(private.jsonb_uuid_array(patch -> key));
  end if;
  if patch ? (key || '_add') then
    result := private.uniq(result || private.jsonb_uuid_array(patch -> (key || '_add')));
  end if;
  if patch ? (key || '_remove') then
    result := array(select x from unnest(result) x where not (x = any (private.jsonb_uuid_array(patch -> (key || '_remove')))));
  end if;
  return result;
end $$;

grant execute on function private.valid_field_value(text, jsonb, jsonb), private.merge_custom(jsonb, jsonb), private.apply_ids(uuid[], jsonb, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- The one write path for tasks
-- ---------------------------------------------------------------------------------------------

/**
 * Apply one patch to many tasks. Keys: title, description (+ description_text), status_id,
 * priority, start_at, start_all_day, due_at, due_all_day, estimate_min, points, rank, group_id,
 * parent_id, list_id, recurrence, archived (bool), custom (merged), and for assignee_ids, tag_ids
 * and watcher_ids either the key (replace) or key_add / key_remove.
 *
 * p_batch groups the change for Undo and the activity feed; the client sends one per action.
 */
create function public.update_tasks(p_ids uuid[], p_patch jsonb, p_batch uuid default null)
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
    description_text = case when p_patch ? 'description_text' then coalesce(p_patch ->> 'description_text', '')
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

-- ---------------------------------------------------------------------------------------------
-- Trash
-- ---------------------------------------------------------------------------------------------

/** Move tasks (and their subtasks) to Trash. Returns the batch id that restores them. */
create function public.trash_tasks(p_ids uuid[])
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  batch uuid := gen_random_uuid();
begin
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

/** Move spaces, folders or lists (with everything inside them) to Trash. */
create function public.trash_nodes(p_ids uuid[])
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  batch uuid := gen_random_uuid();
  n record;
begin
  for n in select id, kind, created_by from public.nodes where id = any (p_ids) loop
    if n.kind = 'space' and private.node_perm(n.id) < 4 and n.created_by is distinct from auth.uid() then
      raise exception 'Only admins and the space''s creator can delete a space.' using errcode = '42501';
    elsif private.node_perm(n.id) < 3 then
      raise exception 'You do not have permission to delete that.' using errcode = '42501';
    end if;
  end loop;
  perform set_config('orbit.batch', batch::text, true);
  update public.nodes set deleted_at = now(), deleted_by = auth.uid(), delete_batch = batch
  where deleted_at is null and (id = any (p_ids) or ancestor_ids && p_ids);
  update public.tasks set deleted_at = now(), deleted_by = auth.uid(), delete_batch = batch
  where deleted_at is null and list_id in (select id from public.nodes where delete_batch = batch);
  return batch;
end $$;

create function public.restore_batch(p_batch uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.nodes where delete_batch = p_batch and private.node_perm(id) < 3)
     or exists (select 1 from public.tasks where delete_batch = p_batch and not (list_id = any (private.my_node_ids(3)))) then
    raise exception 'You do not have permission to restore this.' using errcode = '42501';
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

/** Delete forever. Admins can purge anything in Trash; others only what they deleted. */
create function public.purge_batch(p_batch uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  ws uuid;
begin
  select workspace_id into ws from public.tasks where delete_batch = p_batch limit 1;
  if ws is null then
    select workspace_id into ws from public.nodes where delete_batch = p_batch limit 1;
  end if;
  if ws is null then
    return;
  end if;
  if not (ws = any (private.my_admin_workspace_ids()))
     and (exists (select 1 from public.tasks where delete_batch = p_batch and deleted_by is distinct from auth.uid())
          or exists (select 1 from public.nodes where delete_batch = p_batch and deleted_by is distinct from auth.uid())) then
    raise exception 'Only admins can permanently delete what someone else put in Trash.' using errcode = '42501';
  end if;
  delete from public.tasks where delete_batch = p_batch;
  delete from public.nodes where delete_batch = p_batch;
end $$;

create function private.purge_old_trash() returns void
language sql security definer set search_path = '' as $$
  delete from public.tasks where deleted_at < now() - interval '30 days';
  delete from public.nodes where deleted_at < now() - interval '30 days';
$$;

-- ---------------------------------------------------------------------------------------------
-- Statuses
-- ---------------------------------------------------------------------------------------------

/** Give a folder or list its own statuses (copied from what it inherits), or go back to inheriting. */
create function public.set_own_statuses(p_node uuid, p_enabled boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  n public.nodes;
  inherited uuid;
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

  update public.tasks set status_id = private.resolve_status(status_id, list_id)
  where list_id in (select id from public.nodes where id = p_node or ancestor_ids @> array[p_node]);

  if not p_enabled then
    delete from public.statuses where scope_id = p_node;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Search
-- ---------------------------------------------------------------------------------------------

create function public.search_workspace(p_workspace uuid, p_query text, p_limit integer default 20)
returns table (kind text, id uuid, title text, number integer, list_id uuid, parent_id uuid, status_id uuid, score real)
language plpgsql stable set search_path = public, extensions as $$
#variable_conflict use_column
declare
  q text := btrim(coalesce(p_query, ''));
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
  if q ~ '^([A-Za-z][A-Za-z0-9]*-)?#?[0-9]+$' then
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
        or t.title ilike '%' || q || '%'
      )
    order by score desc
    limit p_limit
  ) tasks_found
  union all
  select * from (
    select n.kind::text, n.id, n.name, null::integer, n.parent_id, null::uuid, null::uuid,
      (similarity(n.name, q) + case when n.name ilike q || '%' then 1 else 0 end)::real
    from public.nodes n
    where n.workspace_id = p_workspace and n.deleted_at is null
      and (n.name ilike '%' || q || '%' or n.name % q)
    order by 8 desc
    limit 8
  ) nodes_found
  order by score desc;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Recurring tasks
-- ---------------------------------------------------------------------------------------------

/**
 * The next occurrence after `base`. Mirrors src/lib/recurrence.ts (keep them in step; both are
 * tested against the same cases). Works in the task's own time zone so 9am stays 9am across DST;
 * all-day dates are UTC midnights and are computed in UTC.
 */
create function private.next_occurrence(rec jsonb, base timestamptz, all_day boolean)
returns timestamptz
language plpgsql stable set search_path = '' as $$
declare
  tz text := case when all_day then 'UTC' else coalesce(nullif(rec ->> 'tz', ''), 'UTC') end;
  freq text := coalesce(rec ->> 'freq', 'week');
  step integer := greatest(coalesce((rec ->> 'interval')::integer, 1), 1);
  local_ts timestamp := base at time zone tz;
  time_of_day interval := local_ts - date_trunc('day', local_ts);
  weekdays integer[];
  week0 date;
  candidate timestamp;
  month_start date;
  last_day integer;
  nth integer;
  nth_weekday integer;
  first_match date;
  v_day integer;
begin
  if freq = 'day' then
    return (local_ts + make_interval(days => step)) at time zone tz;
  elsif freq = 'week' then
    select coalesce(array_agg(x::integer), '{}') into weekdays from jsonb_array_elements_text(coalesce(rec -> 'weekdays', '[]')) x;
    if cardinality(weekdays) = 0 then
      return (local_ts + make_interval(weeks => step)) at time zone tz;
    end if;
    week0 := date_trunc('week', local_ts)::date;
    for i in 1 .. (7 * step + 7) loop
      candidate := local_ts + make_interval(days => i);
      if extract(isodow from candidate)::integer = any (weekdays)
         and ((date_trunc('week', candidate)::date - week0) / 7) % step = 0 then
        return candidate at time zone tz;
      end if;
    end loop;
    return (local_ts + make_interval(weeks => step)) at time zone tz;
  elsif freq = 'month' then
    month_start := (date_trunc('month', local_ts) + make_interval(months => step))::date;
    last_day := extract(day from (month_start + interval '1 month' - interval '1 day'))::integer;
    if rec ? 'nth' then
      nth := (rec -> 'nth' ->> 'n')::integer;
      nth_weekday := (rec -> 'nth' ->> 'weekday')::integer;
      if nth = -1 then
        first_match := (month_start + make_interval(days => last_day - 1))::date;
        while extract(isodow from first_match)::integer <> nth_weekday loop
          first_match := first_match - 1;
        end loop;
      else
        first_match := month_start;
        while extract(isodow from first_match)::integer <> nth_weekday loop
          first_match := first_match + 1;
        end loop;
        first_match := first_match + 7 * (greatest(nth, 1) - 1);
      end if;
      return (first_match + time_of_day) at time zone tz;
    end if;
    v_day := coalesce((rec ->> 'monthday')::integer, extract(day from local_ts)::integer);
    if v_day = -1 or v_day > last_day then
      v_day := last_day;
    end if;
    return (month_start + make_interval(days => v_day - 1) + time_of_day) at time zone tz;
  elsif freq = 'year' then
    return (local_ts + make_interval(years => step)) at time zone tz;
  end if;
  return null;
end $$;

grant execute on function private.next_occurrence(jsonb, timestamptz, boolean) to authenticated, service_role;

/** Create the next occurrence of a recurring task (a copy with shifted dates and fresh checklists). */
create function private.spawn_next_occurrence(p_task uuid)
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

/** "On schedule" recurrences create their next task when the date arrives, done or not. */
create function private.spawn_scheduled_recurrences() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  update public.tasks
  set recurrence = recurrence || '{"spawned": true}'
  where recurrence is not null
    and deleted_at is null
    and archived_at is null
    and recurrence ->> 'mode' = 'on_schedule'
    and not coalesce((recurrence ->> 'spawned')::boolean, false)
    and coalesce(due_at, start_at) <= now();
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Scheduled jobs
-- ---------------------------------------------------------------------------------------------

create extension if not exists pg_cron;

select cron.schedule('orbit-recurrences', '*/5 * * * *', 'select private.spawn_scheduled_recurrences()');
select cron.schedule('orbit-purge-trash', '17 3 * * *', 'select private.purge_old_trash()');

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.create_workspace(text),
  public.create_invite(uuid, text, public.workspace_role, jsonb),
  public.accept_invite(text),
  public.set_member_role(uuid, uuid, public.workspace_role),
  public.set_member_capacity(uuid, uuid, jsonb),
  public.remove_member(uuid, uuid),
  public.update_tasks(uuid[], jsonb, uuid),
  public.trash_tasks(uuid[]),
  public.trash_nodes(uuid[]),
  public.restore_batch(uuid),
  public.purge_batch(uuid),
  public.set_own_statuses(uuid, boolean),
  public.search_workspace(uuid, text, integer)
to authenticated;
grant execute on function public.invite_preview(text) to anon, authenticated;

-- Signed-out visitors read nothing directly.
revoke all on all tables in schema public from anon;
