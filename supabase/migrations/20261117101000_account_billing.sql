-- Account lifecycle and billing scaffolding.
--
--   * plans: Free (up to 5 members), Pro ($8/seat/mo), Business ($14/seat/mo). AI and automations
--     are in every plan and guests are always free, so a "seat" is any member who is not a guest.
--   * subscriptions: one row per paying workspace, written only by the Worker's Polar webhook
--     (service role, through billing_apply_subscription). Admins can read theirs.
--   * workspace_entitlements: what the app reads (plan, seats used, limits) for every member.
--   * The Free member limit is enforced by triggers on invites and member role changes, so it holds
--     whichever RPC creates the invite or changes the role.
--   * Ownership transfer, workspace deletion (soft: members are detached at once, the data is
--     purged by a daily job 30 days later, so a mistake can still be undone by support), a full
--     JSON export for owners and admins, and the database half of deleting one's account (the
--     Worker deletes the auth user afterwards with the service role).

-- ---------------------------------------------------------------------------------------------
-- Plans and subscriptions
-- ---------------------------------------------------------------------------------------------

create table public.plans (
  id text primary key,
  name text not null,
  -- Per seat per month, in US cents.
  seat_price_cents integer not null check (seat_price_cents >= 0),
  -- Members (not guests) a workspace may have; null is unlimited.
  member_limit integer check (member_limit > 0),
  rank smallint not null
);

insert into public.plans (id, name, seat_price_cents, member_limit, rank) values
  ('free', 'Free', 0, 5, 0),
  ('pro', 'Pro', 800, null, 1),
  ('business', 'Business', 1400, null, 2);

alter table public.plans enable row level security;
create policy "plans: everyone reads" on public.plans for select to authenticated using (true);
revoke all on public.plans from anon;
revoke insert, update, delete on public.plans from authenticated;

create table public.subscriptions (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  plan text not null references public.plans (id),
  -- Polar's status: incomplete, incomplete_expired, trialing, active, past_due, canceled, unpaid.
  status text not null,
  seats integer check (seats >= 0),
  polar_subscription_id text not null unique,
  polar_customer_id text,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  -- Polar's modified_at for the state stored here: webhooks can arrive out of order.
  source_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger subscriptions_touch before update on public.subscriptions
  for each row execute function private.touch_updated_at();

alter table public.subscriptions enable row level security;
create policy "subscriptions: admins read" on public.subscriptions for select to authenticated
  using (workspace_id = any ((select private.my_admin_workspace_ids())::uuid[]));
revoke all on public.subscriptions from anon;
revoke insert, update, delete on public.subscriptions from authenticated;

/** The plan a workspace is on now: its subscription's while that is paid up (or in dunning). */
create function private.workspace_plan(p_workspace uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select s.plan from public.subscriptions s
     where s.workspace_id = p_workspace and s.status in ('active', 'trialing', 'past_due')),
    'free')
$$;

/** Members who take a seat: everyone but guests. */
create function private.seats_used(p_workspace uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.workspace_members where workspace_id = p_workspace and role <> 'guest'
$$;

/**
 * One row per workspace the caller belongs to. Not security invoker on purpose: members may not
 * read subscriptions (customer ids), so the view filters by membership itself.
 */
create view public.workspace_entitlements with (security_barrier = true) as
select
  w.id as workspace_id,
  p.id as plan,
  p.name as plan_name,
  p.seat_price_cents,
  p.member_limit,
  private.seats_used(w.id) as seats_used,
  (select count(*)::integer from public.workspace_members m where m.workspace_id = w.id and m.role = 'guest') as guests,
  (select count(*)::integer from public.invites i
   where i.workspace_id = w.id and i.role <> 'guest' and i.accepted_at is null and i.expires_at > now()) as pending_seat_invites,
  s.status as subscription_status,
  s.current_period_end,
  coalesce(s.cancel_at_period_end, false) as cancel_at_period_end,
  true as ai_included,
  true as automations_included
from public.workspaces w
join public.plans p on p.id = private.workspace_plan(w.id)
left join public.subscriptions s on s.workspace_id = w.id
where w.id = any (private.my_workspace_ids());

revoke all on public.workspace_entitlements from anon, public;
grant select on public.workspace_entitlements to authenticated;

/**
 * The Worker's Polar webhook, as the service role. Out-of-order deliveries are dropped by
 * source_updated_at, and a late event about an older subscription cannot replace a newer paid one.
 * Returns whether anything was stored.
 */
create function public.billing_apply_subscription(
  p_workspace uuid, p_plan text, p_status text, p_subscription_id text, p_customer_id text,
  p_seats integer, p_period_end timestamptz, p_cancel_at_period_end boolean, p_modified_at timestamptz
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  cur public.subscriptions;
begin
  if not exists (select 1 from public.workspaces where id = p_workspace) then
    return false;
  end if;
  if not exists (select 1 from public.plans where id = p_plan and id <> 'free') then
    raise exception 'Unknown paid plan %', p_plan using errcode = '22023';
  end if;
  select * into cur from public.subscriptions where workspace_id = p_workspace for update;
  if found then
    if cur.polar_subscription_id = p_subscription_id
       and cur.source_updated_at is not null and p_modified_at is not null and p_modified_at < cur.source_updated_at then
      return false;
    end if;
    if cur.polar_subscription_id <> p_subscription_id
       and cur.status in ('active', 'trialing', 'past_due') and p_status not in ('active', 'trialing', 'past_due') then
      return false;
    end if;
  end if;

  insert into public.subscriptions as s (workspace_id, plan, status, seats, polar_subscription_id, polar_customer_id, current_period_end, cancel_at_period_end, source_updated_at)
  values (p_workspace, p_plan, p_status, p_seats, p_subscription_id, p_customer_id, p_period_end, coalesce(p_cancel_at_period_end, false), p_modified_at)
  on conflict (workspace_id) do update set
    plan = excluded.plan, status = excluded.status, seats = excluded.seats,
    polar_subscription_id = excluded.polar_subscription_id,
    polar_customer_id = coalesce(excluded.polar_customer_id, s.polar_customer_id),
    current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
    source_updated_at = excluded.source_updated_at;
  -- The legacy column follows, for anything that still reads it.
  update public.workspaces set plan = private.workspace_plan(p_workspace) where id = p_workspace;
  return true;
end $$;

revoke execute on function public.billing_apply_subscription(uuid, text, text, text, text, integer, timestamptz, boolean, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_apply_subscription(uuid, text, text, text, text, integer, timestamptz, boolean, timestamptz) to service_role;

-- ---------------------------------------------------------------------------------------------
-- The Free plan's member limit
-- ---------------------------------------------------------------------------------------------

create function private.member_limit(p_workspace uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select member_limit from public.plans where id = private.workspace_plan(p_workspace)
$$;

/** New invites for a seat: members plus pending seat invites must stay under the limit. */
create function private.invites_check_seats() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  lim integer := private.member_limit(new.workspace_id);
  used integer;
begin
  if new.role = 'guest' or lim is null then
    return new;
  end if;
  used := private.seats_used(new.workspace_id) + (
    select count(*) from public.invites i
    where i.workspace_id = new.workspace_id and i.role <> 'guest' and i.accepted_at is null
      and i.expires_at > now() and i.email <> new.email
  );
  if used >= lim then
    raise exception 'The Free plan includes up to % members, and this workspace has used them all (pending invites count too). Upgrade in Settings > Billing, or invite them as a guest: guests are free.', lim
      using errcode = 'P0001', hint = 'seat_limit';
  end if;
  return new;
end $$;

create trigger invites_check_seats before insert on public.invites
  for each row execute function private.invites_check_seats();

/** Accepting runs after the member row is written, so the count already includes them. */
create function private.invites_check_seats_on_accept() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  lim integer := private.member_limit(new.workspace_id);
begin
  if new.role <> 'guest' and lim is not null and private.seats_used(new.workspace_id) > lim then
    raise exception 'This workspace has reached the Free plan''s limit of % members. Ask an admin to upgrade, then open the link again.', lim
      using errcode = 'P0001', hint = 'seat_limit';
  end if;
  return new;
end $$;

create trigger invites_check_seats_on_accept before update of accepted_at on public.invites
  for each row when (old.accepted_at is null and new.accepted_at is not null)
  execute function private.invites_check_seats_on_accept();

/** Promoting a guest takes a seat too. */
create function private.members_check_seats() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  lim integer := private.member_limit(new.workspace_id);
begin
  if lim is not null and private.seats_used(new.workspace_id) >= lim then
    raise exception 'The Free plan includes up to % members. Upgrade in Settings > Billing to make this guest a member.', lim
      using errcode = 'P0001', hint = 'seat_limit';
  end if;
  return new;
end $$;

create trigger members_check_seats before update of role on public.workspace_members
  for each row when (old.role = 'guest' and new.role <> 'guest')
  execute function private.members_check_seats();

-- ---------------------------------------------------------------------------------------------
-- Ownership and deleting workspaces
-- ---------------------------------------------------------------------------------------------

/** Make another member the owner; the caller stays on as an admin. */
create function public.transfer_ownership(p_workspace uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  their_role public.workspace_role;
begin
  if private.workspace_role(p_workspace) is distinct from 'owner' then
    raise exception 'Only an owner can transfer ownership.' using errcode = '42501';
  end if;
  if p_user = auth.uid() then
    raise exception 'You already own this workspace.' using errcode = '22023';
  end if;
  select role into their_role from public.workspace_members where workspace_id = p_workspace and user_id = p_user;
  if their_role is null then
    raise exception 'That person is not in this workspace.' using errcode = 'P0002';
  end if;
  if their_role = 'guest' then
    raise exception 'Guests cannot own a workspace. Make them a member first.' using errcode = '22023';
  end if;
  update public.workspace_members set role = 'owner' where workspace_id = p_workspace and user_id = p_user;
  update public.workspace_members set role = 'admin' where workspace_id = p_workspace and user_id = auth.uid();
end $$;

/** Deleted workspaces wait here, detached from every member, until the daily purge. */
create table public.workspace_deletions (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  name text not null,
  -- No foreign key: the person may delete their account before the purge.
  deleted_by uuid,
  deleted_at timestamptz not null default now(),
  purge_after timestamptz not null default now() + interval '30 days',
  -- The member rows as they were, so support can restore the workspace before the purge.
  members jsonb not null default '[]'
);

-- Support only (service role); clients have no business here.
alter table public.workspace_deletions enable row level security;
revoke all on public.workspace_deletions from anon, authenticated;

create function private.paid_and_renewing(p_workspace uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.subscriptions
    where workspace_id = p_workspace and status in ('active', 'trialing', 'past_due') and not cancel_at_period_end
  )
$$;

/**
 * Takes a workspace away from everyone at once. Policies are all membership-based, so with no
 * members nothing in it is reachable; the rows stay until private.purge_deleted_workspaces().
 */
create function private.retire_workspace(p_workspace uuid, p_by uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.workspace_deletions (workspace_id, name, deleted_by, members)
  select w.id, w.name, p_by, coalesce((select jsonb_agg(to_jsonb(m)) from public.workspace_members m where m.workspace_id = w.id), '[]')
  from public.workspaces w where w.id = p_workspace
  on conflict (workspace_id) do nothing;
  delete from public.invites where workspace_id = p_workspace;
  delete from public.favorites where workspace_id = p_workspace;
  delete from public.workspace_members where workspace_id = p_workspace;
  -- After the members: removing them writes events that could notify someone.
  delete from public.notifications where workspace_id = p_workspace;
end $$;

create function public.delete_workspace(p_workspace uuid, p_confirm_name text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  if private.workspace_role(p_workspace) is distinct from 'owner' then
    raise exception 'Only an owner can delete this workspace.' using errcode = '42501';
  end if;
  select name into v_name from public.workspaces where id = p_workspace;
  if btrim(coalesce(p_confirm_name, '')) <> v_name then
    raise exception 'Type the workspace name exactly to confirm.' using errcode = '22023';
  end if;
  if private.paid_and_renewing(p_workspace) then
    raise exception 'This workspace has a paid subscription. Cancel it in Settings > Billing first, so you are not charged again.' using errcode = 'P0001';
  end if;
  perform private.retire_workspace(p_workspace, auth.uid());
end $$;

create function private.purge_deleted_workspaces() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  delete from public.workspaces where id in (select workspace_id from public.workspace_deletions where purge_after <= now());
  get diagnostics n = row_count;
  return n;
end $$;

select cron.schedule('orbit-purge-workspaces', '41 3 * * *', 'select private.purge_deleted_workspaces()');

-- ---------------------------------------------------------------------------------------------
-- Deleting my account (the database half; the Worker then deletes the auth user)
-- ---------------------------------------------------------------------------------------------

/**
 * What deleting the caller's account does to each workspace they own alone:
 *   blocked  others are in it, so ownership must be transferred (or the workspace deleted) first
 *   paid     only they are in it, but its subscription would keep charging
 *   deleted  only they are in it: it goes with the account
 */
create function private.account_deletion_plan(p_user uuid)
returns table (workspace_id uuid, name text, slug text, outcome text)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, w.slug::text,
    case
      when exists (select 1 from public.workspace_members o where o.workspace_id = w.id and o.user_id <> p_user) then 'blocked'
      when private.paid_and_renewing(w.id) then 'paid'
      else 'deleted'
    end
  from public.workspace_members m
  join public.workspaces w on w.id = m.workspace_id
  where m.user_id = p_user and m.role = 'owner'
    and not exists (select 1 from public.workspace_members o where o.workspace_id = w.id and o.role = 'owner' and o.user_id <> p_user)
  order by w.name
$$;

create function public.account_deletion_check()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('workspace_id', workspace_id, 'name', name, 'slug', slug, 'outcome', outcome)), '[]')
  from private.account_deletion_plan(auth.uid())
$$;

/**
 * Refuses while any workspace is blocked or paid. Otherwise retires the workspaces only the caller
 * is in, takes them off tasks, and hands shared views they made to the team; deleting the auth
 * user then removes their memberships, grants and notifications, and their comments, tasks and
 * activity stay with no author (shown as "Deleted user").
 */
create function public.prepare_account_deletion()
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  r record;
  retired integer := 0;
begin
  if uid is null then
    raise exception 'Sign in to delete your account.' using errcode = '42501';
  end if;
  for r in select * from private.account_deletion_plan(uid) where outcome <> 'deleted' loop
    if r.outcome = 'blocked' then
      raise exception 'You are the only owner of "%", which has other people in it. Transfer ownership or delete that workspace first.', r.name using errcode = 'P0001';
    end if;
    raise exception '"%" has a paid subscription. Cancel it in Settings > Billing first.', r.name using errcode = 'P0001';
  end loop;

  for r in select * from private.account_deletion_plan(uid) loop
    perform private.retire_workspace(r.workspace_id, uid);
    retired := retired + 1;
  end loop;

  update public.tasks
  set assignee_ids = array_remove(assignee_ids, uid), watcher_ids = array_remove(watcher_ids, uid)
  where workspace_id = any (private.my_workspace_ids())
    and (uid = any (assignee_ids) or uid = any (watcher_ids));
  update public.views set owner_id = null where owner_id = uid and not is_private;

  return jsonb_build_object('workspaces_deleted', retired);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Export
-- ---------------------------------------------------------------------------------------------

/** Everything in a workspace as one JSON document, for owners and admins. */
create function public.export_workspace(p_workspace uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  out jsonb;
begin
  if not (p_workspace = any (private.my_admin_workspace_ids())) then
    raise exception 'Only owners and admins can export a workspace.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'format', 'orbit-workspace-export',
    'version', 1,
    'exported_at', now(),
    'workspace', (select to_jsonb(w) - 'task_seq' from public.workspaces w where w.id = p_workspace),
    'members', (select coalesce(jsonb_agg(jsonb_build_object(
        'user_id', m.user_id, 'name', p.display_name, 'email', p.email, 'role', m.role,
        'capacity', m.capacity, 'joined_at', m.joined_at) order by p.display_name), '[]')
      from public.workspace_members m left join public.profiles p on p.id = m.user_id where m.workspace_id = p_workspace),
    'nodes', (select coalesce(jsonb_agg(to_jsonb(n) - 'private_path' order by n.ancestor_ids, n.rank), '[]') from public.nodes n where n.workspace_id = p_workspace),
    'access_grants', (select coalesce(jsonb_agg(jsonb_build_object('node_id', g.node_id, 'user_id', g.user_id, 'perm', g.perm)), '[]') from public.access_grants g where g.workspace_id = p_workspace),
    'statuses', (select coalesce(jsonb_agg(to_jsonb(s)), '[]') from public.statuses s where s.workspace_id = p_workspace),
    'list_groups', (select coalesce(jsonb_agg(to_jsonb(g)), '[]') from public.list_groups g where g.workspace_id = p_workspace),
    'tags', (select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.tags t where t.workspace_id = p_workspace),
    'custom_fields', (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from public.custom_fields f where f.workspace_id = p_workspace),
    'views', (select coalesce(jsonb_agg(to_jsonb(v)), '[]') from public.views v where v.workspace_id = p_workspace and not v.is_private),
    'tasks', (select coalesce(jsonb_agg(to_jsonb(t) - 'search' - 'has_description' order by t.number), '[]') from public.tasks t where t.workspace_id = p_workspace),
    'checklists', (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from public.checklists c where c.workspace_id = p_workspace),
    'checklist_items', (select coalesce(jsonb_agg(to_jsonb(i)), '[]') from public.checklist_items i where i.workspace_id = p_workspace),
    'task_relations', (select coalesce(jsonb_agg(to_jsonb(r)), '[]') from public.task_relations r where r.workspace_id = p_workspace),
    'comments', (select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at), '[]') from public.comments c where c.workspace_id = p_workspace and c.deleted_at is null),
    'attachments', (select coalesce(jsonb_agg(to_jsonb(a)), '[]') from public.attachments a where a.workspace_id = p_workspace)
  ) into out;
  return out;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------------------------

revoke execute on function
  private.workspace_plan(uuid), private.seats_used(uuid), private.member_limit(uuid),
  private.invites_check_seats(), private.invites_check_seats_on_accept(), private.members_check_seats(),
  private.paid_and_renewing(uuid), private.retire_workspace(uuid, uuid), private.purge_deleted_workspaces(),
  private.account_deletion_plan(uuid)
from public, anon, authenticated, service_role;
-- Whoever queries the entitlements view needs EXECUTE on the functions it calls.
grant execute on function private.workspace_plan(uuid), private.seats_used(uuid) to authenticated, service_role;

revoke execute on function
  public.transfer_ownership(uuid, uuid), public.delete_workspace(uuid, text),
  public.account_deletion_check(), public.prepare_account_deletion(), public.export_workspace(uuid)
from public, anon;
grant execute on function
  public.transfer_ownership(uuid, uuid), public.delete_workspace(uuid, text),
  public.account_deletion_check(), public.prepare_account_deletion(), public.export_workspace(uuid)
to authenticated, service_role;
