-- Templates are readable by every member of the workspace, so a template must never carry what
-- some members cannot see: private items are refused as a template's root and left out below it.
-- (Before this, a member with a grant on a private list could save it, or a space holding it, and
-- every other member could read its tasks from public.templates.)

create or replace function private.template_node(p_node uuid, p_root boolean, p_base timestamptz, p_people boolean, p_drop text[])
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
      where c.parent_id = n.id and c.kind::text in ('folder', 'list') and c.deleted_at is null and c.archived_at is null
        and not c.is_private and private.node_perm(c.id) >= 1
    ));
  end if;
  return result;
end $$;

create or replace function public.save_template(p_node uuid, p_name text, p_description text default '', p_keep_assignees boolean default false, p_today date default null)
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
  if n.is_private or cardinality(n.private_path) > 0 then
    raise exception 'Private items can''t be saved as templates, because everyone in the workspace can see templates.' using errcode = '22023';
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
