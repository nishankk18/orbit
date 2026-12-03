-- Templates: who can save, see, rename, delete and use them, and what a saved template carries.
-- Builds its own workspace (nothing depends on the seed).
--
--   own owner · mem member · mem2 member without access to the private list SP · gst guest on L
--   · out owner of another workspace.
-- Tree:  S ─ L (tasks), SP (private, mem only)      P (private space, own only)
begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

create schema tpl;
grant usage on schema tpl to authenticated;
create table tpl.ids (name text primary key, id uuid not null);
grant select, insert on tpl.ids to authenticated;

create function tpl.id(p_name text) returns uuid
language sql stable as $$ select id from tpl.ids where name = p_name $$;

create function tpl.login(p_key text) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tpl.id(p_key), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

create function tpl.su(p_key text default null) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', case when p_key is null then '' else json_build_object('sub', tpl.id(p_key), 'role', 'authenticated')::text end, true);
end $$;

create function tpl.affected(q text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on all functions in schema tpl to authenticated;

insert into tpl.ids values
  ('own', 'b5000000-0000-4000-8000-000000000001'), ('mem', 'b5000000-0000-4000-8000-000000000002'),
  ('mem2', 'b5000000-0000-4000-8000-000000000003'), ('gst', 'b5000000-0000-4000-8000-000000000004'),
  ('out', 'b5000000-0000-4000-8000-000000000005');
select private.seed_user(id, 'tpl-' || name || '@orbit.test', 'Tpl ' || name) from tpl.ids;

select tpl.su('own');
insert into tpl.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Template Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id'), ('L', 'list_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
select tpl.id('ws'), tpl.id(k), r::public.workspace_role
from (values ('mem', 'member'), ('mem2', 'member'), ('gst', 'guest')) v(k, r);
insert into tpl.ids select 'P', id from (select gen_random_uuid() as id) x;
insert into public.nodes (id, workspace_id, kind, name, is_private) values (tpl.id('P'), tpl.id('ws'), 'space', 'Private', true);
insert into tpl.ids select 'SP', gen_random_uuid();
insert into public.nodes (id, workspace_id, parent_id, kind, name, is_private) values (tpl.id('SP'), tpl.id('ws'), tpl.id('S'), 'list', 'Secret list', true);
insert into public.access_grants (node_id, user_id, perm) values (tpl.id('SP'), tpl.id('mem'), 3), (tpl.id('L'), tpl.id('gst'), 3);

-- L: a group, a dropdown field, a formula over it, a shared view, a task with a subtask and a checklist.
insert into tpl.ids select 'G', gen_random_uuid();
insert into public.list_groups (id, list_id, name) values (tpl.id('G'), tpl.id('L'), 'Phase 1');
insert into tpl.ids select 'F', gen_random_uuid();
insert into public.custom_fields (id, scope_id, type, name, config)
values (tpl.id('F'), tpl.id('L'), 'number', 'Budget', '{}');
insert into public.custom_fields (scope_id, type, name, config)
values (tpl.id('L'), 'formula', 'Double budget', jsonb_build_object('expression', '{' || tpl.id('F') || '} * 2'));
insert into public.views (workspace_id, node_id, type, name, config)
values (tpl.id('ws'), tpl.id('L'), 'board', 'Phase board', jsonb_build_object('groupBy', 'field:' || tpl.id('F')));
insert into tpl.ids select 'T', gen_random_uuid();
insert into public.tasks (id, list_id, title, group_id, due_at, assignee_ids, custom, status_id)
values (tpl.id('T'), tpl.id('L'), 'Write the brief', tpl.id('G'), '2026-11-20T00:00:00Z', array[tpl.id('mem')],
  jsonb_build_object(tpl.id('F'), 100), (select id from public.statuses where scope_id = tpl.id('S') and name = 'In progress'));
insert into public.tasks (list_id, parent_id, title) values (tpl.id('L'), tpl.id('T'), 'Collect references');
insert into tpl.ids select 'CL', gen_random_uuid();
insert into public.checklists (id, task_id, name) values (tpl.id('CL'), tpl.id('T'), 'Before sending');
insert into public.checklist_items (checklist_id, title, done) values (tpl.id('CL'), 'Spell check', true);
insert into public.tasks (list_id, title) values (tpl.id('SP'), 'Secret task');

select tpl.su('out');
select public.create_workspace('Elsewhere');

-- ---------------------------------------------------------------------------------------------
-- Saving
-- ---------------------------------------------------------------------------------------------

select tpl.login('mem');
insert into tpl.ids select 'TL', public.save_template(tpl.id('L'), 'Launch list', 'Our launch plan', false, '2026-11-17');
select is((select kind from public.templates where id = tpl.id('TL')), 'list', 'a member saves a list as a template');

select tpl.su();
select is((select payload #>> '{root,tasks,0,title}' from public.templates where id = tpl.id('TL')), 'Write the brief', 'the payload has the task');
select is((select (payload #>> '{root,tasks,0,due}')::bigint from public.templates where id = tpl.id('TL')), 3 * 86400::bigint, 'due dates are stored relative to the day saved');
select is((select payload #>> '{root,tasks,0,subtasks,0,title}' from public.templates where id = tpl.id('TL')), 'Collect references', '... with subtasks');
select is((select payload #>> '{root,tasks,0,checklists,0,items,0,title}' from public.templates where id = tpl.id('TL')), 'Spell check', '... and checklists');
select ok((select payload #> '{root,tasks,0,assignees}' from public.templates where id = tpl.id('TL')) is null, 'assignees are left out by default');
select is((select payload #>> '{root,tasks,0,status}' from public.templates where id = tpl.id('TL')), 'In progress', 'statuses travel by name');
select is((select jsonb_array_length(payload #> '{root,statuses}') from public.templates where id = tpl.id('TL')), 4, 'a list keeps the workflow it inherits');

select tpl.login('mem');
insert into tpl.ids select 'TK', public.save_template(tpl.id('L'), 'With people', '', true, '2026-11-17');
select tpl.su();
select is((select payload #>> '{root,tasks,0,assignees,0}' from public.templates where id = tpl.id('TK')), tpl.id('mem')::text, 'assignees are kept when asked');

select tpl.login('mem2');
insert into tpl.ids select 'TS', public.save_template(tpl.id('S'), 'Team space', '', false, '2026-11-17');
select tpl.su();
select is(
  (select jsonb_agg(c ->> 'name') from public.templates t, jsonb_array_elements(t.payload #> '{root,children}') c where t.id = tpl.id('TS')),
  '["Getting started"]'::jsonb,
  'a private list the saver cannot open is left out'
);

select tpl.login('gst');
select throws_ok($$ select public.save_template(tpl.id('L'), 'Guest copy') $$, '42501', null, 'guests cannot save templates');
select tpl.login('out');
select throws_ok($$ select public.save_template(tpl.id('L'), 'Stolen') $$, 'P0002', null, 'outsiders cannot save what they cannot see');
select tpl.login('mem');
select throws_ok($$ select public.save_template(tpl.id('L'), '   ') $$, '22023', null, 'a template needs a name');
select throws_ok(
  $$ insert into public.templates (workspace_id, kind, name, payload) values (tpl.id('ws'), 'list', 'Raw', '{}') $$,
  '42501', null, 'templates are not inserted directly'
);

-- ---------------------------------------------------------------------------------------------
-- Seeing, renaming, deleting
-- ---------------------------------------------------------------------------------------------

select tpl.login('mem2');
select is((select count(*)::int from public.templates where workspace_id = tpl.id('ws')), 3, 'members see the workspace''s templates');
select is(tpl.affected($$ update public.templates set name = 'Hijacked' where id = tpl.id('TL') $$), 0, 'members cannot rename someone else''s template');
select is(tpl.affected($$ delete from public.templates where id = tpl.id('TL') $$), 0, '... or delete it');
select tpl.login('gst');
select is((select count(*)::int from public.templates), 0, 'guests see no templates');
select tpl.login('out');
select is((select count(*)::int from public.templates where workspace_id = tpl.id('ws')), 0, 'outsiders see no templates');
select tpl.login('mem');
select is(tpl.affected($$ update public.templates set name = 'Launch plan' where id = tpl.id('TL') $$), 1, 'the author renames their template');
select tpl.login('own');
select is(tpl.affected($$ delete from public.templates where id = tpl.id('TK') $$), 1, 'admins delete any template');

-- ---------------------------------------------------------------------------------------------
-- Using
-- ---------------------------------------------------------------------------------------------

select tpl.login('mem');
insert into tpl.ids select 'NL', public.instantiate_template(tpl.id('ws'), tpl.id('S'), tpl.id('TL'), null, 'Launch copy', false, 'a5', '2026-12-01');
select tpl.su();
select is((select count(*)::int from public.tasks where list_id = tpl.id('NL')), 2, 'using a template rebuilds its tasks and subtasks');
select is((select due_at from public.tasks where list_id = tpl.id('NL') and parent_id is null), '2026-12-04T00:00:00Z'::timestamptz, '... with dates shifted to the new day');
select is(
  (select t.custom ->> (select id::text from public.custom_fields where scope_id = tpl.id('NL') and type = 'number')
   from public.tasks t where t.list_id = tpl.id('NL') and t.parent_id is null),
  '100', '... field values move to the new fields'
);
select ok(
  (select config ->> 'expression' from public.custom_fields where scope_id = tpl.id('NL') and type = 'formula')
    = '{' || (select id from public.custom_fields where scope_id = tpl.id('NL') and type = 'number') || '} * 2',
  '... formulas point at the new fields'
);
select is((select count(*)::int from public.tasks where list_id = tpl.id('NL') and group_id in (select id from public.list_groups where list_id = tpl.id('NL'))), 1, '... tasks keep their groups');
select is((select count(*)::int from public.views where node_id = tpl.id('NL') and config ->> 'groupBy' = 'field:' || (select id from public.custom_fields where scope_id = tpl.id('NL') and type = 'number')), 1, '... views point at the new fields');

select tpl.login('mem2');
select throws_ok($$ select public.instantiate_template(tpl.id('ws'), tpl.id('P'), tpl.id('TL')) $$, 'P0002', null, 'nobody builds inside a private space they cannot see');
select tpl.login('gst');
select throws_ok($$ select public.instantiate_template(tpl.id('ws'), tpl.id('L'), tpl.id('TL')) $$, '42501', null, 'guests cannot use templates');
select tpl.login('out');
select throws_ok($$ select public.instantiate_template(tpl.id('ws'), tpl.id('S'), tpl.id('TL')) $$, '42501', null, 'outsiders cannot use another workspace''s templates');
select throws_ok(
  $$ select public.instantiate_template((select workspace_id from public.workspace_members where user_id = tpl.id('out') limit 1), null, tpl.id('TL')) $$,
  'P0002', null, '... even from their own workspace'
);

-- A gallery payload: a new space with its own workflow, a sample flag and a starter comment.
select tpl.login('mem');
insert into tpl.ids select 'NS', public.instantiate_template(tpl.id('ws'), null, null,
  '{"v": 1, "root": {"kind": "space", "name": "Sample", "sample": true,
    "statuses": [{"name": "Open", "color": "#94a3b8", "category": "todo"}, {"name": "Shipped", "color": "#22c55e", "category": "done"}],
    "children": [{"kind": "list", "name": "Plan", "tasks": [{"title": "Kick off", "status": "Shipped", "due": 0, "comments": ["Welcome!"]}]}]}}'::jsonb,
  null, false, 'a9', '2026-12-01');
select tpl.su();
select is((select array_agg(name order by rank) from public.statuses where scope_id = tpl.id('NS')), array['Open', 'Shipped'], 'a space template replaces the default workflow');
select is((select settings ->> 'sample' from public.nodes where id = tpl.id('NS')), 'true', 'the sample project is marked');
select is((select count(*)::int from public.comments c join public.tasks t on t.id = c.task_id where t.list_id in (select id from public.nodes where parent_id = tpl.id('NS'))), 1, '... and its task has a comment');

-- Every member can read every template, so private items never go into one (review fix).
select tpl.login('mem');
select throws_ok($$ select public.save_template(tpl.id('SP'), 'Secret copy') $$, '22023', null, 'a private list cannot be saved as a template, even by someone who can open it');
insert into tpl.ids select 'TP', public.save_template(tpl.id('S'), 'Space with a secret', '', false, '2026-11-17');
select tpl.su();
select ok(
  not (select payload::text from public.templates where id = tpl.id('TP')) like '%Secret%',
  'a private list is left out of its space''s template even when the saver can open it'
);

select tpl.su();
select * from finish();
rollback;
