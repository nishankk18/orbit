-- Role matrix over the seed workspace "Acme Inc" (see supabase/seed.sql):
--   alex owner · sam member with access to the private Leadership space · jordan member ·
--   casey guest with comment access to Marketing · olive an outsider created here.
-- Run with `npm run test:db` after `npm run db:reset`.

begin;
create extension if not exists pgtap with schema extensions;
select plan(43);

create schema tests;
grant usage on schema tests to authenticated;

create function tests.login(p_email text) returns void
language plpgsql as $$
declare
  uid uuid;
begin
  reset role;
  select id into uid from auth.users where email = p_email;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', p_email)::text, true);
  execute 'set local role authenticated';
end $$;

create function tests.logout() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '', true);
end $$;

-- Other suites (and the end-to-end tests, which share this database) add their own spaces, lists,
-- fields and tasks to Acme while this runs, so lookups and counts stay inside the three seeded
-- spaces and compare what each role sees with what is actually there.
create function tests.seed_spaces() returns uuid[]
language sql stable security definer as $$
  select array_agg(id) from (
    select distinct on (n.name) n.id
    from public.nodes n join public.workspaces w on w.id = n.workspace_id
    where w.slug = 'acme-inc' and n.parent_id is null and n.name in ('Product', 'Marketing', 'Leadership')
    order by n.name, n.created_at
  ) s
$$;
create function tests.node(p_name text) returns uuid
language sql security definer as $$
  select id from public.nodes
  where name = p_name and (id = any (tests.seed_spaces()) or ancestor_ids[1] = any (tests.seed_spaces()))
  order by created_at limit 1
$$;
create function tests.task(p_title text) returns uuid
language sql security definer as $$
  select t.id from public.tasks t join public.nodes l on l.id = t.list_id
  where t.title = p_title and l.ancestor_ids[1] = any (tests.seed_spaces())
  order by t.created_at limit 1
$$;
/** Lists under the named seed spaces (all three when none are named). */
create function tests.lists(p_spaces text[] default array['Product', 'Marketing', 'Leadership']) returns uuid[]
language sql stable security definer as $$
  select coalesce(array_agg(l.id), '{}') from public.nodes l
  where l.kind = 'list' and l.ancestor_ids[1] = any (select tests.node(x) from unnest(p_spaces) x)
$$;
/** How many tasks really are in those lists (no RLS), to compare with what a role sees. */
create function tests.tasks_in(p_lists uuid[]) returns integer
language sql stable security definer as $$ select count(*)::int from public.tasks where list_id = any (p_lists) $$;
grant execute on all functions in schema tests to authenticated;

select private.seed_user('55555555-5555-4555-8555-555555555555', 'olive@orbit.test', 'Olive Outsider');

-- ---------------------------------------------------------------------------------------------
-- What each role can see
-- ---------------------------------------------------------------------------------------------

select tests.login('alex@orbit.test');
select is((select count(*)::int from public.tasks where list_id = any (tests.lists())), tests.tasks_in(tests.lists()), 'owner sees every task');
select is((select count(*)::int from public.nodes where id = any (tests.seed_spaces())), 3, 'owner sees all three spaces');

select tests.login('sam@orbit.test');
select is((select count(*)::int from public.tasks where list_id = any (tests.lists())), tests.tasks_in(tests.lists()), 'member with a grant sees the private space too');

select tests.login('jordan@orbit.test');
select is((select count(*)::int from public.tasks where list_id = any (tests.lists())), tests.tasks_in(tests.lists(array['Product', 'Marketing'])), 'member without a grant does not see private tasks');
select is((select count(*)::int from public.nodes where name in ('Leadership', 'Hiring')), 0, 'private space and its lists are hidden');
select is((select count(*)::int from public.search_workspace((select id from public.workspaces where slug = 'acme-inc'), 'Hire')), 0, 'search does not leak private tasks');

select tests.login('casey@orbit.test');
select is((select count(*)::int from public.tasks), tests.tasks_in(tests.lists(array['Marketing'])), 'guest sees only the shared space''s tasks');
select is((select count(*)::int from public.nodes where kind = 'list'), cardinality(tests.lists(array['Marketing'])), 'guest sees only the shared lists');
select is((select count(*)::int from public.custom_fields where scope_id = tests.node('Product')), 0, 'guest does not see fields of other spaces');
select is((select count(*)::int from public.events where list_id = tests.node('Q4 Launch')), 0, 'guest reads no activity from other lists');

select tests.login('olive@orbit.test');
select is((select count(*)::int from public.workspaces), 0, 'outsider sees no workspaces');
select is((select count(*)::int from public.tasks), 0, 'outsider sees no tasks');
select is((select count(*)::int from public.profiles where email = 'alex@orbit.test'), 0, 'outsider cannot look people up');

-- ---------------------------------------------------------------------------------------------
-- Writes
-- ---------------------------------------------------------------------------------------------

select tests.login('jordan@orbit.test');
select throws_ok(
  $$ update public.tasks set title = 'sneaky' where title = 'Pricing page' $$,
  '42501', null, 'tasks cannot be updated directly, only through update_tasks'
);
select lives_ok(
  $$ select public.update_tasks(array[tests.task('Pricing page')], '{"title": "Pricing page v2", "priority": 1}') $$,
  'member edits a task through update_tasks'
);
select is((select title from public.tasks where id = tests.task('Pricing page v2')), 'Pricing page v2', 'the edit landed');
select throws_ok(
  $$ select public.update_tasks(array[tests.task('Draft comp bands')], '{"title": "x"}') $$,
  '42501', null, 'member cannot edit a private task (it is not even visible)'
);
select throws_ok(
  $$ insert into public.tasks (list_id, title) values (tests.node('Hiring'), 'Smuggled') $$,
  '42501', null, 'member cannot create tasks in a private list'
);
select throws_ok(
  $$ select public.trash_nodes(array[tests.node('Product')]) $$,
  '42501', null, 'member cannot delete a space they did not create'
);
select throws_ok(
  $$ select public.create_invite((select id from public.workspaces where slug = 'acme-inc'), 'new@orbit.test') $$,
  '42501', null, 'members cannot invite'
);

select tests.login('casey@orbit.test');
select throws_ok(
  $$ insert into public.tasks (list_id, title) values (tests.node('Campaigns'), 'Guest task') $$,
  '42501', null, 'guest with comment access cannot create tasks'
);
select throws_ok(
  $$ select public.update_tasks(array[tests.task('Product Hunt launch')], '{"priority": 1}') $$,
  '42501', null, 'guest with comment access cannot edit tasks'
);
select lives_ok(
  $$ insert into public.comments (task_id, body, body_text) values (tests.task('Product Hunt launch'), '{"type": "doc"}', 'Happy to help with the launch!') $$,
  'guest with comment access can comment'
);
select throws_ok(
  $$ insert into public.comments (task_id, body, body_text) values (tests.task('Pricing page v2'), '{"type": "doc"}', 'hi') $$,
  '42501', null, 'guest cannot comment on tasks outside the shared space'
);

-- ---------------------------------------------------------------------------------------------
-- Realtime channels
-- ---------------------------------------------------------------------------------------------

select tests.login('casey@orbit.test');
select ok(private.can_use_topic('list:' || tests.node('Campaigns')), 'guest can join a shared list channel');
select ok(not private.can_use_topic('list:' || tests.node('Q4 Launch')), 'guest cannot join other list channels');
select tests.login('jordan@orbit.test');
select ok(not private.can_use_topic('list:' || tests.node('Hiring')), 'member cannot join a private list channel');
select ok(not private.can_use_topic('user:11111111-1111-4111-8111-111111111111'), 'nobody joins someone else''s user channel');
select ok(private.can_use_topic('presence:list:' || tests.node('Bugs')), 'presence follows list access');

-- ---------------------------------------------------------------------------------------------
-- Custom fields, statuses, trash, recurrence
-- ---------------------------------------------------------------------------------------------

select tests.login('alex@orbit.test');
select throws_ok(
  format($$ select public.update_tasks(array[tests.task('Billing webhooks')], '{"custom": {"%s": "xl"}}') $$,
    (select id from public.custom_fields where name = 'Effort' and scope_id = tests.node('Product'))),
  '22023', null, 'a dropdown only takes one of its options'
);
select lives_ok(
  format($$ select public.update_tasks(array[tests.task('Billing webhooks')], '{"custom": {"%s": "s", "%s": null}}') $$,
    (select id from public.custom_fields where name = 'Effort' and scope_id = tests.node('Product')),
    (select id from public.custom_fields where name = 'Customer' and scope_id = tests.node('Product'))),
  'custom values merge; null clears one'
);
select is(
  (select custom from public.tasks where id = tests.task('Billing webhooks')),
  jsonb_build_object((select id from public.custom_fields where name = 'Effort' and scope_id = tests.node('Product')), 's'),
  'only the patched keys changed'
);

select lives_ok($$ select public.set_own_statuses(tests.node('Backlog'), true) $$, 'a list can get its own statuses');
select is((select count(*)::int from public.statuses where scope_id = tests.node('Backlog')), 5, 'they are copied from the space');
select is(
  (select count(*)::int from public.tasks t join public.statuses s on s.id = t.status_id where t.list_id = tests.node('Backlog') and s.scope_id = tests.node('Backlog')),
  8, 'the list''s tasks move onto the copies'
);

select lives_ok($$ select public.trash_tasks(array[tests.task('Launch Orbit 1.0')]) $$, 'trash a task with subtasks');
select is((select count(*)::int from public.tasks where delete_batch = (select delete_batch from public.tasks where id = tests.task('Launch Orbit 1.0'))), 4, 'the task and its three subtasks went to Trash together');
select lives_ok($$ select public.restore_batch((select delete_batch from public.tasks where id = tests.task('Launch Orbit 1.0'))) $$, 'restore the batch');
select is((select count(*)::int from public.tasks where (id = tests.task('Launch Orbit 1.0') or parent_id = tests.task('Launch Orbit 1.0')) and deleted_at is not null), 0, 'everything came back');

select lives_ok(
  $$ select public.update_tasks(array[tests.task('Weekly changelog post')], jsonb_build_object('status_id', (select id from public.statuses where name = 'Done' and scope_id = tests.node('Marketing')))) $$,
  'complete a weekly recurring task'
);
select is(
  (select count(*)::int from public.tasks where title = 'Weekly changelog post' and list_id = any (tests.lists()) and status_category = 'todo'
     and extract(isodow from due_at at time zone 'UTC') = 5
     and due_at > (select due_at from public.tasks where id = tests.task('Weekly changelog post'))),
  1, 'its next occurrence is the following Friday'
);

-- ---------------------------------------------------------------------------------------------
-- Invites
-- ---------------------------------------------------------------------------------------------

select tests.login('alex@orbit.test');
create temp table invite_token on commit drop as
  select public.create_invite((select id from public.workspaces where slug = 'acme-inc'), 'olive@orbit.test', 'guest',
    jsonb_build_array(jsonb_build_object('node_id', tests.node('Bugs'), 'perm', 1))) ->> 'token' as token;
select tests.login('olive@orbit.test');
select lives_ok($$ select public.accept_invite((select token from invite_token)) $$, 'invited guest accepts');
select is((select count(*)::int from public.tasks), tests.tasks_in(array[tests.node('Bugs')]), 'and sees exactly the shared list');

select tests.logout();
select * from finish();
rollback;
