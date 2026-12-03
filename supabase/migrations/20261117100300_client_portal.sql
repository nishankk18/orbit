-- Client portal: public read-only share links for a space, folder or list, and approvals on tasks.
--
-- Share links. Only a hash of the token is stored (like invites), so the link is shown once, when
-- it is made. Anyone signed out reads a link through public_share(), a security definer function
-- that returns a fixed, safe set of columns: no custom fields, time, attachments or emails, and
-- comments only when the link says so. A link sees what its creator can still see: when the
-- creator loses access, so does the link.
--
-- Approvals. Someone who can edit a task asks named people to approve it; each answers Approve or
-- Request changes. Guests with comment permission can answer. Every write goes through an RPC that
-- checks permission, records an activity event and notifies the other side.

-- ---------------------------------------------------------------------------------------------
-- Share links
-- ---------------------------------------------------------------------------------------------

create table public.share_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  node_id uuid not null references public.nodes (id) on delete cascade,
  token_hash text not null unique,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  show_comments boolean not null default false,
  revoked_at timestamptz
);

-- One live link per item: making a new one replaces the old.
create unique index share_links_live_idx on public.share_links (node_id) where revoked_at is null;
create index share_links_workspace_idx on public.share_links (workspace_id);

alter table public.share_links enable row level security;

create policy "share links: full access reads" on public.share_links for select to authenticated
  using (node_id = any ((select private.my_node_ids(4))::uuid[]));
create policy "share links: full access changes" on public.share_links for update to authenticated
  using (node_id = any ((select private.my_node_ids(4))::uuid[]))
  with check (node_id = any ((select private.my_node_ids(4))::uuid[]));

revoke all on public.share_links from anon;
revoke insert, update, delete, select on public.share_links from authenticated;
grant select (id, workspace_id, node_id, created_by, created_at, expires_at, show_comments, revoked_at) on public.share_links to authenticated;
grant update (expires_at, show_comments, revoked_at) on public.share_links to authenticated;

/** A new public link for a node (replacing its live one). The token is returned only here. */
create function public.create_share_link(p_node uuid, p_expires_at timestamptz default null, p_show_comments boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_token text := encode(extensions.gen_random_bytes(24), 'hex');
  v_ws uuid;
  v_id uuid;
begin
  select workspace_id into v_ws from public.nodes where id = p_node and deleted_at is null;
  if v_ws is null or private.node_perm(p_node) < 4 then
    raise exception 'Only people with full access can create a public link.' using errcode = '42501';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'Choose an expiry date in the future.' using errcode = '22023';
  end if;
  update public.share_links set revoked_at = now() where node_id = p_node and revoked_at is null;
  insert into public.share_links (workspace_id, node_id, token_hash, created_by, expires_at, show_comments)
  values (v_ws, p_node, encode(extensions.digest(v_token, 'sha256'), 'hex'), auth.uid(), p_expires_at, coalesce(p_show_comments, false))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'token', v_token);
end $$;

/**
 * What a share link shows, for anyone holding the token. null: no such link. { status: 'expired' }
 * or { status: 'inactive' } (revoked, the item deleted, or its creator lost access). Otherwise the
 * item, its statuses and its tasks with safe columns only.
 */
create function public.public_share(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  l public.share_links;
  n public.nodes;
  w public.workspaces;
  v_lists uuid[];
begin
  if p_token is null or octet_length(p_token) > 256 then
    return null;
  end if;
  select * into l from public.share_links where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
  if not found then
    return null;
  end if;
  select * into n from public.nodes where id = l.node_id;
  if l.revoked_at is null and l.expires_at is not null and l.expires_at <= now() then
    return jsonb_build_object('status', 'expired');
  end if;
  if l.revoked_at is not null or n.deleted_at is not null or l.created_by is null
     or private.user_node_perm(l.created_by, l.node_id) < 1 then
    return jsonb_build_object('status', 'inactive');
  end if;
  select * into w from public.workspaces where id = l.workspace_id;

  -- Lists under the item that its creator can read (a private list inside a shared space stays out).
  select coalesce(array_agg(x.id order by x.rank, x.id), '{}') into v_lists
  from public.nodes x
  where x.kind = 'list' and x.deleted_at is null and x.archived_at is null
    and (x.id = n.id or n.id = any (x.ancestor_ids))
    and private.user_node_perm(l.created_by, x.id) >= 1;

  return jsonb_build_object(
    'status', 'ok',
    'workspace', jsonb_build_object('name', w.name, 'color', w.color),
    'node', jsonb_build_object('name', n.name, 'kind', n.kind),
    'expires_at', l.expires_at,
    'show_comments', l.show_comments,
    'lists', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by u.pos)
      from unnest(v_lists) with ordinality u(id, pos) join public.nodes x on x.id = u.id
    ), '[]'),
    'statuses', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'color', s.color, 'category', s.category) order by s.category, s.rank, s.id)
      from public.statuses s
      where s.scope_id in (select private.status_scope(x) from unnest(v_lists) x)
    ), '[]'),
    'tasks', coalesce((
      select jsonb_agg(r.row order by r.pos, r.rank)
      from (
        select u.pos, t.rank, jsonb_build_object(
          'id', t.id,
          'list_id', t.list_id,
          'parent_id', t.parent_id,
          'title', t.title,
          'description', left(t.description_text, 5000),
          'status_id', t.status_id,
          'status_category', t.status_category,
          'priority', t.priority,
          'start_at', t.start_at,
          'start_all_day', t.start_all_day,
          'due_at', t.due_at,
          'due_all_day', t.due_all_day,
          'completed_at', t.completed_at,
          'assignees', coalesce((
            select jsonb_agg(coalesce(nullif(p.display_name, ''), 'Team member') order by a.pos)
            from unnest(t.assignee_ids) with ordinality a(uid, pos) join public.profiles p on p.id = a.uid
          ), '[]'),
          'comments', case when l.show_comments then coalesce((
            select jsonb_agg(jsonb_build_object('author', coalesce(nullif(p.display_name, ''), 'Team member'), 'body', c.body_text, 'created_at', c.created_at) order by c.created_at)
            from (
              select * from public.comments c0
              where c0.task_id = t.id and c0.deleted_at is null and c0.body_text <> ''
              order by c0.created_at desc limit 50
            ) c
            left join public.profiles p on p.id = c.created_by
          ), '[]') end
        ) as row
        from unnest(v_lists) with ordinality u(id, pos)
        join public.tasks t on t.list_id = u.id
        where t.deleted_at is null and t.archived_at is null
        order by u.pos, t.rank
        limit 2000
      ) r
    ), '[]')
  );
end $$;

-- ---------------------------------------------------------------------------------------------
-- Approvals
-- ---------------------------------------------------------------------------------------------

create type public.approval_state as enum ('pending', 'approved', 'changes_requested');

create table public.task_approvals (
  task_id uuid not null references public.tasks (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  state public.approval_state not null default 'pending',
  note text not null default '' check (char_length(note) <= 2000),
  requested_by uuid references auth.users (id) on delete set null,
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  primary key (task_id, user_id)
);

create index task_approvals_user_idx on public.task_approvals (user_id, state);

alter table public.task_approvals enable row level security;

-- Readable with the task: the tasks policy decides (deleted tasks included, as for other parts).
create policy "approvals: read with the task" on public.task_approvals for select to authenticated
  using (task_id in (select id from public.tasks));

revoke all on public.task_approvals from anon;
revoke insert, update, delete on public.task_approvals from authenticated;

create trigger task_approvals_broadcast_insert after insert on public.task_approvals
  referencing new table as new_rows for each statement execute function private.broadcast_task_part();
create trigger task_approvals_broadcast_update after update on public.task_approvals
  referencing old table as old_rows new table as new_rows for each statement execute function private.broadcast_task_part();
create trigger task_approvals_broadcast_delete after delete on public.task_approvals
  referencing old table as old_rows for each statement execute function private.broadcast_task_part();

/** One activity event about a task's approvals, plus notifications to p_notify (never the actor). */
create function private.approval_event(t public.tasks, p_verb text, p_changes jsonb, p_notify uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_event bigint;
begin
  insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
  values (t.workspace_id, auth.uid(), p_verb, 'approval', t.id, t.id, t.list_id, p_changes, private.batch_id())
  returning id into v_event;
  insert into public.notifications (workspace_id, user_id, kind, actor_id, task_id, event_id, data)
  select t.workspace_id, u, p_verb, auth.uid(), t.id, v_event,
    jsonb_build_object('title', t.title, 'ref', w.task_prefix || '-' || t.number, 'list_id', t.list_id, 'changes', p_changes)
  from (select distinct u from unnest(p_notify) u) x
  join public.workspaces w on w.id = t.workspace_id
  where u is not null and u is distinct from auth.uid() and private.user_node_perm(u, t.list_id) >= 1;
end $$;

/** Ask people to approve a task. Asking someone again resets their answer to pending. */
create function public.request_approval(p_task uuid, p_users uuid[])
returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tasks;
  v_users uuid[] := private.uniq(p_users);
  v_bad text;
begin
  select * into t from public.tasks where id = p_task and deleted_at is null;
  if not found or private.node_perm(t.list_id) < 3 then
    raise exception 'You need edit access to this task to ask for approval.' using errcode = '42501';
  end if;
  if cardinality(v_users) = 0 then
    raise exception 'Choose at least one person to approve this task.' using errcode = '22023';
  end if;
  if cardinality(v_users) > 20 then
    raise exception 'Ask at most 20 people to approve a task.' using errcode = '22023';
  end if;
  select coalesce(nullif(p.display_name, ''), 'Someone') into v_bad
  from unnest(v_users) u left join public.profiles p on p.id = u
  where private.user_node_perm(u, t.list_id) < 2
  limit 1;
  if v_bad is not null then
    raise exception '% can’t comment on this list, so they can’t approve tasks in it. Share the list with them first.', v_bad using errcode = '22023';
  end if;

  insert into public.task_approvals (task_id, user_id, workspace_id, requested_by)
  select t.id, u, t.workspace_id, auth.uid() from unnest(v_users) u
  on conflict (task_id, user_id) do update
    set state = 'pending', note = '', decided_at = null, requested_by = excluded.requested_by, requested_at = now();

  perform private.approval_event(t, 'approval_requested', jsonb_build_object('user_ids', to_jsonb(v_users)), v_users);
end $$;

/** Take someone off a task's approvers. */
create function public.remove_approval(p_task uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_list uuid;
begin
  select list_id into v_list from public.tasks where id = p_task;
  if v_list is null or private.node_perm(v_list) < 3 then
    raise exception 'You need edit access to this task to change its approvers.' using errcode = '42501';
  end if;
  delete from public.task_approvals where task_id = p_task and user_id = p_user;
end $$;

/** The caller's answer to an approval request: approved, or changes requested (with a note). */
create function public.decide_approval(p_task uuid, p_state public.approval_state, p_note text default '')
returns void
language plpgsql security definer set search_path = '' as $$
declare
  t public.tasks;
  a public.task_approvals;
  v_note text := left(btrim(coalesce(p_note, '')), 2000);
begin
  if p_state = 'pending' then
    raise exception 'Choose Approve or Request changes.' using errcode = '22023';
  end if;
  select * into t from public.tasks where id = p_task and deleted_at is null;
  if not found or private.node_perm(t.list_id) < 2 then
    raise exception 'You do not have permission to do that.' using errcode = '42501';
  end if;
  select * into a from public.task_approvals where task_id = p_task and user_id = auth.uid() for update;
  if not found then
    raise exception 'You were not asked to approve this task.' using errcode = '42501';
  end if;
  update public.task_approvals set state = p_state, note = v_note, decided_at = now()
  where task_id = p_task and user_id = auth.uid();
  perform private.approval_event(t, p_state::text, jsonb_build_object('excerpt', v_note), array[a.requested_by]);
end $$;

-- Functions in public get EXECUTE for everyone by default; only the share page is for signed-out visitors.
revoke execute on function
  public.create_share_link(uuid, timestamptz, boolean),
  public.request_approval(uuid, uuid[]),
  public.remove_approval(uuid, uuid),
  public.decide_approval(uuid, public.approval_state, text)
from public, anon;
grant execute on function
  public.create_share_link(uuid, timestamptz, boolean),
  public.request_approval(uuid, uuid[]),
  public.remove_approval(uuid, uuid),
  public.decide_approval(uuid, public.approval_state, text)
to authenticated;
revoke execute on function public.public_share(text) from public;
grant execute on function public.public_share(text) to anon, authenticated;
revoke execute on function private.approval_event(public.tasks, text, jsonb, uuid[]) from public, anon, authenticated;
