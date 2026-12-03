-- Notification controls: per-person, per-workspace preferences that the fan-out respects (types on
-- or off, muted spaces/folders/lists and tasks), "reply" notifications for answers to my comments,
-- due-soon reminders from pg_cron, and the data side of the daily email digest (the Worker's
-- scheduled run reads it through a key-protected RPC; unsubscribe links are HMAC-signed here).

-- ---------------------------------------------------------------------------------------------
-- Preferences
-- ---------------------------------------------------------------------------------------------

create table public.notification_prefs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  muted_node_ids uuid[] not null default '{}' check (cardinality(muted_node_ids) <= 1000),
  muted_task_ids uuid[] not null default '{}' check (cardinality(muted_task_ids) <= 1000),
  -- { kind: boolean } overrides of private.notify_default(kind); missing kinds use the default.
  types jsonb not null default '{}' check (jsonb_typeof(types) = 'object'),
  digest boolean not null default true,
  -- Whether the digest lists unread @mentions and comments assigned to me.
  email_mentions boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (user_id, workspace_id)
);

create trigger notification_prefs_touch before update on public.notification_prefs
  for each row execute function private.touch_updated_at();

alter table public.notification_prefs enable row level security;

create policy "notification_prefs: mine" on public.notification_prefs for select to authenticated
  using (user_id = (select auth.uid()));
create policy "notification_prefs: create mine" on public.notification_prefs for insert to authenticated
  with check (user_id = (select auth.uid()) and workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy "notification_prefs: edit mine" on public.notification_prefs for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and workspace_id = any ((select private.my_workspace_ids())::uuid[]));
create policy "notification_prefs: delete mine" on public.notification_prefs for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.notification_prefs from anon, authenticated;
grant select, delete on public.notification_prefs to authenticated;
-- An upsert sets every column it sends, workspace_id included; the policies keep it to my own rows.
grant insert (workspace_id, muted_node_ids, muted_task_ids, types, digest, email_mentions),
  update (workspace_id, muted_node_ids, muted_task_ids, types, digest, email_mentions)
  on public.notification_prefs to authenticated;

/** Field changes on followed tasks are opt-in; everything else (src/features/notifications/prefs.ts) is on. */
create function private.notify_default(p_kind text) returns boolean
language sql immutable set search_path = '' as $$
  select p_kind not in ('status', 'due_date', 'priority')
$$;

/**
 * Whether p_user wants a p_kind notification about p_task (in p_list). Muting a task or a place
 * silences what followers hear; things addressed to me (assignments, mentions, assigned comments,
 * replies, due-soon reminders) still come through, unless that type is off.
 */
create function private.wants_notification(p_user uuid, p_ws uuid, p_kind text, p_task uuid, p_list uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select
      -- Only real booleans count: a stray value must not break every task write.
      case p.types -> p_kind when 'true'::jsonb then true when 'false'::jsonb then false else private.notify_default(p_kind) end
      and (
        p_kind in ('assigned', 'mention', 'comment_assigned', 'reply', 'due_soon')
        or not (
          coalesce(p_task = any (p.muted_task_ids), false)
          or coalesce((select (n.ancestor_ids || n.id) && p.muted_node_ids from public.nodes n where n.id = p_list), false)
        )
      )
    from public.notification_prefs p
    where p.user_id = p_user and p.workspace_id = p_ws
  ), private.notify_default(p_kind))
$$;

-- ---------------------------------------------------------------------------------------------
-- Fan-out: as in 20261008100700_security_review.sql, plus "reply" (someone answered my comment),
-- and filtered by preferences.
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
    -- Replies: whoever wrote the comment this one answers, following the task or not
    select c.created_by, 'reply', 3
    from public.comments c
    where e.entity_type = 'comment' and c.id = private.try_uuid(e.changes ->> 'parent_id')
    union all
    -- Watchers
    select w, case
        when e.entity_type = 'comment' then 'comment'
        when e.changes ? 'status_id' then 'status'
        when e.changes ? 'due_at' then 'due_date'
        when e.changes ? 'priority' then 'priority'
      end, 4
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

create or replace function private.events_notify() returns trigger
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
  where e.task_id is not null and e.entity_type in ('task', 'comment')
    and private.wants_notification(r.user_id, e.workspace_id, r.kind, e.task_id, t.list_id);
  return null;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Due-soon reminders: assignees hear once, about 24 hours ahead, per task and due date (moving the
-- date re-arms it). An all-day task is due by the end of its day in the assignee's time zone.
-- ---------------------------------------------------------------------------------------------

create function private.notify_due_soon() returns integer
language sql volatile security definer set search_path = '' as $$
  with zones as materialized (
    select array_agg(name) as names from pg_catalog.pg_timezone_names
  ),
  candidates as (
    select t.id, t.workspace_id, t.list_id, t.title, t.number, t.due_at, t.due_all_day, u.user_id
    from public.tasks t
    cross join lateral unnest(t.assignee_ids) as u(user_id)
    where t.due_at is not null and t.deleted_at is null and t.archived_at is null
      and t.status_category not in ('done', 'closed')
      and t.due_at > now() - interval '2 days' and t.due_at <= now() + interval '24 hours'
  ),
  due as (
    select c.*,
      case when c.due_all_day
        then ((c.due_at at time zone 'UTC')::date + 1)::timestamp at time zone (case when p.timezone = any (z.names) then p.timezone else 'UTC' end)
        else c.due_at
      end as deadline
    from candidates c
    join public.profiles p on p.id = c.user_id
    cross join zones z
  ),
  inserted as (
    insert into public.notifications (workspace_id, user_id, kind, actor_id, task_id, data)
    select d.workspace_id, d.user_id, 'due_soon', null, d.id,
      jsonb_build_object('title', d.title, 'ref', w.task_prefix || '-' || d.number, 'list_id', d.list_id, 'due_at', d.due_at, 'due_all_day', d.due_all_day)
    from due d
    join public.workspaces w on w.id = d.workspace_id
    join public.workspace_members m on m.workspace_id = d.workspace_id and m.user_id = d.user_id
    where d.deadline > now() and d.deadline <= now() + interval '24 hours'
      and private.user_node_perm(d.user_id, d.list_id) >= 1
      and private.wants_notification(d.user_id, d.workspace_id, 'due_soon', d.id, d.list_id)
      and not exists (
        select 1 from public.notifications x
        where x.task_id = d.id and x.user_id = d.user_id and x.kind = 'due_soon' and (x.data ->> 'due_at')::timestamptz = d.due_at
      )
    returning 1
  )
  select count(*)::int from inserted
$$;

select cron.schedule('orbit-due-soon', '*/15 * * * *', 'select private.notify_due_soon()');

-- ---------------------------------------------------------------------------------------------
-- Digest. The Worker has no service-role key; its hourly run proves itself with DIGEST_KEY, the
-- value stored here (`select key from private.digest_key`, then `wrangler secret put DIGEST_KEY`).
-- The same key signs unsubscribe links, so they work without signing in.
-- ---------------------------------------------------------------------------------------------

create table private.digest_key (
  id boolean primary key default true check (id),
  key text not null
);
insert into private.digest_key (key) values (encode(extensions.gen_random_bytes(32), 'hex'));

/** The local day each person last had their digest considered, so one run a day at most. */
create table private.digest_sends (
  user_id uuid not null references auth.users (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  sent_on date not null,
  primary key (user_id, workspace_id)
);

create function private.digest_token(p_user uuid, p_ws uuid) returns text
language sql stable security definer set search_path = '' as $$
  select p_user || '.' || p_ws || '.' || encode(extensions.hmac(p_user || ':' || p_ws, k.key, 'sha256'), 'hex')
  from private.digest_key k
$$;

/**
 * Who gets a digest now (local time 8:00-8:59, digest on, not already done today), with what to
 * put in it: unread mentions, due today, overdue and newly assigned, each capped at 10 with a total.
 * Everyone considered is marked done for their day, including people with nothing to report (they
 * are left out of `items`). `more` says a further call has people left.
 */
create function public.digest_batch(p_key text, p_limit integer default 100) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_zones text[] := array(select name from pg_catalog.pg_timezone_names);
  v_items jsonb := '[]';
  v_seen integer := 0;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  r record;
  v_mentions jsonb;
  v_today jsonb;
  v_overdue jsonb;
  v_assigned jsonb;
begin
  if p_key is null or not exists (select 1 from private.digest_key where key = p_key) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  for r in
    select m.user_id, m.workspace_id, u.email::text as email,
      coalesce(nullif(pr.display_name, ''), split_part(u.email::text, '@', 1)) as name,
      x.tz, (now() at time zone x.tz)::date as today,
      coalesce(np.email_mentions, true) as with_mentions,
      w.name as ws_name, w.slug::text as slug, w.color as ws_color
    from public.workspace_members m
    join public.profiles pr on pr.id = m.user_id
    join auth.users u on u.id = m.user_id
    join public.workspaces w on w.id = m.workspace_id
    cross join lateral (select case when pr.timezone = any (v_zones) then pr.timezone else 'UTC' end as tz) x
    left join public.notification_prefs np on np.user_id = m.user_id and np.workspace_id = m.workspace_id
    where coalesce(np.digest, true) and u.email is not null
      and extract(hour from now() at time zone x.tz) = 8
      and not exists (
        select 1 from private.digest_sends s
        where s.user_id = m.user_id and s.workspace_id = m.workspace_id and s.sent_on >= (now() at time zone x.tz)::date
      )
    order by m.user_id, m.workspace_id
    limit v_limit + 1
  loop
    v_seen := v_seen + 1;
    exit when v_seen > v_limit;

    insert into private.digest_sends (user_id, workspace_id, sent_on) values (r.user_id, r.workspace_id, r.today)
    on conflict (user_id, workspace_id) do update set sent_on = excluded.sent_on;

    v_mentions := '{"items": [], "total": 0}';
    if r.with_mentions then
      select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('ref', q.ref, 'title', q.title, 'kind', q.kind, 'actor', q.actor, 'excerpt', q.excerpt) order by q.rn) filter (where q.rn <= 10), '[]'),
          'total', coalesce(max(q.total), 0))
      into v_mentions
      from (
        select n.data ->> 'ref' as ref, coalesce(n.data ->> 'title', '') as title, n.kind,
          coalesce(nullif(ap.display_name, ''), 'Someone') as actor,
          left(coalesce(n.data -> 'changes' ->> 'excerpt', ''), 160) as excerpt,
          row_number() over (order by n.id desc) as rn, count(*) over () as total
        from public.notifications n
        left join public.profiles ap on ap.id = n.actor_id
        where n.user_id = r.user_id and n.workspace_id = r.workspace_id
          and n.kind in ('mention', 'comment_assigned') and n.read_at is null and n.cleared_at is null
          and (n.snoozed_until is null or n.snoozed_until <= now())
      ) q;
    end if;

    select jsonb_build_object('items', coalesce(jsonb_agg(q.item order by q.rn) filter (where q.rn <= 10 and q.day = r.today), '[]'),
        'total', count(*) filter (where q.day = r.today)),
      jsonb_build_object('items', coalesce(jsonb_agg(q.item order by q.rn) filter (where q.rn <= 10 and q.day < r.today), '[]'),
        'total', count(*) filter (where q.day < r.today))
    into v_today, v_overdue
    from (
      select d.day, jsonb_build_object('ref', d.ref, 'title', d.title, 'due_at', d.due_at, 'due_all_day', d.due_all_day) as item,
        row_number() over (partition by d.day = r.today order by d.due_at, d.ref) as rn
      from (
        select w.task_prefix || '-' || t.number as ref, t.title, t.due_at, t.due_all_day,
          case when t.due_all_day then (t.due_at at time zone 'UTC')::date else (t.due_at at time zone r.tz)::date end as day
        from public.tasks t
        join public.workspaces w on w.id = t.workspace_id
        where t.workspace_id = r.workspace_id and r.user_id = any (t.assignee_ids)
          and t.due_at is not null and t.due_at < now() + interval '2 days'
          and t.deleted_at is null and t.archived_at is null and t.status_category not in ('done', 'closed')
          and private.user_node_perm(r.user_id, t.list_id) >= 1
      ) d
      where d.day <= r.today
    ) q;

    select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('ref', q.ref, 'title', q.title, 'actor', q.actor) order by q.rn) filter (where q.rn <= 10), '[]'),
        'total', coalesce(max(q.total), 0))
    into v_assigned
    from (
      select n.data ->> 'ref' as ref, coalesce(n.data ->> 'title', '') as title,
        coalesce(nullif(ap.display_name, ''), 'Someone') as actor,
        row_number() over (order by n.id desc) as rn, count(*) over () as total
      from public.notifications n
      left join public.profiles ap on ap.id = n.actor_id
      where n.user_id = r.user_id and n.workspace_id = r.workspace_id and n.kind = 'assigned'
        and n.cleared_at is null and n.created_at > now() - interval '24 hours'
    ) q;

    if (v_mentions ->> 'total')::int + (v_today ->> 'total')::int + (v_overdue ->> 'total')::int + (v_assigned ->> 'total')::int > 0 then
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'email', r.email, 'name', r.name, 'timezone', r.tz, 'today', r.today,
        'workspace', jsonb_build_object('name', r.ws_name, 'slug', r.slug, 'color', r.ws_color),
        'unsubscribe', private.digest_token(r.user_id, r.workspace_id),
        'mentions', v_mentions, 'due_today', v_today, 'overdue', v_overdue, 'assigned', v_assigned
      ));
    end if;
  end loop;

  return jsonb_build_object('items', v_items, 'more', v_seen > v_limit);
end $$;

/** One-click unsubscribe from an email link: true when the token is genuine (and the digest is now off). */
create function public.digest_unsubscribe(p_token text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid := private.try_uuid(split_part(coalesce(p_token, ''), '.', 1));
  v_ws uuid := private.try_uuid(split_part(coalesce(p_token, ''), '.', 2));
begin
  if v_user is null or v_ws is null or p_token is distinct from private.digest_token(v_user, v_ws) then
    return false;
  end if;
  if exists (select 1 from public.workspace_members where user_id = v_user and workspace_id = v_ws) then
    insert into public.notification_prefs (user_id, workspace_id, digest) values (v_user, v_ws, false)
    on conflict (user_id, workspace_id) do update set digest = false;
  end if;
  return true;
end $$;

revoke all on function public.digest_batch(text, integer), public.digest_unsubscribe(text) from public;
grant execute on function public.digest_batch(text, integer), public.digest_unsubscribe(text) to anon, authenticated;
revoke all on function private.notify_due_soon(), private.digest_token(uuid, uuid) from public;
