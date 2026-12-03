-- Intake forms: who can manage them, what a signed-out visitor can reach, and how submit_form()
-- validates, rate limits and turns a response into a task. Builds its own workspace.
--
--   own owner · mem member · gst guest commenting on L1 · out owner of another workspace.
--   Tree: S ─ L1     S2 (field FX lives here, out of L1's reach)
begin;
create extension if not exists pgtap with schema extensions;
select plan(52);

create schema formt;
grant usage on schema formt to authenticated, anon;
create table formt.ids (name text primary key, id uuid not null);
grant select on formt.ids to authenticated, anon;

create function formt.id(p_name text) returns uuid
language sql stable as $$ select id from formt.ids where name = p_name $$;

create function formt.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := formt.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', (select email from auth.users where id = uid))::text, true);
  execute 'set local role authenticated';
end $$;

create function formt.su(p_key text default null) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', case when p_key is null then '' else
    json_build_object('sub', formt.id(p_key), 'role', 'authenticated')::text end, true);
end $$;

create function formt.anon() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  execute 'set local role anon';
end $$;

create function formt.token(p_key text) returns text
language sql stable security definer as $$ select public_token from public.forms where id = formt.id(p_key) $$;

grant execute on all functions in schema formt to authenticated, anon;

-- ---------------------------------------------------------------------------------------------
-- Fixture
-- ---------------------------------------------------------------------------------------------

insert into formt.ids values
  ('own', 'f0000000-0000-4000-8000-000000000001'), ('mem', 'f0000000-0000-4000-8000-000000000002'),
  ('gst', 'f0000000-0000-4000-8000-000000000003'), ('out', 'f0000000-0000-4000-8000-000000000004');
select private.seed_user(id, 'formt-' || name || '@orbit.test', 'Form ' || name) from formt.ids;

select formt.su('own');
insert into formt.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Form Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id'), ('L0', 'list_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
values (formt.id('ws'), formt.id('mem'), 'member'), (formt.id('ws'), formt.id('gst'), 'guest');

with n as (insert into public.nodes (workspace_id, parent_id, kind, name) values (formt.id('ws'), formt.id('S'), 'list', 'Requests') returning id)
insert into formt.ids select 'L1', id from n;
with n as (insert into public.nodes (workspace_id, parent_id, kind, name) values (formt.id('ws'), null, 'space', 'Elsewhere') returning id)
insert into formt.ids select 'S2', id from n;
insert into public.access_grants (node_id, user_id, perm) values (formt.id('L1'), formt.id('gst'), 2);

with f as (insert into public.custom_fields (workspace_id, scope_id, type, name, config) values
  (formt.id('ws'), formt.id('S'), 'dropdown', 'Team', '{"options": [{"id": "o1", "label": "Design", "color": "#6366f1"}]}'),
  (formt.id('ws'), formt.id('S'), 'number', 'Budget', '{}'),
  (formt.id('ws'), formt.id('S'), 'email', 'Contact', '{}'),
  (formt.id('ws'), formt.id('S'), 'date', 'Launch', '{}'),
  (formt.id('ws'), formt.id('S2'), 'text', 'Elsewhere', '{}'),
  (formt.id('ws'), formt.id('S'), 'formula', 'Score', '{"expression": "1"}')
  returning id, name)
insert into formt.ids select 'F_' || name, id from f;

select formt.su();
select formt.su('own');
with f as (insert into public.forms (list_id, name, fields, default_assignee, submit_message) values
  (formt.id('L1'), 'Design requests', jsonb_build_array(
    jsonb_build_object('builtin', 'title', 'label', 'What do you need?'),
    jsonb_build_object('builtin', 'description', 'label', 'Details'),
    jsonb_build_object('builtin', 'priority', 'label', 'Priority'),
    jsonb_build_object('builtin', 'due', 'label', 'Needed by'),
    jsonb_build_object('field_id', formt.id('F_Team'), 'label', 'Team'),
    jsonb_build_object('field_id', formt.id('F_Budget'), 'label', 'Budget', 'required', true),
    jsonb_build_object('field_id', formt.id('F_Contact'), 'label', 'Email'),
    jsonb_build_object('field_id', formt.id('F_Launch'), 'label', 'Launch'),
    jsonb_build_object('field_id', formt.id('F_Elsewhere'), 'label', 'Out of reach'),
    jsonb_build_object('field_id', formt.id('F_Score'), 'label', 'Formula')
  ), formt.id('mem'), 'Thanks, we will be in touch.')
  returning id)
insert into formt.ids select 'FORM', id from f;
with f as (insert into public.forms (list_id, name, enabled) values (formt.id('L1'), 'Closed form', false) returning id)
insert into formt.ids select 'OFF', id from f;
with f as (insert into public.forms (list_id, name) values (formt.id('L1'), 'No assignee') returning id)
insert into formt.ids select 'BARE', id from f;
select formt.su();

-- ---------------------------------------------------------------------------------------------
-- 1. Managing forms
-- ---------------------------------------------------------------------------------------------

select formt.login('mem');
select is((select count(*)::int from public.forms where list_id = formt.id('L1')), 3, 'a member who can edit the list sees its forms');
select ok((select public_token from public.forms where id = formt.id('FORM')) ~ '^[0-9a-f]{32}$', '... with a 32-character random token');
select is((select created_by from public.forms where id = formt.id('FORM')), formt.id('own'), '... and its author');
select lives_ok($$ update public.forms set enabled = true where id = formt.id('OFF') $$, 'an editor can switch a form on');
select throws_ok($$ update public.forms set public_token = 'mine' where id = formt.id('FORM') $$, '42501', null, '... but not choose its token');
select throws_ok($$ insert into public.forms (list_id, name, public_token) values (formt.id('L1'), 'x', 'guess') $$, '42501', null, '... even when creating one');
select throws_ok($$ insert into public.forms (list_id, name) values (formt.id('S'), 'On a space') $$, '23514', 'Forms belong to lists.', 'forms only live on lists');
update public.forms set enabled = false where id = formt.id('OFF');

select formt.login('gst');
select is((select count(*)::int from public.forms), 0, 'a guest who can only comment sees no forms (they hold the link)');
select throws_ok($$ insert into public.forms (list_id, name) values (formt.id('L1'), 'Guest form') $$, '42501', null, '... and cannot create one');

select formt.login('out');
select is((select count(*)::int from public.forms where workspace_id = formt.id('ws')), 0, 'an outsider sees no forms');
select throws_ok($$ select count(*) from public.form_submissions $$, '42501', null, '... and no client reads the submissions log');

-- ---------------------------------------------------------------------------------------------
-- 2. What a signed-out visitor can reach
-- ---------------------------------------------------------------------------------------------

select formt.anon();
select throws_ok($$ select count(*) from public.forms $$, '42501', null, 'anon cannot read the forms table');
select throws_ok($$ select count(*) from public.nodes $$, '42501', null, '... or lists');
select throws_ok($$ select count(*) from public.tasks $$, '42501', null, '... or tasks');
select throws_ok($$ select count(*) from public.custom_fields $$, '42501', null, '... or fields');
select throws_ok($$ insert into public.form_submissions (form_id) values (formt.id('FORM')) $$, '42501', null, '... or write submissions directly');

select is(public.public_form('not-a-token'), null, 'a wrong token shows nothing');
select is(public.public_form(repeat('a', 100000)), null, '... nor does an oversized one');
select is(public.public_form(formt.token('OFF')), null, 'a disabled form shows nothing');
select is(public.public_form(formt.token('FORM')) ->> 'name', 'Design requests', 'an enabled form shows its name');
select is(
  (select jsonb_agg(q ->> 'label') from jsonb_array_elements(public.public_form(formt.token('FORM')) -> 'questions') q),
  '["What do you need?", "Details", "Priority", "Needed by", "Team", "Budget", "Email", "Launch"]'::jsonb,
  '... and only questions that apply: fields out of the list''s reach and computed ones are dropped');
select ok((public.public_form(formt.token('FORM')) ? 'list_id') is false and (public.public_form(formt.token('FORM')) ? 'workspace_id') is false, '... without ids of the list or workspace');

-- ---------------------------------------------------------------------------------------------
-- 3. Validation
-- ---------------------------------------------------------------------------------------------

select throws_ok($$ select public.submit_form('nope', '{"values": {"title": "x"}}') $$, 'P0002', 'This form is not accepting responses.', 'a bad token is refused');
select throws_ok($$ select public.submit_form(formt.token('OFF'), '{"values": {"title": "x"}}') $$, 'P0002', 'This form is not accepting responses.', 'a disabled form is refused');
select throws_ok(format($$ select public.submit_form(%L, '{"values": {"Budget": 1}}') $$, formt.token('FORM')), '22023', 'What do you need? is required.', 'the title is required');
select throws_ok(format($$ select public.submit_form(%L, '{"values": {"title": "Logo"}}') $$, formt.token('FORM')), '22023', 'Budget is required.', 'a required custom field is required');
select throws_ok(format($$ select public.submit_form(%L, %L) $$, formt.token('FORM'), jsonb_build_object('values', jsonb_build_object('title', 'Logo', formt.id('F_Budget'), 'lots'))), '22023', 'That answer does not fit Budget.', 'a number field rejects text');
select throws_ok(format($$ select public.submit_form(%L, %L) $$, formt.token('FORM'), jsonb_build_object('values', jsonb_build_object('title', 'Logo', formt.id('F_Budget'), 5, formt.id('F_Team'), 'o9'))), '22023', 'That answer does not fit Team.', 'a dropdown rejects an unknown option');
select throws_ok(format($$ select public.submit_form(%L, %L) $$, formt.token('FORM'), jsonb_build_object('values', jsonb_build_object('title', 'Logo', formt.id('F_Budget'), 5, formt.id('F_Contact'), 'not an email'))), '22023', 'Enter a valid email address for Email.', 'an email field checks the address');
select throws_ok(format($$ select public.submit_form(%L, %L) $$, formt.token('FORM'), jsonb_build_object('values', jsonb_build_object('title', 'Logo', formt.id('F_Budget'), 5, 'due', '2026-02-31'))), '22023', 'Enter a valid date for Needed by.', 'an impossible date is refused');
select throws_ok(format($$ select public.submit_form(%L, %L) $$, formt.token('FORM'), jsonb_build_object('values', jsonb_build_object('title', 'Logo', formt.id('F_Budget'), 5, 'priority', 9))), '22023', 'Choose a priority for Priority.', 'priority is 1 to 4');
select throws_ok(format($$ select public.submit_form(%L, %L) $$, formt.token('FORM'), jsonb_build_object('values', jsonb_build_object('title', repeat('x', 70000)))), '22023', null, 'an oversized payload is refused');

-- ---------------------------------------------------------------------------------------------
-- 4. A response becomes a task
-- ---------------------------------------------------------------------------------------------

select is(
  public.submit_form(formt.token('FORM'), jsonb_build_object('values', jsonb_build_object(
    'title', '  New logo  ', 'description', 'Round' || chr(10) || 'Blue', 'priority', 2, 'due', '2026-12-01',
    formt.id('F_Budget'), 1500, formt.id('F_Team'), 'o1', formt.id('F_Contact'), 'pat@example.com', formt.id('F_Launch'), '2027-01-15',
    formt.id('F_Elsewhere'), 'ignored'))),
  '{"message": "Thanks, we will be in touch."}'::jsonb, 'a valid response is accepted with the form''s thank-you message');

select formt.su();
select is(
  (select jsonb_build_object('title', title, 'priority', priority, 'due', due_at, 'assignees', assignee_ids, 'desc', description_text, 'paras', jsonb_array_length(description -> 'content'))
   from public.tasks where list_id = formt.id('L1') and title = 'New logo'),
  jsonb_build_object('title', 'New logo', 'priority', 2, 'due', '2026-12-01T00:00:00+00:00'::timestamptz, 'assignees', jsonb_build_array(formt.id('mem')), 'desc', 'Round' || chr(10) || 'Blue', 'paras', 2),
  '... creating the task with its title, priority, due date, description and the default assignee');
select is(
  (select custom from public.tasks where title = 'New logo'),
  jsonb_build_object(formt.id('F_Budget'), 1500, formt.id('F_Team'), 'o1', formt.id('F_Contact'), 'pat@example.com', formt.id('F_Launch'), jsonb_build_object('at', '2027-01-15T00:00:00.000Z', 'allDay', true)),
  '... and the custom values, leaving out fields the form does not ask');
select is((select count(*)::int from public.events where verb = 'submitted' and entity_id = formt.id('FORM')), 1, '... recording a submitted event');
select is(
  (select array_agg(kind || ':' || user_id order by kind) from public.notifications where task_id = (select id from public.tasks where title = 'New logo')),
  array['form:' || formt.id('mem')], '... and telling the assignee once, as a form response');

select formt.anon();
select public.submit_form(formt.token('BARE'), '{"values": {"title": "Unassigned ask"}}');
select formt.su();
select is(
  (select array_agg(user_id) from public.notifications where kind = 'form' and task_id = (select id from public.tasks where title = 'Unassigned ask')),
  array[formt.id('own')], 'with no default assignee the form''s author hears about it');

-- ---------------------------------------------------------------------------------------------
-- 5. Abuse limits
-- ---------------------------------------------------------------------------------------------

select formt.anon();
select is(public.submit_form(formt.token('BARE'), '{"values": {"title": "Spam"}, "website": "http://spam.example"}') ->> 'message', null, 'a filled honeypot is thanked...');
select formt.su();
select is((select count(*)::int from public.tasks where title = 'Spam'), 0, '... and saves nothing');

insert into public.form_submissions (form_id) select formt.id('BARE') from generate_series(1, 29);
select formt.anon();
select throws_ok(format($$ select public.submit_form(%L, '{"values": {"title": "One too many"}}') $$, formt.token('BARE')), '54000', null, 'the 31st response in ten minutes is refused');

-- ---------------------------------------------------------------------------------------------
-- 6. Review fixes (20261117100850_forms_review.sql)
-- ---------------------------------------------------------------------------------------------

select formt.su();
update public.access_grants set perm = 3 where node_id = formt.id('L1') and user_id = formt.id('gst');
select formt.login('gst');
select is((select count(*)::int from public.forms), 0, 'a guest who can edit the list still sees no forms');
select throws_ok($$ insert into public.forms (list_id, name) values (formt.id('L1'), 'Guest form') $$, '42501', null, '... and cannot create one');

select formt.su();
insert into public.notification_prefs (user_id, workspace_id, types) values (formt.id('mem'), formt.id('ws'), '{"form": false}');
select formt.anon();
select public.submit_form(formt.token('FORM'), jsonb_build_object('values', jsonb_build_object('title', 'Quiet ask', formt.id('F_Budget'), 1)));
select formt.su();
select is((select count(*)::int from public.tasks where title = 'Quiet ask'), 1, 'with form notifications off the response is still saved');
select is((select count(*)::int from public.notifications where task_id = (select id from public.tasks where title = 'Quiet ask')), 0, '... but nobody is notified');

-- ---------------------------------------------------------------------------------------------
-- 7. A deleted workspace's links stop working (20261203130000_forms_live_workspace.sql)
-- ---------------------------------------------------------------------------------------------

select formt.su();
create table formt.share (token text);
grant select, insert on formt.share to authenticated, anon;
select formt.login('own');
insert into formt.share select public.create_share_link(formt.id('L1')) ->> 'token';
select formt.anon();
select isnt(public.public_form(formt.token('FORM')), null, 'before deletion the form opens');
select is(public.public_share((select token from formt.share)) ->> 'status', 'ok', '... and so does the share link');

select formt.login('own');
select lives_ok($$ select public.delete_workspace(formt.id('ws'), 'Form Co') $$, 'the owner deletes the workspace');
select formt.anon();
select is(public.public_form(formt.token('FORM')), null, 'a deleted workspace''s form shows nothing (no name or logo)');
select throws_ok(format($$ select public.submit_form(%L, '{"values": {"title": "After deletion"}}') $$, formt.token('FORM')), 'P0002', null, '... and takes no responses');
select is(public.public_share((select token from formt.share)) ->> 'status', 'inactive', '... and its share link is inactive');
select formt.su();
select is((select count(*)::int from public.tasks where title = 'After deletion'), 0, 'no task was written into the deleted workspace');

select formt.su();
select * from finish();
rollback;
