-- Docs: pages follow their doc's node permissions (view reads, edit writes), saves are versioned,
-- docs are leaves, page trees stay inside one doc, deletes cascade and restore, and search_docs()
-- only finds what the caller can read.
--
--   own owner · mem member (not granted the private space P) · gst guest with view access to D
--   · gse guest with edit access to D · out owner of another workspace.
--   Tree: S ─ D (doc), L (list)      P (private) ─ PD (doc)
begin;
create extension if not exists pgtap with schema extensions;
select plan(34);

create schema docs_t;
grant usage on schema docs_t to authenticated, anon;
create table docs_t.ids (name text primary key, id uuid not null);
grant select, insert on docs_t.ids to authenticated;
grant select on docs_t.ids to anon;

create function docs_t.id(p_name text) returns uuid
language sql stable as $$ select id from docs_t.ids where name = p_name $$;

create function docs_t.login(p_key text) returns void
language plpgsql as $$
declare
  uid uuid := docs_t.id(p_key);
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'email', (select email from auth.users where id = uid))::text, true);
  execute 'set local role authenticated';
end $$;

create function docs_t.su(p_key text) returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', docs_t.id(p_key), 'role', 'authenticated')::text, true);
end $$;

create function docs_t.anon() returns void
language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '{"role": "anon"}', true);
  execute 'set local role anon';
end $$;

/** Rows a statement touched: RLS turns forbidden updates into no-ops, not errors. */
create function docs_t.affected(q text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $$;

create function docs_t.node(p_key text, p_parent text, p_kind public.node_kind, p_private boolean default false) returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.nodes (workspace_id, parent_id, kind, name, is_private)
  values (docs_t.id('ws'), docs_t.id(p_parent), p_kind, 'Docs ' || p_key, p_private)
  returning id into v;
  insert into docs_t.ids values (p_key, v);
  return v;
end $$;

create function docs_t.page(p_key text, p_doc text, p_parent text default null, p_title text default '') returns uuid
language plpgsql as $$
declare
  v uuid;
begin
  insert into public.doc_pages (node_id, parent_page_id, title, rank)
  values (docs_t.id(p_doc), docs_t.id(p_parent), p_title, 'b' || p_key)
  returning id into v;
  insert into docs_t.ids values (p_key, v);
  return v;
end $$;

grant execute on all functions in schema docs_t to authenticated, anon;

-- ---------------------------------------------------------------------------------------------
-- Fixture
-- ---------------------------------------------------------------------------------------------

insert into docs_t.ids values
  ('own', 'd0c00000-0000-4000-8000-000000000001'), ('mem', 'd0c00000-0000-4000-8000-000000000002'),
  ('gst', 'd0c00000-0000-4000-8000-000000000003'), ('gse', 'd0c00000-0000-4000-8000-000000000004'),
  ('out', 'd0c00000-0000-4000-8000-000000000005');
select private.seed_user(id, 'docs-' || name || '@orbit.test', 'Docs ' || name) from docs_t.ids;

select docs_t.su('own');
insert into docs_t.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Docs Co') as j) c,
  (values ('ws', 'workspace_id'), ('S', 'space_id')) m(k, v);
insert into public.workspace_members (workspace_id, user_id, role)
select docs_t.id('ws'), docs_t.id(k), r::public.workspace_role
from (values ('mem', 'member'), ('gst', 'guest'), ('gse', 'guest')) v(k, r);

select docs_t.node('D', 'S', 'doc'), docs_t.node('L', 'S', 'list'),
  docs_t.node('P', null, 'space', true), docs_t.node('PD', 'P', 'doc');
insert into public.access_grants (node_id, user_id, perm) values
  (docs_t.id('D'), docs_t.id('gst'), 1), (docs_t.id('D'), docs_t.id('gse'), 3);
insert into docs_t.ids select 'D1', id from public.doc_pages where node_id = docs_t.id('D');
select docs_t.page('PP', 'PD', null, 'Salary bands');

select docs_t.su('out');
insert into docs_t.ids
select k, (c.j ->> v)::uuid from (select public.create_workspace('Docs Other') as j) c,
  (values ('ws2', 'workspace_id'), ('S2', 'space_id')) m(k, v);

-- ---------------------------------------------------------------------------------------------
-- 1. Shape
-- ---------------------------------------------------------------------------------------------

select is((select count(*)::int from public.doc_pages where node_id = docs_t.id('D')), 1, 'a new doc starts with one page');
select is((select workspace_id from public.doc_pages where id = docs_t.id('D1')), docs_t.id('ws'), 'a page takes its doc''s workspace');

select docs_t.login('own');
select throws_ok($$ insert into public.nodes (workspace_id, parent_id, kind, name) values (docs_t.id('ws'), docs_t.id('D'), 'list', 'Inside a doc') $$,
  '23514', null, 'a doc cannot hold a list');
select throws_ok($$ insert into public.doc_pages (node_id, title) values (docs_t.id('L'), 'Not a doc') $$,
  '23514', null, 'pages only go in docs');
select throws_ok($$ insert into public.doc_pages (node_id, parent_page_id) values (docs_t.id('D'), docs_t.id('PP')) $$,
  '23514', null, 'a page cannot nest under a page of another doc');
select lives_ok($$ select docs_t.page('D2', 'D', 'D1', 'Child') $$, 'a page nests under a page of its doc');
select lives_ok($$ select docs_t.page('D3', 'D', 'D2', 'Grandchild') $$, '... any number of levels deep');
select throws_ok($$ update public.doc_pages set parent_page_id = docs_t.id('D3') where id = docs_t.id('D1') $$,
  '23514', null, 'a page cannot move inside itself');

-- ---------------------------------------------------------------------------------------------
-- 2. Versioned saves
-- ---------------------------------------------------------------------------------------------

select docs_t.login('mem');
select is((select count(*)::int from public.doc_pages where node_id = docs_t.id('D')), 3, 'a member reads the pages of a doc in a public space');
select is(docs_t.affected($$ update public.doc_pages set content = '{"type": "doc", "content": [{"type": "paragraph"}]}', content_text = 'Hello' where id = docs_t.id('D1') and version = 1 $$),
  1, 'a member saves a page at the version it was loaded at');
select is((select version from public.doc_pages where id = docs_t.id('D1')), 2, '... which moves the version on');
select is((select updated_by from public.doc_pages where id = docs_t.id('D1')), docs_t.id('mem'), '... and records who saved it');
select is(docs_t.affected($$ update public.doc_pages set content_text = 'Stale' where id = docs_t.id('D1') and version = 1 $$),
  0, 'a save against an older version matches nothing (a conflict)');
select is(docs_t.affected($$ update public.doc_pages set rank = 'zz' where id = docs_t.id('D1') $$), 1, 'reordering works');
select is((select version from public.doc_pages where id = docs_t.id('D1')), 2, '... without moving the version, so open editors keep saving');
select throws_ok($$ update public.doc_pages set version = 99 where id = docs_t.id('D1') $$, '42501', null, 'the version cannot be set directly');
select throws_ok($$ update public.doc_pages set node_id = docs_t.id('PD') where id = docs_t.id('D1') $$, '42501', null, '... nor the doc a page belongs to');

-- ---------------------------------------------------------------------------------------------
-- 3. Permissions follow the doc
-- ---------------------------------------------------------------------------------------------

select is((select count(*)::int from public.doc_pages where node_id = docs_t.id('PD')), 0, 'a member without access to a private space reads none of its doc''s pages');
select is(docs_t.affected($$ update public.doc_pages set title = 'Mine now' where id = docs_t.id('PP') $$), 0, '... nor changes them');
select throws_ok($$ insert into public.doc_pages (node_id, title) values (docs_t.id('PD'), 'Sneaky') $$, '42501', null, '... nor adds pages there');

select docs_t.login('gst');
select is((select count(*)::int from public.doc_pages where node_id = docs_t.id('D')), 3, 'a guest with view access reads the doc');
select is(docs_t.affected($$ update public.doc_pages set title = 'Edited' where id = docs_t.id('D1') $$), 0, '... but cannot edit it');
select throws_ok($$ insert into public.doc_pages (node_id, title) values (docs_t.id('D'), 'Guest page') $$, '42501', null, '... nor add pages');

select docs_t.login('gse');
select is(docs_t.affected($$ update public.doc_pages set title = 'Guest edit' where id = docs_t.id('D1') $$), 1, 'a guest with edit access edits the doc');
select lives_ok($$ insert into public.doc_pages (node_id, title) values (docs_t.id('D'), 'Guest page') $$, '... and adds pages');

select docs_t.login('out');
select is((select count(*)::int from public.doc_pages where workspace_id = docs_t.id('ws')), 0, 'someone outside the workspace reads nothing');
select docs_t.anon();
select throws_ok($$ select count(*) from public.doc_pages $$, '42501', null, 'anonymous visitors cannot read doc pages');

-- ---------------------------------------------------------------------------------------------
-- 4. Deleting a page takes its subpages; restoring brings them back
-- ---------------------------------------------------------------------------------------------

select docs_t.login('mem');
select is(docs_t.affected($$ update public.doc_pages set deleted_at = now() where id = docs_t.id('D2') $$), 1, 'a member deletes a page');
select is((select count(*)::int from public.doc_pages where id = docs_t.id('D3') and deleted_at is not null), 1, '... and its subpages go with it');
select docs_t.su('mem');
update public.doc_pages set deleted_at = null where id = docs_t.id('D2');
select is((select count(*)::int from public.doc_pages where node_id = docs_t.id('D') and deleted_at is null), 4, 'restoring it brings the subpages back');

-- ---------------------------------------------------------------------------------------------
-- 5. Search finds only what the caller can read
-- ---------------------------------------------------------------------------------------------

select docs_t.login('own');
select is((select count(*)::int from public.search_docs(docs_t.id('ws'), 'salary')), 1, 'the owner finds a page in the private space');
select is((select count(*)::int from public.search_docs(docs_t.id('ws'), 'hello')), 1, '... and finds pages by their text');
select docs_t.login('mem');
select is((select count(*)::int from public.search_docs(docs_t.id('ws'), 'salary')), 0, 'a member without access to it does not');
select docs_t.login('out');
select is((select count(*)::int from public.search_docs(docs_t.id('ws'), 'hello')), 0, 'nor does someone outside the workspace');

select * from finish();
rollback;
