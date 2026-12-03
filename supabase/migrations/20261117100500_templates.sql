-- Templates: save a space, folder or list (statuses, groups, custom fields, shared views and tasks
-- with their subtasks and checklists) and rebuild it somewhere else with dates shifted to today.
--
-- A template payload is { v: 1, root: <node> } where a node is
--   { kind, name, description, color, icon, own_statuses, sample,
--     statuses: [{ name, color, category }], fields: [{ key, type, name, description, config }],
--     groups: [{ key, name, color }], views: [{ type, name, config }],
--     tasks: [<task>], children: [<node>] }
-- and a task is
--   { title, description, description_text, status (name), priority, start, due (seconds from the
--     day the template was saved, UTC midnight), start_all_day, due_all_day, estimate_min, points,
--     recurrence, group (key), tags (names), custom (keyed by field key), assignees,
--     checklists: [{ name, items: [{ title }] }], comments: [text], subtasks: [<task>] }
-- Saved templates live in public.templates; the built-in gallery is the same shape, sent by the
-- client, and is only ever as powerful as the inserts the caller could make themselves.

create table public.templates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  kind text not null check (kind in ('list', 'folder', 'space')),
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 500),
  payload jsonb not null,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index templates_workspace_idx on public.templates (workspace_id, created_at desc);
create index templates_created_by_idx on public.templates (created_by);

create trigger templates_touch before update on public.templates
  for each row execute function private.touch_updated_at();

create trigger templates_broadcast_insert after insert on public.templates
  referencing new table as new_rows for each statement execute function private.broadcast_ws('id');
create trigger templates_broadcast_update after update on public.templates
  referencing old table as old_rows new table as new_rows for each statement execute function private.broadcast_ws('id');
create trigger templates_broadcast_delete after delete on public.templates
  referencing old table as old_rows for each statement execute function private.broadcast_ws('id');

alter table public.templates enable row level security;

-- Guests never see templates: one saved from a list they cannot open would show them its tasks.
create policy "templates: members read" on public.templates for select to authenticated
  using (workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]));
create policy "templates: author or admin edit" on public.templates for update to authenticated
  using (
    (created_by = (select auth.uid()) and workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]))
    or workspace_id = any ((select private.my_admin_workspace_ids())::uuid[])
  );
create policy "templates: author or admin delete" on public.templates for delete to authenticated
  using (
    (created_by = (select auth.uid()) and workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]))
    or workspace_id = any ((select private.my_admin_workspace_ids())::uuid[])
  );

revoke all on public.templates from anon;
-- Created only by save_template(), which builds the payload from what the caller can read.
revoke insert, update on public.templates from authenticated;
grant update (name, description) on public.templates to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------

/** The i-th (0-based) canonical base-62 fractional key: a0..az, b00..bzz, c000..; keeps order. */
create function private.template_rank(i integer) returns text
language plpgsql immutable set search_path = '' as $$
declare
  digits constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  width integer := case when i < 62 then 1 when i < 3844 then 2 else 3 end;
  res text := '';
  n integer := i;
begin
  for k in 1..width loop
    res := substr(digits, n % 62 + 1, 1) || res;
    n := n / 62;
  end loop;
  return chr(ascii('a') + width - 1) || res;
end $$;

/** A task tree under p_parent (null: top level) in p_list, as template JSON. */
create function private.template_tasks(p_list uuid, p_parent uuid, p_base timestamptz, p_people boolean, p_drop text[])
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  result jsonb;
begin
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'title', t.title,
      'description', t.description,
      'description_text', nullif(t.description_text, ''),
      'status', s.name,
      'priority', t.priority,
      'start', floor(extract(epoch from t.start_at - p_base)),
      'start_all_day', t.start_all_day,
      'due', floor(extract(epoch from t.due_at - p_base)),
      'due_all_day', t.due_all_day,
      'estimate_min', t.estimate_min,
      'points', t.points,
      'recurrence', t.recurrence - 'spawned',
      'group', t.group_id,
      'tags', (select jsonb_agg(g.name::text order by g.name) from public.tags g where g.id = any (t.tag_ids)),
      'custom', nullif(t.custom - p_drop, '{}'::jsonb),
      'assignees', case when p_people and cardinality(t.assignee_ids) > 0 then to_jsonb(t.assignee_ids) end,
      'checklists', (
        select jsonb_agg(jsonb_build_object('name', c.name, 'items', (
          select coalesce(jsonb_agg(jsonb_build_object('title', i.title) order by i.rank, i.id), '[]')
          from public.checklist_items i where i.checklist_id = c.id
        )) order by c.rank, c.id)
        from public.checklists c where c.task_id = t.id
      ),
      'subtasks', nullif(private.template_tasks(p_list, t.id, p_base, p_people, p_drop), '[]'::jsonb)
    )) order by t.rank, t.id), '[]')
  into result
  from public.tasks t
  left join public.statuses s on s.id = t.status_id
  where t.list_id = p_list
    and t.parent_id is not distinct from p_parent
    and t.deleted_at is null
    and t.archived_at is null;
  return result;
end $$;

/** A node and everything under it that the caller can read, as template JSON. */
create function private.template_node(p_node uuid, p_root boolean, p_base timestamptz, p_people boolean, p_drop text[])
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  n public.nodes;
  own boolean;
  result jsonb;
begin
  select * into n from public.nodes where id = p_node;
  own := n.kind = 'space' or coalesce((n.settings ->> 'own_statuses')::boolean, false);
  result := jsonb_build_object('kind', n.kind, 'name', n.name, 'description', n.description, 'color', n.color, 'icon', n.icon, 'own_statuses', own and n.kind <> 'space');

  -- The root keeps the workflow it uses even when it inherits it, so it looks the same elsewhere.
  if own or p_root then
    result := result || jsonb_build_object('statuses', (
      select coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'color', s.color, 'category', s.category) order by s.rank, s.id), '[]')
      from public.statuses s where s.scope_id = case when own then n.id else private.status_scope(n.id) end
    ));
  end if;

  -- Fields defined here, and for the root the ones it inherits from its space and folders.
  -- Workspace-wide fields are not copied: they already exist wherever the template is used.
  result := result || jsonb_build_object('fields', (
    select coalesce(jsonb_agg(jsonb_build_object('key', f.id, 'type', f.type, 'name', f.name, 'description', f.description, 'config', f.config) order by cardinality(sn.ancestor_ids), f.rank, f.id), '[]')
    from public.custom_fields f
    join public.nodes sn on sn.id = f.scope_id
    where (f.scope_id = n.id or (p_root and f.scope_id = any (n.ancestor_ids)))
      and f.type not in ('relationship', 'rollup', 'files')
  ));

  result := result || jsonb_build_object('views', (
    select coalesce(jsonb_agg(jsonb_build_object('type', v.type, 'name', v.name, 'config', v.config) order by v.rank, v.id), '[]')
    from public.views v where v.node_id = n.id and not v.is_private
  ));

  if n.kind = 'list' then
    result := result
      || jsonb_build_object('groups', (
        select coalesce(jsonb_agg(jsonb_build_object('key', g.id, 'name', g.name, 'color', g.color) order by g.rank, g.id), '[]')
        from public.list_groups g where g.list_id = n.id
      ))
      || jsonb_build_object('tasks', private.template_tasks(n.id, null, p_base, p_people, p_drop));
  else
    result := result || jsonb_build_object('children', (
      select coalesce(jsonb_agg(private.template_node(c.id, false, p_base, p_people, p_drop) order by c.rank, c.id), '[]')
      from public.nodes c
      where c.parent_id = n.id and c.kind::text in ('folder', 'list') and c.deleted_at is null and c.archived_at is null and private.node_perm(c.id) >= 1
    ));
  end if;
  return result;
end $$;

/** Tasks from template JSON into p_list (under p_parent), recursing into subtasks. */
create function private.template_build_tasks(p_list uuid, p_parent uuid, p_tasks jsonb, p_base timestamptz, p_people boolean, p_fields jsonb, p_groups jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.nodes;
  v_scope uuid;
  t jsonb;
  ord bigint;
  task uuid;
  checklist uuid;
  c jsonb;
  c_ord bigint;
  v_custom jsonb;
  v_tags uuid[];
  v_assignees uuid[];
begin
  if jsonb_typeof(p_tasks) <> 'array' then
    return;
  end if;
  select * into l from public.nodes where id = p_list;
  v_scope := private.status_scope(p_list);
  for t, ord in select x, o from jsonb_array_elements(p_tasks) with ordinality as e(x, o) loop
    -- Values for fields the template brought along get the new field ids; workspace-wide fields
    -- keep theirs; anything else (a field that is not here) is dropped.
    select coalesce(jsonb_object_agg(coalesce(p_fields ->> kv.key, kv.key), kv.value), '{}') into v_custom
    from jsonb_each(case when jsonb_typeof(t -> 'custom') = 'object' then t -> 'custom' else '{}' end) kv
    where p_fields ? kv.key
       or exists (select 1 from public.custom_fields f where f.id = private.try_uuid(kv.key) and f.workspace_id = l.workspace_id and f.scope_id is null);

    v_tags := '{}';
    if jsonb_typeof(t -> 'tags') = 'array' and l.ancestor_ids[1] is not null then
      insert into public.tags (space_id, name)
      select l.ancestor_ids[1], left(x, 40) from jsonb_array_elements_text(t -> 'tags') x where btrim(x) <> ''
      on conflict (space_id, name) do nothing;
      select coalesce(array_agg(g.id), '{}') into v_tags from public.tags g
      where g.space_id = l.ancestor_ids[1] and g.name = any (select left(x, 40)::extensions.citext from jsonb_array_elements_text(t -> 'tags') x);
    end if;

    v_assignees := '{}';
    if p_people and jsonb_typeof(t -> 'assignees') = 'array' then
      select coalesce(array_agg(m.user_id), '{}') into v_assignees from public.workspace_members m
      where m.workspace_id = l.workspace_id and m.user_id in (select private.try_uuid(x) from jsonb_array_elements_text(t -> 'assignees') x);
    end if;

    insert into public.tasks (
      list_id, parent_id, group_id, title, description, description_text, status_id, priority,
      start_at, start_all_day, due_at, due_all_day, estimate_min, points, recurrence, rank,
      assignee_ids, tag_ids, custom
    ) values (
      p_list, p_parent,
      private.try_uuid(p_groups ->> (t ->> 'group')),
      left(coalesce(t ->> 'title', ''), 500),
      case when jsonb_typeof(t -> 'description') = 'object' then t -> 'description' end,
      coalesce(t ->> 'description_text', ''),
      (select s.id from public.statuses s where s.scope_id = v_scope and lower(s.name) = lower(t ->> 'status') order by s.rank limit 1),
      least(greatest(coalesce((t ->> 'priority')::smallint, 0), 0), 4),
      p_base + make_interval(secs => (t ->> 'start')::double precision),
      coalesce((t ->> 'start_all_day')::boolean, true),
      p_base + make_interval(secs => (t ->> 'due')::double precision),
      coalesce((t ->> 'due_all_day')::boolean, true),
      (t ->> 'estimate_min')::integer,
      (t ->> 'points')::numeric,
      case when jsonb_typeof(t -> 'recurrence') = 'object' then t -> 'recurrence' end,
      private.template_rank(ord::integer - 1),
      v_assignees, v_tags, v_custom
    ) returning id into task;

    if jsonb_typeof(t -> 'checklists') = 'array' then
      for c, c_ord in select x, o from jsonb_array_elements(t -> 'checklists') with ordinality as e(x, o) loop
        insert into public.checklists (task_id, name, rank)
        values (task, left(coalesce(nullif(btrim(c ->> 'name'), ''), 'Checklist'), 120), private.template_rank(c_ord::integer - 1))
        returning id into checklist;
        insert into public.checklist_items (checklist_id, title, rank)
        select checklist, left(coalesce(i ->> 'title', ''), 500), private.template_rank(o::integer - 1)
        from jsonb_array_elements(case when jsonb_typeof(c -> 'items') = 'array' then c -> 'items' else '[]' end) with ordinality as e(i, o);
      end loop;
    end if;

    if jsonb_typeof(t -> 'comments') = 'array' then
      insert into public.comments (task_id, body, body_text)
      select task,
        jsonb_build_object('type', 'doc', 'content', jsonb_build_array(jsonb_build_object('type', 'paragraph', 'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', left(x, 20000)))))),
        left(x, 20000)
      from jsonb_array_elements_text(t -> 'comments') x
      where btrim(x) <> '';
    end if;

    perform private.template_build_tasks(p_list, task, t -> 'subtasks', p_base, p_people, p_fields, p_groups);
  end loop;
end $$;

/** A node from template JSON (and everything under it). p_fields maps field keys to new ids. */
create function private.template_build(p_parent uuid, p_spec jsonb, p_rank text, p_base timestamptz, p_people boolean, p_fields jsonb, p_root_ws uuid default null, p_name text default null, p_private boolean default false)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v uuid := gen_random_uuid();
  ws uuid;
  v_kind public.node_kind := (p_spec ->> 'kind')::public.node_kind;
  v_statuses jsonb := case when jsonb_typeof(p_spec -> 'statuses') = 'array' and jsonb_array_length(p_spec -> 'statuses') > 0 then p_spec -> 'statuses' end;
  own boolean := false;
  v_settings jsonb := '{}';
  v_fields jsonb := coalesce(p_fields, '{}');
  v_groups jsonb := '{}';
  new_status_ids uuid[];
  f jsonb;
  ord bigint;
  fid uuid;
  key text;
  expr text;
  child jsonb;
  v_config text;
begin
  if v_kind <> 'space' and v_statuses is not null then
    own := coalesce((p_spec ->> 'own_statuses')::boolean, false)
      -- The root carries the workflow it was saved with: keep it unless the new place already has it.
      or (p_root_ws is not null and (
        select array_agg(lower(x ->> 'name') order by lower(x ->> 'name')) from jsonb_array_elements(v_statuses) x
      ) is distinct from (
        select array_agg(lower(s.name) order by lower(s.name)) from public.statuses s where s.scope_id = private.status_scope(p_parent)
      ));
  end if;
  if own then v_settings := v_settings || '{"own_statuses": true}'; end if;
  if p_root_ws is not null and coalesce((p_spec ->> 'sample')::boolean, false) then
    v_settings := v_settings || '{"sample": true}';
  end if;

  insert into public.nodes (id, workspace_id, parent_id, kind, name, description, color, icon, rank, is_private, settings)
  values (
    v,
    coalesce(p_root_ws, (select workspace_id from public.nodes where id = p_parent)),
    p_parent,
    v_kind,
    left(coalesce(nullif(btrim(p_name), ''), nullif(btrim(p_spec ->> 'name'), ''), 'Untitled'), 120),
    coalesce(p_spec ->> 'description', ''),
    p_spec ->> 'color',
    p_spec ->> 'icon',
    p_rank,
    p_root_ws is not null and p_private,
    v_settings
  );
  select workspace_id into ws from public.nodes where id = v;

  if v_statuses is not null and (v_kind = 'space' or own) then
    with ins as (
      insert into public.statuses (scope_id, name, color, category, rank)
      select v, left(coalesce(nullif(btrim(x ->> 'name'), ''), 'Status'), 40), coalesce(x ->> 'color', '#94a3b8'),
        coalesce((x ->> 'category')::public.status_category, 'active'), private.template_rank(o::integer - 1)
      from jsonb_array_elements(v_statuses) with ordinality as e(x, o)
      returning id
    )
    select array_agg(id) into new_status_ids from ins;
    -- A new space starts with the default workflow: swap it for the template's.
    delete from public.statuses where scope_id = v and not (id = any (new_status_ids));
  end if;

  if jsonb_typeof(p_spec -> 'fields') = 'array' then
    for f, ord in select x, o from jsonb_array_elements(p_spec -> 'fields') with ordinality as e(x, o) loop
      continue when f ->> 'type' in ('relationship', 'rollup', 'files') or f ->> 'key' is null;
      insert into public.custom_fields (scope_id, type, name, description, config, rank)
      values (v, f ->> 'type', left(coalesce(nullif(btrim(f ->> 'name'), ''), 'Field'), 60), coalesce(f ->> 'description', ''),
        case when jsonb_typeof(f -> 'config') = 'object' then f -> 'config' else '{}' end, private.template_rank(ord::integer - 1))
      returning id into fid;
      v_fields := v_fields || jsonb_build_object(f ->> 'key', fid);
    end loop;
    -- Formulas name the fields they use: point them at the new ones.
    for fid, expr in select cf.id, cf.config ->> 'expression' from public.custom_fields cf where cf.scope_id = v and cf.type = 'formula' and cf.config ? 'expression' loop
      for key in select jsonb_object_keys(v_fields) loop
        expr := replace(expr, '{' || key || '}', '{' || (v_fields ->> key) || '}');
      end loop;
      update public.custom_fields set config = jsonb_set(config, '{expression}', to_jsonb(expr)) where id = fid;
    end loop;
  end if;

  if v_kind = 'list' and jsonb_typeof(p_spec -> 'groups') = 'array' then
    for f, ord in select x, o from jsonb_array_elements(p_spec -> 'groups') with ordinality as e(x, o) loop
      insert into public.list_groups (list_id, name, color, rank)
      values (v, left(coalesce(nullif(btrim(f ->> 'name'), ''), 'Group'), 80), coalesce(f ->> 'color', '#6366f1'), private.template_rank(ord::integer - 1))
      returning id into fid;
      if f ->> 'key' is not null then v_groups := v_groups || jsonb_build_object(f ->> 'key', fid); end if;
    end loop;
  end if;

  if jsonb_typeof(p_spec -> 'views') = 'array' then
    for f, ord in select x, o from jsonb_array_elements(p_spec -> 'views') with ordinality as e(x, o) loop
      v_config := coalesce(f -> 'config', '{}')::text;
      -- Saved views refer to fields and groups by id (columns, filters, sorts, grouping).
      for key in select k from jsonb_object_keys(v_fields || v_groups) k where private.try_uuid(k) is not null loop
        v_config := replace(v_config, key, (v_fields || v_groups) ->> key);
      end loop;
      insert into public.views (workspace_id, node_id, scope, type, name, config, is_private, owner_id, rank)
      values (ws, v, 'node', f ->> 'type', left(coalesce(nullif(btrim(f ->> 'name'), ''), 'View'), 60), v_config::jsonb, false, auth.uid(), private.template_rank(ord::integer - 1));
    end loop;
  end if;

  if v_kind = 'list' then
    perform private.template_build_tasks(v, null, p_spec -> 'tasks', p_base, p_people, v_fields, v_groups);
  elsif jsonb_typeof(p_spec -> 'children') = 'array' then
    for child, ord in select x, o from jsonb_array_elements(p_spec -> 'children') with ordinality as e(x, o) loop
      perform private.template_build(v, child, private.template_rank(ord::integer - 1), p_base, p_people, v_fields);
    end loop;
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------------------------

/**
 * Save a space, folder or list as a workspace template. Dates are kept relative to p_today (the
 * caller's today), assignees only when asked. Members (not guests) who can edit the item may save.
 */
create function public.save_template(p_node uuid, p_name text, p_description text default '', p_keep_assignees boolean default false, p_today date default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  n public.nodes;
  clean text := btrim(coalesce(p_name, ''));
  base timestamptz := coalesce(p_today, (now() at time zone 'utc')::date)::timestamp at time zone 'utc';
  drop_keys text[];
  payload jsonb;
  v uuid;
begin
  select * into n from public.nodes where id = p_node and deleted_at is null;
  if not found or private.node_perm(p_node) < 1 then
    raise exception 'That item no longer exists.' using errcode = 'P0002';
  end if;
  if not (n.workspace_id = any (private.my_staff_workspace_ids())) or private.node_perm(p_node) < 3 then
    raise exception 'You need edit access to save this as a template.' using errcode = '42501';
  end if;
  if n.kind::text not in ('space', 'folder', 'list') then
    raise exception 'Only spaces, folders and lists can be saved as templates.' using errcode = '22023';
  end if;
  if char_length(clean) < 1 or char_length(clean) > 80 then
    raise exception 'Template names are 1 to 80 characters.' using errcode = '22023';
  end if;

  -- Values that point at other tasks, files or (unless kept) people do not travel.
  select coalesce(array_agg(f.id::text), '{}') into drop_keys from public.custom_fields f
  where f.workspace_id = n.workspace_id and (f.type in ('relationship', 'rollup', 'files') or (f.type = 'people' and not p_keep_assignees));

  payload := jsonb_build_object('v', 1, 'root', private.template_node(n.id, true, base, p_keep_assignees, drop_keys));
  if octet_length(payload::text) > 4000000 then
    raise exception 'This is too big to save as a template. Try a smaller folder or list.' using errcode = '54000';
  end if;

  insert into public.templates (workspace_id, kind, name, description, payload, created_by)
  values (n.workspace_id, n.kind::text, clean, left(btrim(coalesce(p_description, '')), 500), payload, auth.uid())
  returning id into v;
  return v;
end $$;

/**
 * Build a template (a saved one by id, or a gallery payload) at p_parent, or as a new space when
 * the template is a space. Dates land relative to p_today. Returns the new node's id.
 */
create function public.instantiate_template(
  p_workspace uuid,
  p_parent uuid,
  p_template uuid default null,
  p_payload jsonb default null,
  p_name text default null,
  p_private boolean default false,
  p_rank text default 'a0',
  p_today date default null
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  payload jsonb := p_payload;
  root jsonb;
  kind text;
  parent public.nodes;
  base timestamptz := coalesce(p_today, (now() at time zone 'utc')::date)::timestamp at time zone 'utc';
begin
  if auth.uid() is null then
    raise exception 'Sign in to use templates.' using errcode = '42501';
  end if;
  if not (p_workspace = any (private.my_staff_workspace_ids())) then
    raise exception 'Only workspace members can use templates.' using errcode = '42501';
  end if;
  if p_template is not null then
    select t.payload into payload from public.templates t where t.id = p_template and t.workspace_id = p_workspace;
    if payload is null then
      raise exception 'That template no longer exists.' using errcode = 'P0002';
    end if;
  elsif payload is null or octet_length(payload::text) > 4000000 then
    raise exception 'Choose a template.' using errcode = '22023';
  end if;

  root := payload -> 'root';
  kind := root ->> 'kind';
  if jsonb_typeof(root) <> 'object' or kind is null or kind not in ('space', 'folder', 'list') then
    raise exception 'That template is not valid.' using errcode = '22023';
  end if;

  if kind = 'space' then
    if p_parent is not null then
      raise exception 'A space template makes a new space.' using errcode = '22023';
    end if;
  else
    select * into parent from public.nodes where id = p_parent and workspace_id = p_workspace and deleted_at is null;
    if not found or private.node_perm(p_parent) < 1 then
      raise exception 'Choose where to put it.' using errcode = 'P0002';
    end if;
    if private.node_perm(p_parent) < 3 then
      raise exception 'You do not have permission to add items there.' using errcode = '42501';
    end if;
    if parent.kind = 'list' then
      raise exception 'Lists cannot contain other items.' using errcode = '23514';
    end if;
  end if;

  return private.template_build(p_parent, root, coalesce(nullif(p_rank, ''), 'a0'), base, true, '{}', p_workspace, p_name, coalesce(p_private, false));
end $$;

revoke execute on function
  private.template_rank(integer),
  private.template_tasks(uuid, uuid, timestamptz, boolean, text[]),
  private.template_node(uuid, boolean, timestamptz, boolean, text[]),
  private.template_build_tasks(uuid, uuid, jsonb, timestamptz, boolean, jsonb, jsonb),
  private.template_build(uuid, jsonb, text, timestamptz, boolean, jsonb, uuid, text, boolean)
from public, anon, authenticated, service_role;
revoke execute on function public.save_template(uuid, text, text, boolean, date) from public, anon;
revoke execute on function public.instantiate_template(uuid, uuid, uuid, jsonb, text, boolean, text, date) from public, anon;
grant execute on function public.save_template(uuid, text, text, boolean, date) to authenticated;
grant execute on function public.instantiate_template(uuid, uuid, uuid, jsonb, text, boolean, text, date) to authenticated;
