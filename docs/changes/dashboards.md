# Overview dashboard (dashboards)

## What users get

An **Overview** tab on every space, folder, list and Everything, first in the view tabs. It needs no setup and is never saved as a view (URL: `.../n/<node>/overview` or `.../everything/overview`), so saved views and the "default views" behaviour are unchanged. The view toolbar is hidden on it. Cards:

- **Progress**: one bar split by status category (To do, In progress, Done, Closed) with % done.
- **Project health**: an On track / At risk / Off track chip with the reasons in plain sentences and the rule spelled out: off track when 25%+ of open tasks are overdue; at risk when 10%+ are overdue or 20%+ had their due date pushed back in the last 14 days.
- **Due dates**: Overdue, Due this week, No due date, Unassigned (open tasks). Each opens the List view (or the first view if there is no List) with that filter applied as an unsaved change, using the same engine rule, so the numbers always match.
- **Tasks per person**: open tasks per assignee (and Unassigned) with the overdue part in red.
- **Completed per week**: the last 8 weeks, from `tasks.completed_at`.
- **Time tracked**: tracked vs estimated across every task, % of the estimate used, and how many tasks went over (time tracking's `time_entries` exists, so this card is on).
- **Open tasks by priority**.

Charts are CSS bars with text alternatives (`role="img"` / labelled list items), light and dark tokens, and a 1-column layout at 375px. Loading, empty ("Nothing to report yet") and RPC-error states are handled.

## Files

Created
- `src/features/dashboard/logic.ts`: pure aggregation (`computeOverview`, `projectHealth`, `quickFilter`, `OVERVIEW_ID`).
- `src/features/dashboard/logic.test.ts`
- `src/features/dashboard/Overview.tsx`: the tab (lazy loaded).
- `supabase/migrations/20261117100700_dashboards.sql`
- `supabase/tests/database/dashboards.test.sql`
- `e2e/dashboards.spec.ts`

Edited (small, surgical)
- `src/features/views/NodePage.tsx`: `viewId === 'overview'` renders the Overview instead of a view and hides the Toolbar; `openFiltered()` sets a draft filter on the List view and navigates.
- `src/features/views/ViewTabs.tsx`: optional `overview` prop and the built-in Overview tab.
- `src/lib/database.types.ts`: regenerated (`npm run db:types`).

## Migration

`20261117100700_dashboards.sql`: `public.slipped_task_ids(p_list_ids uuid[], p_days int default 14) returns setof uuid`, security invoker (the events RLS policy decides what a caller sees), the ids of tasks whose due date was moved later in the window (clamped to 1-90 days). Execute for `authenticated` only. Adds index `events_list_created_idx (list_id, created_at) where task_id is not null`.

## Tests

- `npx vitest run src/features/dashboard`: 14 passed (category counts, quick-filter parity with the List view filter, per-person split, 8-week buckets, priorities, slipping, time totals, empty input, health thresholds).
- `npx supabase test db supabase/tests/database/dashboards.test.sql`: 8 passed (later vs earlier vs newly set due dates, list scoping, a member without access to a private list, an outsider, anon denied, the time window).
- `PW_NO_WEBSERVER=1 npx playwright test e2e/dashboards.spec.ts --project=desktop`: 3 passed (cards and numbers, count opens the filtered List view, 375px with no sideways scroll, empty state).

## Known limits

- **Time tracked shows 0 until `time_tracked_min` is in `TASK_COLUMNS`** (`src/data/tasks.ts`). The time-tracking change owns that column and the list select; the dashboard reads `t.time_tracked_min ?? 0` and fills in as soon as tasks carry it.
- "Completed per week" uses each task's current `completed_at`: archived, deleted or reopened tasks do not count. No events RPC was needed for this.
- Counts include subtasks as their own tasks, as the List view filter does.
- Following a count replaces any unsaved draft on that List view with the overview filter.
- No widget editor or per-card settings (by design for the MVP).

## Review

Reviewed every touched file, ran all three suites, and drove the tab in a browser (alex in light, dark and 375px; casey as a guest on Everything). RLS is sound: the RPC is security invoker over the events policy, anon cannot run it, events cannot be written by clients, and a guest sees only the lists shared with them. Dark mode and 375px look right.

Found and fixed:
- **A count could disagree with the List it opens.** `openFiltered` kept the List view's Me mode, "hide subtasks" setting and any search typed earlier on that page, so "Overdue: 2" could open a list showing 1. It now turns off Me mode, shows hidden subtasks nested, and clears the search (`NodePage.tsx`). New e2e case covers this.
- **The bulk-action bar stayed open over the Overview.** Selection was cleared only when the view id changed, and the Overview reuses the first view's id. It now also clears when you switch to or from the Overview (`NodePage.tsx`).
- **The health chip ignored a due date pushed back moments ago** for up to a minute, and until the next remount. The slipped-tasks query key now includes a due-date fingerprint, so it refetches when any due date changes, including from teammates over realtime. It keeps the previous result while it reloads, so nothing flickers (`Overview.tsx`).
- **The health card said "No due dates pushed back" even when that history failed to load.** That sentence is now hidden on error, and the existing note explains why.
- **In "Completed per week", the label under the tallest bar sat lower than the others** because the bar plus its count overflowed. The count now sits inside a padded bar area (`Overview.tsx`).
- **The e2e "empty list" test failed:** `getByRole('button', { name: 'Search' })` also matched the sidebar's "Search ⌘K". It now uses `exact: true`.
- The known limit "Time tracked shows 0 until `time_tracked_min` is in `TASK_COLUMNS`" no longer applies: the column has been added. The seed data simply has no tracked time.

Tests added: e2e "a count shows its tasks even after a search or Me mode on the List view", and a pgTAP guest case (a guest sees slips only on the list shared with them).

Results: vitest 14/14, pgTAP 9/9, e2e 4/4 (desktop). Typecheck and oxlint show nothing in these files. Typecheck still fails in other engineers' files: `docs.ts`, `templates.ts` and `Onboarding.tsx`.

Still open (by design for now):
- A task whose due date was pushed later and then pulled back still counts as slipping for 14 days.
- Overview counts include subtasks. A List view set to "separate" subtasks shows them as their own rows, so the numbers still match.
