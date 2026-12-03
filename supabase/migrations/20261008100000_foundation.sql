-- Orbit foundation: profiles, workspaces, membership, the node tree (spaces, folders, lists) and the
-- permission helpers every other policy is built on.
--
-- Permissions are integers so they compare cheaply: 1 view, 2 comment, 3 edit, 4 full.
--   owner / admin   full on every node in the workspace
--   member          edit on every node whose private ancestors (and itself) they have been granted
--   guest           whatever an access grant on the node or one of its ancestors gives them
-- Helpers live in the `private` schema, which PostgREST does not expose, and run as security
-- definer so policies can call them without recursing into each other.

create extension if not exists citext with schema extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
grant usage on schema private to authenticated, service_role;
alter default privileges in schema private revoke execute on functions from public;

create type public.workspace_role as enum ('owner', 'admin', 'member', 'guest');
create type public.node_kind as enum ('space', 'folder', 'list');
create type public.status_category as enum ('todo', 'active', 'done', 'closed');

-- ---------------------------------------------------------------------------------------------
-- Small helpers
-- ---------------------------------------------------------------------------------------------

/** Who is acting: the signed-in user, or the id the server set with set_config('orbit.actor'). */
create function private.actor_id() returns uuid
language sql stable set search_path = '' as $$
  select coalesce(auth.uid(), nullif(current_setting('orbit.actor', true), '')::uuid)
$$;

/** Groups the rows one user action touched, so Undo and the activity feed treat them as one. */
create function private.batch_id() returns uuid
language sql stable set search_path = '' as $$
  select nullif(current_setting('orbit.batch', true), '')::uuid
$$;

create function private.try_uuid(value text) returns uuid
language plpgsql immutable set search_path = '' as $$
begin
  return value::uuid;
exception when others then
  return null;
end $$;

/** Distinct, order-preserving, null-free. */
create function private.uniq(ids uuid[]) returns uuid[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(id order by first_pos), '{}')
  from (
    select id, min(pos) as first_pos
    from unnest(coalesce(ids, '{}')) with ordinality as u(id, pos)
    where id is not null
    group by id
  ) d
$$;

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

grant execute on function private.actor_id(), private.batch_id(), private.try_uuid(text), private.uniq(uuid[]) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email extensions.citext,
  display_name text not null default '' check (char_length(display_name) <= 80),
  avatar_url text,
  color text not null default '#6366f1',
  timezone text not null default 'UTC',
  -- 1 = Monday, 7 = Sunday (ISO).
  week_start smallint not null default 1 check (week_start between 1 and 7),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();

create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  palette text[] := array['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#8b5cf6', '#14b8a6', '#f97316', '#84cc16'];
  meta jsonb := coalesce(new.raw_user_meta_data, '{}');
begin
  insert into public.profiles (id, email, display_name, avatar_url, color)
  values (
    new.id,
    new.email,
    left(coalesce(nullif(meta ->> 'full_name', ''), nullif(meta ->> 'name', ''), split_part(coalesce(new.email, 'New user'), '@', 1)), 80),
    nullif(meta ->> 'avatar_url', ''),
    palette[1 + abs(hashtext(new.id::text)) % array_length(palette, 1)]
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

create function private.handle_user_email_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end $$;

create trigger on_auth_user_email_changed after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function private.handle_user_email_change();

-- ---------------------------------------------------------------------------------------------
-- Workspaces and members
-- ---------------------------------------------------------------------------------------------

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  slug extensions.citext not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,47}$'),
  -- Task references read ORB-123: the prefix is per workspace, the number a workspace-wide sequence.
  task_prefix text not null default 'ORB' check (task_prefix ~ '^[A-Z][A-Z0-9]{0,5}$'),
  task_seq integer not null default 0,
  color text not null default '#6366f1',
  logo_url text,
  plan text not null default 'free',
  settings jsonb not null default '{}',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger workspaces_touch before update on public.workspaces
  for each row execute function private.touch_updated_at();

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.workspace_role not null default 'member',
  -- Minutes of work per ISO weekday, used by the Workload view.
  capacity jsonb not null default '{"1": 480, "2": 480, "3": 480, "4": 480, "5": 480, "6": 0, "7": 0}',
  invited_by uuid references auth.users (id) on delete set null,
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create index workspace_members_user_idx on public.workspace_members (user_id);

-- ---------------------------------------------------------------------------------------------
-- The node tree: spaces > folders > lists (later: docs, dashboards, forms, whiteboards)
-- ---------------------------------------------------------------------------------------------

create table public.nodes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  parent_id uuid references public.nodes (id) on delete cascade,
  kind public.node_kind not null,
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '',
  color text,
  icon text,
  rank text collate "C" not null default 'a0',
  is_private boolean not null default false,
  -- Maintained by trigger: every ancestor (root first), and the private nodes on the path.
  ancestor_ids uuid[] not null default '{}',
  private_path uuid[] not null default '{}',
  -- { own_statuses: bool, default_view: text, ... }
  settings jsonb not null default '{}',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid,
  delete_batch uuid,
  version integer not null default 1
);

create index nodes_tree_idx on public.nodes (workspace_id, parent_id, rank);
create index nodes_ancestors_idx on public.nodes using gin (ancestor_ids);
create index nodes_batch_idx on public.nodes (delete_batch) where delete_batch is not null;

create table public.access_grants (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  node_id uuid not null references public.nodes (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  perm smallint not null default 3 check (perm between 1 and 4),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (node_id, user_id)
);

create index access_grants_user_idx on public.access_grants (user_id);

-- ---------------------------------------------------------------------------------------------
-- Permission helpers
-- ---------------------------------------------------------------------------------------------

create function private.my_workspace_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(workspace_id), '{}') from public.workspace_members where user_id = auth.uid()
$$;

/** Workspaces where I am a full member (not a guest). */
create function private.my_staff_workspace_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(workspace_id), '{}') from public.workspace_members
  where user_id = auth.uid() and role <> 'guest'
$$;

create function private.my_admin_workspace_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(workspace_id), '{}') from public.workspace_members
  where user_id = auth.uid() and role in ('owner', 'admin')
$$;

create function private.workspace_role(p_workspace uuid) returns public.workspace_role
language sql stable security definer set search_path = '' as $$
  select role from public.workspace_members where workspace_id = p_workspace and user_id = auth.uid()
$$;

/** Every node I can reach, with my permission on it. Deleted nodes are included so Trash works. */
create function private.node_perms() returns table (node_id uuid, perm smallint)
language sql stable security definer set search_path = '' as $$
  with mem as (
    select m.workspace_id, m.role from public.workspace_members m where m.user_id = auth.uid()
  ),
  g as (
    select ag.node_id, ag.perm from public.access_grants ag where ag.user_id = auth.uid()
  ),
  granted as (
    select coalesce(array_agg(node_id), '{}') as ids from g
  )
  select n.id,
    (case
      when mem.role in ('owner', 'admin') then 4
      when mem.role = 'member' then
        case when n.private_path <@ granted.ids
          then greatest(3, coalesce((select max(g.perm) from g where g.node_id = any (n.ancestor_ids || n.id)), 0))
          else 0
        end
      else coalesce((select max(g.perm) from g where g.node_id = any (n.ancestor_ids || n.id)), 0)
    end)::smallint
  from public.nodes n
  join mem on mem.workspace_id = n.workspace_id
  cross join granted
$$;

create function private.my_node_ids(min_perm integer default 1) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(node_id), '{}') from private.node_perms() where perm >= min_perm
$$;

create function private.node_perm(p_node uuid) returns smallint
language sql stable security definer set search_path = '' as $$
  select coalesce((select perm from private.node_perms() where node_id = p_node), 0)::smallint
$$;

grant execute on function
  private.my_workspace_ids(),
  private.my_staff_workspace_ids(),
  private.my_admin_workspace_ids(),
  private.workspace_role(uuid),
  private.node_perms(),
  private.my_node_ids(integer),
  private.node_perm(uuid)
to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Node triggers: derive tree columns, enforce shape and permissions
-- ---------------------------------------------------------------------------------------------

create function private.nodes_before_write() returns trigger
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
  return new;
end $$;

create trigger nodes_before_write before insert or update on public.nodes
  for each row execute function private.nodes_before_write();

/** Moving or re-privatising a node re-derives the tree columns of everything beneath it. */
create function private.nodes_after_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.ancestor_ids is distinct from old.ancestor_ids or new.private_path is distinct from old.private_path then
    update public.nodes set parent_id = parent_id where parent_id = new.id;
  end if;
  return null;
end $$;

create trigger nodes_after_update after update on public.nodes
  for each row execute function private.nodes_after_update();

create function private.access_grants_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select workspace_id into new.workspace_id from public.nodes where id = new.node_id;
  if not exists (select 1 from public.workspace_members where workspace_id = new.workspace_id and user_id = new.user_id) then
    raise exception 'Only workspace members and guests can be given access.' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := coalesce(private.actor_id(), new.created_by);
  end if;
  return new;
end $$;

create trigger access_grants_before_write before insert or update on public.access_grants
  for each row execute function private.access_grants_before_write();

/** Whoever makes a private item keeps full access to it. */
create function private.nodes_grant_creator() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.is_private and new.created_by is not null
     and exists (select 1 from public.workspace_members where workspace_id = new.workspace_id and user_id = new.created_by) then
    insert into public.access_grants (workspace_id, node_id, user_id, perm, created_by)
    values (new.workspace_id, new.id, new.created_by, 4, new.created_by)
    on conflict (node_id, user_id) do update set perm = 4;
  end if;
  return null;
end $$;

create trigger nodes_grant_creator after insert or update of is_private on public.nodes
  for each row execute function private.nodes_grant_creator();

-- ---------------------------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.nodes enable row level security;
alter table public.access_grants enable row level security;

create policy "profiles: me and my coworkers" on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or id in (select m.user_id from public.workspace_members m where m.workspace_id = any ((select private.my_workspace_ids())::uuid[]))
  );
create policy "profiles: edit my own" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (display_name, avatar_url, color, timezone, week_start) on public.profiles to authenticated;

create policy "workspaces: members read" on public.workspaces for select to authenticated
  using (id = any ((select private.my_workspace_ids())::uuid[]));
create policy "workspaces: admins edit" on public.workspaces for update to authenticated
  using (id = any ((select private.my_admin_workspace_ids())::uuid[]));

revoke insert, update, delete on public.workspaces from anon, authenticated;
grant update (name, color, logo_url, settings, task_prefix) on public.workspaces to authenticated;

create policy "members: visible to the workspace" on public.workspace_members for select to authenticated
  using (workspace_id = any ((select private.my_workspace_ids())::uuid[]));

-- Membership changes go through RPCs (create_workspace, accept_invite, set_member_role, remove_member).
revoke insert, update, delete on public.workspace_members from anon, authenticated;

create policy "nodes: read what I can reach" on public.nodes for select to authenticated
  using (id = any ((select private.my_node_ids(1))::uuid[]));
create policy "nodes: create spaces or inside editable items" on public.nodes for insert to authenticated
  with check (
    (parent_id is null and workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]))
    or parent_id = any ((select private.my_node_ids(3))::uuid[])
  );
create policy "nodes: edit what I can edit" on public.nodes for update to authenticated
  using (id = any ((select private.my_node_ids(3))::uuid[]));

revoke insert, update, delete on public.nodes from anon, authenticated;
grant insert (id, workspace_id, parent_id, kind, name, description, color, icon, rank, is_private, settings)
  on public.nodes to authenticated;
-- Deleting and restoring go through trash_nodes / restore_batch so a whole subtree moves together.
grant update (parent_id, name, description, color, icon, rank, is_private, settings, archived_at)
  on public.nodes to authenticated;

create policy "grants: mine, or ones I manage" on public.access_grants for select to authenticated
  using (
    user_id = (select auth.uid())
    or workspace_id = any ((select private.my_admin_workspace_ids())::uuid[])
    or node_id = any ((select private.my_node_ids(4))::uuid[])
  );
create policy "grants: admins and full-access holders share" on public.access_grants for insert to authenticated
  with check (
    workspace_id = any ((select private.my_admin_workspace_ids())::uuid[])
    or node_id = any ((select private.my_node_ids(4))::uuid[])
  );
create policy "grants: admins and full-access holders change" on public.access_grants for update to authenticated
  using (
    workspace_id = any ((select private.my_admin_workspace_ids())::uuid[])
    or node_id = any ((select private.my_node_ids(4))::uuid[])
  );
create policy "grants: admins and full-access holders revoke" on public.access_grants for delete to authenticated
  using (
    workspace_id = any ((select private.my_admin_workspace_ids())::uuid[])
    or node_id = any ((select private.my_node_ids(4))::uuid[])
  );

revoke insert, update on public.access_grants from anon, authenticated;
grant insert (node_id, user_id, perm) on public.access_grants to authenticated;
grant update (perm) on public.access_grants to authenticated;
