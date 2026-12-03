-- Time tracking: timer RPCs, the one-running-timer rule, the task total, and RLS that mirrors task
-- visibility (read with view access, add your own with edit access, change only your own unless
-- you are a workspace admin).
--
--   own owner · adm admin · mem, mem2 members · gv guest viewing L · ge guest editing L
--   out owner of another workspace.
--   Tree: S ─ L, L2      P (private, nobody granted) ─ PL
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

create schema tt;
grant usage on schema tt to authenticated, anon;
create table tt.ids (name text primary key, id uuid not null);
grant select, insert on tt.ids to authenticated;

create function tt.id(p_name text) returns uuid
language sql stable as $$ select id from tt.ids where name = p_name $$;

create function tt.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := tt.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', (select email from auth.users where id = uid))::text, true);
  execute 'set local role authenticated';
end $$;

create function tt.su(p_key text default null) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', case when p_key is null then '' else
    json_build_object('sub', tt.id(p_key), 'role', 'authenticated')::text end, true);
end $$;

create function tt.affected(q text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;

create function tt.node(p_key text, p_parent text, p_kind public.node_kind, p_private boolean default false) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.nodes (workspace_id, parent_id, kind, name, is_private)
  values (tt.id('ws'), tt.id(p_parent), p_kind, 'Time ' || p_key, p_private)
  returning id into v;
  insert into tt.ids values (p_key, v);
  return v;
end $$;

create function tt.task(p_key text, p_list text) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.tasks (list_id, title) values (tt.id(p_list), 'Time ' || p_key) returning id into v;
  insert into tt.ids values (p_key, v);
  return v;
end $$;

grant execute on all functions in schema tt to authenticated, anon;

-- Fixture ---------------------------------------------------------------------------------------

insert into tt.ids values
  ('own', 'c3000000-0000-4000-8000-000000000001'), ('adm', 'c3000000-0000-4000-8000-000000000002'),
  ('mem', 'c3000000-0000-4000-8000-000000000003'), ('mem2', 'c3000000-0000-4000-8000-000000000004'),
  ('gv', 'c3000000-0000-4000-8000-000000000005'), ('ge', 'c3000000-0000-4000-8000-000000000006'),
  ('out', 'c3000000-0000-4000-8000-000000000007');
select private.seed_user(id, 'time-' || name || '@orbit.test', 'Time ' || name) from tt.ids;

select tt.su('own');
insert into tt.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Time Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
select tt.id('ws'), tt.id(k), r::public.workspace_role
from (values ('adm', 'admin'), ('mem', 'member'), ('mem2', 'member'), ('gv', 'guest'), ('ge', 'guest')) v(k, r);
select tt.node('L', 'S', 'list'), tt.node('L2', 'S', 'list'), tt.node('P', null, 'space', true), tt.node('PL', 'P', 'list');
insert into public.access_grants (node_id, user_id, perm) values (tt.id('L'), tt.id('gv'), 1), (tt.id('L'), tt.id('ge'), 3);
select tt.task('T', 'L'), tt.task('T2', 'L'), tt.task('TP', 'PL');
insert into public.time_entries (task_id, started_at, ended_at) values (tt.id('TP'), now() - interval '1 hour', now());

select tt.su('out');
select public.create_workspace('Time Elsewhere');

-- 1. Timers ------------------------------------------------------------------------------------

select tt.login('mem');
select ok((select ended_at is null and user_id = tt.id('mem') from public.start_timer(tt.id('T'))), 'start_timer starts a running timer for the caller');
select ok((select ended_at is null and task_id = tt.id('T2') from public.start_timer(tt.id('T2'))), 'starting another timer works');
select is((select count(*)::int from public.time_entries where user_id = tt.id('mem') and ended_at is null), 1, '... and stops the one that was running');
select throws_ok(
  $$ insert into public.time_entries (task_id) values (tt.id('T')) $$,
  '23505', null, 'a second running timer is rejected');
select ok((select ended_at is not null from public.stop_timer()), 'stop_timer finishes the running timer');
select is((public.stop_timer()).id, null, 'stop_timer with nothing running returns nothing');
select throws_ok($$ select public.start_timer(tt.id('TP')) $$, '23503', null, 'no timer on a task the caller cannot see');

-- 2. Manual entries and the task total ---------------------------------------------------------

insert into public.time_entries (task_id, started_at, ended_at, billable, note)
values (tt.id('T'), now() - interval '90 minutes', now(), true, 'Design review');
select is((select minutes from public.time_entries where note = 'Design review'), 90, 'minutes are derived from start and end');
select is((select time_tracked_min from public.tasks where id = tt.id('T')), 90, 'the task total follows its entries');
select is(
  (select count(*)::int from public.events where task_id = tt.id('T') and changes ? 'time_tracked_min'), 0,
  'the total changing writes no activity');
select throws_ok(
  $$ insert into public.time_entries (task_id, started_at, ended_at) values (tt.id('T'), now(), now() - interval '1 hour') $$,
  '23514', null, 'an entry cannot end before it starts');
select throws_ok(
  $$ insert into public.time_entries (task_id, started_at, ended_at) values (tt.id('T'), now() + interval '3 days', now() + interval '4 days') $$,
  '23514', null, 'time cannot be logged in the future');
select throws_ok(
  $$ insert into public.time_entries (task_id, user_id, started_at, ended_at) values (tt.id('T'), tt.id('mem2'), now(), now()) $$,
  '42501', null, 'nobody logs time as someone else');
select throws_ok(
  $$ update public.time_entries set task_id = tt.id('T2') where note = 'Design review' $$,
  '42501', null, 'an entry cannot move to another task');

select throws_ok(
  $$ insert into public.time_entries (task_id, started_at, ended_at) values (tt.id('T'), now() - interval '1 hour', now() + interval '30 days') $$,
  '23514', null, 'an entry cannot end in the future either');

-- 3. Who sees and changes what -----------------------------------------------------------------

select is((select count(*)::int from public.time_entries where task_id = tt.id('TP')), 0, 'members do not see time on private lists they were not given');

select tt.login('gv');
select ok((select count(*) from public.time_entries where task_id = tt.id('T')) > 0, 'a viewing guest reads time on the list');
select throws_ok(
  $$ insert into public.time_entries (task_id, started_at, ended_at) values (tt.id('T'), now() - interval '1 hour', now()) $$,
  '42501', null, '... but cannot log any');
select throws_ok($$ select public.start_timer(tt.id('T')) $$, '42501', null, '... or start a timer');

select tt.login('ge');
select lives_ok(
  $$ insert into public.time_entries (task_id, started_at, ended_at) values (tt.id('T'), now() - interval '30 minutes', now()) $$,
  'a guest with edit access logs their own time');

select tt.login('mem2');
select is(tt.affected($$ update public.time_entries set note = 'mine now' where note = 'Design review' $$), 0, 'members cannot edit someone else''s entry');
select is(tt.affected($$ delete from public.time_entries where note = 'Design review' $$), 0, '... or delete it');

select tt.login('mem');
select is(tt.affected($$ update public.time_entries set billable = false where note = 'Design review' $$), 1, 'people edit their own entries');

select tt.login('adm');
select is(tt.affected($$ update public.time_entries set note = 'Reviewed' where note = 'Design review' $$), 1, 'admins edit anyone''s entry');
select is((select count(*)::int from public.time_entries where task_id = tt.id('TP')), 1, 'admins see time on every list');

select tt.login('out');
select is((select count(*)::int from public.time_entries where workspace_id = tt.id('ws')), 0, 'other workspaces see nothing');

select tt.login('adm');
select is(tt.affected($$ delete from public.time_entries where note = 'Reviewed' $$), 1, 'admins delete anyone''s entry');
select is((select time_tracked_min from public.tasks where id = tt.id('T')), 30, '... and the total drops with it');

-- 4. Entries follow their task ------------------------------------------------------------------

select count(*) from public.update_tasks(array[tt.id('T2')], jsonb_build_object('list_id', tt.id('L2')));
select is((select count(*)::int from public.time_entries where task_id = tt.id('T2') and list_id <> tt.id('L2')), 0, 'entries move with their task');

-- 5. Signed-out callers -------------------------------------------------------------------------

select tt.su();
set local role anon;
select throws_ok($$ select count(*) from public.time_entries $$, '42501', null, 'signed-out callers cannot read time entries');
select throws_ok($$ select public.start_timer(tt.id('T')) $$, '42501', null, '... or start a timer');
reset role;

select tt.su();
select * from finish();
rollback;
