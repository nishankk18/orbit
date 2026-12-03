# Orbit roadmap

Orbit aims to cover everything ClickUp and Monday.com do for teams, and to beat them on speed, clarity and switching cost. Phase 1 (the core) is built; later phases build on a schema already designed for them (see `docs/ARCHITECTURE.md`).

## Phase 1: the core (done)

Workspaces with roles and guests, the Space › Folder › List tree, statuses with categories, Monday-style groups, tasks with subtasks, checklists, dependencies, attachments and recurrence, 20 custom field types (including formulas, relationships and rollups), six views (List, Board, Table, Calendar, Gantt, Workload) with saved filters, sorts and grouping, the task panel with rich descriptions and threaded comments, Inbox and Home, live updates and presence, Cmd+K, quick add in plain English, bulk edit with Undo, Trash, CSV import/export, light and dark themes, phone layout and an installable PWA. Details in `docs/FEATURES.md`.

## Phase 2: table stakes for switching

| Feature | Notes on the design already in place |
|---|---|
| Docs and wiki | New `node_kind` value `doc`; pages in `doc_pages(node_id, parent_page_id, rank, ydoc, snapshot)`; Tiptap (already used for descriptions) + Yjs over a Cloudflare Durable Object (y-partyserver) for co-editing; comments reuse `comments` with a doc target |
| Dashboards | `node_kind` `dashboard`; `dashboard_widgets(node_id, type, config, layout)`; widgets reuse the view engine's filters and `aggregate()` (counts, sums, battery by status category, workload, time) |
| Automations | `automations(scope_node_id, trigger, condition, actions)`; conditions reuse the view filter format and `matchGroup()`; a Worker consumer reads `events` by cursor (`event_consumers`) through Cloudflare Queues; scheduled triggers (due date arrives, every Monday) on Cron Triggers |
| Forms | `forms(node_id, target_list_id, schema, public_token)`; a public route posts through a Worker endpoint that validates and creates the task with the service role |
| Time tracking | `time_entries(task_id, user_id, started_at, ended_at, billable, rate_cents)` with one running timer per person (partial unique index); timesheets and a Time widget |
| Templates | `templates(kind, payload)` for tasks, lists, folders and spaces; the onboarding templates in `src/features/auth/templates.ts` become the first entries |

## Phase 3: SaaS launch

- Polar billing: plans, seat counts, `subscriptions` + an `entitlements` view that features check; checkout and webhooks in the Worker (pattern from roledraft).
- Landing, pricing, legal pages (lazy-loaded marketing routes).
- One-click importers from ClickUp, Monday, Trello and Asana (their APIs or exports), keeping custom fields, statuses and assignees.
- Client portals: share a view by link (`share_links(target, token_hash, perm, expires_at)`), unlimited free guests.
- Public REST API (`/api/v1`, API keys) and outgoing webhooks (`webhooks`, `webhook_deliveries`) fed from `events`.
- Audit log screen over `events` (workspace-level events are already recorded and readable by admins).

## Phase 4: Orbit AI (OpenRouter from the Worker)

- Plan from a prompt: "launch a podcast in 6 weeks" → list, tasks, dates, dependencies.
- Break a task into subtasks; write acceptance criteria.
- Summarise a task, a comment thread, a list or a whole project's status.
- Write automations from plain English (to the automations JSON format).
- Daily standup and weekly digest per person and per space.
- Meeting notes → tasks with owners and dates.
- Natural-language search ("what is blocking the launch?").

## Phase 5

- Goals / OKRs with targets fed by task progress; sprints (`sprints(list_id, starts, ends)`) with velocity and burndown.
- Whiteboards (Excalidraw, MIT) and a mind-map view (React Flow).
- Chat channels per space.
- Integrations: Slack, Gmail, GitHub (PR ↔ task), Google Calendar two-way sync.
- SSO (SAML) and SCIM; a desktop app (Tauri) wrapping the PWA.

## Extras that set Orbit apart

- **Speed as a feature**: optimistic everything, virtualised lists, keyboard-first (Cmd+K, j/k, quick add). Keep the 10k-task budget in CI.
- **Plain-language quick add**, including recurrence ("every other Friday").
- **Undo everywhere and a restorable Trash.**
- **Planner with auto-scheduling**: drag tasks onto your Google Calendar day, Motion/Sunsama-style (Phase 4–5).
- **Project health score and risk radar**: overdue trend, scope creep, overloaded people, blocked chains (built on `events` + the view engine).
- **Approvals** as a workflow step (a status category or a dedicated relation type).
- **Email-to-task**: an address per list (Cloudflare Email Routing → Worker).
- **Focus mode**: one task, distraction-free, with a timer.
- **Free guests and client portals.**
- **Easy switching**: importers that keep your fields.
