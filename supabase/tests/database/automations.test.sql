-- Automations: every trigger and action, conditions, the loop guard, failures that must not undo
-- the change that set an automation off, the run log cap, and who may see and change automations.
--
--   own owner · mem member · full member with full access to LP · gst guest editing L · out outsider
--   Tree: S ─ L, LA, LB, LB2, LC, LD, LE, LF, LG, LG2, LH, LP, PL (private)      S2 ─ F2 ─ L2x
begin;
create extension if not exists pgtap with schema extensions;
select plan(54);

create schema auto;
grant usage on schema auto to authenticated, anon;
create table auto.ids (name text primary key, id uuid not null);
grant select, insert on auto.ids to authenticated;

create function auto.id(p_name text) returns uuid
language sql stable as $$ select id from auto.ids where name = p_name $$;

create function auto.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := auto.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', (select email from auth.users where id = uid))::text, true);
  execute 'set local role authenticated';
end $$;

/** The test owner (bypasses RLS) acting as a user, so triggers still see an actor. */
create function auto.su(p_key text) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', auto.id(p_key), 'role', 'authenticated')::text, true);
end $$;

create function auto.affected(q text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;

create function auto.node(p_key text, p_parent text, p_kind public.node_kind, p_private boolean default false) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.nodes (workspace_id, parent_id, kind, name, is_private)
  values (auto.id('ws'), auto.id(p_parent), p_kind, 'Auto ' || p_key, p_private)
  returning id into v;
  insert into auto.ids values (p_key, v);
  return v;
end $$;

create function auto.task(p_key text, p_list text, p_priority smallint default 0) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.tasks (list_id, title, priority) values (auto.id(p_list), 'Auto ' || p_key, p_priority) returning id into v;
  insert into auto.ids values (p_key, v);
  return v;
end $$;

create function auto.status(p_name text) returns uuid
language sql stable as $$ select id from public.statuses where scope_id = auto.id('S') and name = p_name $$;

create function auto.rule(p_key text, p_scope text, p_trigger jsonb, p_actions jsonb, p_conditions jsonb default '[]', p_enabled boolean default true) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.automations (scope_node_id, name, trigger, conditions, actions, enabled)
  values (auto.id(p_scope), 'Rule ' || p_key, p_trigger, p_conditions, p_actions, p_enabled)
  returning id into v;
  insert into auto.ids values (p_key, v);
  return v;
end $$;

create function auto.runs(p_key text) returns integer
language sql stable as $$ select run_count from public.automations where id = auto.id(p_key) $$;

grant execute on all functions in schema auto to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Fixture
-- ---------------------------------------------------------------------------------------------

insert into auto.ids values
  ('own', 'b9000000-0000-4000-8000-000000000001'), ('mem', 'b9000000-0000-4000-8000-000000000002'),
  ('full', 'b9000000-0000-4000-8000-000000000003'), ('gst', 'b9000000-0000-4000-8000-000000000004'),
  ('out', 'b9000000-0000-4000-8000-000000000005');
select private.seed_user(id, 'auto-' || name || '@orbit.test', 'Auto ' || name) from auto.ids;

select auto.su('own');
insert into auto.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Auto Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id'), ('L', 'list_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
select auto.id('ws'), auto.id(k), r::public.workspace_role
from (values ('mem', 'member'), ('full', 'member'), ('gst', 'guest')) v(k, r);

select auto.node(k, 'S', 'list') from unnest(array['LA', 'LB', 'LB2', 'LC', 'LD', 'LE', 'LF', 'LG', 'LG2', 'LH', 'LP']) k;
select auto.node('PL', 'S', 'list', true), auto.node('S2', null, 'space'), auto.node('F2', 'S2', 'folder'), auto.node('L2x', 'F2', 'list');
insert into public.access_grants (node_id, user_id, perm) values (auto.id('LP'), auto.id('full'), 4), (auto.id('L'), auto.id('gst'), 3);
insert into public.tags (space_id, name) values (auto.id('S'), 'auto-tag');
insert into auto.ids select 'tag', id from public.tags where space_id = auto.id('S') and name = 'auto-tag';

-- ---------------------------------------------------------------------------------------------
-- Who may create, see and change automations
-- ---------------------------------------------------------------------------------------------

select auto.login('mem');
select throws_ok(
  $$ insert into public.automations (scope_node_id, name, trigger, actions) values (auto.id('S'), 'Nope', '{"type": "task_created"}', '[{"type": "set_priority", "priority": 1}]') $$,
  '42501', null, 'a member without full access cannot create automations');

select auto.login('full');
select lives_ok(
  $$ insert into public.automations (scope_node_id, name, trigger, actions, enabled) values (auto.id('LP'), 'Full', '{"type": "task_created"}', '[{"type": "set_priority", "priority": 1}]', false) $$,
  'full access to a list is enough to automate it');
select throws_ok(
  $$ insert into public.automations (scope_node_id, name, trigger, actions) values (auto.id('LP'), 'Away', '{"type": "task_created"}', jsonb_build_array(jsonb_build_object('type', 'move_to_list', 'list_id', auto.id('PL')))) $$,
  '22023', 'Choose a list you can edit to move tasks to.', '... but not to move tasks into a list they cannot reach');

select auto.su('own');
select auto.rule('A', 'LA', '{"type": "task_created"}', jsonb_build_array(
  jsonb_build_object('type', 'add_assignee', 'user_id', auto.id('mem')),
  jsonb_build_object('type', 'add_tag', 'tag_id', auto.id('tag')),
  '{"type": "set_priority", "priority": 2}'::jsonb,
  '{"type": "add_comment", "text": "Welcome aboard"}'::jsonb,
  '{"type": "create_subtask", "title": "Check the brief"}'::jsonb));

select auto.login('mem');
select is((select count(*)::integer from public.automations where id = auto.id('A')), 1, 'members who can edit the list see its automations');
select is(auto.affected($$ update public.automations set enabled = false where id = auto.id('A') $$), 0, '... but cannot switch them off');
select is(auto.affected($$ delete from public.automations where id = auto.id('A') $$), 0, '... or delete them');

select auto.login('gst');
select is((select count(*)::integer from public.automations where id = auto.id('A')), 0, 'a guest sees no automations outside what they can edit');
select auto.login('out');
select is((select count(*)::integer from public.automations), 0, 'outsiders see none');

select auto.login('own');
select throws_ok($$ update public.automations set run_count = 0 where id = auto.id('A') $$, '42501', null, 'run counts are the server''s');
select throws_ok(
  $$ insert into public.automations (scope_node_id, name, trigger, actions) values (auto.id('LA'), 'Bad', '{"type": "task_created"}', '[{"type": "set_priority", "priority": 9}]') $$,
  '22023', 'Choose a priority to set.', 'actions are validated');
select throws_ok(
  $$ insert into public.automations (scope_node_id, name, trigger, actions) values (auto.id('LA'), 'Bad', '{"type": "whenever"}', '[{"type": "set_priority", "priority": 1}]') $$,
  '22023', 'Choose what starts this automation.', 'triggers are validated');
select throws_ok(
  $$ insert into public.automations (scope_node_id, name, trigger, actions) values (auto.id('LA'), 'Bad', '{"type": "task_created"}', '[]') $$,
  '22023', 'Add between 1 and 20 actions.', 'an automation does something');

-- ---------------------------------------------------------------------------------------------
-- Task created: assign, tag, priority, comment, subtask
-- ---------------------------------------------------------------------------------------------

select auto.su('own');
select auto.task('TA', 'LA');
select is((select assignee_ids from public.tasks where id = auto.id('TA')), array[auto.id('mem')], 'add assignee');
select is((select tag_ids from public.tasks where id = auto.id('TA')), array[auto.id('tag')], 'add tag');
select is((select priority from public.tasks where id = auto.id('TA')), 2::smallint, 'set priority');
select ok(exists (
  select 1 from public.comments where task_id = auto.id('TA') and body_text = 'Welcome aboard' and created_by is null and automation_id = auto.id('A')
), 'add comment, signed by the automation');
select is((select count(*)::integer from public.tasks where parent_id = auto.id('TA') and title = 'Check the brief'), 1, 'create subtask');
select is(auto.runs('A'), 1, 'loop guard: the subtask the automation created did not set it off again');
select is((select count(*)::integer from public.automation_runs where automation_id = auto.id('A') and ok), 1, 'the run is logged');

-- Scope: an automation on a space reaches lists in its folders.
select auto.rule('S2rule', 'S2', '{"type": "task_created"}', '[{"type": "add_comment", "text": "From the space"}]');
select auto.task('T2x', 'L2x');
select ok(exists (select 1 from public.comments where task_id = auto.id('T2x') and body_text = 'From the space'), 'automations apply to everything under their scope');

-- ---------------------------------------------------------------------------------------------
-- Status changed: due date, move
-- ---------------------------------------------------------------------------------------------

select auto.rule('B', 'LB', jsonb_build_object('type', 'status_changed', 'status_id', auto.status('In review')), jsonb_build_array(
  '{"type": "set_due", "days": 3}'::jsonb,
  jsonb_build_object('type', 'move_to_list', 'list_id', auto.id('LB2'))));
select auto.task('TB', 'LB'), auto.task('TB2', 'LB');
update public.tasks set status_id = auto.status('In progress') where id = auto.id('TB2');
select is(auto.runs('B'), 0, 'status changed to X ignores other statuses');
update public.tasks set status_id = auto.status('In review') where id = auto.id('TB');
select is((select due_at from public.tasks where id = auto.id('TB')), (((now() at time zone 'UTC')::date + 3)::timestamp at time zone 'UTC'), 'set due date to +N days (all-day)');
select is((select list_id from public.tasks where id = auto.id('TB')), auto.id('LB2'), 'move to list');

-- ---------------------------------------------------------------------------------------------
-- Loop guard between two automations, priority changed, status changed to any done status
-- ---------------------------------------------------------------------------------------------

select auto.rule('C1', 'LC', '{"type": "priority_changed", "priority": 1}', jsonb_build_array(jsonb_build_object('type', 'set_status', 'status_id', auto.status('Done'))));
select auto.rule('C2', 'LC', '{"type": "status_changed", "done": true}', '[{"type": "set_priority", "priority": 4}]');
select auto.task('TC', 'LC'), auto.task('TC2', 'LC');
update public.tasks set priority = 1 where id = auto.id('TC');
select is((select status_category from public.tasks where id = auto.id('TC')), 'done'::public.status_category, 'priority changed sets the status');
select is((select priority from public.tasks where id = auto.id('TC')), 1::smallint, 'loop guard: the status the automation set does not fire the done automation');
select is(auto.runs('C2'), 0, '... which never ran');
update public.tasks set priority = 3 where id = auto.id('TC2');
select is(auto.runs('C1'), 1, 'priority changed to X ignores other priorities');
update public.tasks set status_id = auto.status('Done') where id = auto.id('TC2');
select is((select priority from public.tasks where id = auto.id('TC2')), 4::smallint, 'status changed to any done status fires when a person does it');

-- ---------------------------------------------------------------------------------------------
-- Assignee added: remove assignee, set status
-- ---------------------------------------------------------------------------------------------

select auto.rule('D', 'LD', '{"type": "assignee_added"}', jsonb_build_array(
  jsonb_build_object('type', 'remove_assignee', 'user_id', auto.id('own')),
  jsonb_build_object('type', 'set_status', 'status_id', auto.status('In progress'))));
select auto.task('TD', 'LD');
update public.tasks set assignee_ids = array[auto.id('own')] where id = auto.id('TD');
select is((select assignee_ids from public.tasks where id = auto.id('TD')), '{}'::uuid[], 'assignee added fires (and remove assignee works)');
update public.tasks set assignee_ids = array[auto.id('mem')] where id = auto.id('TD');
select is((select status_id from public.tasks where id = auto.id('TD')), auto.status('In progress'), 'set status');
select is(auto.runs('D'), 2, 'every added assignee is a run');
update public.tasks set assignee_ids = '{}' where id = auto.id('TD');
select is(auto.runs('D'), 2, 'removing an assignee is not adding one');

-- ---------------------------------------------------------------------------------------------
-- Conditions, disabled automations
-- ---------------------------------------------------------------------------------------------

select auto.rule('E', 'LE', '{"type": "task_created"}', jsonb_build_array(jsonb_build_object('type', 'add_tag', 'tag_id', auto.id('tag'))),
  '[{"field": "priority", "op": "is", "value": "1"}, {"field": "assignee", "op": "empty"}]');
select auto.rule('Eoff', 'LE', '{"type": "task_created"}', '[{"type": "add_comment", "text": "Off"}]', '[]', false);
select auto.task('TE1', 'LE', 1::smallint), auto.task('TE2', 'LE', 3::smallint);
select is((select tag_ids from public.tasks where id = auto.id('TE1')), array[auto.id('tag')], 'conditions that hold let the automation run');
select is((select tag_ids from public.tasks where id = auto.id('TE2')), '{}'::uuid[], 'conditions that fail stop it');
select is(auto.runs('E'), 1, '... and it is not counted as a run');
select is(auto.runs('Eoff'), 0, 'disabled automations do not run');

-- ---------------------------------------------------------------------------------------------
-- Due date arrives (pg_cron), once per task
-- ---------------------------------------------------------------------------------------------

select auto.rule('F', 'LF', '{"type": "due_date_arrives"}', '[{"type": "set_priority", "priority": 1}]');
select auto.task('TF', 'LF'), auto.task('TF2', 'LF'), auto.task('TF3', 'LF');
update public.tasks set due_at = now() - interval '1 hour' where id in (auto.id('TF'), auto.id('TF2'));
update public.tasks set due_at = now() + interval '1 day' where id = auto.id('TF3');
update public.tasks set status_id = auto.status('Done') where id = auto.id('TF2');
select is(private.run_due_automations(), 1, 'due date arrives runs for open tasks that are due');
select is((select priority from public.tasks where id = auto.id('TF')), 1::smallint, '... and applies its actions');
select is((select priority from public.tasks where id = auto.id('TF3')), 0::smallint, 'tasks not due yet wait');
select is(private.run_due_automations(), 0, 'once per task and due date');

-- ---------------------------------------------------------------------------------------------
-- A failing action is logged and never undoes the change that set it off
-- ---------------------------------------------------------------------------------------------

select auto.rule('G', 'LG', '{"type": "task_created"}', jsonb_build_array(
  '{"type": "set_priority", "priority": 2}'::jsonb,
  jsonb_build_object('type', 'move_to_list', 'list_id', auto.id('LG2'))));
update public.nodes set deleted_at = now() where id = auto.id('LG2');
select lives_ok($$ select auto.task('TG', 'LG') $$, 'a failing automation does not fail the change');
select is((select priority from public.tasks where id = auto.id('TG')), 0::smallint, '... its earlier actions are rolled back');
select is((select error from public.automation_runs where automation_id = auto.id('G')), 'That list is in Trash. Restore it first.', '... and the error is in the run log');

-- ---------------------------------------------------------------------------------------------
-- Run log keeps the last 100; the runs' visibility follows the automation's
-- ---------------------------------------------------------------------------------------------

select auto.rule('H', 'LH', '{"type": "task_created"}', '[{"type": "set_priority", "priority": 3}]');
insert into public.tasks (list_id, title) select auto.id('LH'), 'Bulk ' || i from generate_series(1, 105) i;
select is(auto.runs('H'), 105, 'no run caps: every task in a bulk insert ran');
select is((select count(*)::integer from public.automation_runs where automation_id = auto.id('H')), 100, 'the log keeps the last 100 runs');

select auto.login('mem');
select ok((select count(*) from public.automation_runs where automation_id = auto.id('H')) = 100, 'members see the runs of automations they can see');
select auto.login('out');
select is((select count(*)::integer from public.automation_runs), 0, 'outsiders see no runs');
select throws_ok($$ insert into public.automation_runs (automation_id, workspace_id, ok) values (auto.id('H'), auto.id('ws'), true) $$, '42501', null, 'nobody writes the log by hand');

-- ---------------------------------------------------------------------------------------------
-- An automation's comment: no person is its actor, and it outlives the automation
-- ---------------------------------------------------------------------------------------------

select auto.su('own');
select auto.node('LK', 'S', 'list');
select auto.rule('K', 'LK', jsonb_build_object('type', 'status_changed', 'status_id', auto.status('In progress')), '[{"type": "add_comment", "text": "Robot note"}]');
select auto.task('TK', 'LK');
update public.tasks set watcher_ids = array[auto.id('own'), auto.id('mem')] where id = auto.id('TK');
update public.tasks set status_id = auto.status('In progress') where id = auto.id('TK');
select is(
  (select array[(actor_id is null)::text, changes ->> 'automation'] from public.events where verb = 'commented' and task_id = auto.id('TK')),
  array['true', 'true'], 'the comment event has no actor and is marked as an automation''s');
select is(
  (select array[(actor_id is null)::text, data -> 'changes' ->> 'automation'] from public.notifications where user_id = auto.id('mem') and kind = 'comment' and task_id = auto.id('TK')),
  array['true', 'true'], 'watchers hear it from the automation, not from the person who set it off');
select ok(exists (select 1 from public.notifications where user_id = auto.id('own') and kind = 'comment' and task_id = auto.id('TK')),
  'the person who set it off hears about it too: they did not write it');
delete from public.automations where id = auto.id('K');
select ok(exists (
  select 1 from public.comments where task_id = auto.id('TK') and body_text = 'Robot note' and created_by is null and automation_id = auto.id('K')
), 'deleting the automation keeps its comments signed by it');
insert into public.comments (task_id, body, body_text) values (auto.id('TK'), '{"type": "doc"}', 'By hand');
select is((select actor_id from public.events where verb = 'commented' and changes ->> 'excerpt' = 'By hand' and task_id = auto.id('TK')), auto.id('own'), 'a person''s comment keeps its actor');

select auto.login('own');
select throws_ok($$ insert into public.comments (task_id, body, body_text, automation_id) values (auto.id('TA'), '{"type": "doc"}', 'Fake', auto.id('A')) $$, '42501', null, 'people cannot post as an automation');

reset role;
select * from finish();
rollback;
