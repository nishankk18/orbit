-- Overview dashboard: slipped_task_ids() reports tasks whose due date moved later, and only on
-- lists the caller can read (the events policy, since the function runs as the caller).
--
--   own owner · mem member (not granted the private space P) · gst guest who can view L only
--   · out owner of another workspace.
--   Tree: S ─ L      P (private) ─ PL
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

create schema dash;
grant usage on schema dash to authenticated, anon;
create table dash.ids (name text primary key, id uuid not null);
grant select, insert on dash.ids to authenticated;
grant select on dash.ids to anon;

create function dash.id(p_name text) returns uuid
language sql stable as $$ select id from dash.ids where name = p_name $$;

create function dash.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := dash.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', (select email from auth.users where id = uid))::text, true);
  execute 'set local role authenticated';
end $$;

create function dash.su(p_key text) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', dash.id(p_key), 'role', 'authenticated')::text, true);
end $$;

create function dash.task(p_key text, p_list text, p_due timestamptz) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.tasks (list_id, title, due_at) values (dash.id(p_list), 'Dash ' || p_key, p_due) returning id into v;
  insert into dash.ids values (p_key, v);
  return v;
end $$;

create function dash.slipped(p_lists text[]) returns uuid[]
language sql as $$
  select coalesce(array_agg(s order by s), '{}')
  from public.slipped_task_ids((select array_agg(dash.id(k)) from unnest(p_lists) k)) s
$$;

create function dash.ids_of(p_keys text[]) returns uuid[]
language sql stable as $$ select coalesce(array_agg(dash.id(k) order by dash.id(k)), '{}') from unnest(p_keys) k $$;

grant execute on all functions in schema dash to authenticated, anon;

insert into dash.ids values
  ('own', 'b7000000-0000-4000-8000-000000000001'), ('mem', 'b7000000-0000-4000-8000-000000000002'),
  ('out', 'b7000000-0000-4000-8000-000000000003'), ('gst', 'b7000000-0000-4000-8000-000000000004');
select private.seed_user(id, 'dash-' || name || '@orbit.test', 'Dash ' || name) from dash.ids;

select dash.su('own');
insert into dash.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Dash Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id'), ('L', 'list_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role) values ((select dash.id('ws')), dash.id('mem'), 'member'), ((select dash.id('ws')), dash.id('gst'), 'guest');
insert into public.access_grants (node_id, user_id, perm) values (dash.id('L'), dash.id('gst'), 1);
insert into public.nodes (workspace_id, parent_id, kind, name, is_private) values (dash.id('ws'), null, 'space', 'Dash P', true);
insert into dash.ids select 'P', id from public.nodes where workspace_id = dash.id('ws') and name = 'Dash P';
insert into public.nodes (workspace_id, parent_id, kind, name) values (dash.id('ws'), dash.id('P'), 'list', 'Dash PL');
insert into dash.ids select 'PL', id from public.nodes where workspace_id = dash.id('ws') and name = 'Dash PL';

select dash.task('late', 'L', '2026-11-10'), dash.task('early', 'L', '2026-11-10'), dash.task('fresh', 'L', null),
  dash.task('hidden', 'PL', '2026-11-10');
select count(*) from public.update_tasks(array[dash.id('late'), dash.id('hidden')], '{"due_at": "2026-11-20T00:00:00Z"}');
select count(*) from public.update_tasks(array[dash.id('early')], '{"due_at": "2026-11-05T00:00:00Z"}');
select count(*) from public.update_tasks(array[dash.id('fresh')], '{"due_at": "2026-11-20T00:00:00Z"}');

select dash.login('own');
select is(dash.slipped(array['L', 'PL']), dash.ids_of(array['late', 'hidden']), 'a due date moved later is a slip; moved earlier or newly set is not');
select is(dash.slipped(array['L']), dash.ids_of(array['late']), 'only the lists asked for count');
select is(dash.slipped(array[]::text[]), '{}'::uuid[], 'no lists, no slips');

select dash.login('mem');
select is(dash.slipped(array['L', 'PL']), dash.ids_of(array['late']), 'a member without access to the private list sees only the slips they can read');

select dash.login('gst');
select is(dash.slipped(array['L', 'PL']), dash.ids_of(array['late']), 'a guest sees slips only on the list shared with them');

select dash.login('out');
select is(dash.slipped(array['L', 'PL']), '{}'::uuid[], 'someone outside the workspace sees nothing');

reset role;
set local role anon;
select throws_ok($$ select * from public.slipped_task_ids(array[]::uuid[]) $$, '42501', null, 'signed-out callers cannot run it');

select dash.login('own');
reset role;
-- An old slip falls outside the window.
update public.events set created_at = now() - interval '30 days' where task_id = dash.id('late');
select dash.login('own');
select is(dash.slipped(array['L']), '{}'::uuid[], 'slips older than the window are ignored');
select is((select count(*)::int from public.slipped_task_ids((select array[dash.id('L')]), 60)), 1, '... unless the window is widened');

select * from finish();
rollback;
