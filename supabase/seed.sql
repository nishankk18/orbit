-- Local development data. Runs after migrations on `supabase db reset`; never applied to production.
--
-- Sign in at http://127.0.0.1:5173 with any of these (password: orbit-demo-pass):
--   alex@orbit.test    owner of "Acme Inc"
--   sam@orbit.test     member
--   jordan@orbit.test  member
--   casey@orbit.test   guest with access to the Marketing space only
--
-- For a 10k-task performance list: select private.seed_perf_tasks('<list id>', 10000);

create or replace function private.seed_user(p_id uuid, p_email text, p_name text) returns void
language sql as $$
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) values (
    '00000000-0000-0000-0000-000000000000', p_id, 'authenticated', 'authenticated', p_email,
    extensions.crypt('orbit-demo-pass', extensions.gen_salt('bf')), now(),
    '{"provider": "email", "providers": ["email"]}', jsonb_build_object('full_name', p_name),
    now(), now(), '', '', '', ''
  );
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), p_id, p_id::text, jsonb_build_object('sub', p_id::text, 'email', p_email, 'email_verified', true), 'email', now(), now(), now());
$$;

create or replace function private.act_as(p_user uuid) returns void
language sql as $$
  select set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated', 'email', (select email from auth.users where id = p_user))::text, true);
$$;

/** Base-62 rank keys in order: a0, a1, ... az (62 keys), then b00, b01, ... */
create or replace function private.seed_rank(i integer) returns text
language sql immutable as $$
  select case
    when i < 62 then 'a' || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', i + 1, 1)
    else 'c' || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', (i / 3844) % 62 + 1, 1)
             || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', (i / 62) % 62 + 1, 1)
             || substr('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz', i % 62 + 1, 1)
  end
$$;

/** All-day date n days from today, stored the Orbit way (UTC midnight). */
create or replace function private.seed_day(n integer) returns timestamptz
language sql stable as $$
  select ((current_date + n)::timestamp) at time zone 'UTC'
$$;

create or replace function private.seed_perf_tasks(p_list uuid, p_count integer default 10000) returns integer
language plpgsql as $$
declare
  members uuid[];
  statuses uuid[];
  words text[] := array['Draft', 'Review', 'Ship', 'Fix', 'Design', 'Plan', 'Test', 'Update', 'Write', 'Research', 'Refactor', 'Migrate', 'Audit', 'Polish', 'Measure'];
  things text[] := array['onboarding flow', 'pricing page', 'billing webhook', 'search index', 'mobile nav', 'email digest', 'API docs', 'dark mode', 'CSV export', 'Gantt zoom', 'invite flow', 'audit log', 'dashboard widget', 'release notes', 'perf budget'];
begin
  select array_agg(user_id) into members from public.workspace_members m join public.nodes n on n.workspace_id = m.workspace_id where n.id = p_list and m.role <> 'guest';
  select array_agg(id order by rank) into statuses from public.statuses where scope_id = private.status_scope(p_list);
  insert into public.tasks (list_id, title, status_id, priority, start_at, due_at, estimate_min, points, rank, assignee_ids)
  select
    p_list,
    words[1 + (g * 7) % array_length(words, 1)] || ' ' || things[1 + (g * 11) % array_length(things, 1)] || ' #' || g,
    statuses[1 + (g * 3) % array_length(statuses, 1)],
    (g % 5)::smallint,
    case when g % 3 = 0 then private.seed_day((g % 60) - 20) end,
    case when g % 4 <> 0 then private.seed_day((g % 60) - 15) end,
    case when g % 2 = 0 then 30 * (1 + g % 8) end,
    case when g % 3 = 0 then (1 + g % 8) end,
    private.seed_rank(100000 + g),
    case when g % 6 = 0 then '{}'::uuid[] else array[members[1 + g % array_length(members, 1)]] end
  from generate_series(1, p_count) g;
  return p_count;
end $$;

do $$
declare
  alex uuid := '11111111-1111-4111-8111-111111111111';
  sam uuid := '22222222-2222-4222-8222-222222222222';
  jordan uuid := '33333333-3333-4333-8333-333333333333';
  casey uuid := '44444444-4444-4444-8444-444444444444';
  created jsonb;
  ws uuid;
  product uuid;
  roadmap uuid;
  launch uuid;
  backlog uuid;
  bugs uuid;
  marketing uuid;
  campaigns uuid;
  content uuid;
  leadership uuid;
  hiring uuid;
  s_todo uuid; s_progress uuid; s_review uuid; s_done uuid; s_blocked uuid;
  m_todo uuid; m_progress uuid; m_done uuid;
  f_effort uuid; f_budget uuid; f_progress uuid; f_customer uuid; f_channel uuid; f_score uuid; f_link uuid;
  g_now uuid; g_next uuid; g_later uuid;
  t_epic uuid; t_onboard uuid; t_pricing uuid; t_billing uuid; t_launch_post uuid; t_bug1 uuid;
  tag_frontend uuid; tag_backend uuid; tag_customer uuid;
  cl uuid;
  task_ids uuid[];
begin
  perform private.seed_user(alex, 'alex@orbit.test', 'Alex Rivera');
  perform private.seed_user(sam, 'sam@orbit.test', 'Sam Lee');
  perform private.seed_user(jordan, 'jordan@orbit.test', 'Jordan Patel');
  perform private.seed_user(casey, 'casey@orbit.test', 'Casey Morgan');
  update public.profiles set timezone = 'America/New_York';

  perform private.act_as(alex);
  created := public.create_workspace('Acme Inc');
  ws := (created ->> 'workspace_id')::uuid;
  product := (created ->> 'space_id')::uuid;
  update public.nodes set name = 'Product', icon = 'rocket', color = '#6366f1' where id = product;
  delete from public.nodes where id = (created ->> 'list_id')::uuid;

  insert into public.workspace_members (workspace_id, user_id, role) values
    (ws, sam, 'member'), (ws, jordan, 'member'), (ws, casey, 'guest');

  -- Product space
  insert into public.nodes (workspace_id, parent_id, kind, name, rank, color) values (ws, product, 'folder', 'Roadmap', 'a0', '#8b5cf6') returning id into roadmap;
  insert into public.nodes (workspace_id, parent_id, kind, name, rank, color) values (ws, roadmap, 'list', 'Q4 Launch', 'a0', '#6366f1') returning id into launch;
  insert into public.nodes (workspace_id, parent_id, kind, name, rank) values (ws, roadmap, 'list', 'Backlog', 'a1') returning id into backlog;
  insert into public.nodes (workspace_id, parent_id, kind, name, rank, color) values (ws, product, 'list', 'Bugs', 'a1', '#ef4444') returning id into bugs;

  select id into s_todo from public.statuses where scope_id = product and name = 'To do';
  select id into s_progress from public.statuses where scope_id = product and name = 'In progress';
  select id into s_review from public.statuses where scope_id = product and name = 'In review';
  select id into s_done from public.statuses where scope_id = product and name = 'Done';
  insert into public.statuses (workspace_id, scope_id, name, color, category, rank)
  values (ws, product, 'Blocked', '#f97316', 'active', 'a25') returning id into s_blocked;

  -- Marketing space, with Monday-style statuses
  insert into public.nodes (workspace_id, kind, name, rank, color, icon) values (ws, 'space', 'Marketing', 'a1', '#ec4899', 'megaphone') returning id into marketing;
  delete from public.statuses where scope_id = marketing and name in ('In review');
  update public.statuses set name = 'Working on it', color = '#fdab3d' where scope_id = marketing and name = 'In progress';
  update public.statuses set name = 'Not started', color = '#c4c4c4' where scope_id = marketing and name = 'To do';
  update public.statuses set color = '#00c875' where scope_id = marketing and name = 'Done';
  insert into public.statuses (workspace_id, scope_id, name, color, category, rank) values (ws, marketing, 'Stuck', '#e2445c', 'active', 'a15');
  select id into m_todo from public.statuses where scope_id = marketing and name = 'Not started';
  select id into m_progress from public.statuses where scope_id = marketing and name = 'Working on it';
  select id into m_done from public.statuses where scope_id = marketing and name = 'Done';
  insert into public.nodes (workspace_id, parent_id, kind, name, rank) values (ws, marketing, 'list', 'Campaigns', 'a0') returning id into campaigns;
  insert into public.nodes (workspace_id, parent_id, kind, name, rank) values (ws, marketing, 'list', 'Content calendar', 'a1') returning id into content;

  -- A private space only Alex and Sam can see
  insert into public.nodes (workspace_id, kind, name, rank, color, icon, is_private) values (ws, 'space', 'Leadership', 'a2', '#0ea5e9', 'lock', true) returning id into leadership;
  insert into public.access_grants (node_id, user_id, perm) values (leadership, sam, 3);
  insert into public.nodes (workspace_id, parent_id, kind, name, rank) values (ws, leadership, 'list', 'Hiring', 'a0') returning id into hiring;

  insert into public.access_grants (node_id, user_id, perm) values (marketing, casey, 2);

  -- Tags and custom fields
  insert into public.tags (space_id, name, color) values (product, 'frontend', '#0ea5e9') returning id into tag_frontend;
  insert into public.tags (space_id, name, color) values (product, 'backend', '#8b5cf6') returning id into tag_backend;
  insert into public.tags (space_id, name, color) values (product, 'customer-request', '#f59e0b') returning id into tag_customer;

  insert into public.custom_fields (workspace_id, scope_id, type, name, config, rank) values
    (ws, product, 'dropdown', 'Effort', '{"options": [{"id": "s", "label": "S", "color": "#22c55e"}, {"id": "m", "label": "M", "color": "#f59e0b"}, {"id": "l", "label": "L", "color": "#ef4444"}]}', 'a0')
    returning id into f_effort;
  insert into public.custom_fields (workspace_id, scope_id, type, name, config, rank) values
    (ws, product, 'text', 'Customer', '{}', 'a1') returning id into f_customer;
  insert into public.custom_fields (workspace_id, scope_id, type, name, config, rank) values
    (ws, product, 'rating', 'Impact', '{"max": 5}', 'a2') returning id into f_score;
  insert into public.custom_fields (workspace_id, scope_id, type, name, config, rank) values
    (ws, product, 'relationship', 'Related campaign', jsonb_build_object('list_id', campaigns), 'a3') returning id into f_link;
  insert into public.custom_fields (workspace_id, scope_id, type, name, config, rank) values
    (ws, marketing, 'currency', 'Budget', '{"currency": "USD", "decimals": 0}', 'a0') returning id into f_budget;
  insert into public.custom_fields (workspace_id, scope_id, type, name, config, rank) values
    (ws, marketing, 'progress', 'Progress', '{}', 'a1') returning id into f_progress;
  insert into public.custom_fields (workspace_id, scope_id, type, name, config, rank) values
    (ws, marketing, 'labels', 'Channel', '{"options": [{"id": "email", "label": "Email", "color": "#6366f1"}, {"id": "social", "label": "Social", "color": "#ec4899"}, {"id": "paid", "label": "Paid", "color": "#f59e0b"}, {"id": "events", "label": "Events", "color": "#10b981"}]}', 'a2')
    returning id into f_channel;
  insert into public.custom_fields (workspace_id, scope_id, type, name, config, rank) values
    (ws, marketing, 'formula', 'Budget left', jsonb_build_object('expression', format('round({%s} * (100 - {%s}) / 100)', f_budget, f_progress), 'format', 'currency'), 'a3');

  -- Groups in Campaigns (Monday style)
  insert into public.list_groups (list_id, name, color, rank) values (campaigns, 'This month', '#579bfc', 'a0') returning id into g_now;
  insert into public.list_groups (list_id, name, color, rank) values (campaigns, 'Next month', '#a25ddc', 'a1') returning id into g_next;
  insert into public.list_groups (list_id, name, color, rank) values (campaigns, 'Later', '#c4c4c4', 'a2') returning id into g_later;

  -- Q4 Launch
  insert into public.tasks (list_id, title, status_id, priority, start_at, due_at, assignee_ids, tag_ids, estimate_min, points, rank, custom, description, description_text)
  values (launch, 'Launch Orbit 1.0', s_progress, 1, private.seed_day(-10), private.seed_day(21), array[alex], '{}', 480, 13, 'a0',
          jsonb_build_object(f_effort, 'l', f_score, 5),
          '{"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Everything that has to be true before we announce 1.0."}]}]}',
          'Everything that has to be true before we announce 1.0.')
  returning id into t_epic;
  insert into public.tasks (list_id, parent_id, title, status_id, priority, start_at, due_at, assignee_ids, tag_ids, estimate_min, points, rank, custom)
  values (launch, t_epic, 'Redesign onboarding', s_review, 2, private.seed_day(-8), private.seed_day(2), array[sam], array[tag_frontend], 960, 8, 'a0', jsonb_build_object(f_effort, 'm', f_score, 4))
  returning id into t_onboard;
  insert into public.tasks (list_id, parent_id, title, status_id, priority, start_at, due_at, assignee_ids, tag_ids, estimate_min, points, rank, custom)
  values (launch, t_epic, 'Pricing page', s_progress, 2, private.seed_day(-3), private.seed_day(6), array[jordan], array[tag_frontend], 600, 5, 'a1', jsonb_build_object(f_effort, 'm'))
  returning id into t_pricing;
  insert into public.tasks (list_id, parent_id, title, status_id, priority, start_at, due_at, assignee_ids, tag_ids, estimate_min, points, rank, custom)
  values (launch, t_epic, 'Billing webhooks', s_todo, 1, private.seed_day(4), private.seed_day(12), array[sam, alex], array[tag_backend], 720, 8, 'a2', jsonb_build_object(f_effort, 'l', f_customer, 'Northwind'))
  returning id into t_billing;
  insert into public.tasks (list_id, title, status_id, priority, start_at, due_at, assignee_ids, tag_ids, estimate_min, points, rank, custom)
  values
    (launch, 'Write launch announcement', s_todo, 3, private.seed_day(14), private.seed_day(19), array[alex], '{}', 240, 3, 'a1', jsonb_build_object(f_effort, 's')),
    (launch, 'Load test with 10k tasks', s_todo, 2, private.seed_day(8), private.seed_day(13), array[jordan], array[tag_backend], 480, 5, 'a2', jsonb_build_object(f_effort, 'm', f_score, 3)),
    (launch, 'Accessibility audit', s_done, 3, private.seed_day(-14), private.seed_day(-7), array[sam], array[tag_frontend], 360, 3, 'a3', jsonb_build_object(f_effort, 's', f_score, 4)),
    (launch, 'Security review of RLS policies', s_blocked, 1, private.seed_day(1), private.seed_day(9), array[alex, jordan], array[tag_backend], 600, 8, 'a4', jsonb_build_object(f_effort, 'l', f_score, 5)),
    (launch, 'Import from ClickUp and Monday', s_todo, 3, private.seed_day(10), private.seed_day(25), '{}', array[tag_customer], 900, 8, 'a5', jsonb_build_object(f_effort, 'l', f_customer, 'Contoso'));
  select id into t_launch_post from public.tasks where title = 'Write launch announcement';

  -- Dependencies: billing must finish before the announcement; onboarding blocks pricing.
  insert into public.task_relations (from_task_id, to_task_id, kind) values
    (t_billing, t_launch_post, 'blocks'),
    (t_onboard, t_pricing, 'blocks');

  -- Checklist on onboarding
  insert into public.checklists (task_id, name, rank) values (t_onboard, 'Launch checklist', 'a0') returning id into cl;
  insert into public.checklist_items (checklist_id, title, done, rank) values
    (cl, 'Copy reviewed', true, 'a0'), (cl, 'Empty states', true, 'a1'), (cl, 'Mobile layout', false, 'a2'), (cl, 'Analytics events', false, 'a3');

  -- Backlog
  insert into public.tasks (list_id, title, status_id, priority, rank, tag_ids, custom)
  select backlog, title, s_todo, prio, private.seed_rank(i), tags, jsonb_build_object(f_effort, effort)
  from (values
    (0, 'Slack integration', 3::smallint, array[tag_customer], 'm'),
    (1, 'Google Calendar two-way sync', 2::smallint, array[tag_customer], 'l'),
    (2, 'Dashboards with widgets', 2::smallint, '{}'::uuid[], 'l'),
    (3, 'Automations: when X then Y', 1::smallint, '{}'::uuid[], 'l'),
    (4, 'Public API and webhooks', 3::smallint, array[tag_backend], 'm'),
    (5, 'Time tracking with timesheets', 3::smallint, '{}'::uuid[], 'm'),
    (6, 'Docs and wiki', 2::smallint, '{}'::uuid[], 'l'),
    (7, 'AI: summarise a task thread', 4::smallint, '{}'::uuid[], 's')
  ) as v(i, title, prio, tags, effort);

  -- Bugs
  insert into public.tasks (list_id, title, status_id, priority, due_at, assignee_ids, tag_ids, rank)
  values
    (bugs, 'Board drag jitters on Safari', s_progress, 2, private.seed_day(1), array[sam], array[tag_frontend], 'a0'),
    (bugs, 'Due date shows a day early in Sydney', s_todo, 1, private.seed_day(-1), array[jordan], array[tag_frontend], 'a1'),
    (bugs, 'Invite email lands in spam', s_todo, 3, private.seed_day(5), '{}', array[tag_backend], 'a2'),
    (bugs, 'Typo on the settings page', s_done, 4, private.seed_day(-4), array[alex], array[tag_frontend], 'a3');
  select id into t_bug1 from public.tasks where title = 'Due date shows a day early in Sydney';

  -- Campaigns
  insert into public.tasks (list_id, group_id, title, status_id, priority, start_at, due_at, assignee_ids, rank, custom)
  values
    (campaigns, g_now, 'Launch week email series', m_progress, 2, private.seed_day(-2), private.seed_day(9), array[jordan], 'a0',
      jsonb_build_object(f_budget, 4000, f_progress, 40, f_channel, jsonb_build_array('email'))),
    (campaigns, g_now, 'Product Hunt launch', m_todo, 1, private.seed_day(18), private.seed_day(20), array[alex, jordan], 'a1',
      jsonb_build_object(f_budget, 1500, f_progress, 10, f_channel, jsonb_build_array('social'))),
    (campaigns, g_now, 'Customer webinar', m_progress, 3, private.seed_day(3), private.seed_day(11), array[sam], 'a2',
      jsonb_build_object(f_budget, 2500, f_progress, 65, f_channel, jsonb_build_array('events', 'email'))),
    (campaigns, g_next, 'Paid search test', m_todo, 3, private.seed_day(30), private.seed_day(44), array[jordan], 'a3',
      jsonb_build_object(f_budget, 8000, f_progress, 0, f_channel, jsonb_build_array('paid'))),
    (campaigns, g_next, 'Case study: Northwind', m_done, 4, private.seed_day(-20), private.seed_day(-6), array[sam], 'a4',
      jsonb_build_object(f_budget, 600, f_progress, 100, f_channel, jsonb_build_array('email', 'social'))),
    (campaigns, g_later, 'Conference booth', m_todo, 3, private.seed_day(60), private.seed_day(62), '{}', 'a5',
      jsonb_build_object(f_budget, 15000, f_progress, 0, f_channel, jsonb_build_array('events')));
  update public.tasks set status_id = (select id from public.statuses where scope_id = marketing and name = 'Stuck')
  where title = 'Customer webinar';
  update public.tasks set custom = custom || jsonb_build_object(f_link, jsonb_build_array((select id from public.tasks where title = 'Product Hunt launch')))
  where id = t_launch_post;

  -- Content calendar
  insert into public.tasks (list_id, title, status_id, due_at, assignee_ids, rank, recurrence)
  values
    (content, 'Weekly changelog post', m_todo, private.seed_day(4), array[jordan], 'a0',
      '{"freq": "week", "interval": 1, "weekdays": [5], "mode": "on_complete"}'),
    (content, 'Monthly newsletter', m_todo, private.seed_day(12), array[alex], 'a1',
      '{"freq": "month", "interval": 1, "monthday": 1, "mode": "on_complete"}'),
    (content, 'Blog: why we built Orbit', m_progress, private.seed_day(6), array[alex], 'a2', null),
    (content, 'Social: feature teaser', m_done, private.seed_day(-3), array[jordan], 'a3', null);

  -- Leadership (private)
  insert into public.tasks (list_id, title, status_id, due_at, assignee_ids, rank)
  select hiring, title, s.id, private.seed_day(d), array[alex], private.seed_rank(i)
  from (values (0, 'Hire a founding designer', 14), (1, 'Draft comp bands', 7), (2, 'Plan the offsite', 40)) as v(i, title, d)
  cross join lateral (select id from public.statuses where scope_id = leadership order by rank limit 1) s;

  -- Conversation and notifications
  insert into public.comments (task_id, body, body_text, mentions)
  values (t_onboard, '{"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Looks great. "}, {"type": "mention", "attrs": {"id": "22222222-2222-4222-8222-222222222222", "label": "Sam Lee"}}, {"type": "text", "text": " can you check the mobile layout?"}]}]}',
          'Looks great. @Sam Lee can you check the mobile layout?', array[sam]);
  perform private.act_as(sam);
  insert into public.comments (task_id, body, body_text)
  values (t_onboard, '{"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "On it — will post screenshots this afternoon."}]}]}',
          'On it — will post screenshots this afternoon.');
  perform public.update_tasks(array[t_bug1], jsonb_build_object('status_id', s_progress));
  perform private.act_as(jordan);
  insert into public.comments (task_id, body, body_text, assignee_id)
  values (t_bug1, '{"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Repro: set your timezone to Australia/Sydney and open the calendar."}]}]}',
          'Repro: set your timezone to Australia/Sydney and open the calendar.', alex);

  -- Saved views
  perform private.act_as(alex);
  insert into public.views (node_id, type, name, config, rank) values
    (launch, 'list', 'List', '{"v": 1, "groupBy": "status", "showSubtasks": "nested"}', 'a0'),
    (launch, 'board', 'Board', '{"v": 1, "groupBy": "status"}', 'a1'),
    (launch, 'gantt', 'Timeline', '{"v": 1, "groupBy": "none", "showSubtasks": "nested"}', 'a2'),
    (campaigns, 'table', 'Main table', '{"v": 1, "groupBy": "group"}', 'a0'),
    (campaigns, 'board', 'Kanban', '{"v": 1, "groupBy": "status"}', 'a1'),
    (content, 'calendar', 'Calendar', '{"v": 1, "dateField": "due_at"}', 'a0');
  insert into public.favorites (workspace_id, target_type, target_id, rank) values (ws, 'node', launch, 'a0'), (ws, 'node', campaigns, 'a1');

  perform set_config('request.jwt.claims', '', true);
end $$;
