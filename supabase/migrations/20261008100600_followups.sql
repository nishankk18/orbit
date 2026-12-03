-- Follow-ups from the Phase 1 build review.

-- ---------------------------------------------------------------------------------------------
-- Following a task needs only view access (update_tasks needs edit access).
-- ---------------------------------------------------------------------------------------------

create function public.set_watching(p_task uuid, p_on boolean)
returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  result uuid[];
begin
  if uid is null then
    raise exception 'Sign in to follow tasks.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.tasks where id = p_task and list_id = any (private.my_node_ids(1))) then
    raise exception 'That task no longer exists, or you do not have access to it.' using errcode = '42501';
  end if;
  update public.tasks
  set watcher_ids = case when p_on then private.uniq(watcher_ids || uid) else array_remove(watcher_ids, uid) end
  where id = p_task
  returning watcher_ids into result;
  return result;
end $$;

grant execute on function public.set_watching(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------------------------
-- A dependency shows in the activity of both tasks, and can be added from either end:
-- "Waiting on X" is recorded from the waiting task, which may sit in a list where X is read-only.
-- ---------------------------------------------------------------------------------------------

create or replace function private.relations_events() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
    select n.workspace_id, private.actor_id(), 'linked', 'relation', n.id, n.from_task_id, n.from_list_id,
      jsonb_build_object('kind', n.kind, 'to_task_id', n.to_task_id), private.batch_id()
    from new_rows n
    union all
    select n.workspace_id, private.actor_id(), 'linked', 'relation', n.id, n.to_task_id, n.to_list_id,
      jsonb_build_object('kind', n.kind, 'from_task_id', n.from_task_id), private.batch_id()
    from new_rows n;
  else
    insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
    select o.workspace_id, private.actor_id(), 'unlinked', 'relation', o.id, o.from_task_id, o.from_list_id,
      jsonb_build_object('kind', o.kind, 'to_task_id', o.to_task_id), private.batch_id()
    from old_rows o
    where exists (select 1 from public.tasks t where t.id = o.from_task_id)
    union all
    select o.workspace_id, private.actor_id(), 'unlinked', 'relation', o.id, o.to_task_id, o.to_list_id,
      jsonb_build_object('kind', o.kind, 'from_task_id', o.from_task_id), private.batch_id()
    from old_rows o
    where exists (select 1 from public.tasks t where t.id = o.to_task_id);
  end if;
  return null;
end $$;

drop policy "relations: add" on public.task_relations;
create policy "relations: add from either end" on public.task_relations for insert to authenticated
  with check (
    (from_list_id = any ((select private.my_node_ids(3))::uuid[]) and to_list_id = any ((select private.my_node_ids(1))::uuid[]))
    or (to_list_id = any ((select private.my_node_ids(3))::uuid[]) and from_list_id = any ((select private.my_node_ids(1))::uuid[]))
  );

-- ---------------------------------------------------------------------------------------------
-- The invite preview names its workspace by id, so the Worker can tie a token to an invite
-- without comparing workspace names (which two workspaces may share).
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
  where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
$$;
