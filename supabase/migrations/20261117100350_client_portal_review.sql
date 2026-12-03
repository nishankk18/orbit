-- Review fixes for 20261117100300_client_portal.sql.
--
-- 1. A turned-off or replaced link stays off: the update policy now covers live links only, so
--    nobody can set revoked_at back to null through the API and revive a leaked token.
-- 2. public_share caps each comment at 5,000 characters, as it already did descriptions, so one
--    anonymous call cannot build a response of hundreds of megabytes.
-- 3. decide_approval does nothing when the answer and note are unchanged: a double click no longer
--    writes two activity events and sends two notifications.
-- 4. request_approval names the person it refuses only when they belong to the workspace, so an
--    editor cannot read the display name of any account by its id.

drop policy "share links: full access changes" on public.share_links;
create policy "share links: full access changes" on public.share_links for update to authenticated
  using (revoked_at is null and node_id = any ((select private.my_node_ids(4))::uuid[]))
  with check (node_id = any ((select private.my_node_ids(4))::uuid[]));

create or replace function public.public_share(p_token text)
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
            select jsonb_agg(jsonb_build_object('author', coalesce(nullif(p.display_name, ''), 'Team member'), 'body', left(c.body_text, 5000), 'created_at', c.created_at) order by c.created_at)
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

create or replace function public.request_approval(p_task uuid, p_users uuid[])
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
  from unnest(v_users) u
  left join public.workspace_members m on m.workspace_id = t.workspace_id and m.user_id = u
  left join public.profiles p on p.id = m.user_id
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

create or replace function public.decide_approval(p_task uuid, p_state public.approval_state, p_note text default '')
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
  -- The same answer again (a double click, a second tab): nothing new to record or tell anyone.
  if a.state = p_state and a.note = v_note then
    return;
  end if;
  update public.task_approvals set state = p_state, note = v_note, decided_at = now()
  where task_id = p_task and user_id = auth.uid();
  perform private.approval_event(t, p_state::text, jsonb_build_object('excerpt', v_note), array[a.requested_by]);
end $$;
