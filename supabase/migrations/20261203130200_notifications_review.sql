-- Notifications review (December).
-- 1. The digest key and unsubscribe tokens are compared as SHA-256 digests, so how long a wrong
--    guess takes says nothing about how much of it was right.
-- 2. The digest's mentions and newly assigned sections leave out tasks that have since been deleted
--    or that the person can no longer see (the due sections already checked this).

/** Whether p_key is the digest key; compares digests so the time taken leaks nothing useful. */
create function private.digest_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_key is not null and exists (
    select 1 from private.digest_key k
    where extensions.digest(k.key, 'sha256') = extensions.digest(p_key, 'sha256')
  )
$$;
revoke all on function private.digest_key_ok(text) from public;

create or replace function public.digest_batch(p_key text, p_limit integer default 100) returns jsonb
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
  if not private.digest_key_ok(p_key) then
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
          and exists (select 1 from public.tasks t where t.id = n.task_id and t.deleted_at is null and t.archived_at is null
                      and private.user_node_perm(r.user_id, t.list_id) >= 1)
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
        and exists (select 1 from public.tasks t where t.id = n.task_id and t.deleted_at is null and t.archived_at is null
                    and private.user_node_perm(r.user_id, t.list_id) >= 1)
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

create or replace function public.digest_unsubscribe(p_token text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_user uuid := private.try_uuid(split_part(coalesce(p_token, ''), '.', 1));
  v_ws uuid := private.try_uuid(split_part(coalesce(p_token, ''), '.', 2));
begin
  if v_user is null or v_ws is null
    or extensions.digest(p_token, 'sha256') is distinct from extensions.digest(private.digest_token(v_user, v_ws), 'sha256') then
    return false;
  end if;
  if exists (select 1 from public.workspace_members where user_id = v_user and workspace_id = v_ws) then
    insert into public.notification_prefs (user_id, workspace_id, digest) values (v_user, v_ws, false)
    on conflict (user_id, workspace_id) do update set digest = false;
  end if;
  return true;
end $$;
