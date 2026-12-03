# Orbit

Work-management SaaS (a ClickUp / Monday.com alternative). Vite + React 19 + TypeScript + Tailwind v4 + react-router 7, Supabase (auth, Postgres + RLS, storage, Realtime broadcast), a Cloudflare Worker for `/api/*`. Same house stack as `~/Documents/roledraft`.

## Commands

- `npm run db:start` / `npm run db:reset` — local Supabase in Docker (Colima: `colima start` if Docker is down). Reset re-applies migrations and `supabase/seed.sql`.
- `npm run dev` — SPA on http://127.0.0.1:5173.
- `npm run dev:worker` — the `/api` Worker on 8787 (Vite proxies `/api`). Copy `.dev.vars.example` to `.dev.vars` to override its vars. Invite emails need `EMAIL_FROM` on a domain onboarded with `wrangler email sending enable`; without email the Worker logs the invite link and the app shows the link to copy. Demo logins (local only, password `orbit-demo-pass`): alex@orbit.test (owner), sam@orbit.test, jordan@orbit.test (members), casey@orbit.test (guest on Marketing).
- `npm run typecheck`, `npm run lint` (oxlint), `npm test` (vitest), `npm run test:db` (pgTAP), `npm run test:e2e` (Playwright).
- `npm run db:types` regenerates `src/lib/database.types.ts` after a migration.

## Layout

```
supabase/migrations   schema, RLS, triggers, RPCs (append-only once deployed)
supabase/tests        pgTAP: permissions matrix, recurrence parity
src/lib               types, dates (tz-aware day keys), rank (fractional), nlp (quick add), recurrence, supabase client
src/engine            pure TS view engine: fields registry, filter, formula, pipeline (no React)
src/data              TanStack Query hooks + mutations + realtime + optimistic reconcile
src/stores            zustand: ui, selection, undo, viewDrafts
src/ui                primitives (Button, Input, Menu, Popover, Dialog, Tooltip, Avatar, misc)
src/features/*        screens: auth, shell, views/{list,board,table,calendar,gantt,workload}, task, fields, nodes, inbox, home, command, bulk, trash, settings,
                      plus time, notifications, portal (share links + approvals), ai, templates, automations, dashboard, forms, docs, account, billing, marketing
worker/               Cloudflare Worker (/api/*): invites, ai, billing (Polar), digest (cron email), account, errors
```

## Current status (read first)

Phase 1 (the core) is done and was fully tested. A second wave added: time tracking, notification controls + email digest, search across comments/checklists, client share links + approvals, Orbit AI (summarize, break into subtasks), templates + onboarding, automations, Overview dashboards, intake forms, docs/wiki, account lifecycle + Polar billing scaffolding, a public marketing site, and production hardening (CI, error reporting). Each feature has a note in `docs/changes/<feature>.md` (what was built, files, tests, known limits). Why these features: `docs/RESEARCH.md`.

That wave was interrupted (the disk filled), so it is **not release-ready yet**:
- Reviews finished for search-polish, dashboards, marketing, time-tracking (most), client-portal (most). Reviews NOT finished: notifications, ai, templates-onboarding (fixes written but untested), automations, forms (partly), docs, account-billing, prod-hardening, testing-infra.
- Known unfixed issues found in review: (1) a deleted workspace's public forms still accept submissions (`public_form`/`submit_form` must check the workspace is live); (2) automation comments: the `comments.automation_id` FK `on delete set null` turns them into "Deleted user", and their events are attributed to the triggering person; (3) the Free-plan 5-member limit (account_billing migration) breaks `supabase/tests/database/security.test.sql` setup.
- Not written yet: `docs/TESTING.md` (test strategy) and `docs/UAT.md` (user acceptance scripts).
- Next steps: `npm run db:reset` (proves all migrations apply in order), fix the issues above, finish the reviews, then run typecheck, lint, `npm test`, `npm run test:db` and `npm run test:e2e` and fix failures.
- The git repo has no commits yet; make a first commit before large changes.
- Secrets are never in the repo: real keys go in `.dev.vars` (copy `.dev.vars.example`) or `wrangler secret put`. The Supabase keys in code are the public local-dev defaults.

## Conventions that matter

- **Writes to tasks go through `updateTasks(ids, patch, {undo})` / `createTasks` / `trashTasks` in `src/data/mutations.ts`.** They are optimistic, reconcile by `version`, and register Undo. Never write `tasks` with `supabase.from('tasks').update` (clients have no UPDATE grant; the RPC `update_tasks` is the only write path). Patch shape: `TaskPatch` in `src/data/reconcile.ts` (`custom` merges; arrays support `_add`/`_remove`).
- Other tables: helpers in `src/data/structure.ts` (nodes, statuses, fields, views, tags, groups, favorites, members, invites). Tables whose insert type wants trigger-derived columns use the untyped `db` handle from `src/lib/supabase.ts`; never send `workspace_id`/`list_id` for child tables (column grants reject them).
- Reads: `useTasks(listIds)` (batched, per-list caches `['tasks', listId]`), `useTask(id)` (with description), `useChecklists/useComments/useAttachments/useActivity/useTaskRelations` in `src/data/tasks.ts`; workspace structure hooks in `src/data/workspace.ts`; `useEngineContext(tasks)` in `src/data/engine.ts`.
- Live updates: `useListChannels(listIds)`, `useChannels([...topics])`, `usePresence(topic, me)` in `src/data/realtime.ts`. Topics: `ws:`, `user:`, `list:`, `task:`.
- Views receive `ViewProps` (`src/features/views/types.ts`): `model` (from `buildRowModel`), `config`, `setConfig` (draft), `ctx`, `fields`, `tasks`, `listIds`, `node`, `defaultListId`, `canEdit`. Group semantics: `defaultsForGroup` / `patchForGroupMove` / `canDropInGroup` in `src/features/views/grouping.ts`.
- Render/edit any field with `<FieldCell field task ctx variant="cell|panel|card" />`; shared editor data via `useFieldEnv()` (statuses per list, people, tags, perms, tz). Pickers in `src/features/fields/pickers.tsx`, `DatePicker`, `LocationPicker`/`ListChooser`, `TaskPicker`, `FieldEditorDialog`.
- Open a task with `useOpenTask()(id)` (sets `?task=`); the shell's TaskPanel reads it.
- Dates: all-day dates are UTC midnight ISO and read with UTC parts; timed dates are instants shown in the viewer's profile zone. Use `src/lib/dates.ts` (`dayKeyOf`, `todayKey`, `allDayISO`, `zonedISO`, `formatTaskDate`, `addDays`, `startOfWeek`, ...). Never use `new Date().getDate()` style local-time math for task dates.
- Ordering: `rank` strings via `rankBetween`/`rankAfter`/`rankForIndex` in `src/lib/rank.ts`; sort with `compareRank` (ties by id).
- Drag and drop: `@atlaskit/pragmatic-drag-and-drop` (`draggable`, `dropTargetForElements`, `monitorForElements`, hitbox `closest-edge` / `list-item`). Drag data for tasks: `{ type: 'task', id, ids, groupKey, listId }`; the sidebar accepts task drops on lists.
- Styling: Tailwind tokens from `src/index.css` (`bg-canvas`, `bg-panel`, `bg-subtle`, `bg-muted`, `bg-hover`, `border-line`, `text-ink`/`ink-2`/`ink-3`/`ink-4`, `accent`, `accent-soft`, `danger`, `warn`, `ok`, `shadow-pop`, `shadow-card`, `animate-pop`). Base text 13px. Icons from `lucide-react`. Must look right in light and dark mode and at 375px wide.
- Comments explain why, not what; match the surrounding density. Errors shown to users go through `errorMessage()` + `toast`.
- Database changes: new migration file in `supabase/migrations` (timestamped), then `npm run db:reset`, `npm run test:db`, `npm run db:types`.
