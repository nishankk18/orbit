-- Orbit AI usage cap (20261117100400_ai_usage.sql): who can spend a workspace's AI requests, who
-- can read the counter, that nobody writes it directly, and that the cap holds. Builds its own
-- workspace so nothing depends on the seed.
--
--   own owner · gst guest · out outsider (owner of another workspace)
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

create schema aitest;
grant usage on schema aitest to authenticated, anon;
create table aitest.ids (name text primary key, id uuid not null);
grant select on aitest.ids to authenticated, anon;

create function aitest.id(p_name text) returns uuid
language sql stable as $$ select id from aitest.ids where name = p_name $$;

create function aitest.login(p_key text) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', aitest.id(p_key), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

create function aitest.su(p_key text) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', aitest.id(p_key), 'role', 'authenticated')::text, true);
end $$;

create function aitest.anon() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  execute 'set local role anon';
end $$;

grant execute on all functions in schema aitest to authenticated, anon;

insert into aitest.ids values
  ('own', 'a1a00000-0000-4000-8000-000000000001'), ('gst', 'a1a00000-0000-4000-8000-000000000002'),
  ('out', 'a1a00000-0000-4000-8000-000000000003');
select private.seed_user(id, 'ai-' || name || '@orbit.test', 'AI ' || name) from aitest.ids;

select aitest.su('own');
insert into aitest.ids select 'ws', (public.create_workspace('AI Co') ->> 'workspace_id')::uuid;
insert into public.workspace_members (workspace_id, user_id, role) values (aitest.id('ws'), aitest.id('gst'), 'guest');
select aitest.su('out');
insert into aitest.ids select 'ws2', (public.create_workspace('AI Other') ->> 'workspace_id')::uuid;

-- Spending
select aitest.login('own');
select is(public.use_ai_credit(aitest.id('ws')), 199, 'the owner spends a request and 199 are left today');
select aitest.login('gst');
select is(public.use_ai_credit(aitest.id('ws')), 198, 'a guest spends from the same workspace counter');
select aitest.login('out');
select throws_ok(format('select public.use_ai_credit(%L)', aitest.id('ws')), '42501', null, 'an outsider cannot spend another workspace''s requests');
select aitest.anon();
select throws_ok(format('select public.use_ai_credit(%L)', aitest.id('ws')), '42501', null, 'signed out callers cannot spend requests');

-- Reading and writing the counter
select aitest.login('own');
select is((select requests from public.ai_usage where workspace_id = aitest.id('ws')), 2, 'members read their workspace''s usage');
select aitest.login('out');
select is((select count(*)::int from public.ai_usage where workspace_id = aitest.id('ws')), 0, 'outsiders cannot read it');
select throws_ok(format('insert into public.ai_usage (workspace_id, day) values (%L, current_date + 1)', aitest.id('ws2')), '42501', null, 'clients cannot insert usage rows');
select aitest.login('own');
select throws_ok(format('update public.ai_usage set requests = 0 where workspace_id = %L', aitest.id('ws')), '42501', null, 'clients cannot reset the counter');
select throws_ok(format('delete from public.ai_usage where workspace_id = %L', aitest.id('ws')), '42501', null, 'clients cannot delete the counter');

-- The cap
select aitest.su('own');
update public.ai_usage set requests = 200 where workspace_id = aitest.id('ws');
select aitest.login('own');
select is(public.use_ai_credit(aitest.id('ws')), -1, 'the 201st request of the day is refused');
select aitest.su('own');
select is((select requests from public.ai_usage where workspace_id = aitest.id('ws')), 200, 'a refused request does not count');

select * from finish();
rollback;
