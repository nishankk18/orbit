-- Search that finds everything: comments, checklist items, subtasks and task numbers, ranked with
-- an exact title first, and never past what the reader may see. Builds its own workspace.
--
--   own owner · mem member · gst guest viewing L1 only · out outsider
--   S (space) ─ L1, L2 (lists)
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

create schema srch;
grant usage on schema srch to authenticated;
create table srch.ids (name text primary key, id uuid not null);
grant select on srch.ids to authenticated;

create function srch.id(p_name text) returns uuid
language sql stable as $$ select id from srch.ids where name = p_name $$;

create function srch.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := srch.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', (select email from auth.users where id = uid))::text, true);
  execute 'set local role authenticated';
end $$;

create function srch.su(p_key text) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', srch.id(p_key), 'role', 'authenticated')::text, true);
end $$;

create function srch.task(p_key text, p_list text, p_title text, p_parent text default null) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.tasks (list_id, parent_id, title) values (srch.id(p_list), srch.id(p_parent), p_title) returning id into v;
  insert into srch.ids values (p_key, v);
  return v;
end $$;

/** Search as the logged-in user, as kind:task-key rows (nodes come back as kind:name), sorted. */
create function srch.found(p_query text) returns text[]
language sql as $$
  select coalesce(array_agg(x order by x), '{}') from (
    select r.kind || ':' || coalesce((select name from srch.ids i where i.id = r.id), r.title) as x
    from public.search_workspace(srch.id('ws'), p_query) r
  ) rows
$$;

/** The best hit's key. */
create function srch.top(p_query text) returns text
language sql as $$
  select r.kind || ':' || (select name from srch.ids i where i.id = r.id)
  from public.search_workspace(srch.id('ws'), p_query) r order by r.score desc limit 1
$$;

grant execute on all functions in schema srch to authenticated;

insert into srch.ids values
  ('own', 'a2000000-0000-4000-8000-000000000001'), ('mem', 'a2000000-0000-4000-8000-000000000002'),
  ('gst', 'a2000000-0000-4000-8000-000000000003'), ('out', 'a2000000-0000-4000-8000-000000000004');
select private.seed_user(id, 'srch-' || name || '@orbit.test', 'Srch ' || name) from srch.ids;

select srch.su('own');
insert into srch.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Srch Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
values (srch.id('ws'), srch.id('mem'), 'member'), (srch.id('ws'), srch.id('gst'), 'guest');
with n as (
  insert into public.nodes (workspace_id, parent_id, kind, name)
  values (srch.id('ws'), srch.id('S'), 'list', 'Srch L1'), (srch.id('ws'), srch.id('S'), 'list', 'Srch L2')
  returning id, name
)
insert into srch.ids select substr(name, 6), id from n;
insert into public.access_grants (node_id, user_id, perm) values (srch.id('L1'), srch.id('gst'), 1);

select srch.task('T1', 'L1', 'Shared brief'), srch.task('T2', 'L2', 'Hidden brief'),
  srch.task('SUB', 'L2', 'Kestrel subtask', 'T2'),
  srch.task('EXACT', 'L2', 'Quarterly plan'), srch.task('LONGER', 'L2', 'Quarterly plan quarterly plan review');
insert into public.comments (task_id, body, body_text) values
  (srch.id('T1'), '{"type": "doc"}', 'The zebra crossing is ready'),
  (srch.id('T2'), '{"type": "doc"}', 'Payroll zebra numbers are confidential'),
  (srch.id('T2'), '{"type": "doc"}', 'A second zebra note on the same task'),
  (srch.id('T1'), '{"type": "doc"}', 'Please review this before Friday'),
  (srch.id('T1'), '{"type": "doc"}', 'A long opening sentence that pushes the match along: pelican');
insert into public.comments (task_id, body, body_text) values (srch.id('T1'), '{"type": "doc"}', 'Removed walrus remark');
update public.comments set deleted_at = now() where body_text = 'Removed walrus remark';
with c as (insert into public.checklists (task_id) values (srch.id('T2')) returning id)
insert into public.checklist_items (checklist_id, title) select id, 'Call the zebra vendor' from c;

select srch.login('mem');
select is(srch.found('zebra'), array['checklist:T2', 'comment:T1', 'comment:T2'],
  'a member finds comments and checklist items, one comment hit per task');
select is((select snippet from public.search_workspace(srch.id('ws'), 'crossing') where kind = 'comment'), 'The zebra crossing is ready',
  '... with the matching text as the snippet');
select is((select title from public.search_workspace(srch.id('ws'), 'crossing') where kind = 'comment'), 'Shared brief',
  '... and the parent task''s title');
select is((select array_agg(kind) from public.search_workspace(srch.id('ws'), 'walrus')), null, 'deleted comments are not found');
select is(srch.top('review'), 'task:LONGER', 'a task found by its title ranks above one found by a comment');
select is((select snippet from public.search_workspace(srch.id('ws'), 'pelican') where kind = 'comment'), '… that pushes the match along: pelican',
  'a snippet that starts mid-text begins with an ellipsis');
select is(srch.found('kestrel'), array['task:SUB'], 'subtasks are found');
select is(srch.top('quarterly plan'), 'task:EXACT', 'an exact title match comes first');
select is((srch.top('#' || (select number from public.tasks where id = srch.id('SUB')))), 'task:SUB', 'a task number finds the task');
select is((srch.top('SRCH-' || (select number from public.tasks where id = srch.id('SUB')))), 'task:SUB', '... and so does a task reference');

select srch.login('gst');
select is(srch.found('zebra'), array['comment:T1'], 'a guest finds comments only on tasks they can see');
select is(srch.found('payroll'), '{}'::text[], 'a guest cannot find a comment on a task they cannot see');
select is(srch.found('vendor'), '{}'::text[], '... nor a checklist item on it');
select is(srch.found('hidden'), '{}'::text[], '... nor the task itself');

select srch.login('out');
select is(srch.found('zebra'), '{}'::text[], 'an outsider finds nothing');

reset role;
select ok((select count(*) from pg_indexes where indexname in ('comments_search_idx', 'checklist_items_search_idx')) = 2, 'comments and checklist items are indexed for search');

select * from finish();
rollback;
