-- Security review: the permission matrix per role on a workspace this file builds for itself (so
-- the counts never depend on the seed, or on what other tests create while this one runs), plus a
-- regression case for every hole the review closed (see 20261008100700_security_review.sql).
--
--   own owner · adm admin · mem member with access to the private space P · mem2, mem3 members ·
--   gst guest commenting on L1 · gst3 guest editing L1 and viewing L2 · out outsider ·
--   inv, inv2 people being invited.
--
-- Tree:  S (space) ─ F (folder) ─ L1, L2 (lists)      P (private space) ─ PL, PL3 (lists), PF (folder)
--          ├─ L3, F2, F3, F5 ─ L5
begin;
create extension if not exists pgtap with schema extensions;
select plan(143);

create schema sectest;
grant usage on schema sectest to authenticated, anon;
create table sectest.ids (name text primary key, id uuid not null);
grant select on sectest.ids to authenticated, anon;
grant insert on sectest.ids to authenticated;

create function sectest.id(p_name text) returns uuid
language sql stable as $$ select id from sectest.ids where name = p_name $$;

/** Act as a user, the way PostgREST does: their JWT claims and the authenticated role. */
create function sectest.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := sectest.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', (select email from auth.users where id = uid))::text, true);
  execute 'set local role authenticated';
end $$;

/** Back to the test owner (bypasses RLS) with a user's claims, so triggers still see an actor. */
create function sectest.su(p_key text default null) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', case when p_key is null then '' else
    json_build_object('sub', sectest.id(p_key), 'role', 'authenticated', 'email', (select email from auth.users where id = sectest.id(p_key)))::text end, true);
end $$;

create function sectest.anon() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  execute 'set local role anon';
end $$;

/** Rows a statement touched: RLS turns forbidden updates and deletes into no-ops, not errors. */
create function sectest.affected(q text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;

create function sectest.node(p_key text, p_parent text, p_kind public.node_kind, p_private boolean default false) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.nodes (workspace_id, parent_id, kind, name, is_private)
  values (sectest.id('ws'), sectest.id(p_parent), p_kind, 'Sec ' || p_key, p_private)
  returning id into v;
  insert into sectest.ids values (p_key, v);
  return v;
end $$;

create function sectest.task(p_key text, p_list text, p_parent text default null) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.tasks (list_id, parent_id, title) values (sectest.id(p_list), sectest.id(p_parent), 'Sec ' || p_key)
  returning id into v;
  insert into sectest.ids values (p_key, v);
  return v;
end $$;

create function sectest.comment(p_key text, p_task text, p_text text, p_mentions uuid[] default '{}') returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.comments (task_id, body, body_text, mentions)
  values (sectest.id(p_task), '{"type": "doc"}', p_text, p_mentions)
  returning id into v;
  insert into sectest.ids values (p_key, v);
  return v;
end $$;

create function sectest.keep(p_key text, p_id uuid) returns uuid
language sql as $$ insert into sectest.ids values (p_key, p_id) returning id $$;

create function sectest.notes(p_user text, p_task text) returns integer
language sql security definer as $$
  select count(*)::int from public.notifications where user_id = sectest.id(p_user) and task_id = sectest.id(p_task)
$$;

grant execute on all functions in schema sectest to authenticated, anon;

-- ---------------------------------------------------------------------------------------------
-- Fixture
-- ---------------------------------------------------------------------------------------------

insert into sectest.ids values
  ('own', 'a1000000-0000-4000-8000-000000000001'), ('adm', 'a1000000-0000-4000-8000-000000000002'),
  ('mem', 'a1000000-0000-4000-8000-000000000003'), ('mem2', 'a1000000-0000-4000-8000-000000000004'),
  ('mem3', 'a1000000-0000-4000-8000-000000000005'), ('gst', 'a1000000-0000-4000-8000-000000000006'),
  ('gst3', 'a1000000-0000-4000-8000-000000000007'), ('out', 'a1000000-0000-4000-8000-000000000008'),
  ('inv', 'a1000000-0000-4000-8000-000000000009'), ('inv2', 'a1000000-0000-4000-8000-00000000000a');
select private.seed_user(id, 'sec-' || name || '@orbit.test', 'Sec ' || name) from sectest.ids;

select sectest.su('own');
insert into sectest.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Sec Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id'), ('L0', 'list_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
select sectest.id('ws'), sectest.id(k), r::public.workspace_role
from (values ('adm', 'admin'), ('mem', 'member'), ('mem2', 'member'), ('mem3', 'member'), ('gst', 'guest'), ('gst3', 'guest')) v(k, r);

select sectest.node('F', 'S', 'folder'), sectest.node('L1', 'F', 'list'), sectest.node('L2', 'F', 'list'),
  sectest.node('L3', 'S', 'list'), sectest.node('F2', 'S', 'folder'), sectest.node('F3', 'S', 'folder'),
  sectest.node('F5', 'S', 'folder'), sectest.node('L5', 'F5', 'list'),
  sectest.node('P', null, 'space', true), sectest.node('PL', 'P', 'list'), sectest.node('PL3', 'P', 'list'),
  sectest.node('PF', 'P', 'folder');
insert into public.access_grants (node_id, user_id, perm) values
  (sectest.id('P'), sectest.id('mem'), 3), (sectest.id('L1'), sectest.id('gst'), 2),
  (sectest.id('L1'), sectest.id('gst3'), 3), (sectest.id('L2'), sectest.id('gst3'), 1);

select sectest.task('T1', 'L1'), sectest.task('T2', 'L2'), sectest.task('T2b', 'L2'), sectest.task('T3', 'L3'),
  sectest.task('T4', 'L3'), sectest.task('ST', 'L3', 'T4'), sectest.task('T5', 'L3'), sectest.task('T6', 'L3'),
  sectest.task('Quixotic plan', 'PL');
update sectest.ids set name = 'PT' where name = 'Quixotic plan';
insert into public.tasks (list_id, title) select sectest.id('L3'), 'Sec needle ' || i from generate_series(1, 60) i;

select sectest.comment('C1', 'T1', 'own on T1'), sectest.comment('C2', 'T2', 'own on T2'), sectest.comment('CP', 'PT', 'own on PT');
insert into public.comment_reactions (comment_id, emoji) values (sectest.id('CP'), '+1'), (sectest.id('C2'), '+1');
insert into public.attachments (task_id, name, storage_path)
values (sectest.id('PT'), 'secret.pdf', sectest.id('ws') || '/' || sectest.id('PT') || '/a-secret.pdf'),
       (sectest.id('T2'), 'plan.pdf', sectest.id('ws') || '/' || sectest.id('T2') || '/a-plan.pdf');
insert into public.checklists (task_id) values (sectest.id('PT'));
insert into public.views (node_id, type, name) values (sectest.id('L2'), 'list', 'Sec L2 view'), (sectest.id('S'), 'board', 'Sec S view');
insert into public.list_groups (list_id, name) values (sectest.id('L2'), 'Sec group');
insert into public.tags (space_id, name) values (sectest.id('S'), 'sec-tag');
with f as (
  insert into public.custom_fields (scope_id, type, name)
  values (sectest.id('S'), 'text', 'Sec FS'), (sectest.id('L2'), 'text', 'Sec FL2'), (sectest.id('P'), 'text', 'Sec FP')
  returning id, name
)
insert into sectest.ids select substr(name, 5), id from f;
insert into storage.objects (bucket_id, name, owner_id)
values ('attachments', sectest.id('ws') || '/' || sectest.id('T2') || '/o-plan.txt', sectest.id('own')::text);

-- mem's own private list inside the shared folder F2 (mem2 cannot see it).
select sectest.su('mem');
select sectest.node('FPL', 'F2', 'list', true);
select sectest.task('FPT', 'FPL');
select sectest.su('mem2');
insert into public.views (node_id, type, name) values (sectest.id('L1'), 'table', 'Sec mem2 view');

-- Notifications: assignments and mentions of people with and without access.
select sectest.su('own');
select count(*) from public.update_tasks(array[sectest.id('T1')], jsonb_build_object('assignee_ids_add', jsonb_build_array(sectest.id('mem3'))));
select count(*) from public.update_tasks(array[sectest.id('PT')], jsonb_build_object('assignee_ids_add', jsonb_build_array(sectest.id('mem2'), sectest.id('mem'))));
select sectest.comment('CP2', 'PT', 'Salary bands: 250k', array[sectest.id('mem2'), sectest.id('mem')]);
select sectest.comment('C2m', 'T2', 'Guest, have a look', array[sectest.id('gst')]);
select sectest.comment('C1m', 'T1', 'Guest, have a look here', array[sectest.id('gst')]);

-- Trash batches.
select sectest.keep('b_own', public.trash_tasks(array[sectest.id('T6')]));
select sectest.su('mem3');
select sectest.keep('b_st', public.trash_tasks(array[sectest.id('ST')]));
select sectest.keep('b_t5', public.trash_tasks(array[sectest.id('T5')]));
select sectest.su('mem2');
select sectest.keep('b_t4', public.trash_tasks(array[sectest.id('T4')]));
select sectest.su('own');
select sectest.keep('b_l5', public.trash_nodes(array[sectest.id('L5')]));
select sectest.keep('b_f5', public.trash_nodes(array[sectest.id('F5')]));

-- Invites: one live, one that expired. The workspace has more members than the Free plan allows,
-- so it is on a paid plan (20261117101000_account_billing.sql enforces the limit on invites).
insert into public.subscriptions (workspace_id, plan, status, polar_subscription_id) values (sectest.id('ws'), 'business', 'active', 'sub_sectest');
create table sectest.tokens (name text primary key, token text not null);
grant select on sectest.tokens to authenticated, anon;
insert into sectest.tokens
select 'live', public.create_invite(sectest.id('ws'), 'sec-inv@orbit.test', 'member') ->> 'token'
union all
select 'expired', public.create_invite(sectest.id('ws'), 'sec-inv2@orbit.test', 'member') ->> 'token';
update public.invites set expires_at = now() - interval '1 day' where email = 'sec-inv2@orbit.test';

-- An "on schedule" repeat that is due, and one whose rule was stored before rules were checked.
select sectest.task('good schedule', 'L3'), sectest.task('bad schedule', 'L3');
update public.tasks set due_at = now() - interval '1 day', due_all_day = false,
  recurrence = '{"freq": "day", "interval": 1, "mode": "on_schedule", "tz": "UTC"}'
where title in ('Sec good schedule', 'Sec bad schedule') and workspace_id = sectest.id('ws');
set local session_replication_role = replica;
update public.tasks set recurrence = '{"freq": "day", "mode": "on_schedule", "tz": "Mars/Olympus"}'
where title = 'Sec bad schedule' and workspace_id = sectest.id('ws');
set local session_replication_role = origin;

-- ---------------------------------------------------------------------------------------------
-- 1. Reads per role
-- ---------------------------------------------------------------------------------------------

select sectest.login('mem2');
select is((select count(*)::int from public.tasks where id = sectest.id('PT')), 0, 'member without a grant cannot read a private task');
select is((select count(*)::int from public.comments where task_id = sectest.id('PT')), 0, '... nor its comments');
select is((select count(*)::int from public.attachments where task_id = sectest.id('PT')), 0, '... nor its attachments');
select is((select count(*)::int from public.events where task_id = sectest.id('PT')), 0, '... nor its activity');
select is((select count(*)::int from public.checklists where task_id = sectest.id('PT')), 0, '... nor its checklists');
select is((select count(*)::int from public.comment_reactions where task_id = sectest.id('PT')), 0, '... nor reactions on it');
select is((select count(*)::int from public.nodes where id in (sectest.id('P'), sectest.id('PL'), sectest.id('FPL'))), 0, '... nor the private nodes themselves');
select is((select count(*)::int from public.custom_fields where id = sectest.id('FP')), 0, '... nor fields scoped to the private space');
select is((select count(*)::int from public.search_workspace(sectest.id('ws'), 'Quixotic')), 0, 'search does not leak a private task to a member without access');

select sectest.login('mem');
select is((select count(*)::int from public.tasks where id = sectest.id('PT')), 1, 'member with a grant reads the private task');
select is((select count(*)::int from public.search_workspace(sectest.id('ws'), 'Quixotic')), 1, '... and finds it in search');

select sectest.login('gst');
select is((select count(*)::int from public.tasks where list_id in (sectest.id('L2'), sectest.id('L3'), sectest.id('PL'))), 0, 'guest reads no tasks outside the shared list');
select is((select count(*)::int from public.comments where task_id = sectest.id('T2')), 0, 'guest reads no comments outside the grant');
select is((select count(*)::int from public.events where list_id = sectest.id('L2')), 0, 'guest reads no activity outside the grant');
select is((select count(*)::int from public.attachments where task_id = sectest.id('T2')), 0, 'guest reads no attachments outside the grant');
select is((select count(*)::int from public.comment_reactions where task_id = sectest.id('T2')), 0, 'guest reads no reactions outside the grant');
select is((select count(*)::int from public.views where node_id in (sectest.id('L2'), sectest.id('S'))), 0, 'guest reads no views of other lists or the space');
select is((select count(*)::int from public.list_groups where list_id = sectest.id('L2')), 0, 'guest reads no groups of other lists');
select is((select count(*)::int from public.statuses where scope_id = sectest.id('P')), 0, 'guest reads no statuses of other spaces');
select is((select count(*)::int from public.custom_fields where id in (sectest.id('FL2'), sectest.id('FP'))), 0, 'guest reads no fields scoped elsewhere');
select is((select count(*)::int from public.search_workspace(sectest.id('ws'), 'Sec')), 2, 'guest search finds only the shared list and its task');
select is((select count(*)::int from public.statuses where scope_id = sectest.id('S')), 4, 'guest on one list reads the statuses it inherits from the space');
select is((select count(*)::int from public.tags where space_id = sectest.id('S')), 1, '... the space''s tags');
select is((select count(*)::int from public.custom_fields where id = sectest.id('FS')), 1, '... and the fields scoped to the space');

select sectest.login('out');
select is(
  (select count(*)::int from public.nodes where workspace_id = sectest.id('ws'))
  + (select count(*)::int from public.tasks where workspace_id = sectest.id('ws'))
  + (select count(*)::int from public.comments where workspace_id = sectest.id('ws'))
  + (select count(*)::int from public.events where workspace_id = sectest.id('ws'))
  + (select count(*)::int from public.workspace_members where workspace_id = sectest.id('ws'))
  + (select count(*)::int from public.statuses where workspace_id = sectest.id('ws'))
  + (select count(*)::int from public.profiles where id = sectest.id('own')),
  0, 'an outsider reads nothing in the workspace');
select is((select count(*)::int from public.search_workspace(sectest.id('ws'), 'Sec')), 0, 'an outsider''s search finds nothing');

-- ---------------------------------------------------------------------------------------------
-- 2. Comments, reactions and attachments per role
-- ---------------------------------------------------------------------------------------------

select sectest.login('gst3');
select throws_ok(
  $$ insert into public.comments (task_id, body, body_text) values (sectest.id('T2'), '{"type": "doc"}', 'hi') $$,
  '42501', null, 'a view-only guest cannot comment');
select throws_ok(
  $$ insert into public.comment_reactions (comment_id, emoji) values (sectest.id('C2'), 'eyes') $$,
  '42501', null, 'a view-only guest cannot react');

select sectest.login('gst');
select lives_ok($$ select sectest.comment('Cg', 'T1', 'gst says hi') $$, 'a commenting guest can comment');
select lives_ok($$ insert into public.comment_reactions (comment_id, emoji) values (sectest.id('C1'), 'tada') $$, '... and react');
select throws_ok(
  $$ insert into public.attachments (task_id, name, storage_path) values (sectest.id('T1'), 'x.txt', sectest.id('ws') || '/' || sectest.id('T1') || '/g-x.txt') $$,
  '42501', null, '... but not attach files to the task itself (that needs edit access)');
select lives_ok(
  $$ insert into public.attachments (task_id, comment_id, name, storage_path) values (sectest.id('T1'), sectest.id('Cg'), 'x.txt', sectest.id('ws') || '/' || sectest.id('T1') || '/g-y.txt') $$,
  '... files on their own comment are fine');
select is(sectest.affected($$ update public.comments set body_text = 'edited', resolved_at = now() where id = sectest.id('C1') $$), 0, 'a guest cannot change someone else''s comment');
select is(sectest.affected($$ update public.comments set deleted_at = now() where id = sectest.id('Cg') $$), 1, 'a guest can delete their own comment');

select sectest.login('mem2');
select throws_ok($$ update public.comments set body = '{"type": "doc", "content": []}' where id = sectest.id('C1') $$, '42501', null, 'only the author edits a comment');
select is(sectest.affected($$ update public.comments set resolved_at = now() where id = sectest.id('C1') $$), 1, 'an editor can resolve it');
select is(sectest.affected($$ delete from public.comment_reactions where comment_id = sectest.id('C1') $$), 0, 'nobody removes someone else''s reaction');

-- ---------------------------------------------------------------------------------------------
-- 3. Notifications go only to people who can see the task
-- ---------------------------------------------------------------------------------------------

select sectest.su();
select is(sectest.notes('mem2', 'PT'), 0, 'assigning or mentioning someone without access to a private task notifies nobody');
select is(sectest.notes('mem', 'PT'), 2, 'someone with access hears about the assignment and the mention');
select is(sectest.notes('gst', 'T2'), 0, 'a guest mentioned on a list they cannot see gets nothing');
select is(sectest.notes('gst', 'T1'), 1, 'a guest mentioned on their shared list is notified');

select sectest.login('mem2');
select is((select count(*)::int from public.notifications where user_id <> sectest.id('mem2')), 0, 'people read only their own notifications');
select throws_ok($$ update public.notifications set user_id = sectest.id('mem2') $$, '42501', null, 'notifications cannot be handed to someone else');

select sectest.login('gst3');
select ok((select count(*) from public.events where task_id = sectest.id('T2')) > 0, 'a view-only guest reads the activity of a shared list');

-- ---------------------------------------------------------------------------------------------
-- 4. Following tasks
-- ---------------------------------------------------------------------------------------------

select sectest.login('gst3');
select lives_ok($$ select public.set_watching(sectest.id('T2'), true) $$, 'view access is enough to follow a task');
select sectest.login('mem2');
select throws_ok($$ select public.set_watching(sectest.id('PT'), true) $$, '42501', null, 'nobody follows a task they cannot see');
select sectest.login('out');
select throws_ok($$ select public.set_watching(sectest.id('T1'), true) $$, '42501', null, 'outsiders follow nothing');
select ok(not has_function_privilege('anon', 'public.set_watching(uuid, boolean)', 'execute'), 'signed-out visitors cannot call set_watching');

-- ---------------------------------------------------------------------------------------------
-- 5. Relations, added from either end
-- ---------------------------------------------------------------------------------------------

select sectest.login('gst3');
select lives_ok($$ insert into public.task_relations (from_task_id, to_task_id, kind) values (sectest.id('T1'), sectest.id('T2'), 'blocks') $$,
  'edit access on the "from" task and view access on the other is enough');
select lives_ok($$ insert into public.task_relations (from_task_id, to_task_id, kind) values (sectest.id('T2'), sectest.id('T1'), 'relates') $$,
  '... and so is edit access on the "to" task');
select throws_ok($$ insert into public.task_relations (from_task_id, to_task_id, kind) values (sectest.id('T2'), sectest.id('T2b'), 'blocks') $$,
  '42501', null, 'view access on both ends is not');
select is((select count(*)::int from public.task_relations where sectest.id('T1') in (from_task_id, to_task_id)), 2, 'both relations show from either task');
select sectest.login('gst');
select throws_ok($$ insert into public.task_relations (from_task_id, to_task_id, kind) values (sectest.id('T1'), sectest.id('T2'), 'relates') $$,
  '42501', null, 'a guest cannot link to a task outside the grant');
select sectest.login('mem2');
select throws_ok($$ insert into public.task_relations (from_task_id, to_task_id, kind) values (sectest.id('T1'), sectest.id('PT'), 'blocks') $$,
  '42501', null, 'a member cannot link to a private task');

-- ---------------------------------------------------------------------------------------------
-- 6. Views
-- ---------------------------------------------------------------------------------------------

select sectest.login('gst');
select lives_ok($$ insert into public.views (node_id, type, name, is_private) values (sectest.id('L1'), 'list', 'Sec guest view', true) $$, 'a guest can save a private view');
select throws_ok($$ update public.views set is_private = false where name = 'Sec guest view' $$, '42501', null, '... but cannot share it without edit access');
select sectest.login('mem');
select throws_ok($$ update public.views set owner_id = sectest.id('mem') where name = 'Sec mem2 view' $$, '42501', null, 'nobody takes over someone else''s view');
select sectest.login('mem2');
select is(sectest.affected($$ update public.views set name = 'Sec mem2 view!' where name = 'Sec mem2 view' $$), 1, 'an editor renames a shared view');

-- ---------------------------------------------------------------------------------------------
-- 7. Invites
-- ---------------------------------------------------------------------------------------------

select sectest.login('mem');
select throws_ok($$ select public.create_invite(sectest.id('ws'), 'x@orbit.test') $$, '42501', null, 'members cannot invite');
select sectest.login('own');
select throws_ok(
  $$ select public.create_invite(sectest.id('ws'), 'g@orbit.test', 'guest', jsonb_build_array(jsonb_build_object('node_id', sectest.id('L1'), 'perm', 9))) $$,
  '22023', null, 'guest invites take a permission from 1 to 3');
select throws_ok(
  $$ select public.create_invite(sectest.id('ws'), 'g@orbit.test', 'guest', (select jsonb_agg(jsonb_build_object('node_id', sectest.id('L1'), 'perm', 1)) from generate_series(1, 201))) $$,
  '22023', null, 'and share a bounded number of items');

select sectest.anon();
select is(public.invite_preview((select token from sectest.tokens where name = 'live')) ->> 'email', 'sec-inv@orbit.test', 'anyone holding the link previews the invite');
select is(public.invite_preview((select token from sectest.tokens where name = 'expired')) ->> 'expired', 'true', '... and sees when it expired');
select is(public.invite_preview('not-a-token'), null, 'an unknown token previews nothing');

select sectest.login('inv2');
select throws_ok($$ select public.accept_invite((select token from sectest.tokens where name = 'live')) $$, '42501', null, 'an invite only works for the address it was sent to');
select throws_ok($$ select public.accept_invite((select token from sectest.tokens where name = 'expired')) $$, '22023', null, 'an expired invite does not work');
select throws_ok($$ select public.accept_invite('not-a-token') $$, 'P0002', null, 'an unknown token does not work');
select sectest.login('inv');
select lives_ok($$ select public.accept_invite((select token from sectest.tokens where name = 'live')) $$, 'the invitee accepts');
select lives_ok($$ select public.accept_invite((select token from sectest.tokens where name = 'live')) $$, '... and accepting twice is harmless');
select is((select role::text from public.workspace_members where workspace_id = sectest.id('ws') and user_id = sectest.id('inv')), 'member', '... joining with the invited role');
select sectest.login('inv2');
select throws_ok($$ select public.accept_invite((select token from sectest.tokens where name = 'live')) $$, '22023', null, 'a used invite does not work for anyone else');

-- ---------------------------------------------------------------------------------------------
-- 8. Members and roles
-- ---------------------------------------------------------------------------------------------

select sectest.login('mem');
select throws_ok($$ select public.set_member_role(sectest.id('ws'), sectest.id('mem'), 'admin') $$, '42501', null, 'a member cannot make themselves admin');
select throws_ok($$ select public.remove_member(sectest.id('ws'), sectest.id('mem2')) $$, '42501', null, 'a member cannot remove people');
select throws_ok($$ select public.set_member_capacity(sectest.id('ws'), sectest.id('mem2'), '{"1": 60}') $$, '42501', null, '... nor change someone else''s capacity');
select lives_ok($$ select public.set_member_capacity(sectest.id('ws'), sectest.id('mem'), '{"1": 240, "2": 240, "3": 240, "4": 240, "5": 240, "6": 0, "7": 0}') $$, '... but can change their own');
select throws_ok($$ select public.set_member_capacity(sectest.id('ws'), sectest.id('mem'), '{"1": "lots"}') $$, '22023', null, 'capacity is minutes per ISO weekday');
select throws_ok($$ select public.set_member_capacity(sectest.id('ws'), sectest.id('mem'), '{"1": 5000}') $$, '22023', null, '... and a day has 1440 of them');

select sectest.login('gst');
select throws_ok($$ insert into public.access_grants (node_id, user_id, perm) values (sectest.id('L2'), sectest.id('gst'), 3) $$, '42501', null, 'a guest cannot grant themselves access');
select sectest.login('mem');
select throws_ok($$ insert into public.access_grants (node_id, user_id, perm) values (sectest.id('P'), sectest.id('mem2'), 3) $$, '42501', null, 'sharing a private space needs full access to it');
select sectest.login('mem2');
select throws_ok($$ insert into public.workspace_members (workspace_id, user_id, role) values (sectest.id('ws'), sectest.id('out'), 'admin') $$, '42501', null, 'nobody adds members directly');

select sectest.login('adm');
select throws_ok($$ select public.set_member_role(sectest.id('ws'), sectest.id('mem'), 'owner') $$, '42501', null, 'only an owner hands out ownership');
select throws_ok($$ select public.set_member_role(sectest.id('ws'), sectest.id('own'), 'member') $$, '42501', null, 'an admin cannot demote the owner');
select throws_ok($$ select public.remove_member(sectest.id('ws'), sectest.id('own')) $$, '42501', null, 'an admin cannot remove the owner');
select sectest.login('own');
select throws_ok($$ select public.set_member_role(sectest.id('ws'), sectest.id('own'), 'admin') $$, '22023', null, 'the last owner cannot step down');
select throws_ok($$ select public.remove_member(sectest.id('ws'), sectest.id('own')) $$, '22023', null, '... or leave');

select sectest.login('out');
select throws_ok($$ select public.set_member_role(sectest.id('ws'), gen_random_uuid(), 'admin') $$, '42501', null, 'an outsider cannot probe who is a member (roles)');
select throws_ok($$ select public.remove_member(sectest.id('ws'), gen_random_uuid()) $$, '42501', null, 'an outsider cannot probe who is a member (removal)');

-- ---------------------------------------------------------------------------------------------
-- 9. Trash
-- ---------------------------------------------------------------------------------------------

select sectest.login('mem2');
select throws_ok($$ select public.trash_nodes(array[sectest.id('F2')]) $$, '42501', null, 'a member cannot delete a folder holding someone''s private list');
select is((select deleted_at from public.nodes where id = sectest.id('F2')), null, '... and nothing went to Trash');
select lives_ok($$ select public.trash_nodes(array[sectest.id('F3')]) $$, 'a member deletes a folder they can fully see');
select throws_ok($$ select public.purge_batch(sectest.id('b_own')) $$, '42501', null, 'a member cannot purge what someone else deleted');
select throws_ok($$ select public.purge_batch(sectest.id('b_t4')) $$, '42501', null, '... including subtasks someone else deleted earlier that purging would take along');
select sectest.login('own');
select lives_ok($$ select public.purge_batch(sectest.id('b_own')) $$, 'an admin purges anything in Trash');
select throws_ok($$ select public.restore_batch(sectest.id('b_l5')) $$, '22023', null, 'a list cannot come back into a folder that is still in Trash');
select lives_ok($$ select public.remove_member(sectest.id('ws'), sectest.id('mem3')) $$, 'an admin removes a member');
select sectest.su();
select is((select count(*)::int from public.notifications where user_id = sectest.id('mem3') and workspace_id = sectest.id('ws')), 0, '... and their notifications from the workspace go with them');
select sectest.login('mem3');
select throws_ok($$ select public.purge_batch(sectest.id('b_t5')) $$, '42501', null, 'a removed member cannot purge what they once deleted');

-- ---------------------------------------------------------------------------------------------
-- 10. Moving things out of private spaces
-- ---------------------------------------------------------------------------------------------

select sectest.login('mem');
select throws_ok($$ update public.nodes set parent_id = sectest.id('S') where id = sectest.id('PL') $$, '42501', null, 'moving a list out of a private space needs full access');
select is((select count(*)::int from public.nodes where id = sectest.id('PL') and parent_id = sectest.id('P')), 1, '... so it stays put');
select lives_ok($$ update public.nodes set parent_id = sectest.id('PF') where id = sectest.id('PL') $$, 'moving it within the private space is fine');
select sectest.login('own');
select lives_ok($$ update public.nodes set parent_id = sectest.id('S') where id = sectest.id('PL3') $$, 'an admin can move a list out of a private space');

-- ---------------------------------------------------------------------------------------------
-- 11. Repeat rules
-- ---------------------------------------------------------------------------------------------

select sectest.login('mem2');
select throws_ok(
  $$ insert into public.tasks (list_id, title, due_at, recurrence) values (sectest.id('L3'), 'x', now(), '{"freq": "day", "mode": "on_schedule", "tz": "Mars/Olympus"}') $$,
  '22023', null, 'a repeat rule with an unknown time zone is refused');
select throws_ok(
  $$ select public.update_tasks(array[sectest.id('T3')], '{"recurrence": {"freq": "day", "interval": "often"}}') $$,
  '22023', null, 'a repeat rule with a nonsense interval is refused');
select throws_ok(
  $$ select public.update_tasks(array[sectest.id('T3')], '{"recurrence": {"freq": "fortnight", "interval": 1}}') $$,
  '22023', null, '... and so is an unknown frequency');
select lives_ok(
  $$ select public.update_tasks(array[sectest.id('T3')], '{"recurrence": {"freq": "week", "interval": 2, "weekdays": [1, 4], "mode": "on_complete", "tz": "America/New_York", "until": "2027-06-30", "count": 10}}') $$,
  'a sensible repeat rule is accepted');
select sectest.su();
select lives_ok($$ select private.spawn_scheduled_recurrences() $$, 'one broken repeat rule does not stop the scheduler');
select is((select count(*)::int from public.tasks where title = 'Sec good schedule' and workspace_id = sectest.id('ws')), 2, '... which still creates the next occurrence of the others');

-- ---------------------------------------------------------------------------------------------
-- 12. Bounded inputs
-- ---------------------------------------------------------------------------------------------

select sectest.login('mem2');
select throws_ok($$ select public.update_tasks(array(select gen_random_uuid() from generate_series(1, 10001)), '{"priority": 1}') $$, '54000', null, 'update_tasks edits at most 10,000 tasks at a time');
select throws_ok($$ select public.trash_tasks(array(select gen_random_uuid() from generate_series(1, 10001))) $$, '54000', null, 'trash_tasks takes at most 10,000 tasks');
select throws_ok(
  $$ select public.update_tasks(array[sectest.id('T3')], jsonb_build_object('description', jsonb_build_object('type', 'doc', 'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', repeat('x', 2100000)))))) $$,
  '54000', null, 'a description is at most 2 MB');
select ok((select count(*) from public.search_workspace(sectest.id('ws'), 'needle', 100000)) <= 50, 'search returns at most 50 results however many are asked for');
select lives_ok($$ select count(*) from public.search_workspace(sectest.id('ws'), repeat('needle ', 20000)) $$, 'search survives a huge query');
select is((select number from public.update_tasks(array[sectest.id('T3')], '{"number": 1, "workspace_id": "00000000-0000-4000-8000-000000000000", "created_by": null}')),
  (select number from public.tasks where id = sectest.id('T3')), 'update_tasks ignores protected columns');
select throws_ok($$ update public.nodes set workspace_id = gen_random_uuid() where id = sectest.id('L3') $$, '42501', null, 'a node''s workspace cannot be changed');

-- ---------------------------------------------------------------------------------------------
-- 13. Attachments belong to their task
-- ---------------------------------------------------------------------------------------------

select sectest.login('mem2');
select throws_ok(
  $$ insert into public.attachments (task_id, name, storage_path) values (sectest.id('T1'), 'x.txt', sectest.id('ws') || '/' || sectest.id('T2') || '/a-plan.txt') $$,
  '23514', null, 'an attachment cannot point at another task''s file');
select throws_ok(
  $$ insert into public.attachments (task_id, comment_id, name, storage_path) values (sectest.id('T1'), sectest.id('C2'), 'x.txt', sectest.id('ws') || '/' || sectest.id('T1') || '/m-x.txt') $$,
  '23514', null, 'an attachment cannot hang off a comment on another task');
select lives_ok(
  $$ insert into public.attachments (task_id, name, storage_path) values (sectest.id('T1'), 'x.txt', sectest.id('ws') || '/' || sectest.id('T1') || '/m-z.txt') $$,
  'an attachment on its own task is fine');

-- ---------------------------------------------------------------------------------------------
-- 14. Storage
-- ---------------------------------------------------------------------------------------------

select sectest.su();
select ok(
  (select allowed_mime_types @> array['image/png', 'image/jpeg'] and not allowed_mime_types && array['text/html', 'image/svg+xml'] from storage.buckets where id = 'avatars'),
  'the public avatars bucket only takes raster images');
select sectest.login('gst');
select is((select count(*)::int from storage.objects where name like sectest.id('ws') || '/' || sectest.id('T2') || '/%'), 0, 'a guest cannot read files of tasks outside the grant');
select lives_ok(
  $$ insert into storage.objects (bucket_id, name, owner_id) values ('attachments', sectest.id('ws') || '/' || sectest.id('T1') || '/g-file.txt', auth.uid()::text) $$,
  'a commenting guest uploads to their shared task');
select sectest.login('gst3');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner_id) values ('attachments', sectest.id('ws') || '/' || sectest.id('T2') || '/v-file.txt', auth.uid()::text) $$,
  '42501', null, 'a view-only guest cannot upload');
select sectest.login('mem2');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name, owner_id) values ('avatars', sectest.id('mem') || '/me.png', auth.uid()::text) $$,
  '42501', null, 'nobody writes into someone else''s avatar folder');
select sectest.login('own');
select is(sectest.affected($$ delete from public.access_grants where node_id = sectest.id('L1') and user_id = sectest.id('gst') $$), 1, 'an admin revokes the guest''s access');
select sectest.login('gst');
select set_config('storage.allow_delete_query', 'true', true);
select is(sectest.affected($$ delete from storage.objects where bucket_id = 'attachments' and name like '%/g-file.txt' $$), 0, '... after which they cannot delete files they uploaded there');

-- ---------------------------------------------------------------------------------------------
-- 15. Realtime
-- ---------------------------------------------------------------------------------------------

select sectest.login('gst3');
select ok(not private.can_use_topic('task:' || sectest.id('T3')), 'a guest cannot join the channel of a task outside the grant');
select ok(private.can_use_topic('presence:task:' || sectest.id('T1')), '... but joins presence on a shared one');
select sectest.login('mem2');
select ok(not private.can_use_topic('task:' || sectest.id('PT')), 'a member cannot join a private task''s channel');
select ok(not private.can_use_topic('list:' || sectest.id('PL')), '... or a private list''s');
select sectest.login('out');
select ok(not private.can_use_topic('ws:' || sectest.id('ws')), 'an outsider cannot join the workspace channel');
select sectest.login('gst3');
select set_config('realtime.topic', 'list:' || sectest.id('L1'), true);
select throws_ok(
  $$ insert into realtime.messages (topic, extension, payload, event, private) values ('list:' || sectest.id('L1'), 'broadcast', '{}', 'tasks', true) $$,
  '42501', null, 'clients cannot broadcast data messages');
select set_config('realtime.topic', 'presence:list:' || sectest.id('L1'), true);
select lives_ok(
  $$ insert into realtime.messages (topic, extension, payload, event, private) values ('presence:list:' || sectest.id('L1'), 'presence', '{}', 'presence', true) $$,
  '... only presence');

-- ---------------------------------------------------------------------------------------------
-- 16. Schema-wide guarantees
-- ---------------------------------------------------------------------------------------------

select sectest.su();
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity),
  0, 'every public table has row level security');
select is((select count(*)::int from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public'), 0, 'signed-out visitors have no table privileges');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname in ('public', 'private') and p.prosecdef and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')),
  0, 'every security definer function pins its search_path');
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')
     -- deliberately public: invite links, share links, public forms, and the key-gated digest RPCs the Worker calls
     and p.proname not in ('invite_preview', 'public_share', 'public_form', 'submit_form', 'digest_batch', 'digest_unsubscribe')),
  0, 'signed-out visitors can call only the deliberately public functions');
select ok(not has_function_privilege('authenticated', 'private.spawn_scheduled_recurrences()', 'execute'), 'clients cannot run the scheduler');
select ok(not has_function_privilege('authenticated', 'private.purge_old_trash()', 'execute'), '... or empty everyone''s Trash');
select ok(has_function_privilege('authenticated', 'private.my_node_ids(integer)', 'execute'), 'policy helpers stay callable for signed-in users');
select ok(not has_function_privilege('anon', 'private.my_node_ids(integer)', 'execute'), '... and only for them');

-- ---------------------------------------------------------------------------------------------
-- 17. Values that end up in markup
-- ---------------------------------------------------------------------------------------------

select sectest.login('own');
select throws_ok($$ update public.statuses set color = 'url(https://evil.test/x.png)' where scope_id = sectest.id('S') $$, '23514', null, 'colours are hex, not CSS');
select throws_ok(
  $$ insert into public.custom_fields (scope_id, type, name, config) values (sectest.id('S'), 'dropdown', 'x', '{"options": [{"id": "a", "label": "A", "color": "url(x)"}]}') $$,
  '23514', null, '... including dropdown option colours');
select sectest.login('mem2');
select throws_ok($$ update public.profiles set avatar_url = 'javascript:alert(1)' where id = auth.uid() $$, '23514', null, 'an avatar is a web address');
select lives_ok($$ update public.profiles set avatar_url = 'https://example.com/me.png', color = '#123abc' where id = auth.uid() $$, '... and ordinary values still save');

select sectest.su();
select * from finish();
rollback;
