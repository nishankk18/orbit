-- Review of 20261117100800_forms.sql.
--
-- 1. Guests never manage forms. The app hides "Forms…" from them, but a guest given edit access to
--    a list could still create one through the API: a public link, made by someone outside the
--    team, that writes tasks into the workspace. Forms are now for full members only.
-- 2. The "form" inbox notification follows the recipient's notification settings like every other
--    type (Settings › Notifications › Form responses).

drop policy "forms: editors read" on public.forms;
drop policy "forms: editors add" on public.forms;
drop policy "forms: editors change" on public.forms;
drop policy "forms: editors remove" on public.forms;

create policy "forms: editors read" on public.forms for select to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]) and workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]));
create policy "forms: editors add" on public.forms for insert to authenticated
  with check (list_id = any ((select private.my_node_ids(3))::uuid[]) and workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]));
create policy "forms: editors change" on public.forms for update to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]) and workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]));
create policy "forms: editors remove" on public.forms for delete to authenticated
  using (list_id = any ((select private.my_node_ids(3))::uuid[]) and workspace_id = any ((select private.my_staff_workspace_ids())::uuid[]));

/**
 * Turn one response into a task. p_payload: { values: { <question key>: value }, website: '' }.
 * Dates arrive as YYYY-MM-DD, priority as 1–4, labels as option ids, everything else in the shape
 * update_tasks() stores. `website` is a honeypot: bots fill it in, people never see it, and a
 * filled one is thanked without anything being saved.
 */
create or replace function public.submit_form(p_token text, p_payload jsonb)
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
    and private.user_node_perm(m.user_id, f.list_id) >= 1
    -- Addressed to them, so muting the list does not silence it; turning the type off does.
    and coalesce((select p.types -> 'form' from public.notification_prefs p
                  where p.user_id = m.user_id and p.workspace_id = f.workspace_id), 'true') <> 'false'::jsonb;
  if recipient is not null then
    insert into public.notifications (workspace_id, user_id, kind, task_id, event_id, data)
    select f.workspace_id, recipient, 'form', new_task.id, ev,
      jsonb_build_object('title', new_task.title, 'ref', w.task_prefix || '-' || new_task.number, 'list_id', f.list_id, 'changes', jsonb_build_object('form', f.name))
    from public.workspaces w where w.id = f.workspace_id;
  end if;

  return thanks;
end $$;
