-- Account lifecycle and billing: plans and entitlements, subscriptions written only by the service
-- role, the Free plan's member limit, ownership transfer, deleting a workspace, deleting one's
-- account, and the workspace export. Builds its own workspaces, so nothing depends on the seed.
--
--   own owner of ws (with adm admin, mem member, gst guest) · out outsider · solo owns ws2 alone
--   new1, new2 people being invited
begin;
create extension if not exists pgtap with schema extensions;
select plan(50);

create schema acct;
grant usage on schema acct to authenticated, service_role;
create table acct.ids (name text primary key, id uuid not null);
grant select, insert on acct.ids to authenticated, service_role;
create table acct.tokens (name text primary key, token text not null);
grant select, insert on acct.tokens to authenticated;

create function acct.id(p_name text) returns uuid
language sql stable as $$ select id from acct.ids where name = p_name $$;

create function acct.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := acct.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', (select email from auth.users where id = uid))::text, true);
  execute 'set local role authenticated';
end $$;

create function acct.service() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{"role": "service_role"}', true);
  execute 'set local role service_role';
end $$;

create function acct.su(p_key text) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', acct.id(p_key), 'role', 'authenticated')::text, true);
end $$;

create function acct.sub(p_ws text, p_plan text, p_status text, p_sub text, p_modified timestamptz, p_cancel boolean default false) returns boolean
language sql as $$
  select public.billing_apply_subscription(acct.id(p_ws), p_plan, p_status, p_sub, 'cus_1', 3, now() + interval '30 days', p_cancel, p_modified)
$$;

grant execute on all functions in schema acct to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Fixture
-- ---------------------------------------------------------------------------------------------

insert into acct.ids values
  ('own', 'ac000000-0000-4000-8000-000000000001'), ('adm', 'ac000000-0000-4000-8000-000000000002'),
  ('mem', 'ac000000-0000-4000-8000-000000000003'), ('gst', 'ac000000-0000-4000-8000-000000000004'),
  ('out', 'ac000000-0000-4000-8000-000000000005'), ('solo', 'ac000000-0000-4000-8000-000000000006'),
  ('new1', 'ac000000-0000-4000-8000-000000000007'), ('new2', 'ac000000-0000-4000-8000-000000000008');
select private.seed_user(id, 'acct-' || name || '@orbit.test', 'Acct ' || name) from acct.ids;

select acct.su('own');
insert into acct.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Acct Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id'), ('L', 'list_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
select acct.id('ws'), acct.id(k), r::public.workspace_role
from (values ('adm', 'admin'), ('mem', 'member'), ('gst', 'guest')) v(k, r);
insert into public.access_grants (node_id, user_id, perm) values (acct.id('S'), acct.id('gst'), 2);
with t as (insert into public.tasks (list_id, title) values (acct.id('L'), 'Acct task') returning id) insert into acct.ids select 'T', id from t;

select acct.su('solo');
insert into acct.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Solo Co') as j) c,
  (values ('ws2', 'workspace_id'), ('L2', 'list_id')) m(k, v);
-- solo also works in ws, assigned to a task there, and made a shared view.
insert into public.workspace_members (workspace_id, user_id, role) values (acct.id('ws'), acct.id('solo'), 'member');
update public.tasks set assignee_ids = array[acct.id('solo'), acct.id('mem')], watcher_ids = array[acct.id('solo')] where id = acct.id('T');
insert into public.views (workspace_id, scope, type, name, owner_id) values (acct.id('ws'), 'everything', 'list', 'Acct solo shared', acct.id('solo'));
-- ...and wrote a task, a comment and a tracked time entry there (authorship that must survive the account).
with t as (insert into public.tasks (list_id, title) values (acct.id('L'), 'Acct solo task') returning id) insert into acct.ids select 'T2', id from t;
insert into public.comments (task_id, body, body_text) values (acct.id('T2'), '{"type": "doc"}', 'solo was here');
insert into public.time_entries (task_id, user_id, started_at, ended_at) values (acct.id('T2'), acct.id('solo'), now() - interval '1 hour', now());

-- ---------------------------------------------------------------------------------------------
-- Plans, entitlements, subscriptions
-- ---------------------------------------------------------------------------------------------

select acct.login('mem');
select results_eq($$ select id, seat_price_cents, member_limit from public.plans order by rank $$,
  $$ values ('free', 0, 5), ('pro', 800, null::integer), ('business', 1400, null::integer) $$,
  'Free allows 5 members; Pro and Business are $8 and $14 a seat');
select results_eq($$ select plan, seats_used, guests, ai_included, automations_included from public.workspace_entitlements where workspace_id = acct.id('ws') $$,
  $$ values ('free', 4, 1, true, true) $$,
  'members read their workspace''s entitlements: guests do not take seats');
select throws_ok($$ insert into public.subscriptions (workspace_id, plan, status, polar_subscription_id) values (acct.id('ws'), 'pro', 'active', 'sub_x') $$,
  '42501', null, 'clients cannot write subscriptions');
select throws_ok($$ select acct.sub('ws', 'pro', 'active', 'sub_x', now()) $$,
  '42501', null, 'clients cannot call the webhook RPC');

select acct.login('out');
select is((select count(*)::integer from public.workspace_entitlements where workspace_id = acct.id('ws')), 0, 'outsiders see no entitlements');

-- ---------------------------------------------------------------------------------------------
-- The Free member limit (own, adm, mem, solo take 4 of 5 seats)
-- ---------------------------------------------------------------------------------------------

select acct.login('adm');
select lives_ok($$ insert into acct.tokens select 'new1', public.create_invite(acct.id('ws'), 'acct-new1@orbit.test', 'member') ->> 'token' $$,
  'the fifth seat can be invited');
select throws_ok($$ select public.create_invite(acct.id('ws'), 'acct-new2@orbit.test', 'member') $$,
  'P0001', null, 'a sixth seat cannot, counting the pending invite');
select lives_ok($$ select public.create_invite(acct.id('ws'), 'acct-new2@orbit.test', 'guest', jsonb_build_array(jsonb_build_object('node_id', acct.id('S'), 'perm', 1))) $$,
  'guests are free at the limit');
select is((select pending_seat_invites from public.workspace_entitlements where workspace_id = acct.id('ws')), 1, 'pending seat invites are counted');

-- A fifth member joins some other way; new1's pending invite is now over the limit.
select acct.su('own');
insert into public.workspace_members (workspace_id, user_id, role) values (acct.id('ws'), acct.id('out'), 'member');
select acct.login('new1');
select throws_ok($$ select public.accept_invite((select token from acct.tokens where name = 'new1')) $$,
  'P0001', null, 'accepting a seat invite over the limit is refused');
select acct.login('own');
select throws_ok($$ select public.set_member_role(acct.id('ws'), acct.id('gst'), 'member') $$,
  'P0001', null, 'promoting a guest needs a free seat');

-- Upgrading lifts the limit.
select acct.service();
select ok(acct.sub('ws', 'pro', 'active', 'sub_1', now() - interval '1 hour'), 'the service role stores a subscription');
select acct.login('adm');
select is((select plan from public.workspace_entitlements where workspace_id = acct.id('ws')), 'pro', 'entitlements follow the subscription');
select lives_ok($$ select public.create_invite(acct.id('ws'), 'acct-new2@orbit.test', 'member') $$, 'paid plans have no member limit');
select is((select count(*)::integer from public.subscriptions where workspace_id = acct.id('ws')), 1, 'admins read their subscription');
select acct.login('mem');
select is((select count(*)::integer from public.subscriptions), 0, 'members do not read subscriptions');

-- Webhook ordering.
select acct.service();
select ok(not acct.sub('ws', 'pro', 'canceled', 'sub_1', now() - interval '2 hours'), 'an older event for the same subscription is ignored');
select ok(not acct.sub('ws', 'business', 'canceled', 'sub_0', now()), 'a cancelled older subscription cannot replace an active one');
select ok(acct.sub('ws', 'business', 'active', 'sub_1', now()), 'a newer event is stored');
select is((select plan from public.workspaces where id = acct.id('ws')), 'business', 'workspaces.plan follows');
select throws_ok($$ select acct.sub('ws', 'free', 'active', 'sub_1', now()) $$, '22023', null, 'only paid plans can be stored');

-- ---------------------------------------------------------------------------------------------
-- Ownership and deleting the workspace
-- ---------------------------------------------------------------------------------------------

select acct.login('adm');
select throws_ok($$ select public.transfer_ownership(acct.id('ws'), acct.id('mem')) $$, '42501', null, 'admins cannot transfer ownership');
select throws_ok($$ select public.delete_workspace(acct.id('ws'), 'Acct Co') $$, '42501', null, 'admins cannot delete the workspace');
select lives_ok($$ select public.export_workspace(acct.id('ws')) $$, 'admins can export');
select acct.login('mem');
select throws_ok($$ select public.export_workspace(acct.id('ws')) $$, '42501', null, 'members cannot export');

select acct.login('own');
select is((select jsonb_array_length(e -> 'tasks') from (select public.export_workspace(acct.id('ws')) e) x), 2, 'the export has the tasks');
select ok((select (e -> 'members') @> jsonb_build_array(jsonb_build_object('email', 'acct-gst@orbit.test', 'role', 'guest')) from (select public.export_workspace(acct.id('ws')) e) x), 'the export has members with their roles');
select throws_ok($$ select public.transfer_ownership(acct.id('ws'), acct.id('gst')) $$, '22023', null, 'guests cannot become owners');
select lives_ok($$ select public.transfer_ownership(acct.id('ws'), acct.id('adm')) $$, 'the owner hands over');
select results_eq($$ select user_id, role::text from public.workspace_members where workspace_id = acct.id('ws') and user_id in (acct.id('own'), acct.id('adm')) order by user_id $$,
  $$ values (acct.id('own'), 'admin'), (acct.id('adm'), 'owner') $$, 'roles are swapped');

select acct.login('adm');
select throws_ok($$ select public.delete_workspace(acct.id('ws'), 'Acct') $$, '22023', null, 'the name must match');
select throws_ok($$ select public.delete_workspace(acct.id('ws'), 'Acct Co') $$, 'P0001', null, 'a renewing subscription blocks deletion');
select acct.service();
select ok(acct.sub('ws', 'business', 'active', 'sub_1', now() + interval '1 minute', true), 'the subscription is set to cancel');

-- ---------------------------------------------------------------------------------------------
-- Deleting my account (before ws goes, so solo is still in it)
-- ---------------------------------------------------------------------------------------------

select acct.login('adm');
select is((select jsonb_agg(x ->> 'outcome') from jsonb_array_elements(public.account_deletion_check()) x), '["blocked"]'::jsonb, 'a sole owner with others is blocked');
select throws_ok($$ select public.prepare_account_deletion() $$, 'P0001', null, 'and cannot delete their account');

select acct.login('solo');
select is((select jsonb_agg(x ->> 'outcome') from jsonb_array_elements(public.account_deletion_check()) x), '["deleted"]'::jsonb, 'a workspace only they are in goes with them');
select is(public.prepare_account_deletion() ->> 'workspaces_deleted', '1', 'solo''s account is prepared for deletion');
select is((select assignee_ids from public.tasks where id = acct.id('T')), array[acct.id('mem')], 'they are taken off tasks');
select is((select owner_id from public.views where name = 'Acct solo shared'), null, 'their shared views stay, owned by nobody');
select is((select count(*)::integer from public.workspaces where id = acct.id('ws2')), 0, 'and their own workspace is gone for them');
reset role;
select is((select count(*)::integer from public.workspace_deletions where workspace_id = acct.id('ws2')), 1, 'it waits for the purge');
-- The Worker then deletes the auth user (as Auth's admin, so with no user claims). Triggers pin
-- created_by, which used to undo the SET NULL and fail the delete.
select set_config('request.jwt.claims', '', true);
select lives_ok($$ delete from auth.users where id = acct.id('solo') $$, 'the auth user can then be deleted');
select is((select created_by from public.tasks where id = acct.id('T2')), null, 'their task stays, with no author');
select is((select created_by from public.comments where task_id = acct.id('T2')), null, 'so does their comment');
select is((select count(*)::integer from public.workspace_members where user_id = acct.id('solo')), 0, 'and their memberships are gone');

-- ---------------------------------------------------------------------------------------------
-- Delete and purge
-- ---------------------------------------------------------------------------------------------

select acct.login('adm');
select lives_ok($$ select public.delete_workspace(acct.id('ws'), ' Acct Co ') $$, 'the owner deletes the workspace');
select acct.login('mem');
select is((select count(*)::integer from public.tasks where workspace_id = acct.id('ws')), 0, 'members no longer see anything in it');
reset role;
select is((select jsonb_array_length(members) from public.workspace_deletions where workspace_id = acct.id('ws')), 5, 'the members are kept for a restore (solo''s account is gone)');
update public.workspace_deletions set purge_after = now() - interval '1 day' where workspace_id = acct.id('ws');
select is(private.purge_deleted_workspaces(), 1, 'the purge removes workspaces past their date');
select is((select count(*)::integer from public.tasks where workspace_id = acct.id('ws')), 0, 'with everything in them');

select * from finish();
rollback;
