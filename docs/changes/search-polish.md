# Search that finds everything + app polish

## What people get

- **Cmd+K finds comments and checklist items.** A task whose comment or checklist item matches shows under its own title with "In comment: …" or "In checklist: …" and the matching text. Each task appears once (by its title if that matched, otherwise by its best comment or checklist item). An exact title match always ranks first. Subtasks and task numbers ("ORB-12", "#12", "12") were already searchable and stay so (now covered by tests).
- **Bulk "Repeat".** The bulk bar has a Repeat button that opens the same repeat editor as the task panel and applies the rule to every selected task in one go (with Undo). Tasks without a date get the rule's first day as their due date, as in the task panel; dated tasks keep theirs. When every selected task shares a rule, the editor starts from it and offers Remove.
- **A real 404 page.** Unknown addresses show "Page not found" instead of silently sending you to your workspace. Inside a workspace (`/w/acme/whatever`) the page keeps the sidebar and links to Home; outside it links to Orbit.
- **Offline banner.** "You are offline. Changes will not save until you reconnect." appears at the top while the browser or TanStack Query's onlineManager reports offline.
- **"New version available" toast.** The service worker now waits (`registerType: 'prompt'`); when a new deploy is ready a toast offers Reload instead of the tab silently running stale code.
- **Skip to content.** The first Tab in the app shows a "Skip to content" link that moves focus to the main area.

## Files

Created
- `supabase/migrations/20261117100200_search_everything.sql` — GIN tsvector + trigram indexes on `comments.body_text` and `checklist_items.title`; `search_workspace()` dropped and recreated (the result gains a `snippet` column) with comment and checklist branches and the exact-title +20 boost. Still security invoker, so RLS on tasks/comments/checklist_items decides what each person finds.
- `supabase/tests/database/search.test.sql` — 14 pgTAP tests.
- `src/features/bulk/repeat.ts`, `src/features/bulk/repeat.test.ts` — splits a bulk repeat into at most two updates (dated / undated).
- `src/features/shell/NotFound.tsx`, `src/features/shell/AppStatus.tsx`
- `e2e/search-polish.spec.ts`

Edited (small edits)
- `src/features/command/CommandPalette.tsx` (+ test) — comment/checklist hits with context line, dedupe per task.
- `src/features/bulk/BulkBar.tsx` — Repeat button.
- `src/App.tsx` — `*` routes render NotFound (top level and inside `/w/:slug`); mounts `<AppStatus />`.
- `src/features/shell/AppShell.tsx` — skip link; `<main id="main" tabIndex={-1}>`.
- `vite.config.ts` — `registerType: 'prompt'`.
- `src/lib/database.types.ts` — regenerated (`npm run db:types`, formatted with oxfmt).

## Tests

- pgTAP `search.test.sql`: 14/14 pass (member finds comment + checklist hits, one comment hit per task, snippet and parent title, deleted comments hidden, subtasks, exact title first, `#n` and `PREFIX-n`, guest cannot find comments/checklist items/tasks they cannot see, outsider finds nothing, indexes exist). `permissions.test.sql` passes; `security.test.sql` has one failure (#133 "signed-out visitors have no table privileges") caused by another engineer's new table, not this change; its search assertions pass.
- Vitest: `src/features/command` and `src/features/bulk` 90/90 pass (new: palette context/dedupe test, repeatBatches tests).
- Playwright `e2e/search-polish.spec.ts` (desktop): 5/5 pass (comment + checklist search via Cmd+K, bulk Repeat writes both tasks, 404 at top level and in a workspace, offline banner, skip link). Run with `--output` pointed outside `test-results/`, since parallel runs wipe that folder.
- Typecheck and oxlint clean for these files (remaining typecheck errors are in other engineers' in-progress files).

## Known limits

- **Inter is still loaded from Google Fonts.** No Inter woff2 exists locally (node_modules or system), and this session did not download third-party files. To self-host: put the Inter variable woff2 (OFL, from the rsms/inter release) in `public/fonts/`, add an `@font-face` in `src/index.css`, remove the three Google Fonts tags from `index.html`, and drop `fonts.googleapis.com` / `fonts.gstatic.com` from the CSP in `vite.config.ts`.
- A bulk Repeat over a mix of dated and undated tasks makes two updates, so it registers two Undo entries.
- Comment and checklist hits are capped at 10 tasks each per search; the snippet is up to 160 characters starting just before the first word typed.
- The update toast only appears in production builds (the service worker is off in `npm run dev`).
- The offline banner tells people changes will not save; writes made offline still fail with the usual error toast (no offline queue).

## Review (December)

What the review changed (`20261117100250_search_rank_fix.sql`): a task found by its title always ranks above one found only through a comment or checklist item (body hits could score higher and, in TaskPicker, push title matches out of the 20-row limit); comment snippets that start mid-text begin with "…". The review's drafted notes were not on disk, so this section is rewritten from the migration and a fresh verification of its unverified edits:

- `npm run typecheck`: clean. `npm run lint` (oxlint): clean.
- Vitest `src/features/command src/features/bulk src/features/portal src/features/time src/features/shell`: 12 files, 102/102 pass.
- pgTAP: all 15 files, 620 tests pass (`search.test.sql` included; the earlier `security.test.sql` #133 failure is gone).
- Playwright `e2e/search-polish.spec.ts` (desktop): 5/5 pass (comment and checklist search, bulk Repeat, 404 top level and in a workspace, offline banner, skip link).
- No new bugs found; no code changed.
- Re-check (second pass, same day): typecheck and oxlint clean; Vitest command/bulk/portal/time/shell 102/102; pgTAP 629/630 (the one failure is `permissions.test.sql` #39 "everything came back", outside this area). Playwright could not be re-run: the shared dev server on 5173 was down (connection refused) and this pass does not start servers, so the e2e counts above are from the first pass.
