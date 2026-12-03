-- Hardening after the security review: a regression case for every hole that
-- 20261008100800_hardening.sql closes, on a workspace this file builds for itself (so nothing
-- depends on the seed, or on what other suites create while this one runs).
--
--   own owner · adm admin, and a member of out's workspace ws2 · mem member granted the private
--   space P · mem2 member · gst guest commenting on L1 · out owner of ws2.
--
-- Tree (ws):   S ─ L1, LM, LX, WL, F ─ LF        S2        P (private) ─ PL
-- Tree (ws2):  SB ─ FB ─ LB
begin;
create extension if not exists pgtap with schema extensions;
select plan(51);

create schema hard;
grant usage on schema hard to authenticated, anon;
create table hard.ids (name text primary key, id uuid not null);
grant select, insert on hard.ids to authenticated;
grant select on hard.ids to anon;

create function hard.id(p_name text) returns uuid
language sql stable as $$ select id from hard.ids where name = p_name $$;

/** Act as a user, the way PostgREST does: their JWT claims and the authenticated role. */
create function hard.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := hard.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', (select email from auth.users where id = uid))::text, true);
  execute 'set local role authenticated';
end $$;

/** Back to the test owner (bypasses RLS) with a user's claims, so triggers still see an actor. */
create function hard.su(p_key text default null) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', case when p_key is null then '' else
    json_build_object('sub', hard.id(p_key), 'role', 'authenticated', 'email', (select email from auth.users where id = hard.id(p_key)))::text end, true);
end $$;

create function hard.anon() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  execute 'set local role anon';
end $$;

/** Rows a statement touched: RLS turns forbidden updates into no-ops, not errors. */
create function hard.affected(q text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;

create function hard.node(p_key text, p_parent text, p_kind public.node_kind, p_private boolean default false) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.nodes (workspace_id, parent_id, kind, name, is_private)
  values (hard.id('ws'), hard.id(p_parent), p_kind, 'Hard ' || p_key, p_private)
  returning id into v;
  insert into hard.ids values (p_key, v);
  return v;
end $$;

create function hard.task(p_key text, p_list text) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.tasks (list_id, title) values (hard.id(p_list), 'Hard ' || p_key) returning id into v;
  insert into hard.ids values (p_key, v);
  return v;
end $$;

create function hard.comment(p_key text, p_task text, p_text text, p_mentions uuid[] default '{}') returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.comments (task_id, body, body_text, mentions)
  values (hard.id(p_task), '{"type": "doc"}', p_text, p_mentions)
  returning id into v;
  insert into hard.ids values (p_key, v);
  return v;
end $$;

create function hard.keep(p_key text, p_id uuid) returns uuid
language sql as $$ insert into hard.ids values (p_key, p_id) returning id $$;

grant execute on all functions in schema hard to authenticated, anon;

-- ---------------------------------------------------------------------------------------------
-- Fixture
-- ---------------------------------------------------------------------------------------------

insert into hard.ids values
  ('own', 'b2000000-0000-4000-8000-000000000001'), ('adm', 'b2000000-0000-4000-8000-000000000002'),
  ('mem', 'b2000000-0000-4000-8000-000000000003'), ('mem2', 'b2000000-0000-4000-8000-000000000004'),
  ('gst', 'b2000000-0000-4000-8000-000000000005'), ('out', 'b2000000-0000-4000-8000-000000000006');
select private.seed_user(id, 'hard-' || name || '@orbit.test', 'Hard ' || name) from hard.ids;

select hard.su('own');
insert into hard.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Hard Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id'), ('L0', 'list_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
select hard.id('ws'), hard.id(k), r::public.workspace_role
from (values ('adm', 'admin'), ('mem', 'member'), ('mem2', 'member'), ('gst', 'guest')) v(k, r);

select hard.node('L1', 'S', 'list'), hard.node('LM', 'S', 'list'), hard.node('LX', 'S', 'list'),
  hard.node('WL', 'S', 'list'), hard.node('F', 'S', 'folder'), hard.node('LF', 'F', 'list'),
  hard.node('S2', null, 'space'), hard.node('P', null, 'space', true), hard.node('PL', 'P', 'list');
insert into public.access_grants (node_id, user_id, perm) values
  (hard.id('P'), hard.id('mem'), 3), (hard.id('L1'), hard.id('gst'), 2);

select hard.task('T1', 'L1'), hard.task('T2', 'L1'), hard.task('TM', 'L1'), hard.task('TS', 'LM'),
  hard.task('TW', 'WL'), hard.task('TR', 'LF');
update public.tasks set status_id = (select id from public.statuses where scope_id = hard.id('S') and name = 'In progress') where id = hard.id('TS');
-- mem2 follows TS from here on (after the status change, so that one notified nobody).
update public.tasks set watcher_ids = watcher_ids || hard.id('mem2') where id = hard.id('TS');
update public.tasks set recurrence = '{"freq": "day", "interval": 1}', due_at = now() where id = hard.id('TR');

-- C1 mentions the guest (who is notified) and is assigned to them.
select hard.comment('C1', 'T1', 'Launch date is the 14th', array[hard.id('gst')]);
update public.comments set assignee_id = hard.id('gst') where id = hard.id('C1');
select hard.comment('C2', 'T1', 'Second thought');
select hard.comment('CM', 'TM', 'Budget is 40k');
insert into public.comment_reactions (comment_id, emoji) values (hard.id('CM'), '+1');

insert into public.views (workspace_id, scope, type, name) values (hard.id('ws'), 'everything', 'list', 'Hard team everything');
insert into public.tags (space_id, name) values (hard.id('S'), 'hard-tag');
insert into public.list_groups (list_id, name) values (hard.id('LM'), 'Hard group');
insert into public.custom_fields (scope_id, type, name) values (hard.id('S'), 'text', 'Hard field');

select hard.su('gst');
insert into public.views (workspace_id, scope, type, name, is_private) values (hard.id('ws'), 'everything', 'list', 'Hard guest everything', true);
select hard.su('mem');
insert into public.favorites (workspace_id, target_type, target_id) values (hard.id('ws'), 'node', hard.id('L1'));

-- A second workspace, where adm is only a member and out keeps a list in Trash.
select hard.su('out');
insert into hard.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Hard Other') as j) c,
  (values ('ws2', 'workspace_id'), ('SB', 'space_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role) values (hard.id('ws2'), hard.id('adm'), 'member');
select hard.node('FB', 'SB', 'folder'), hard.node('LB', 'FB', 'list');
select hard.task('TB', 'LB');
select hard.keep('b_out', public.trash_nodes(array[hard.id('LB')]));

-- The folder F (with LF and its repeating task TR) is in Trash.
select hard.su('own');
select hard.keep('b_f', public.trash_nodes(array[hard.id('F')]));

-- ---------------------------------------------------------------------------------------------
-- 1. A task's comments and activity move with it
-- ---------------------------------------------------------------------------------------------

select count(*) from public.update_tasks(array[hard.id('TM')], jsonb_build_object('list_id', hard.id('PL')));
select is((select list_id from public.comments where id = hard.id('CM')), hard.id('PL'), 'a comment moves to its task''s new list');
select is((select list_id from public.comment_reactions where comment_id = hard.id('CM') limit 1), hard.id('PL'), '... and so do reactions on it');
select hard.login('mem2');
select is((select count(*)::int from public.comments where task_id = hard.id('TM')), 0, 'a member without access to the private list no longer reads the moved task''s comments');
select is((select count(*)::int from public.events where task_id = hard.id('TM')), 0, '... nor its activity');
select hard.login('gst');
select is((select count(*)::int from public.comments where task_id = hard.id('TM')), 0, '... and neither does a guest of the list it left');
select hard.login('mem');
select is((select count(*)::int from public.comments where task_id = hard.id('TM')), 1, 'someone with access to the new list reads its comments');
select is((select count(*)::int from public.events where task_id = hard.id('TM') and verb = 'created'), 1, '... and its earlier activity');

-- ---------------------------------------------------------------------------------------------
-- 2. Comments: the author edits, the author or full access deletes, and deleting removes the text
-- ---------------------------------------------------------------------------------------------

select hard.login('mem2');
select throws_ok($$ update public.comments set deleted_at = now() where id = hard.id('C1') $$, '42501', null, 'an editor cannot delete someone else''s comment');
select throws_ok($$ update public.comments set body_text = 'rewritten' where id = hard.id('C1') $$, '42501', null, '... nor rewrite its text');
select throws_ok($$ update public.comments set mentions = array[hard.id('mem2')] where id = hard.id('C1') $$, '42501', null, '... nor its mentions');
select is(hard.affected($$ update public.comments set resolved_at = now() where id = hard.id('C1') $$), 1, '... but can still resolve it');
select hard.login('gst');
select throws_ok($$ update public.comments set deleted_at = now() where id = hard.id('C1') $$, '42501', null, 'the person a comment is assigned to cannot delete it');
select hard.login('own');
select lives_ok(
  $$ update public.comments set body = '{"type": "doc", "content": [{"type": "paragraph"}]}', body_text = 'Second thought, edited', mentions = '{}' where id = hard.id('C2') $$,
  'the author still edits their comment');
select hard.login('adm');
select is(hard.affected($$ update public.comments set deleted_at = now() where id = hard.id('C2') $$), 1, 'an admin deletes anyone''s comment');
select hard.login('own');
select is(hard.affected($$ update public.comments set deleted_at = now() where id = hard.id('C1') $$), 1, 'the author deletes their own');
select is((select body_text from public.comments where id = hard.id('C1')), '', 'a deleted comment''s text is gone');
select is((select body from public.comments where id = hard.id('C1')), '{"type": "doc", "content": []}'::jsonb, '... and its rich text');
select is((select count(*)::int from public.events where entity_id = hard.id('C1') and changes ? 'excerpt'), 0, '... and its excerpt in the activity');
select throws_ok($$ update public.comments set deleted_at = null where id = hard.id('C1') $$, '22023', null, 'a deleted comment stays deleted');
select hard.login('gst');
select is((select count(*)::int from public.notifications where comment_id = hard.id('C1') and data -> 'changes' ? 'excerpt'), 0, '... and its excerpt leaves notifications');
select is((select count(*)::int from public.notifications where comment_id = hard.id('C1')), 1, '... which stay, without it');

-- ---------------------------------------------------------------------------------------------
-- 3. Nothing lands in Trash through the back door
-- ---------------------------------------------------------------------------------------------

select hard.login('mem');
select throws_ok(
  $$ select count(*) from public.update_tasks(array[hard.id('T2')], jsonb_build_object('list_id', hard.id('LF'))) $$,
  '22023', null, 'tasks cannot be moved into a list that is in Trash');
select throws_ok($$ insert into public.tasks (list_id, title) values (hard.id('LF'), 'Hard ghost') $$, '22023', null, '... or created there');
select throws_ok($$ insert into public.nodes (parent_id, kind, name) values (hard.id('F'), 'list', 'Hard ghost list') $$, '22023', null, 'lists cannot be created in a folder that is in Trash');
select throws_ok($$ update public.nodes set parent_id = hard.id('F') where id = hard.id('LX') $$, '22023', null, '... or moved into one');
select hard.login('own');
select lives_ok(
  $$ select count(*) from public.update_tasks(array[hard.id('TR')], jsonb_build_object('status_id', (select id from public.statuses where scope_id = hard.id('S') and name = 'Done'))) $$,
  'completing a repeating task that is in Trash still works');
select is((select count(*)::int from public.tasks where list_id = hard.id('LF') and deleted_at is null), 0, '... without creating its next occurrence in Trash');
select lives_ok($$ select public.restore_batch(hard.id('b_f')) $$, 'restoring the folder still works');
select is((select count(*)::int from public.tasks where id = hard.id('TR') and deleted_at is null), 1, '... and brings its tasks back');

-- ---------------------------------------------------------------------------------------------
-- 4. Where structure rows live, and what they are, is fixed once they exist
-- ---------------------------------------------------------------------------------------------

select hard.login('mem');
select throws_ok($$ update public.statuses set id = gen_random_uuid() where scope_id = hard.id('S2') and name = 'In review' $$, '42501', null, 'a status keeps its id');
select throws_ok($$ update public.statuses set scope_id = hard.id('S2') where scope_id = hard.id('S') and name = 'In review' $$, '42501', null, '... and its place');
select throws_ok($$ update public.tags set space_id = hard.id('S2') where name = 'hard-tag' $$, '42501', null, 'a tag stays in its space');
select throws_ok($$ update public.list_groups set list_id = hard.id('L1') where name = 'Hard group' $$, '42501', null, 'a group stays in its list');
select throws_ok($$ update public.custom_fields set type = 'number' where name = 'Hard field' $$, '42501', null, 'a field keeps its type');
select throws_ok($$ update public.favorites set target_id = hard.id('L0') where target_id = hard.id('L1') $$, '42501', null, 'a favourite keeps its target');
select lives_ok(
  $$ update public.statuses set name = 'Reviewing', color = '#123456', category = 'active', rank = 'a2' where scope_id = hard.id('S2') and name = 'In review' $$,
  'statuses are still renamed, recoloured, recategorised and reordered');
select lives_ok($$ update public.tags set name = 'hard-tag-2', color = '#abcdef' where name = 'hard-tag' $$, '... tags renamed and recoloured');
select lives_ok($$ update public.list_groups set name = 'Hard group 2', color = '#abcdef', rank = 'a5' where name = 'Hard group' $$, '... groups too');
select lives_ok(
  $$ update public.custom_fields set name = 'Hard field 2', description = 'x', config = '{}', rank = 'a3', scope_id = hard.id('S2') where name = 'Hard field' $$,
  '... fields edited, and moved to another place');
select lives_ok($$ update public.favorites set rank = 'b0' where target_id = hard.id('L1') $$, '... and favourites reordered');

-- ---------------------------------------------------------------------------------------------
-- 5. A list moved to another space takes up that space's statuses
-- ---------------------------------------------------------------------------------------------

select lives_ok($$ update public.nodes set parent_id = hard.id('S2') where id = hard.id('LM') $$, 'a member moves a list to another space');
select is(
  (select s.name || ' in ' || case when s.scope_id = hard.id('S2') then 'S2' else 'elsewhere' end
   from public.tasks t join public.statuses s on s.id = t.status_id where t.id = hard.id('TS')),
  'In progress in S2', '... and its tasks take the new space''s status of the same name');
select hard.su();
select is((select count(*)::int from public.notifications where user_id = hard.id('mem2') and task_id = hard.id('TS')), 0, '... without notifying their watchers');

-- ---------------------------------------------------------------------------------------------
-- 6. Shared Everything views belong to the team, not to guests
-- ---------------------------------------------------------------------------------------------

select hard.login('gst');
select is((select count(*)::int from public.views where node_id is null and workspace_id = hard.id('ws')), 1, 'a guest reads only their own Everything views');
select hard.login('mem2');
select is((select count(*)::int from public.views where name = 'Hard team everything'), 1, 'members read the team''s shared Everything views');

-- ---------------------------------------------------------------------------------------------
-- 7. Purging stays inside the workspaces you administer
-- ---------------------------------------------------------------------------------------------

select hard.login('adm');
select hard.keep('b_mix', public.trash_nodes(array[hard.id('WL'), hard.id('FB')]));
select throws_ok($$ select public.purge_batch(hard.id('b_mix')) $$, '42501', null,
  'an admin of one workspace cannot purge a batch that takes someone else''s Trash in another workspace along');
select hard.su();
select is((select count(*)::int from public.nodes where id = hard.id('LB')), 1, '... so that Trash is intact');

-- ---------------------------------------------------------------------------------------------
-- 8. Privileges row level security cannot see
-- ---------------------------------------------------------------------------------------------

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace, (values ('anon'), ('authenticated')) r(role)
   where n.nspname = 'public' and c.relkind in ('r', 'p')
     and (has_table_privilege(r.role, c.oid, 'TRUNCATE') or has_table_privilege(r.role, c.oid, 'TRIGGER') or has_table_privilege(r.role, c.oid, 'REFERENCES'))),
  0, 'clients cannot truncate public tables (TRUNCATE skips row level security) or hang triggers and foreign keys on them');
create table public.hard_probe (id integer);
select ok(not has_table_privilege('authenticated', 'public.hard_probe', 'TRUNCATE'), '... including tables added later');
drop table public.hard_probe;

-- ---------------------------------------------------------------------------------------------
-- 9. Invite tokens are short
-- ---------------------------------------------------------------------------------------------

select hard.anon();
select is(public.invite_preview(repeat('x', 1000000)), null, 'an oversized invite token previews nothing');
select hard.login('mem2');
select throws_ok($$ select public.accept_invite(repeat('x', 1000000)) $$, 'P0002', null, '... and accepts nothing');

select hard.su();
select * from finish();
rollback;
