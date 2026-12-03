-- Client portal: public share links and task approvals, on a workspace this file builds for itself.
--
--   own owner · mem member · gst guest commenting on L1 · vw guest viewing L1 · out outsider.
--
-- Tree: S ─ L1, LP (private)
begin;
create extension if not exists pgtap with schema extensions;
select plan(45);

create schema cp;
grant usage on schema cp to authenticated, anon;
create table cp.ids (name text primary key, id uuid not null);
grant select, insert on cp.ids to authenticated;
grant select on cp.ids to anon;
create table cp.tokens (name text primary key, token text not null);
grant select, insert on cp.tokens to authenticated, anon;

create function cp.id(p_name text) returns uuid
language sql stable as $$ select id from cp.ids where name = p_name $$;
create function cp.token(p_name text) returns text
language sql stable as $$ select token from cp.tokens where name = p_name $$;

create function cp.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := cp.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', (select email from auth.users where id = uid))::text, true);
  execute 'set local role authenticated';
end $$;

create function cp.su(p_key text default null) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', case when p_key is null then '' else
    json_build_object('sub', cp.id(p_key), 'role', 'authenticated')::text end, true);
end $$;

create function cp.anon() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  execute 'set local role anon';
end $$;

create function cp.affected(q text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on all functions in schema cp to authenticated, anon;

-- ---------------------------------------------------------------------------------------------
-- Fixture
-- ---------------------------------------------------------------------------------------------

insert into cp.ids values
  ('own', 'c7000000-0000-4000-8000-000000000001'), ('mem', 'c7000000-0000-4000-8000-000000000002'),
  ('gst', 'c7000000-0000-4000-8000-000000000003'), ('vw', 'c7000000-0000-4000-8000-000000000004'),
  ('out', 'c7000000-0000-4000-8000-000000000005');
select private.seed_user(id, 'cp-' || name || '@orbit.test', 'Portal ' || name) from cp.ids;

select cp.su('own');
insert into cp.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Portal Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
select cp.id('ws'), cp.id(k), r::public.workspace_role
from (values ('mem', 'member'), ('gst', 'guest'), ('vw', 'guest')) v(k, r);
with n as (
  insert into public.nodes (workspace_id, parent_id, kind, name, is_private)
  values (cp.id('ws'), cp.id('S'), 'list', 'Portal L1', false), (cp.id('ws'), cp.id('S'), 'list', 'Portal LP', true)
  returning id, is_private
)
insert into cp.ids select case when is_private then 'LP' else 'L1' end, id from n;
insert into public.access_grants (node_id, user_id, perm) values (cp.id('L1'), cp.id('gst'), 2), (cp.id('L1'), cp.id('vw'), 1);
with t as (
  insert into public.tasks (list_id, title, assignee_ids, description_text)
  values (cp.id('L1'), 'Homepage copy', array[cp.id('mem')], 'Draft for review'), (cp.id('LP'), 'Secret pricing', '{}', '')
  returning id, title
)
insert into cp.ids select case when title = 'Secret pricing' then 'TP' else 'T1' end, id from t;
insert into public.comments (task_id, body, body_text) values (cp.id('T1'), '{"type": "doc"}', 'Internal: client is late');

-- ---------------------------------------------------------------------------------------------
-- 1. Share links: who can create, read and revoke them
-- ---------------------------------------------------------------------------------------------

select cp.login('mem');
select throws_ok($$ select public.create_share_link(cp.id('S')) $$, '42501', null, 'a member (edit access) cannot create a public link');
select is((select count(*)::int from public.share_links), 0, '... nor read any');
select cp.login('gst');
select throws_ok($$ select public.create_share_link(cp.id('L1')) $$, '42501', null, 'a guest cannot create a public link');
-- mem gets full access to the space, but not the private list inside it.
select cp.su();
insert into public.access_grants (node_id, user_id, perm) values (cp.id('S'), cp.id('mem'), 4);
select cp.login('mem');
select throws_ok($$ select public.create_share_link(cp.id('S'), now() - interval '1 day') $$, '22023', null, 'an expiry in the past is refused');
insert into cp.tokens select 'space', public.create_share_link(cp.id('S')) ->> 'token';
select is((select count(*)::int from public.share_links where node_id = cp.id('S') and revoked_at is null), 1, 'full access creates a link');
select is(char_length(cp.token('space')), 48, '... and gets its token once');
select throws_ok($$ select token_hash from public.share_links $$, '42501', null, '... whose hash clients cannot read');
select cp.su();
select is((select count(*)::int from public.share_links where token_hash = cp.token('space')), 0, '... and which is stored only as a hash');
select cp.login('own');
insert into cp.tokens select 'list', public.create_share_link(cp.id('L1'), now() + interval '7 days', true) ->> 'token';
insert into cp.tokens select 'list2', public.create_share_link(cp.id('L1'), null, true) ->> 'token';
select is((select count(*)::int from public.share_links where node_id = cp.id('L1') and revoked_at is null), 1, 'a new link replaces the live one');

select cp.login('gst');
select is(cp.affected($$ update public.share_links set revoked_at = now() $$), 0, 'a guest cannot revoke links');
select cp.login('own');
select throws_ok($$ update public.share_links set node_id = cp.id('LP') $$, '42501', null, 'a link cannot be pointed at another item');
select throws_ok($$ insert into public.share_links (workspace_id, node_id, token_hash) values (cp.id('ws'), cp.id('S'), 'x') $$, '42501', null, 'links are only created through the RPC');

-- ---------------------------------------------------------------------------------------------
-- 2. public_share: what a signed-out visitor sees
-- ---------------------------------------------------------------------------------------------

select cp.anon();
select is(public.public_share('not-a-token'), null, 'an unknown token shows nothing');
select is(public.public_share(repeat('x', 100000)), null, '... nor does a huge one');
select is(public.public_share(cp.token('space')) ->> 'status', 'ok', 'a live link works signed out');
select is(public.public_share(cp.token('space')) -> 'workspace' ->> 'name', 'Portal Co', '... and names the workspace');
select is(jsonb_array_length(public.public_share(cp.token('space')) -> 'tasks'), 1, '... with the tasks in it its creator can see');
select ok(not (public.public_share(cp.token('space'))::text like '%Secret pricing%'), '... but none from a private list inside it');
select is((select t ->> 'title' from jsonb_array_elements(public.public_share(cp.token('space')) -> 'tasks') t where t ->> 'title' = 'Homepage copy'), 'Homepage copy', '... with titles');
select is((select t -> 'assignees' ->> 0 from jsonb_array_elements(public.public_share(cp.token('space')) -> 'tasks') t where t ->> 'title' = 'Homepage copy'), 'Portal mem', '... and assignee names');
select ok(not (public.public_share(cp.token('space'))::text like '%cp-mem@orbit.test%'), '... never emails');
select ok(not (public.public_share(cp.token('space'))::text like '%Internal: client is late%'), '... nor comments when the link hides them');
select ok(not (public.public_share(cp.token('space'))::text ~ '"custom"|"assignee_ids"|"estimate_min"'), '... nor custom fields or internal columns');
select ok(public.public_share(cp.token('list2'))::text like '%Internal: client is late%', 'a link that shows comments includes them');
select is(public.public_share(cp.token('list')) ->> 'status', 'inactive', 'a replaced link stops working');
select throws_ok($$ select * from public.share_links $$, '42501', null, 'signed out, the table itself is closed');

select cp.login('own');
update public.share_links set expires_at = now() - interval '1 minute' where node_id = cp.id('L1') and revoked_at is null;
select cp.anon();
select is(public.public_share(cp.token('list2')) ->> 'status', 'expired', 'an expired link says so');
select cp.login('mem');
update public.share_links set revoked_at = now() where node_id = cp.id('S');
select cp.anon();
select is(public.public_share(cp.token('space')) ->> 'status', 'inactive', 'a revoked link stops working');
select ok(public.public_share(cp.token('space')) -> 'tasks' is null, '... and shows no tasks');

-- ---------------------------------------------------------------------------------------------
-- 3. Approvals
-- ---------------------------------------------------------------------------------------------

select cp.login('vw');
select throws_ok($$ select public.request_approval(cp.id('T1'), array[cp.id('gst')]) $$, '42501', null, 'a viewer cannot ask for approval');
select cp.login('own');
select throws_ok($$ select public.request_approval(cp.id('T1'), array[cp.id('vw')]) $$, '22023', null, 'someone who cannot comment cannot be asked to approve');
select lives_ok($$ select public.request_approval(cp.id('T1'), array[cp.id('gst'), cp.id('mem')]) $$, 'an owner asks a guest and a member to approve');
select cp.su();
select is((select count(*)::int from public.notifications where user_id = cp.id('gst') and kind = 'approval_requested'), 1, '... the guest is notified');

select cp.login('out');
select is((select count(*)::int from public.task_approvals), 0, 'an outsider reads no approvals');
select throws_ok($$ select public.decide_approval(cp.id('T1'), 'approved') $$, '42501', null, '... and cannot decide one');
select cp.login('vw');
select throws_ok($$ select public.decide_approval(cp.id('T1'), 'approved') $$, '42501', null, 'a viewer who was not asked cannot decide');
select cp.login('gst');
select throws_ok($$ insert into public.task_approvals (task_id, user_id, workspace_id) values (cp.id('T1'), cp.id('gst'), cp.id('ws')) $$, '42501', null, 'approvals are not written directly');
select lives_ok($$ select public.decide_approval(cp.id('T1'), 'changes_requested', 'Make the logo bigger') $$, 'a guest with comment access requests changes');
select cp.su();
select is((select kind from public.notifications where user_id = cp.id('own') and task_id = cp.id('T1') order by id desc limit 1), 'changes_requested', '... the requester is notified');
select is((select count(*)::int from public.events where task_id = cp.id('T1') and entity_type = 'approval'), 2, '... and the activity records the request and the decision');

-- ---------------------------------------------------------------------------------------------
-- 4. Review fixes (20261117100350_client_portal_review.sql)
-- ---------------------------------------------------------------------------------------------

select cp.login('mem');
select is(cp.affected($$ update public.share_links set revoked_at = null where node_id = cp.id('S') $$), 0, 'a turned-off link cannot be switched back on');
select cp.login('gst');
select lives_ok($$ select public.decide_approval(cp.id('T1'), 'changes_requested', 'Make the logo bigger') $$, 'the same answer twice is fine');
select cp.su();
select is((select count(*)::int from public.events where task_id = cp.id('T1') and entity_type = 'approval'), 2, '... and records nothing new');
select cp.login('own');
select throws_ok($$ select public.request_approval(cp.id('T1'), array[cp.id('out')]) $$, '22023',
  'Someone can’t comment on this list, so they can’t approve tasks in it. Share the list with them first.',
  'refusing an outsider does not reveal their name');
select cp.su();
insert into public.comments (task_id, body, body_text, created_by) values (cp.id('T1'), '{"type": "doc"}', repeat('ab ', 2000), cp.id('own'));
select cp.login('own');
insert into cp.tokens select 'long', public.create_share_link(cp.id('L1'), null, true) ->> 'token';
select cp.anon();
select is((select max(char_length(c ->> 'body')) from jsonb_array_elements(public.public_share(cp.token('long')) -> 'tasks') t, jsonb_array_elements(t -> 'comments') c), 5000, 'public comments are capped at 5,000 characters');

select cp.su();
select * from finish();
rollback;
