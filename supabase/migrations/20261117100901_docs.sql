-- Docs / wiki: a doc is a node (kind 'doc', a leaf like a list) holding a tree of pages. Pages
-- inherit the doc's permissions through the usual helpers: view (1) reads, edit (3) writes.
--
-- Saves are optimistic: the client updates `where id = ? and version = ?`, and a save that
-- matches no row means someone else saved first. `version` moves only when the title or the
-- content changes, so reordering or nesting pages never makes an open editor conflict.
--
-- Live updates reuse ws:<workspace> ({ table: 'doc_pages', ids }); viewers refetch through RLS,
-- so nothing private leaks.

create table public.doc_pages (
  id uuid primary key default gen_random_uuid(),
  node_id uuid not null references public.nodes (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  parent_page_id uuid references public.doc_pages (id) on delete cascade,
  title text not null default '' check (char_length(title) <= 200),
  rank text collate "C" not null default 'a0',
  content jsonb not null default '{"type": "doc", "content": []}',
  content_text text not null default '' check (char_length(content_text) <= 200000),
  version integer not null default 1,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  search tsvector generated always as (to_tsvector('simple', title || ' ' || content_text)) stored,
  -- One page of rich text, not a file store.
  constraint doc_pages_content_size check (pg_column_size(content) <= 1000000)
);

create index doc_pages_tree_idx on public.doc_pages (node_id, parent_page_id, rank) where deleted_at is null;
create index doc_pages_search_idx on public.doc_pages using gin (search) where deleted_at is null;
create index doc_pages_title_trgm_idx on public.doc_pages using gin (title extensions.gin_trgm_ops) where deleted_at is null;

-- ---------------------------------------------------------------------------------------------
-- Shape
-- ---------------------------------------------------------------------------------------------

create function private.doc_pages_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  n public.nodes;
  p public.doc_pages;
begin
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.node_id := old.node_id;
    new.workspace_id := old.workspace_id;
    new.created_at := old.created_at;
    if new.title is distinct from old.title or new.content is distinct from old.content then
      new.version := old.version + 1;
      new.updated_by := coalesce(private.actor_id(), old.updated_by);
      new.updated_at := now();
    else
      new.version := old.version;
      new.updated_by := old.updated_by;
      new.updated_at := old.updated_at;
    end if;
  else
    select * into n from public.nodes where id = new.node_id;
    if not found or n.kind <> 'doc' then
      raise exception 'Pages can only be added to a doc.' using errcode = '23514';
    end if;
    new.workspace_id := n.workspace_id;
    new.version := 1;
    new.updated_by := private.actor_id();
    new.created_at := now();
    new.updated_at := now();
    new.deleted_at := null;
  end if;

  if new.parent_page_id is not null and (tg_op = 'INSERT' or new.parent_page_id is distinct from old.parent_page_id) then
    select * into p from public.doc_pages where id = new.parent_page_id;
    if not found or p.node_id <> new.node_id then
      raise exception 'A page can only be nested under another page of the same doc.' using errcode = '23514';
    end if;
    if exists (
      with recursive up as (
        select d.id, d.parent_page_id from public.doc_pages d where d.id = new.parent_page_id
        union
        select d.id, d.parent_page_id from public.doc_pages d join up on d.id = up.parent_page_id
      )
      select 1 from up where up.id = new.id
    ) then
      raise exception 'A page cannot be moved inside itself.' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

create trigger doc_pages_before_write before insert or update on public.doc_pages
  for each row execute function private.doc_pages_before_write();

/** Deleting a page takes its subpages along; restoring it brings back the ones that went with it. */
create function private.doc_pages_cascade_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.deleted_at is null then
    update public.doc_pages set deleted_at = new.deleted_at where parent_page_id = new.id and deleted_at is null;
  elsif new.deleted_at is null then
    update public.doc_pages set deleted_at = null where parent_page_id = new.id and deleted_at = old.deleted_at;
  end if;
  return null;
end $$;

create trigger doc_pages_cascade_delete after update of deleted_at on public.doc_pages
  for each row when (old.deleted_at is distinct from new.deleted_at)
  execute function private.doc_pages_cascade_delete();

/** Docs are leaves, like lists. */
create function private.nodes_docs_are_leaves() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.parent_id is not null and exists (select 1 from public.nodes where id = new.parent_id and kind = 'doc') then
    raise exception 'Docs cannot contain other items.' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger nodes_docs_are_leaves before insert or update of parent_id on public.nodes
  for each row execute function private.nodes_docs_are_leaves();

/** A new doc opens on a blank first page rather than an empty tree. */
create function private.docs_first_page() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.doc_pages (node_id, title, rank) values (new.id, '', 'a0');
  return null;
end $$;

create trigger nodes_doc_first_page after insert on public.nodes
  for each row when (new.kind = 'doc') execute function private.docs_first_page();

-- ---------------------------------------------------------------------------------------------
-- Row level security: the doc's node permission decides
-- ---------------------------------------------------------------------------------------------

alter table public.doc_pages enable row level security;

create policy "doc pages: read" on public.doc_pages for select to authenticated
  using (node_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "doc pages: add" on public.doc_pages for insert to authenticated
  with check (node_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "doc pages: edit" on public.doc_pages for update to authenticated
  using (node_id = any ((select private.my_node_ids(3))::uuid[]));

-- Pages are deleted by setting deleted_at; rows go when their doc is purged from Trash.
revoke insert, update, delete on public.doc_pages from anon, authenticated;
grant insert (id, node_id, parent_page_id, title, rank, content, content_text) on public.doc_pages to authenticated;
grant update (parent_page_id, title, rank, content, content_text, deleted_at) on public.doc_pages to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Live updates → ws:<workspace> (ids only)
-- ---------------------------------------------------------------------------------------------

create trigger doc_pages_broadcast_insert after insert on public.doc_pages
  referencing new table as new_rows for each statement execute function private.broadcast_ws('id');
create trigger doc_pages_broadcast_update after update on public.doc_pages
  referencing old table as old_rows new table as new_rows for each statement execute function private.broadcast_ws('id');
create trigger doc_pages_broadcast_delete after delete on public.doc_pages
  referencing old table as old_rows for each statement execute function private.broadcast_ws('id');

-- ---------------------------------------------------------------------------------------------
-- Search. Kept apart from search_workspace() (rewritten elsewhere); security invoker, so the
-- read policies above decide what each person finds.
-- ---------------------------------------------------------------------------------------------

create function public.search_docs(p_workspace uuid, p_query text, p_limit integer default 20)
returns table (page_id uuid, node_id uuid, title text, snippet text, score real)
language plpgsql stable security invoker set search_path = public, extensions as $$
#variable_conflict use_column
declare
  q text := left(btrim(coalesce(p_query, '')), 200);
  -- % and _ are what the person typed, not wildcards.
  pattern text := '%' || replace(replace(replace(left(btrim(coalesce(p_query, '')), 200), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  first_word text := lower(split_part(left(btrim(coalesce(p_query, '')), 200), ' ', 1));
  lim integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  prefix_query tsquery;
begin
  if q = '' then
    return;
  end if;
  select to_tsquery('simple', string_agg(w || ':*', ' & '))
  into prefix_query
  from (
    select regexp_replace(lower(x), '[^[:alnum:]]', '', 'g') as w
    from regexp_split_to_table(q, '\s+') x
  ) words
  where w <> '';

  return query
  select d.id, d.node_id, d.title,
    -- Starts a little before the first word typed, so the match is in view.
    substr(d.content_text, greatest(1, strpos(lower(d.content_text), first_word) - 40), 160),
    (coalesce(ts_rank(d.search, prefix_query), 0) + similarity(d.title, q)
      + case when d.title ilike pattern then 1 else 0 end)::real as score
  from public.doc_pages d
  join public.nodes n on n.id = d.node_id
  where d.workspace_id = p_workspace
    and d.deleted_at is null
    and n.deleted_at is null
    and ((prefix_query is not null and d.search @@ prefix_query) or d.title ilike pattern)
  order by score desc
  limit lim;
end $$;

revoke execute on function public.search_docs(uuid, text, integer) from public, anon;
grant execute on function public.search_docs(uuid, text, integer) to authenticated, service_role;
