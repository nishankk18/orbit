-- Notification controls: preferences RLS, the fan-out respecting types and mutes, replies, due-soon
-- reminders and the digest RPCs (key check, contents, once a day, signed unsubscribe). Builds its own
-- workspace so counts never depend on the seed.
--
--   own owner · mem, mem2 members · out outsider with a workspace of their own
begin;
create extension if not exists pgtap with schema extensions;
select plan(41);

create schema ntf;
grant usage on schema ntf to authenticated, anon;
create table ntf.ids (name text primary key, id uuid not null);
grant select on ntf.ids to authenticated, anon;
create table ntf.vals (name text primary key, val jsonb);
grant select, insert on ntf.vals to authenticated, anon;

create function ntf.id(p_name text) returns uuid
language sql stable as $$ select id from ntf.ids where name = p_name $$;

create function ntf.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := ntf.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

create function ntf.su(p_key text default null) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', case when p_key is null then '' else
    json_build_object('sub', ntf.id(p_key), 'role', 'authenticated')::text end, true);
end $$;

create function ntf.anon() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  execute 'set local role anon';
end $$;

create function ntf.affected(q text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;

create function ntf.task(p_key text, p_due timestamptz default null, p_all_day boolean default false) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.tasks (list_id, title, due_at, due_all_day) values (ntf.id('L0'), 'Ntf ' || p_key, p_due, p_all_day)
  returning id into v;
  insert into ntf.ids values (p_key, v);
  return v;
end $$;

create function ntf.comment(p_key text, p_task text, p_mentions uuid[] default '{}', p_parent text default null) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.comments (task_id, body, body_text, mentions, parent_id)
  values (ntf.id(p_task), '{"type": "doc"}', 'Ntf ' || p_key, p_mentions, ntf.id(p_parent))
  returning id into v;
  insert into ntf.ids values (p_key, v);
  return v;
end $$;

create function ntf.patch(p_task text, p jsonb) returns void
language sql as $$ select null from public.update_tasks(array[ntf.id(p_task)], p) $$;

create function ntf.notes(p_user text, p_task text, p_kind text) returns integer
language sql security definer as $$
  select count(*)::int from public.notifications where user_id = ntf.id(p_user) and task_id = ntf.id(p_task) and kind = p_kind
$$;

/** The digest entry for p_user's address in a digest_batch result, or null. */
create function ntf.digest_for(p_batch jsonb, p_user text) returns jsonb
language sql security definer as $$
  select i from jsonb_array_elements(p_batch -> 'items') i
  where i ->> 'email' = (select email::text from auth.users where id = ntf.id(p_user))
$$;

grant execute on all functions in schema ntf to authenticated, anon;

-- ---------------------------------------------------------------------------------------------
-- Fixture
-- ---------------------------------------------------------------------------------------------

insert into ntf.ids values
  ('own', 'b1000000-0000-4000-8000-000000000001'), ('mem', 'b1000000-0000-4000-8000-000000000002'),
  ('mem2', 'b1000000-0000-4000-8000-000000000003'), ('out', 'b1000000-0000-4000-8000-000000000004');
select private.seed_user(id, 'ntf-' || name || '@orbit.test', 'Ntf ' || name) from ntf.ids;

select ntf.su('own');
insert into ntf.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Ntf Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id'), ('L0', 'list_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
select ntf.id('ws'), ntf.id(k), 'member' from (values ('mem'), ('mem2')) v(k);
select ntf.su('out');
insert into ntf.ids select 'ws_out', (public.create_workspace('Ntf Elsewhere') ->> 'workspace_id')::uuid;

select ntf.su('own');
select ntf.task('T');
select ntf.patch('T', jsonb_build_object('watcher_ids_add', jsonb_build_array(ntf.id('mem'))));
insert into ntf.ids select 'done', id from public.statuses where scope_id = ntf.id('S') and category = 'done' limit 1;
insert into ntf.ids select 'todo', id from public.statuses where scope_id = ntf.id('S') and category <> 'done' order by rank limit 1;

-- ---------------------------------------------------------------------------------------------
-- 1. Preferences belong to their person
-- ---------------------------------------------------------------------------------------------

select ntf.login('mem');
select lives_ok($$ insert into public.notification_prefs (workspace_id, types) values (ntf.id('ws'), '{"status": true}') $$, 'a member saves their preferences');
select is((select user_id from public.notification_prefs), ntf.id('mem'), '... as their own');
select ntf.login('mem2');
select is((select count(*)::int from public.notification_prefs), 0, 'nobody reads someone else''s preferences');
select is(ntf.affected($$ update public.notification_prefs set digest = false $$), 0, '... or changes them');
select is(ntf.affected($$ delete from public.notification_prefs $$), 0, '... or deletes them');
select throws_ok($$ insert into public.notification_prefs (user_id, workspace_id) values (ntf.id('mem'), ntf.id('ws')) $$, '42501', null, 'nobody saves preferences for someone else');
select throws_ok($$ insert into public.notification_prefs (workspace_id) values (ntf.id('ws_out')) $$, '42501', null, '... or for a workspace they are not in');
select ntf.anon();
select throws_ok($$ select count(*) from public.notification_prefs $$, '42501', null, 'signed-out visitors read nothing');

-- ---------------------------------------------------------------------------------------------
-- 2. The fan-out respects types and mutes
-- ---------------------------------------------------------------------------------------------

select ntf.su('own');
select ntf.patch('T', jsonb_build_object('priority', 2));
select is(ntf.notes('mem', 'T', 'priority'), 0, 'field changes on followed tasks are off by default');
select ntf.patch('T', jsonb_build_object('status_id', ntf.id('done')));
select is(ntf.notes('mem', 'T', 'status'), 1, '... and on once the person turns that type on');

select ntf.comment('C1', 'T');
select is(ntf.notes('mem', 'T', 'comment'), 1, 'comments on followed tasks are on by default');

select ntf.su();
update public.notification_prefs set muted_task_ids = array[ntf.id('T')] where user_id = ntf.id('mem');
select ntf.su('own');
select ntf.comment('C2', 'T');
select is(ntf.notes('mem', 'T', 'comment'), 1, 'a muted task stays quiet');
select ntf.comment('C3', 'T', array[ntf.id('mem')]);
select is(ntf.notes('mem', 'T', 'mention'), 1, '... but mentions still come through');
select ntf.patch('T', jsonb_build_object('status_id', ntf.id('todo')));
select is(ntf.notes('mem', 'T', 'status'), 1, '... and its field changes stay quiet too');

select ntf.su();
update public.notification_prefs set muted_task_ids = '{}', muted_node_ids = array[ntf.id('S')] where user_id = ntf.id('mem');
select ntf.su('own');
select ntf.comment('C4', 'T');
select is(ntf.notes('mem', 'T', 'comment'), 1, 'muting a space quiets the tasks in its lists');
select ntf.patch('T', jsonb_build_object('assignee_ids_add', jsonb_build_array(ntf.id('mem'))));
select is(ntf.notes('mem', 'T', 'assigned'), 1, '... but assignments still come through');

select ntf.su();
update public.notification_prefs set muted_node_ids = '{}', types = '{"mention": false, "comment": "yes"}' where user_id = ntf.id('mem');
select ntf.su('own');
select ntf.comment('C5', 'T', array[ntf.id('mem')]);
select is(ntf.notes('mem', 'T', 'mention'), 1, 'a type turned off is off, mentions included');
select ntf.comment('C6', 'T');
select is(ntf.notes('mem', 'T', 'comment'), 2, 'a value that is not a boolean falls back to the default');

-- Replies reach the author of the comment answered.
select ntf.su('mem2');
select ntf.comment('Cm2', 'T');
select ntf.su('own');
select ntf.comment('Creply', 'T', '{}', 'Cm2');
select is(ntf.notes('mem2', 'T', 'reply'), 1, 'a reply notifies the author of the comment it answers');
select is(ntf.notes('mem2', 'T', 'comment'), 0, '... as a reply, not as a comment');

-- ---------------------------------------------------------------------------------------------
-- 3. Due-soon reminders
-- ---------------------------------------------------------------------------------------------

select ntf.task('Dsoon', now() + interval '3 hours'), ntf.task('Dlater', now() + interval '3 days'),
  ntf.task('Ddone', now() + interval '2 hours'), ntf.task('Dday', date_trunc('day', now() at time zone 'UTC') at time zone 'UTC', true),
  ntf.task('Dover', now() - interval '3 days');
select ntf.patch(k, jsonb_build_object('assignee_ids_add', jsonb_build_array(ntf.id('mem2')))) from unnest(array['Dsoon', 'Dlater', 'Ddone', 'Dday', 'Dover']) k;
select ntf.patch('Ddone', jsonb_build_object('status_id', ntf.id('done')));

select ntf.su();
select ok(private.notify_due_soon() >= 2, 'the reminder job runs');
select is(ntf.notes('mem2', 'Dsoon', 'due_soon'), 1, 'an assignee hears about a task due within a day');
select is(ntf.notes('mem2', 'Dday', 'due_soon'), 1, '... and about an all-day task due today');
select is(ntf.notes('mem2', 'Dlater', 'due_soon') + ntf.notes('mem2', 'Ddone', 'due_soon') + ntf.notes('mem2', 'Dover', 'due_soon'), 0, '... not about later, finished or already overdue ones');
select private.notify_due_soon();
select is(ntf.notes('mem2', 'Dsoon', 'due_soon'), 1, '... and only once');
update public.notification_prefs set types = '{"due_soon": false}' where user_id = ntf.id('mem');
select ntf.su('own');
select ntf.patch('Dsoon', jsonb_build_object('assignee_ids_add', jsonb_build_array(ntf.id('mem'))));
select ntf.su();
select private.notify_due_soon();
select is(ntf.notes('mem', 'Dsoon', 'due_soon'), 0, 'reminders turned off stay off');

-- ---------------------------------------------------------------------------------------------
-- 4. Digest
-- ---------------------------------------------------------------------------------------------

-- mem2 is somewhere it is 8am now (the Etc/GMT zones cover every hour); mem is not.
update public.profiles set timezone = (
  select name from pg_timezone_names where name ~ '^Etc/GMT[+-]\d+$' and extract(hour from now() at time zone name) = 8 limit 1
) where id = ntf.id('mem2');
update public.profiles set timezone = (
  select name from pg_timezone_names where name ~ '^Etc/GMT[+-]\d+$' and extract(hour from now() at time zone name) = 14 limit 1
) where id = ntf.id('mem');
insert into ntf.vals select 'key', to_jsonb(key) from private.digest_key;
-- A task deleted since it was assigned drops out of "Newly assigned".
update public.tasks set deleted_at = now() where id = ntf.id('Dlater');

select ntf.anon();
select throws_ok($$ select public.digest_batch('not the key') $$, '42501', null, 'the digest needs the key');
select throws_ok($$ select public.digest_batch(null) $$, '42501', null, '... a missing one included');
select throws_ok($$ select key from private.digest_key $$, '42501', null, 'signed-out visitors cannot read the key');
select throws_ok($$ select private.digest_token(gen_random_uuid(), gen_random_uuid()) $$, '42501', null, '... or sign their own unsubscribe links');
select lives_ok($$ insert into ntf.vals select 'b1', public.digest_batch((select val ->> 0 from ntf.vals where name = 'key'), 500) $$, '... and with it, runs signed out');
select ntf.su();
insert into ntf.vals select 'd', ntf.digest_for(val, 'mem2') from ntf.vals where name = 'b1';
select ok((select (val -> 'overdue' ->> 'total')::int >= 1 from ntf.vals where name = 'd'), 'it lists overdue tasks for someone at 8am');
select ok((select val -> 'overdue' -> 'items' @> jsonb_build_array(jsonb_build_object('title', 'Ntf Dover')) from ntf.vals where name = 'd'), '... by title');
select is((select ntf.digest_for(val, 'mem') from ntf.vals where name = 'b1'), null, 'nobody else''s 8am is now');
select ok((select val -> 'assigned' -> 'items' @> jsonb_build_array(jsonb_build_object('title', 'Ntf Dsoon')) from ntf.vals where name = 'd'), 'it lists newly assigned tasks');
select ok((select not (val -> 'assigned' -> 'items' @> jsonb_build_array(jsonb_build_object('title', 'Ntf Dlater'))) from ntf.vals where name = 'd'), '... but not deleted ones');
select is(ntf.digest_for(public.digest_batch((select val ->> 0 from ntf.vals where name = 'key'), 500), 'mem2'), null, 'one digest a day');

select ntf.anon();
select is(public.digest_unsubscribe((select val ->> 'unsubscribe' from ntf.vals where name = 'd') || '0'), false, 'a tampered unsubscribe link does nothing');
select is(public.digest_unsubscribe(ntf.id('mem') || substr((select val ->> 'unsubscribe' from ntf.vals where name = 'd'), 37)), false, '... nor does one signed for someone else');
select is(public.digest_unsubscribe((select val ->> 'unsubscribe' from ntf.vals where name = 'd')), true, 'the signed link unsubscribes, signed out');
select ntf.su();
select is((select digest from public.notification_prefs where user_id = ntf.id('mem2') and workspace_id = ntf.id('ws')), false, '... and the digest is off');

select * from finish();
rollback;
