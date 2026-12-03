# Core end-to-end specs (auth, calendar, list, task)

The specs for the Phase 1 core: `e2e/auth.spec.ts`, `e2e/calendar.spec.ts`, `e2e/list.spec.ts`, `e2e/task.spec.ts`.

## Review (December)

CI run 47184270144 (the first commit) failed six core tests. Each was a stale test. None was an app bug.

| Test | Root cause | Fix |
|---|---|---|
| list.spec `view tabs: add each type, rename, duplicate, make private, delete` | The built-in **Overview** tab (dashboards) now comes first in the tablist. It is never stored as a view. | Expect `Overview` first. Tab indexes shift by one (`nth(6)` becomes `nth(7)`). The view count in the DB is unchanged (8). |
| list.spec `rename a default view from its menu` | Same Overview tab. | Expect `['Overview', 'Backlog', 'Board']`. |
| list.spec `each view keeps its own config and collapsed groups` | Same Overview tab: `.first()` clicked Overview, not the first List view, so no rows showed. | 4 tabs. The first List view is `nth(1)` and the added one is `nth(3)`. |
| calendar.spec `click opens a task; Cmd/Ctrl+click selects it` | `.bg-accent.text-white` with text "2" also matched the sidebar Inbox unread badge (seed data has 2 unread), so strict mode failed. | Read the count from the bulk bar itself: the span just before "selected". |
| auth.spec `the next parameter never leaves the site` | `next=/%5Cevil.com` is decoded once into the same-site path `/%5Cevil.com`. `safeNext` correctly keeps it (it is covered by `src/features/auth/next.test.ts`), and the page shows the 404. The test waited for `/w/*/home` forever. This had nothing to do with the marketing landing page: the test is signed in. | Wait until the page leaves `/signin` and `/`, then check that the host is still the app's. Then expect home, or for `%5C` the "Page not found" page. The security property is still checked for all six hostile values. |
| task.spec `attachments: the stored file backs the thumbnail, preview and download` | Thumbnails render their `<img>` only after the tile scrolls into view (lazy). The test tried to scroll to the `<img>`, which did not exist yet. | Scroll the tile button into view first, then wait for the image to load. |

### Test results

- `npx vitest run src/features/auth/next.test.ts`: 3/3 passed.
- Full run of all four spec files, twice, on the shared dev server after the fixes (186 tests): 181 passed, 2 skipped, 3 failed. All six target tests passed in both passes. Each of the three failures happened in only one of the two passes, and none is in a test changed here:
  - auth `onboarding … Team Space template`: sign-in stayed on `/signin`. This belongs to the templates-onboarding area.
  - list `edit in place …` and task `the activity feed reads changes as sentences`: a picker option (cmdk) was "detached from the DOM" while being clicked. It looks like the open popover re-renders when the previous edit reconciles. This is flaky and needs a look with a live server.
- These results could not be re-run in this session: the shared dev server at 127.0.0.1:5173 was down for over 20 minutes and was not restarted by this review.

## Review (December): integration run

Run after every December review had landed, with the whole working tree in place.

- **Fixed:** `src/features/views/workload/WorkloadView.test.tsx` expected avatar initials in the option text (`'ARAlex Rivera (you)'`). The accessibility fix in `src/ui/Avatar.tsx` now draws initials with CSS, so the text is just the name. The test now expects the name.
- **Fixed:** `supabase/tests/database/permissions.test.sql` #39 ("everything came back") counted every trashed task in the seed lists, so it failed on a local database with leftover trashed tasks. It now checks only the restored batch (the task and its subtasks).
- **Migrations from scratch:** all 32 migrations and `seed.sql` were applied in filename order to a throwaway database (auth/storage/realtime schema copied from the local stack, pg_cron stubbed), and every pgTAP file was run against it: 630/630. The throwaway database was then dropped. No ordering problems.
- **Results:** typecheck and lint clean; vitest 79 files, 980/980; pgTAP 15 files, 630/630; Playwright desktop 338 passed, 1 skipped (calendar fixed-date test, date-guarded), 0 failed; Playwright mobile 13/13. The earlier flaky cmdk "detached from the DOM" failures and the onboarding sign-in failure did not recur.
