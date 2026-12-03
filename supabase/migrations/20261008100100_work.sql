-- Orbit work items: statuses, groups, tags, custom fields, saved views, favourites, tasks and the
-- things that hang off a task (checklists, relations, attachments, comments, reactions).
--
-- Every child of a task carries its own copy of list_id (kept in step by trigger when a task
-- moves) so that row level security never needs a join: a row is visible when its list is.
--
-- Tasks are never updated directly by clients. update_tasks() (see the functions migration) is the
-- one write path, so custom field values merge on the server and bulk edits land as one batch.

-- ---------------------------------------------------------------------------------------------
-- Statuses, groups, tags
-- ---------------------------------------------------------------------------------------------

create table public.statuses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- The space (or a list/folder with its own statuses) that owns this status.
  scope_id uuid not null references public.nodes (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  color text not null default '#94a3b8',
  category public.status_category not null default 'active',
  rank text collate "C" not null default 'a0',
  created_at timestamptz not null default now()
);

create index statuses_scope_idx on public.statuses (scope_id, rank);

/** Monday-style groups inside a list. Tasks may also simply be grouped by status. */
create table public.list_groups (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  list_id uuid not null references public.nodes (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  color text not null default '#6366f1',
  rank text collate "C" not null default 'a0',
  created_at timestamptz not null default now()
);

create index list_groups_list_idx on public.list_groups (list_id, rank);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  space_id uuid not null references public.nodes (id) on delete cascade,
  name extensions.citext not null check (char_length(name) between 1 and 40),
  color text not null default '#64748b',
  created_at timestamptz not null default now(),
  unique (space_id, name)
);

-- ---------------------------------------------------------------------------------------------
-- Custom fields and saved views
-- ---------------------------------------------------------------------------------------------

create table public.custom_fields (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  -- null: available everywhere in the workspace. Otherwise the node and everything beneath it.
  scope_id uuid references public.nodes (id) on delete cascade,
  type text not null check (type in (
    'text', 'long_text', 'number', 'currency', 'percent', 'date', 'dropdown', 'labels', 'people',
    'checkbox', 'rating', 'progress', 'url', 'email', 'phone', 'location', 'formula',
    'relationship', 'rollup', 'files'
  )),
  name text not null check (char_length(name) between 1 and 60),
  description text not null default '',
  -- Per type: options for dropdown/labels, currency code, decimals, formula expression, the
  -- relationship's target list, the rollup's source field and aggregate, rating max, ...
  config jsonb not null default '{}',
  rank text collate "C" not null default 'a0',
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index custom_fields_scope_idx on public.custom_fields (workspace_id, scope_id);

create trigger custom_fields_touch before update on public.custom_fields
  for each row execute function private.touch_updated_at();

create table public.views (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  node_id uuid references public.nodes (id) on delete cascade,
  scope text not null default 'node' check (scope in ('node', 'everything')),
  type text not null check (type in ('list', 'board', 'table', 'calendar', 'gantt', 'workload')),
  name text not null check (char_length(name) between 1 and 60),
  -- { v: 1, filter, sorts, groupBy, subGroupBy, columns, showSubtasks, showClosed, dateField, ... }
  config jsonb not null default '{}',
  is_private boolean not null default false,
  owner_id uuid references auth.users (id) on delete cascade default auth.uid(),
  rank text collate "C" not null default 'a0',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((scope = 'everything') = (node_id is null))
);

create index views_node_idx on public.views (workspace_id, node_id, rank);

create trigger views_touch before update on public.views
  for each row execute function private.touch_updated_at();

create table public.favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  target_type text not null check (target_type in ('node', 'view', 'task')),
  target_id uuid not null,
  rank text collate "C" not null default 'a0',
  created_at timestamptz not null default now(),
  unique (user_id, target_type, target_id)
);

-- ---------------------------------------------------------------------------------------------
-- Tasks
-- ---------------------------------------------------------------------------------------------

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  list_id uuid not null references public.nodes (id) on delete cascade,
  parent_id uuid references public.tasks (id) on delete cascade,
  group_id uuid references public.list_groups (id) on delete set null,
  number integer not null default 0,
  title text not null default '' check (char_length(title) <= 500),
  -- Tiptap JSON. description_text is its plain text, for search and previews.
  description jsonb,
  description_text text not null default '',
  has_description boolean generated always as (description_text <> '') stored,
  status_id uuid references public.statuses (id) on delete set null,
  status_category public.status_category not null default 'todo',
  -- 0 none, 1 urgent, 2 high, 3 normal, 4 low.
  priority smallint not null default 0 check (priority between 0 and 4),
  -- All-day dates are stored as UTC midnight of the calendar day and always read in UTC, so
  -- "Tuesday" is Tuesday in every time zone.
  start_at timestamptz,
  start_all_day boolean not null default true,
  due_at timestamptz,
  due_all_day boolean not null default true,
  estimate_min integer check (estimate_min >= 0),
  points numeric(8, 2),
  rank text collate "C" not null default 'a0',
  assignee_ids uuid[] not null default '{}',
  watcher_ids uuid[] not null default '{}',
  tag_ids uuid[] not null default '{}',
  -- Custom field values keyed by field id. Relationship values are arrays of task ids.
  custom jsonb not null default '{}',
  -- { freq, interval, byweekday, monthday, nth, tz, mode: on_complete|on_schedule, until, count, spawned }
  recurrence jsonb,
  checklist_total integer not null default 0,
  checklist_done integer not null default 0,
  comment_count integer not null default 0,
  attachment_count integer not null default 0,
  completed_at timestamptz,
  archived_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid,
  delete_batch uuid,
  version integer not null default 1,
  search tsvector generated always as (to_tsvector('simple', title || ' ' || description_text)) stored
);

create unique index tasks_number_idx on public.tasks (workspace_id, number);
create index tasks_list_rank_idx on public.tasks (list_id, rank) where deleted_at is null;
create index tasks_parent_idx on public.tasks (parent_id) where parent_id is not null;
create index tasks_open_due_idx on public.tasks (workspace_id, due_at)
  where deleted_at is null and status_category in ('todo', 'active');
create index tasks_assignees_idx on public.tasks using gin (assignee_ids);
create index tasks_custom_idx on public.tasks using gin (custom jsonb_path_ops);
create index tasks_search_idx on public.tasks using gin (search);
create index tasks_title_trgm_idx on public.tasks using gin (title extensions.gin_trgm_ops);
create index tasks_batch_idx on public.tasks (delete_batch) where delete_batch is not null;
create index tasks_recurring_idx on public.tasks (due_at) where recurrence is not null and deleted_at is null;

-- ---------------------------------------------------------------------------------------------
-- Task children
-- ---------------------------------------------------------------------------------------------

create table public.checklists (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  list_id uuid not null references public.nodes (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  name text not null default 'Checklist' check (char_length(name) between 1 and 120),
  rank text collate "C" not null default 'a0',
  created_at timestamptz not null default now()
);

create index checklists_task_idx on public.checklists (task_id);

create table public.checklist_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  list_id uuid not null references public.nodes (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  checklist_id uuid not null references public.checklists (id) on delete cascade,
  title text not null default '' check (char_length(title) <= 500),
  done boolean not null default false,
  assignee_id uuid references auth.users (id) on delete set null,
  rank text collate "C" not null default 'a0',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index checklist_items_checklist_idx on public.checklist_items (checklist_id, rank);
create index checklist_items_task_idx on public.checklist_items (task_id);

create trigger checklist_items_touch before update on public.checklist_items
  for each row execute function private.touch_updated_at();

/** Dependencies ("blocks": from must finish before to starts) and plain links. */
create table public.task_relations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  from_task_id uuid not null references public.tasks (id) on delete cascade,
  to_task_id uuid not null references public.tasks (id) on delete cascade,
  from_list_id uuid not null references public.nodes (id) on delete cascade,
  to_list_id uuid not null references public.nodes (id) on delete cascade,
  kind text not null check (kind in ('blocks', 'relates')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (from_task_id, to_task_id, kind),
  check (from_task_id <> to_task_id)
);

create index task_relations_to_idx on public.task_relations (to_task_id);
create index task_relations_from_list_idx on public.task_relations (from_list_id);
create index task_relations_to_list_idx on public.task_relations (to_list_id);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  list_id uuid not null references public.nodes (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  parent_id uuid references public.comments (id) on delete cascade,
  body jsonb not null,
  body_text text not null default '' check (char_length(body_text) <= 20000),
  mentions uuid[] not null default '{}',
  -- An assigned comment is an action item for one person until it is resolved.
  assignee_id uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);

create index comments_task_idx on public.comments (task_id, created_at);
create index comments_assignee_idx on public.comments (assignee_id) where assignee_id is not null and resolved_at is null;

create table public.comment_reactions (
  comment_id uuid not null references public.comments (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  emoji text not null check (char_length(emoji) between 1 and 16),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  list_id uuid not null references public.nodes (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (comment_id, user_id, emoji)
);

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  list_id uuid not null references public.nodes (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  comment_id uuid references public.comments (id) on delete cascade,
  -- Set when the file is the value of a Files custom field.
  field_id uuid references public.custom_fields (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 255),
  mime text not null default 'application/octet-stream',
  size bigint not null default 0 check (size >= 0),
  storage_path text not null unique,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);

create index attachments_task_idx on public.attachments (task_id);

-- ---------------------------------------------------------------------------------------------
-- Status scope and resolution
-- ---------------------------------------------------------------------------------------------

/** The node whose statuses a list uses: the nearest of itself or its ancestors that owns some. */
create function private.status_scope(p_list uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.id
  from public.nodes n
  join public.nodes a on a.id = any (n.ancestor_ids || n.id)
  where n.id = p_list
    and (a.kind = 'space' or coalesce((a.settings ->> 'own_statuses')::boolean, false))
  order by cardinality(a.ancestor_ids) desc
  limit 1
$$;

/**
 * The status a task in p_list should have: p_status itself if the list uses it, else the list's
 * status with the same name, else the same category, else its first "todo" status.
 */
create function private.resolve_status(p_status uuid, p_list uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  with scope as (select private.status_scope(p_list) as id),
  src as (select lower(name) as name, category from public.statuses where id = p_status)
  select s.id
  from public.statuses s, scope
  where s.scope_id = scope.id
  order by
    (s.id = p_status) desc nulls last,
    (lower(s.name) = (select name from src)) desc nulls last,
    (s.category = (select category from src)) desc nulls last,
    (s.category = 'todo') desc,
    s.rank
  limit 1
$$;

grant execute on function private.status_scope(uuid), private.resolve_status(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Derive workspace_id (and list_id) from the parent row, so clients never choose them
-- ---------------------------------------------------------------------------------------------

create function private.derive_from_node() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  column_name text := tg_argv[0];
  node uuid;
  node_ws uuid;
begin
  node := (to_jsonb(new) ->> column_name)::uuid;
  if node is null then
    if tg_op = 'UPDATE' then new.workspace_id := old.workspace_id; end if;
    return new;
  end if;
  select workspace_id into node_ws from public.nodes where id = node;
  if node_ws is null then
    raise exception 'That item no longer exists.' using errcode = '23503';
  end if;
  if tg_op = 'UPDATE' and node_ws <> old.workspace_id then
    raise exception 'Items cannot move between workspaces.' using errcode = '23514';
  end if;
  new.workspace_id := node_ws;
  return new;
end $$;

create trigger statuses_derive before insert or update on public.statuses
  for each row execute function private.derive_from_node('scope_id');
create trigger list_groups_derive before insert or update on public.list_groups
  for each row execute function private.derive_from_node('list_id');
create trigger tags_derive before insert or update on public.tags
  for each row execute function private.derive_from_node('space_id');
create trigger custom_fields_derive before insert or update on public.custom_fields
  for each row execute function private.derive_from_node('scope_id');
create trigger views_derive before insert or update on public.views
  for each row execute function private.derive_from_node('node_id');

create function private.lists_only() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.nodes where id = new.list_id and kind = 'list') then
    raise exception 'Groups belong to lists.' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger list_groups_lists_only before insert or update of list_id on public.list_groups
  for each row execute function private.lists_only();

create function private.spaces_only() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.nodes where id = new.space_id and kind = 'space') then
    raise exception 'Tags belong to spaces.' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger tags_spaces_only before insert or update of space_id on public.tags
  for each row execute function private.spaces_only();

/** Children of a task: copy workspace and list from the task. */
create function private.derive_from_task() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t record;
begin
  select workspace_id, list_id into t from public.tasks where id = new.task_id;
  if t.workspace_id is null then
    raise exception 'That task no longer exists.' using errcode = '23503';
  end if;
  new.workspace_id := t.workspace_id;
  new.list_id := t.list_id;
  return new;
end $$;

create trigger checklists_derive before insert or update of task_id on public.checklists
  for each row execute function private.derive_from_task();
create trigger attachments_derive before insert or update of task_id on public.attachments
  for each row execute function private.derive_from_task();

create function private.checklist_items_derive() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c record;
begin
  select workspace_id, list_id, task_id into c from public.checklists where id = new.checklist_id;
  if c.task_id is null then
    raise exception 'That checklist no longer exists.' using errcode = '23503';
  end if;
  new.workspace_id := c.workspace_id;
  new.list_id := c.list_id;
  new.task_id := c.task_id;
  return new;
end $$;

create trigger checklist_items_derive before insert or update of checklist_id on public.checklist_items
  for each row execute function private.checklist_items_derive();

create function private.comments_before_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t record;
begin
  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.task_id := old.task_id;
    new.workspace_id := old.workspace_id;
    new.list_id := old.list_id;
    new.parent_id := old.parent_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    if new.body is distinct from old.body then
      if auth.uid() is not null and old.created_by is distinct from auth.uid() then
        raise exception 'Only the author can edit a comment.' using errcode = '42501';
      end if;
      new.edited_at := now();
    end if;
    if new.resolved_at is not null and old.resolved_at is null then
      new.resolved_by := private.actor_id();
    elsif new.resolved_at is null then
      new.resolved_by := null;
    end if;
  else
    select workspace_id, list_id into t from public.tasks where id = new.task_id;
    if t.workspace_id is null then
      raise exception 'That task no longer exists.' using errcode = '23503';
    end if;
    new.workspace_id := t.workspace_id;
    new.list_id := t.list_id;
    new.created_by := coalesce(private.actor_id(), new.created_by);
    new.created_at := now();
    new.edited_at := null;
    new.resolved_at := null;
    new.resolved_by := null;
    if new.parent_id is not null and not exists (
      select 1 from public.comments where id = new.parent_id and task_id = new.task_id
    ) then
      raise exception 'Replies must be on the same task.' using errcode = '23514';
    end if;
  end if;
  new.mentions := private.uniq(new.mentions);
  return new;
end $$;

create trigger comments_before_write before insert or update on public.comments
  for each row execute function private.comments_before_write();

create function private.reactions_derive() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c record;
begin
  select workspace_id, list_id, task_id into c from public.comments where id = new.comment_id;
  new.workspace_id := c.workspace_id;
  new.list_id := c.list_id;
  new.task_id := c.task_id;
  new.user_id := coalesce(auth.uid(), new.user_id);
  return new;
end $$;

create trigger comment_reactions_derive before insert on public.comment_reactions
  for each row execute function private.reactions_derive();

create function private.task_relations_derive() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  a record;
  b record;
begin
  select workspace_id, list_id into a from public.tasks where id = new.from_task_id;
  select workspace_id, list_id into b from public.tasks where id = new.to_task_id;
  if a.workspace_id is null or b.workspace_id is null or a.workspace_id <> b.workspace_id then
    raise exception 'Both tasks must be in the same workspace.' using errcode = '23514';
  end if;
  new.workspace_id := a.workspace_id;
  new.from_list_id := a.list_id;
  new.to_list_id := b.list_id;
  if tg_op = 'INSERT' then
    new.created_by := coalesce(private.actor_id(), new.created_by);
  end if;
  return new;
end $$;

create trigger task_relations_derive before insert or update on public.task_relations
  for each row execute function private.task_relations_derive();

-- ---------------------------------------------------------------------------------------------
-- Task triggers
-- ---------------------------------------------------------------------------------------------

create function private.tasks_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  l public.nodes;
begin
  if new.parent_id is not null then
    select list_id into new.list_id from public.tasks where id = new.parent_id;
    if new.list_id is null then
      raise exception 'The parent task no longer exists.' using errcode = '23503';
    end if;
  end if;
  select * into l from public.nodes where id = new.list_id;
  if not found or l.kind <> 'list' then
    raise exception 'Tasks must belong to a list.' using errcode = '23514';
  end if;
  new.workspace_id := l.workspace_id;
  update public.workspaces set task_seq = task_seq + 1 where id = l.workspace_id returning task_seq into new.number;

  new.status_id := private.resolve_status(new.status_id, new.list_id);
  new.status_category := coalesce((select category from public.statuses where id = new.status_id), 'todo');
  new.completed_at := case when new.status_category in ('done', 'closed') then coalesce(new.completed_at, now()) end;
  if new.group_id is not null and not exists (select 1 from public.list_groups where id = new.group_id and list_id = new.list_id) then
    new.group_id := null;
  end if;

  new.created_by := coalesce(private.actor_id(), new.created_by);
  new.updated_at := now();
  new.version := 1;
  new.assignee_ids := private.uniq(new.assignee_ids);
  new.tag_ids := private.uniq(new.tag_ids);
  new.watcher_ids := private.uniq(new.watcher_ids || new.assignee_ids || coalesce(array[new.created_by], '{}'));
  new.custom := coalesce(new.custom, '{}');
  new.checklist_total := 0;
  new.checklist_done := 0;
  new.comment_count := 0;
  new.attachment_count := 0;
  new.deleted_at := null;
  new.deleted_by := null;
  new.delete_batch := null;
  return new;
end $$;

create trigger tasks_before_insert before insert on public.tasks
  for each row execute function private.tasks_before_insert();

create function private.tasks_before_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.id := old.id;
  new.workspace_id := old.workspace_id;
  new.number := old.number;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  new.version := old.version + 1;
  new.updated_at := now();

  if new.parent_id is distinct from old.parent_id and new.parent_id is not null then
    if new.parent_id = new.id or exists (
      with recursive up as (
        select id, parent_id from public.tasks where id = new.parent_id
        union all
        select t.id, t.parent_id from public.tasks t join up on t.id = up.parent_id
      )
      select 1 from up where up.id = new.id
    ) then
      raise exception 'A task cannot become a subtask of itself.' using errcode = '23514';
    end if;
    select list_id into new.list_id from public.tasks where id = new.parent_id;
  end if;

  if new.list_id is distinct from old.list_id then
    if not exists (select 1 from public.nodes where id = new.list_id and kind = 'list' and workspace_id = old.workspace_id) then
      raise exception 'Tasks can only move to lists in the same workspace.' using errcode = '23514';
    end if;
    -- A subtask moved on its own leaves its parent behind.
    if new.parent_id is not null and new.parent_id is not distinct from old.parent_id
       and not exists (select 1 from public.tasks where id = new.parent_id and list_id = new.list_id) then
      new.parent_id := null;
    end if;
  end if;

  if new.group_id is not null and (new.group_id is distinct from old.group_id or new.list_id is distinct from old.list_id)
     and not exists (select 1 from public.list_groups where id = new.group_id and list_id = new.list_id) then
    new.group_id := null;
  end if;

  if new.status_id is distinct from old.status_id or new.list_id is distinct from old.list_id then
    new.status_id := private.resolve_status(new.status_id, new.list_id);
  end if;
  new.status_category := coalesce((select category from public.statuses where id = new.status_id), old.status_category);
  if new.status_category in ('done', 'closed') then
    if old.status_category not in ('done', 'closed') then
      new.completed_at := now();
      -- Completing a recurring task creates its next occurrence (see tasks_after_update).
      if new.recurrence is not null
         and coalesce(new.recurrence ->> 'mode', 'on_complete') = 'on_complete'
         and not coalesce((new.recurrence ->> 'spawned')::boolean, false) then
        new.recurrence := new.recurrence || '{"spawned": true}';
      end if;
    else
      new.completed_at := coalesce(old.completed_at, now());
    end if;
  else
    new.completed_at := null;
  end if;

  if new.assignee_ids is distinct from old.assignee_ids then
    new.assignee_ids := private.uniq(new.assignee_ids);
    new.watcher_ids := private.uniq(new.watcher_ids || new.assignee_ids);
  end if;
  if new.tag_ids is distinct from old.tag_ids then
    new.tag_ids := private.uniq(new.tag_ids);
  end if;
  if new.watcher_ids is distinct from old.watcher_ids then
    new.watcher_ids := private.uniq(new.watcher_ids);
  end if;
  return new;
end $$;

create trigger tasks_before_update before update on public.tasks
  for each row execute function private.tasks_before_update();

/** Keep everything that hangs off a task in the task's list when it moves. */
create function private.tasks_after_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.list_id is distinct from old.list_id then
    update public.tasks set list_id = new.list_id where parent_id = new.id and list_id is distinct from new.list_id;
    update public.checklists set list_id = new.list_id where task_id = new.id;
    update public.checklist_items set list_id = new.list_id where task_id = new.id;
    update public.comments set list_id = new.list_id where task_id = new.id;
    update public.comment_reactions set list_id = new.list_id where task_id = new.id;
    update public.attachments set list_id = new.list_id where task_id = new.id;
    update public.task_relations set from_list_id = new.list_id where from_task_id = new.id;
    update public.task_relations set to_list_id = new.list_id where to_task_id = new.id;
  end if;
  if coalesce((new.recurrence ->> 'spawned')::boolean, false)
     and not coalesce((old.recurrence ->> 'spawned')::boolean, false) then
    perform private.spawn_next_occurrence(new.id);
  end if;
  return null;
end $$;

-- spawn_next_occurrence is defined in the functions migration; plpgsql resolves it at run time.
create trigger tasks_after_update after update on public.tasks
  for each row execute function private.tasks_after_update();

-- Counters shown in list rows (checklist 2/5, comment and attachment counts).
create function private.refresh_task_counts() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  t uuid := coalesce(new.task_id, old.task_id);
begin
  if tg_table_name = 'checklist_items' then
    update public.tasks set
      checklist_total = (select count(*) from public.checklist_items where task_id = t),
      checklist_done = (select count(*) from public.checklist_items where task_id = t and done)
    where id = t;
  elsif tg_table_name = 'comments' then
    update public.tasks set comment_count = (select count(*) from public.comments where task_id = t and deleted_at is null)
    where id = t;
  elsif tg_table_name = 'attachments' then
    update public.tasks set attachment_count = (select count(*) from public.attachments where task_id = t and comment_id is null and field_id is null)
    where id = t;
  end if;
  return null;
end $$;

create trigger checklist_items_counts after insert or delete or update of done, task_id on public.checklist_items
  for each row execute function private.refresh_task_counts();
create trigger comments_counts after insert or delete or update of deleted_at on public.comments
  for each row execute function private.refresh_task_counts();
create trigger attachments_counts after insert or delete on public.attachments
  for each row execute function private.refresh_task_counts();

/** Commenters, people they mention and assigned commenters follow the task from then on. */
create function private.comments_auto_watch() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  people uuid[] := private.uniq(coalesce(array[new.created_by], '{}') || new.mentions || coalesce(array[new.assignee_id], '{}'));
begin
  update public.tasks
  set watcher_ids = private.uniq(watcher_ids || people)
  where id = new.task_id and not (watcher_ids @> people);
  return null;
end $$;

create trigger comments_auto_watch after insert or update of mentions, assignee_id on public.comments
  for each row execute function private.comments_auto_watch();

/** Statuses: a category change re-derives the tasks that use the status; deleting one moves them. */
create function private.statuses_after_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.category is distinct from old.category then
    update public.tasks set status_id = status_id where status_id = new.id;
  end if;
  return null;
end $$;

create trigger statuses_after_update after update of category on public.statuses
  for each row execute function private.statuses_after_update();

create function private.statuses_before_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  replacement uuid;
begin
  -- The whole scope is going away (its node was deleted): nothing to reassign.
  if not exists (select 1 from public.nodes where id = old.scope_id) then
    return old;
  end if;
  select id into replacement from public.statuses
  where scope_id = old.scope_id and id <> old.id
  order by (category = old.category) desc, rank
  limit 1;
  if replacement is null then
    -- Only a node that still owns its statuses (every space does) must keep at least one.
    if exists (
      select 1 from public.nodes
      where id = old.scope_id and (kind = 'space' or coalesce((settings ->> 'own_statuses')::boolean, false))
    ) then
      raise exception 'A list needs at least one status.' using errcode = '23514';
    end if;
    return old;
  end if;
  update public.tasks set status_id = replacement where status_id = old.id;
  return old;
end $$;

create trigger statuses_before_delete before delete on public.statuses
  for each row execute function private.statuses_before_delete();

/** New spaces start with a sensible workflow. */
create function private.spaces_default_statuses() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'space' then
    insert into public.statuses (workspace_id, scope_id, name, color, category, rank) values
      (new.workspace_id, new.id, 'To do', '#94a3b8', 'todo', 'a0'),
      (new.workspace_id, new.id, 'In progress', '#3b82f6', 'active', 'a1'),
      (new.workspace_id, new.id, 'In review', '#a855f7', 'active', 'a2'),
      (new.workspace_id, new.id, 'Done', '#22c55e', 'done', 'a3');
  end if;
  return null;
end $$;

create trigger nodes_default_statuses after insert on public.nodes
  for each row execute function private.spaces_default_statuses();

/** Deleting a tag or a custom field removes it from every task. */
create function private.tags_after_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks set tag_ids = array_remove(tag_ids, old.id) where tag_ids @> array[old.id];
  return null;
end $$;

create trigger tags_after_delete after delete on public.tags
  for each row execute function private.tags_after_delete();

create function private.custom_fields_after_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks set custom = custom - old.id::text
  where workspace_id = old.workspace_id and custom ? old.id::text;
  return null;
end $$;

create trigger custom_fields_after_delete after delete on public.custom_fields
  for each row execute function private.custom_fields_after_delete();

-- ---------------------------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------------------------

alter table public.statuses enable row level security;
alter table public.list_groups enable row level security;
alter table public.tags enable row level security;
alter table public.custom_fields enable row level security;
alter table public.views enable row level security;
alter table public.favorites enable row level security;
alter table public.tasks enable row level security;
alter table public.checklists enable row level security;
alter table public.checklist_items enable row level security;
alter table public.task_relations enable row level security;
alter table public.comments enable row level security;
alter table public.comment_reactions enable row level security;
alter table public.attachments enable row level security;

-- Statuses, groups and tags follow their node.
create policy "statuses: read" on public.statuses for select to authenticated
  using (scope_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "statuses: add" on public.statuses for insert to authenticated
  with check (scope_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "statuses: edit" on public.statuses for update to authenticated
  using (scope_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "statuses: remove" on public.statuses for delete to authenticated
  using (scope_id = any ((select private.my_node_ids(3))::uuid[]));

create policy "groups: read" on public.list_groups for select to authenticated
  using (list_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "groups: add" on public.list_groups for insert to authenticated
  with check (list_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "groups: edit" on public.list_groups for update to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "groups: remove" on public.list_groups for delete to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]));

create policy "tags: read" on public.tags for select to authenticated
  using (space_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "tags: add" on public.tags for insert to authenticated
  with check (space_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "tags: edit" on public.tags for update to authenticated
  using (space_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "tags: remove" on public.tags for delete to authenticated
  using (space_id = any ((select private.my_node_ids(3))::uuid[]));

-- Workspace-wide fields are managed by admins; scoped ones by whoever can edit the scope.
create policy "fields: read" on public.custom_fields for select to authenticated
  using (
    workspace_id = any ((select private.my_workspace_ids())::uuid[])
    and (scope_id is null or scope_id = any ((select private.my_node_ids(1))::uuid[]))
  );
create policy "fields: add" on public.custom_fields for insert to authenticated
  with check (
    (scope_id is null and workspace_id = any ((select private.my_admin_workspace_ids())::uuid[]))
    or scope_id = any ((select private.my_node_ids(3))::uuid[])
  );
create policy "fields: edit" on public.custom_fields for update to authenticated
  using (
    (scope_id is null and workspace_id = any ((select private.my_admin_workspace_ids())::uuid[]))
    or scope_id = any ((select private.my_node_ids(3))::uuid[])
  );
create policy "fields: remove" on public.custom_fields for delete to authenticated
  using (
    (scope_id is null and workspace_id = any ((select private.my_admin_workspace_ids())::uuid[]))
    or scope_id = any ((select private.my_node_ids(3))::uuid[])
  );

-- Views: shared ones follow the node; private ones belong to their owner alone.
create policy "views: read" on public.views for select to authenticated
  using (
    workspace_id = any ((select private.my_workspace_ids())::uuid[])
    and (node_id is null or node_id = any ((select private.my_node_ids(1))::uuid[]))
    and (not is_private or owner_id = (select auth.uid()))
  );
create policy "views: add" on public.views for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and (
      (node_id is null and workspace_id = any ((select private.my_workspace_ids())::uuid[]) and (is_private or workspace_id = any ((select private.my_staff_workspace_ids())::uuid[])))
      or (is_private and node_id = any ((select private.my_node_ids(1))::uuid[]))
      or node_id = any ((select private.my_node_ids(3))::uuid[])
    )
  );
create policy "views: edit" on public.views for update to authenticated
  using (
    owner_id = (select auth.uid())
    or (not is_private and (
      node_id = any ((select private.my_node_ids(3))::uuid[])
      or (node_id is null and workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]))
    ))
  );
create policy "views: remove" on public.views for delete to authenticated
  using (
    owner_id = (select auth.uid())
    or (not is_private and (
      node_id = any ((select private.my_node_ids(3))::uuid[])
      or (node_id is null and workspace_id = any ((select private.my_admin_workspace_ids())::uuid[]))
    ))
  );

create policy "favorites: mine" on public.favorites for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and workspace_id = any ((select private.my_workspace_ids())::uuid[]));

-- Tasks: read by list; created directly; changed only through update_tasks().
create policy "tasks: read" on public.tasks for select to authenticated
  using (list_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "tasks: create" on public.tasks for insert to authenticated
  with check (list_id = any ((select private.my_node_ids(3))::uuid[]));

revoke insert, update, delete on public.tasks from anon, authenticated;
grant insert (
  id, list_id, parent_id, group_id, title, description, description_text, status_id, priority,
  start_at, start_all_day, due_at, due_all_day, estimate_min, points, rank, assignee_ids,
  watcher_ids, tag_ids, custom, recurrence, created_at
) on public.tasks to authenticated;

create policy "checklists: read" on public.checklists for select to authenticated
  using (list_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "checklists: add" on public.checklists for insert to authenticated
  with check (list_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "checklists: edit" on public.checklists for update to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "checklists: remove" on public.checklists for delete to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]));

create policy "checklist items: read" on public.checklist_items for select to authenticated
  using (list_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "checklist items: add" on public.checklist_items for insert to authenticated
  with check (list_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "checklist items: edit" on public.checklist_items for update to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "checklist items: remove" on public.checklist_items for delete to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]));

revoke insert, update on public.checklists, public.checklist_items from anon, authenticated;
grant insert (id, task_id, name, rank) on public.checklists to authenticated;
grant update (name, rank) on public.checklists to authenticated;
grant insert (id, checklist_id, title, done, assignee_id, rank) on public.checklist_items to authenticated;
grant update (checklist_id, title, done, assignee_id, rank) on public.checklist_items to authenticated;

create policy "relations: read" on public.task_relations for select to authenticated
  using (
    from_list_id = any ((select private.my_node_ids(1))::uuid[])
    or to_list_id = any ((select private.my_node_ids(1))::uuid[])
  );
create policy "relations: add" on public.task_relations for insert to authenticated
  with check (
    from_list_id = any ((select private.my_node_ids(3))::uuid[])
    and to_list_id = any ((select private.my_node_ids(1))::uuid[])
  );
create policy "relations: remove" on public.task_relations for delete to authenticated
  using (
    from_list_id = any ((select private.my_node_ids(3))::uuid[])
    or to_list_id = any ((select private.my_node_ids(3))::uuid[])
  );

revoke insert, update on public.task_relations from anon, authenticated;
grant insert (id, from_task_id, to_task_id, kind) on public.task_relations to authenticated;

-- Comments need comment permission (2); guests with view-only access can read but not post.
create policy "comments: read" on public.comments for select to authenticated
  using (list_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "comments: post" on public.comments for insert to authenticated
  with check (list_id = any ((select private.my_node_ids(2))::uuid[]) and created_by = (select auth.uid()));
create policy "comments: edit or resolve" on public.comments for update to authenticated
  using (
    created_by = (select auth.uid())
    or assignee_id = (select auth.uid())
    or list_id = any ((select private.my_node_ids(3))::uuid[])
  );

revoke insert, update, delete on public.comments from anon, authenticated;
grant insert (id, task_id, parent_id, body, body_text, mentions, assignee_id) on public.comments to authenticated;
grant update (body, body_text, mentions, assignee_id, resolved_at, deleted_at) on public.comments to authenticated;

create policy "reactions: read" on public.comment_reactions for select to authenticated
  using (list_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "reactions: add mine" on public.comment_reactions for insert to authenticated
  with check (user_id = (select auth.uid()) and list_id = any ((select private.my_node_ids(2))::uuid[]));
create policy "reactions: remove mine" on public.comment_reactions for delete to authenticated
  using (user_id = (select auth.uid()));

revoke insert, update on public.comment_reactions from anon, authenticated;
grant insert (comment_id, emoji) on public.comment_reactions to authenticated;

create policy "attachments: read" on public.attachments for select to authenticated
  using (list_id = any ((select private.my_node_ids(1))::uuid[]));
create policy "attachments: add" on public.attachments for insert to authenticated
  with check (
    list_id = any ((select private.my_node_ids(case when comment_id is null then 3 else 2 end))::uuid[])
    and created_by = (select auth.uid())
  );
create policy "attachments: remove" on public.attachments for delete to authenticated
  using (created_by = (select auth.uid()) or list_id = any ((select private.my_node_ids(3))::uuid[]));

revoke insert, update on public.attachments from anon, authenticated;
grant insert (id, task_id, comment_id, field_id, name, mime, size, storage_path) on public.attachments to authenticated;
