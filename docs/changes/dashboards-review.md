# Dashboards review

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
