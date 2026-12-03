# Automations

## What people get

- **Automations…** in the menu of any space, folder or list (the "More" button on the page header, or the sidebar menu). Opens the Automations panel.
- A sentence builder: **When** [trigger] **and** [conditions] **then** [actions], with a live "Reads as: …" preview. Plain native selects, so it works by keyboard and on phones.
  - Triggers: a task is created · the status changes (to any status, to any done status, or to a specific status) · someone is assigned (anyone or a specific person) · the priority changes (to any or a specific priority) · the due date arrives (checked every 15 minutes, once per task and due date, open tasks only).
  - Conditions (all must hold): status is / is not, priority is / is not, assignees include / do not include / are empty / are not empty, tags include / do not include, due date is set / not set, the task is / is not a subtask.
  - Actions (run in order, up to 20): set status, set priority, assign, unassign, set due date to N days from today (all-day, in the author's time zone), move to list, add a comment (signed "Orbit automation"), add tag, create a subtask.
- Six templates: assign new tasks to me · when done, remind about subtasks · when moved to review, assign a reviewer · when the due date arrives, make it urgent · when someone is assigned, start the work · urgent tasks are due tomorrow. Blanks the scope cannot fill (the reviewer, a missing "review" status) are left for the person and called out on save.
- Each automation shows its sentence, an on/off switch, "Ran N times, last 3h ago", and a **Run history** (last 100 runs: task link, time, and the error when a run failed). Automations set on a parent are listed too ("Set on “Marketing”").
- No run caps. Automations apply to every task in the scope, including lists inside folders.
- Who: anyone who can edit in the scope sees its automations and history; only people with **full access** to the scope (owners, admins, or a full-access grant) create, edit, switch off or delete them. Guests don't get the menu item.

## How it works

- Runs in Postgres in the same transaction as the change: statement-level `AFTER INSERT/UPDATE` triggers on `tasks` with transition tables (`tasks_run_automations_*`, named to fire after the events and broadcast triggers) join changed rows to enabled automations whose `scope_node_id` is on the task's ancestor path. "Due date arrives" is a pg_cron job (`orbit-due-automations`, every 15 min) with `automation_due_fired` for once-per-task.
- Loop guard: while actions run, `orbit.automation` is set and no automation fires, so actions never trigger automations (including themselves and subtasks they create). Bookkeeping updates (`orbit.quiet`) don't fire them either.
- A failing action rolls back that automation's actions only (subtransaction), is logged with its error, and never fails the person's change.
- Run counts are updated once per statement; the log is pruned to the last 100 per automation.
- Comments posted by automations have `created_by = null` and `automation_id` set; the comment UI shows "Orbit automation". Clients cannot set `automation_id` (column grants).

## Files

Created
- `supabase/migrations/20261117100600_automations.sql` — `automations`, `automation_runs`, `automation_due_fired`, `comments.automation_id`, validation, matching, runner, task triggers, cron job, RLS and grants.
- `supabase/tests/database/automations.test.sql` — 49 pgTAP assertions.
- `src/features/automations/model.ts` (+ `model.test.ts`) — rule types, sentences, templates, pre-save check.
- `src/features/automations/AutomationsDialog.tsx` — panel, builder, history, `useAutomationsDialog` store and `AutomationsHost`.
- `src/data/automations.ts` — queries and writes.
- `e2e/automations.spec.ts`.

Edited (small, surgical)
- `src/features/nodes/NodeMenu.tsx` — "Automations…" item.
- `src/features/shell/AppShell.tsx` — mounts `<AutomationsHost />`.
- `src/features/task/Comments.tsx` — "Orbit automation" author name/avatar; `automation_id: null` on the optimistic comment.
- `src/lib/database.types.ts` — regenerated (`npm run db:types`).

## Tests

- pgTAP `supabase/tests/database/automations.test.sql`: 49/49 pass. Covers every trigger and action, conditions, disabled rules, scope through folders, due date once-per-task, the loop guard (self and between two automations), failures logged without undoing the change, 105-task bulk insert (no caps, log kept at 100), RLS (member/full-grant/guest/outsider; run counts and the log are server-only; no posting as an automation), validation messages.
- Vitest `src/features/automations/model.test.ts`: 6/6 pass.
- Playwright `e2e/automations.spec.ts` (desktop): passes. Template → fill the blank → create → a task moved to review gets Sam and a comment signed "Orbit automation" → run history → open the task → switch off → Sam (member) sees it read-only. Screenshots light/dark/375 in `test-results/automations-*.png`. Note: with other specs running at the same time, Playwright's shared trace artifacts can fail on context close; run with `--trace=off` if so.
- `npm run typecheck` / `npm run lint`: clean for these files. Current failures elsewhere come from other in-flight work (`db.from()` typing picking `workspace_entitlements`, `CreateNodeDialog` missing `doc`). `security.test.sql` currently fails on the billing seat limit from another change.

## Known limits

- Automations never trigger other automations (by design, the loop guard). Chains have to be a single automation with several actions.
- Activity and notifications for changes an automation makes are attributed to the person whose change set it off (comments are signed by the automation). Under the due-date cron job there is no actor.
- Conditions are a simple field/op/value list, not the view filter JSON (that engine is TypeScript; reimplementing it in SQL wasn't worth it for an MVP).
- "Due date arrives" means the stored instant has passed: midnight UTC for all-day dates. Tasks already overdue more than a day before the automation was created are skipped.
- Status choices offered in the builder are the node's own workflow; on a space with lists that have custom statuses, `set_status` maps by name/category (`resolve_status`).
- The panel refreshes run counts every 30 seconds while open; there's no realtime channel for automation rows.
- "Add tag" offers the scope's space tags only.
