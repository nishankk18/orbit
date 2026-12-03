# Time tracking

## What people get

- **Task panel → Time section.** Start/stop a timer with a live clock. Starting a timer stops any other timer you had running, and a toast says which one. **Add time** logs work by hand: a duration ("45m", "1h 30m", "2h"; up to 24h), a date (today or earlier), Billable, and an optional note. The section lists every entry on the task with the person, the day, the note, a billable mark and the duration. You can delete your own entries (Undo puts them back); owners and admins can delete anyone's. When the task has an estimate, a bar shows tracked time against it and turns red when it goes over. People with view-only access see the entries but cannot add any.
- **Running-timer pill** at the top of the sidebar on every page. It shows the task and a live clock: click the title to open the task, or click the square to stop. When the sidebar is collapsed or closed on a phone, the sidebar button shows a red dot.
- **"Time tracked" column** (a built-in field) in List and Table, also sortable and filterable. Table footers sum it per group and overall like other number columns. List group headers show "Xh tracked" when the column is visible.
- **Timesheet** (`/w/:slug/timesheet`, "Timesheet" in the sidebar). Shows your week day by day with day totals and Total / Billable / Non-billable figures. You can step back and forward a week at a time and return to this week. **Export CSV** downloads the entries shown (Date, Person, Task ID, Task, List, Start, End, Minutes, Hours, Billable, Note), with times in your time zone. Cells that a spreadsheet could run as formulas are neutralised. Owners and admins can also pick any date range (up to a year) and any person, or Everyone.
- **Live updates.** The open task panel refreshes its Time section when anyone logs time on that task. Your timer and timesheet refresh across your other tabs and devices. The Time tracked column updates through the existing list broadcast.

## Data model (migration `supabase/migrations/20261117100000_time_tracking.sql`)

- `time_entries(id, workspace_id, list_id, task_id, user_id, started_at, ended_at null = running, minutes generated from start/end, billable, note ≤500, created_at)`. `workspace_id`, `list_id` and `user_id` are derived by a trigger, and the client cannot set them (column grants). Entries follow their task when it moves to another list. An entry cannot end before it starts or start more than a day in the future, and you cannot add time to a task in Trash.
- Partial unique index `time_entries_one_running (user_id) where ended_at is null`, so each person has at most one running timer.
- RLS: read with view access to the list. Insert only your own entries, with edit access (3+). Update or delete your own entries with edit access, or any entry as a workspace owner or admin.
- RPCs `start_timer(p_task)` (security definer: checks edit access and stops the caller's other running timer) and `stop_timer()` (returns the stopped entry, or null).
- `tasks.time_tracked_min` (new column, default 0) holds the sum of finished entries, kept by a trigger. It reaches clients in the normal task rows, so the view engine needed no extra data. `private.task_untracked_keys()` was redefined to add `time_tracked_min`, so changing the total does not write activity or notify watchers.
- Realtime: statement-level triggers send `part {table: time_entries}` on `task:<id>` and `time` on `user:<id>`.

## Files

Created
- `supabase/migrations/20261117100000_time_tracking.sql`
- `supabase/tests/database/time_tracking.test.sql`
- `src/data/time.ts`: queries (`useTaskTime`, `useRunningTimer`, `useTimesheet`, `useNow`) and writes (`startTimer`, `stopTimer`, `addEntry`, `deleteEntry`)
- `src/features/time/model.ts` and `model.test.ts`: clock and day-bucket helpers, manual entry range, CSV
- `src/features/time/TimeSection.tsx`, `TimerPill.tsx`, `Timesheet.tsx`
- `e2e/time-tracking.spec.ts`

Edited (small, surgical)
- `src/engine/fields.ts`: `time_tracked` built-in (BuiltinType plus a registry entry)
- `src/features/fields/FieldCell.tsx`: read-only `time_tracked` cell
- `src/features/views/table/columns.ts`: footer formats `time_tracked` as a duration
- `src/features/views/list/ListView.tsx`: group header shows tracked time when the column is visible
- `src/data/tasks.ts` (TASK_COLUMNS), `src/data/mutations.ts` (optimistic row), `src/test/fixtures.ts`: `time_tracked_min`
- `src/data/realtime.ts`: `time_entries` task part, and the `time` event on the user topic
- `src/features/task/TaskDetail.tsx`: renders `<TimeSection>` after Attachments
- `src/features/shell/Sidebar.tsx`: pill and the Timesheet nav item. `src/features/shell/AppShell.tsx`: red dot on the sidebar button
- `src/App.tsx`: `timesheet` route
- `src/lib/database.types.ts`: regenerated with `npm run db:types`

## Tests

- pgTAP `time_tracking.test.sql`: 28/28 pass. It covers timers and auto-stop, the one-running-timer index, `stop_timer` with nothing running, no timer on an invisible task, derived minutes, the task total, no activity from the total, the end-before-start, future and impersonation guards, the immutable task_id, the private-list read rule, a view-only guest (reads only), an edit guest (adds own), a member unable to edit or delete another member's entries, owners and admins editing and deleting any entry, another workspace seeing nothing, and entries moving with their task. In the full `npx supabase test db` run, every suite except `security.test.sql` passes. That suite fails because of another engineer's seat-limit change on invites; it is unrelated to this work.
- Vitest `src/features/time/model.test.ts`: 5/5 pass. The engine, views, data, task and fields suites still pass (550 tests).
- Playwright `e2e/time-tracking.spec.ts` (desktop): 3/3 pass. It covers the panel timer, the pill opening and stopping the timer, manual-entry validation and save, the estimate bar, deleting an entry, the Time tracked column's group and grand sums in Table, and the Timesheet day view with CSV download and opening a task. I also checked screenshots at 375px in dark mode and on desktop in light mode.

## Known limits

- I also patched `private.time_entries_before_write` directly in the local database after applying the migration, to the same body the migration file now has (the first version did not let entries follow a moved task). A fresh `db reset` produces the same result.
- `task_untracked_keys()` is a whole-list function. If a later migration redefines it from an older copy, `time_tracked_min` falls out of the list and timer stops start showing up as activity.
- No editing of existing entries in the UI; you delete and re-add. Admins cannot log time on someone else's behalf. There are no rates, amounts or invoicing.
- The running timer and pill are per workspace. Starting a timer in one workspace stops any timer you had in another, and the pill only shows the current workspace's timer.
- The pill lives in the sidebar. On phones you open the drawer to see it, and the sidebar button shows a red dot meanwhile.
- A timesheet loads at most 5,000 entries per range and shows a notice when it hits that cap.
- Time on a running timer is not added to `time_tracked_min` until it stops. The panel and timesheet add the live elapsed time themselves.
- No demo time entries in `seed.sql`.

## Review (December)

- Re-ran `e2e/time-tracking.spec.ts` after the last review fixes (`20261117100050_time_tracking_review.sql`, applied locally; the TimerPill changes): 3/3 pass on desktop.
- Checked at 375px in dark mode with a throwaway spec (deleted afterwards): starting a timer in the panel, the red dot on the sidebar button, the pill in the phone drawer, stopping from the pill, and no horizontal overflow. As a view-only guest (Casey), the Time section lists entries but has no Start timer or Add time. All looked right; nothing to fix.
- Local DB clean-up: no running timers were left. One leftover entry from an earlier session (note starting with `<b>xss?</b>`, on "Product Hunt launch") was deleted; nothing else was touched.
- pgTAP: all 15 files, 620 tests pass (time_tracking included). Vitest `src/features/time` passes (part of 102 across command, bulk, portal, time, shell).
- Re-check (second pass, same day): typecheck and oxlint clean; Vitest command/bulk/portal/time/shell 102/102; pgTAP 629/630 (the one failure is `permissions.test.sql` #39 "everything came back", outside this area). Playwright could not be re-run: the shared dev server on 5173 was down (connection refused) and this pass does not start servers, so the e2e counts above are from the first pass.
- Local DB re-checked: 0 running timers, 0 entries with a note starting `<b>xss?</b>`.
