-- Intake forms: a public page (/f/<token>) whose answers become a task in one list.
--
-- Editors of a list manage its forms through RLS. Signed-out people never read the forms table:
-- they call public_form(token) for what the page shows and submit_form(token, payload) to answer.
-- Both are security definer and only ever look a form up by its unguessable token.
--
-- fields is an ordered array of questions: { builtin: title|description|due|priority } or
-- { field_id: <custom field> }, each with label, required and help. Questions whose custom field
-- was deleted, moved out of the list's reach or has a type a form cannot ask are skipped.

create table public.forms (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  list_id uuid not null references public.nodes (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  fields jsonb not null default '[{"builtin": "title", "label": "Title", "required": true}]'
    check (jsonb_typeof(fields) = 'array' and jsonb_array_length(fields) <= 50 and pg_column_size(fields) <= 32768),
  public_token text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  enabled boolean not null default true,
  default_assignee uuid references auth.users (id) on delete set null,
  default_status uuid references public.statuses (id) on delete set null,
  submit_message text not null default '' check (char_length(submit_message) <= 1000),
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index forms_list_idx on public.forms (list_id);

/** One row per accepted response: the rate limit counts these. */
create table public.form_submissions (
  id bigint generated always as identity primary key,
  form_id uuid not null references public.forms (id) on delete cascade,
  task_id uuid references public.tasks (id) on delete set null,
  created_at timestamptz not null default now()
);

create index form_submissions_recent_idx on public.form_submissions (form_id, created_at);

create trigger forms_derive before insert or update on public.forms
  for each row execute function private.derive_from_node('list_id');

create function private.forms_list_only() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.nodes where id = new.list_id and kind = 'list') then
    raise exception 'Forms belong to lists.' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger forms_list_only before insert or update of list_id on public.forms
  for each row execute function private.forms_list_only();
create trigger forms_touch before update on public.forms
  for each row execute function private.touch_updated_at();

alter table public.forms enable row level security;
alter table public.form_submissions enable row level security;

create policy "forms: editors read" on public.forms for select to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "forms: editors add" on public.forms for insert to authenticated
  with check (list_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "forms: editors change" on public.forms for update to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]));
create policy "forms: editors remove" on public.forms for delete to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]));

-- A form never moves list, and its token and author are the server's.
revoke all on public.forms, public.form_submissions from anon, authenticated;
grant select, delete on public.forms to authenticated;
grant insert (id, list_id, name, description, fields, enabled, default_assignee, default_status, submit_message) on public.forms to authenticated;
grant update (name, description, fields, enabled, default_assignee, default_status, submit_message) on public.forms to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Ranks: a key after the last task, the SQL twin of fractional-indexing's incrementInteger, so
-- responses land at the bottom of the list without keys growing a character per response.
-- ---------------------------------------------------------------------------------------------

create function private.rank_after(p_last text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  digits constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  head text;
  len integer;
  ds text[];
  i integer;
  d integer;
begin
  if p_last is null or p_last = '' then return 'a0'; end if;
  head := left(p_last, 1);
  len := case
    when ascii(head) between ascii('a') and ascii('z') then ascii(head) - ascii('a') + 2
    when ascii(head) between ascii('A') and ascii('Z') then ascii('Z') - ascii(head) + 2
  end;
  if len is null or char_length(p_last) < len then return p_last || 'V'; end if;
  ds := regexp_split_to_array(substr(p_last, 2, len - 1), '');
  for i in reverse array_length(ds, 1)..1 loop
    d := strpos(digits, ds[i]);
    if d = 0 then return p_last || 'V'; end if;
    if d < 62 then
      ds[i] := substr(digits, d + 1, 1);
      return head || array_to_string(ds, '');
    end if;
    ds[i] := '0';
  end loop;
  -- Every digit carried: the integer part grows (or shrinks, for negative heads) by one digit.
  if head = 'Z' then return 'a0'; end if;
  if head = 'z' then return p_last || 'V'; end if;
  head := chr(ascii(head) + 1);
  if ascii(head) > ascii('a') then ds := ds || '0'::text; else ds := ds[1:array_length(ds, 1) - 1]; end if;
  return head || coalesce(array_to_string(ds, ''), '');
end $$;

-- ---------------------------------------------------------------------------------------------
-- Questions as the public page sees them
-- ---------------------------------------------------------------------------------------------

/**
 * The form's live questions, in order: { key, label, help, required, type, options?, max?,
 * currency? }. key is the builtin name or the custom field id; type is a custom field type, or
 * title / description / due / priority.
 */
create function private.form_questions(p_form public.forms) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(q.item order by q.ord), '[]'::jsonb)
  from (
    select e.ord,
      jsonb_strip_nulls(jsonb_build_object(
        'key', coalesce(e.v ->> 'builtin', cf.id::text),
        'label', left(coalesce(nullif(trim(e.v ->> 'label'), ''), cf.name, initcap(e.v ->> 'builtin')), 200),
        'help', left(nullif(trim(e.v ->> 'help'), ''), 500),
        'required', e.v ->> 'builtin' = 'title' or coalesce((e.v ->> 'required')::boolean, false),
        'type', coalesce(e.v ->> 'builtin', cf.type),
        'options', case when cf.type in ('dropdown', 'labels') then
          (select jsonb_agg(jsonb_build_object('id', o ->> 'id', 'label', o ->> 'label', 'color', o ->> 'color'))
           from jsonb_array_elements(coalesce(cf.config -> 'options', '[]')) o) end,
        'max', case when cf.type = 'rating' then coalesce(cf.config -> 'max', '5') end,
        'currency', case when cf.type = 'currency' then cf.config -> 'currency' end
      )) as item
    from jsonb_array_elements(p_form.fields) with ordinality e(v, ord)
    join public.nodes l on l.id = p_form.list_id
    left join public.custom_fields cf
      on cf.id = private.try_uuid(e.v ->> 'field_id')
      and cf.workspace_id = p_form.workspace_id
      and (cf.scope_id is null or cf.scope_id = any (l.ancestor_ids || l.id))
      and cf.type in ('text', 'long_text', 'number', 'currency', 'percent', 'date', 'dropdown', 'labels',
                      'checkbox', 'rating', 'url', 'email', 'phone')
    where jsonb_typeof(e.v) = 'object'
      and (e.v ->> 'builtin' in ('title', 'description', 'due', 'priority') or cf.id is not null)
  ) q
$$;

/** What /f/<token> shows. Null when the token is wrong, the form is off or its list is gone. */
create function public.public_form(p_token text)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', f.name,
    'description', f.description,
    'workspace_name', w.name,
    'workspace_color', w.color,
    'workspace_logo', w.logo_url,
    'questions', private.form_questions(f)
  )
  from public.forms f
  join public.workspaces w on w.id = f.workspace_id
  join public.nodes l on l.id = f.list_id
  where char_length(p_token) <= 64
    and f.public_token = p_token
    and f.enabled
    and l.deleted_at is null
$$;

-- ---------------------------------------------------------------------------------------------
-- Submitting
-- ---------------------------------------------------------------------------------------------

/**
 * Turn one response into a task. p_payload: { values: { <question key>: value }, website: '' }.
 * Dates arrive as YYYY-MM-DD, priority as 1–4, labels as option ids, everything else in the shape
 * update_tasks() stores. `website` is a honeypot: bots fill it in, people never see it, and a
 * filled one is thanked without anything being saved.
 */
create function public.submit_form(p_token text, p_payload jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  f public.forms;
  l public.nodes;
  thanks jsonb;
  vals jsonb;
  q jsonb;
  k text;
  v jsonb;
  s text;
  t_title text;
  t_desc text := '';
  t_due timestamptz;
  d timestamptz;
  t_priority smallint := 0;
  t_custom jsonb := '{}';
  assignee uuid;
  recipient uuid;
  new_task public.tasks;
  ev bigint;
begin
  if p_token is null or char_length(p_token) > 64 then
    raise exception 'This form is not available.' using errcode = 'P0002';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 65536 then
    raise exception 'Your answers are too long to send. Shorten them and try again.' using errcode = '22023';
  end if;

  -- The row lock serialises responses to one form, so the rate limit below counts exactly.
  select * into f from public.forms where public_token = p_token for update;
  select * into l from public.nodes where id = f.list_id;
  if f.id is null or not f.enabled or l.deleted_at is not null then
    raise exception 'This form is not accepting responses.' using errcode = 'P0002';
  end if;
  thanks := jsonb_build_object('message', nullif(f.submit_message, ''));

  if coalesce(p_payload ->> 'website', '') <> '' then
    return thanks;
  end if;

  if (select count(*) from public.form_submissions where form_id = f.id and created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'This form is getting a lot of responses right now. Please try again in a few minutes.' using errcode = '54000';
  end if;

  vals := coalesce(p_payload -> 'values', '{}');
  if jsonb_typeof(vals) <> 'object' then
    raise exception 'Your answers could not be read.' using errcode = '22023';
  end if;

  for q in select value from jsonb_array_elements(private.form_questions(f)) loop
    k := q ->> 'key';
    v := vals -> k;
    if v is null or v = 'null'::jsonb or v = '""'::jsonb or v = '[]'::jsonb or v = 'false'::jsonb
       or (jsonb_typeof(v) = 'string' and trim(v #>> '{}') = '') then
      if (q ->> 'required')::boolean then
        raise exception '% is required.', q ->> 'label' using errcode = '22023';
      end if;
      continue;
    end if;
    s := case when jsonb_typeof(v) = 'string' then trim(v #>> '{}') end;

    case q ->> 'type'
      when 'title' then
        if s is null then raise exception 'Enter text for %.', q ->> 'label' using errcode = '22023'; end if;
        t_title := left(s, 500);
      when 'description' then
        if s is null or char_length(s) > 10000 then
          raise exception '% must be text of at most 10,000 characters.', q ->> 'label' using errcode = '22023';
        end if;
        t_desc := s;
      when 'priority' then
        if jsonb_typeof(v) <> 'number' or (v #>> '{}') not in ('1', '2', '3', '4') then
          raise exception 'Choose a priority for %.', q ->> 'label' using errcode = '22023';
        end if;
        t_priority := (v #>> '{}')::smallint;
      when 'due', 'date' then
        begin
          if s !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'bad date'; end if;
          d := (s || 'T00:00:00Z')::timestamptz;
        exception when others then
          raise exception 'Enter a valid date for %.', q ->> 'label' using errcode = '22023';
        end;
        if q ->> 'type' = 'due' then
          t_due := d;
        else
          t_custom := t_custom || jsonb_build_object(k, jsonb_build_object('at', s || 'T00:00:00.000Z', 'allDay', true));
        end if;
      else
        if q ->> 'type' = 'email' and (s is null or s !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
          raise exception 'Enter a valid email address for %.', q ->> 'label' using errcode = '22023';
        end if;
        if q ->> 'type' = 'url' and (s is null or s !~* '^https?://\S+$') then
          raise exception 'Enter a web address starting with http:// or https:// for %.', q ->> 'label' using errcode = '22023';
        end if;
        if s is not null then v := to_jsonb(s); end if;
        if not private.valid_field_value(q ->> 'type', (select config from public.custom_fields where id = k::uuid), v) then
          raise exception 'That answer does not fit %.', q ->> 'label' using errcode = '22023';
        end if;
        t_custom := t_custom || jsonb_build_object(k, v);
    end case;
  end loop;

  -- Only someone who can still see the list is assigned or told about it.
  select m.user_id into assignee from public.workspace_members m
  where m.workspace_id = f.workspace_id and m.user_id = f.default_assignee
    and private.user_node_perm(m.user_id, f.list_id) >= 1;

  perform set_config('orbit.batch', gen_random_uuid()::text, true);
  insert into public.tasks (list_id, title, description, description_text, status_id, priority, due_at, due_all_day, assignee_ids, custom, rank)
  values (
    f.list_id,
    coalesce(t_title, left(f.name || ' response', 500)),
    case when t_desc <> '' then jsonb_build_object('type', 'doc', 'content', (
      select jsonb_agg(case when p = '' then '{"type": "paragraph"}'::jsonb
        else jsonb_build_object('type', 'paragraph', 'content', jsonb_build_array(jsonb_build_object('type', 'text', 'text', p))) end order by n)
      from regexp_split_to_table(t_desc, '\r?\n') with ordinality x(p, n))) end,
    t_desc,
    f.default_status,
    t_priority,
    t_due,
    true,
    coalesce(array[assignee], '{}'),
    t_custom,
    private.rank_after((select max(rank) from public.tasks where list_id = f.list_id and parent_id is null and deleted_at is null))
  )
  returning * into new_task;

  insert into public.form_submissions (form_id, task_id) values (f.id, new_task.id);
  insert into public.events (workspace_id, actor_id, verb, entity_type, entity_id, task_id, list_id, changes, batch_id)
  values (f.workspace_id, null, 'submitted', 'form', f.id, new_task.id, f.list_id, jsonb_build_object('form', f.name), private.batch_id())
  returning id into ev;

  -- The created event told the assignee "Someone assigned you"; say what really happened instead,
  -- and tell the form's author when nobody is assigned.
  delete from public.notifications where task_id = new_task.id and kind = 'assigned';
  select m.user_id into recipient from public.workspace_members m
  where m.workspace_id = f.workspace_id and m.user_id = coalesce(assignee, f.created_by)
    and private.user_node_perm(m.user_id, f.list_id) >= 1;
  if recipient is not null then
    insert into public.notifications (workspace_id, user_id, kind, task_id, event_id, data)
    select f.workspace_id, recipient, 'form', new_task.id, ev,
      jsonb_build_object('title', new_task.title, 'ref', w.task_prefix || '-' || new_task.number, 'list_id', f.list_id, 'changes', jsonb_build_object('form', f.name))
    from public.workspaces w where w.id = f.workspace_id;
  end if;

  return thanks;
end $$;

revoke execute on function public.public_form(text), public.submit_form(text, jsonb) from public;
grant execute on function public.public_form(text), public.submit_form(text, jsonb) to anon, authenticated, service_role;
grant execute on function private.rank_after(text), private.form_questions(public.forms) to service_role;
