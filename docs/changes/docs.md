# Docs / wiki

## What users get

- **Docs are nodes** (`kind = 'doc'`), leaves in the sidebar like lists. Create one from a space's or folder's "More actions" menu → **New doc** (name, color, private switch). A new doc opens on a blank first page.
- **Page tree** on the left ("Pages in this doc"): add a page, add a page inside another, rename, move up/down, move out of a parent, delete (subpages go with it) with **Undo**. On phones the tree is a "Pages" toggle that drops down over the page.
- **Page editor**: title, a formatting bar (Heading 1–3, code block, quote), the shared rich text editor (marks, links, `@` mentions), and a "Saving… / Saved" indicator. Enter in the title jumps into the content.
- **Autosave**: 800 ms after typing stops, saves run one at a time against the version the page was loaded at. A failed save keeps the edit and retries on the next keystroke; closing the tab with unsaved edits asks first; leaving the page flushes.
- **Conflicts**: if someone else saved first, the save matches no row; the editor says "Someone else changed this page while you were editing" and loads their version.
- **Live "Updated by X" bar**: someone else's save shows a status bar with **Reload** instead of replacing text under your cursor. Reordering/nesting never changes `version`, so it never triggers the bar or a conflict.
- **Convert to task**: select text in one paragraph → "Convert to task" → pick a list. The task is created through `createTasks` and the text becomes a task chip (`data-task-ref`) that opens the task.
- Permissions follow the doc node: view (1) reads, edit (3) writes. Read-only viewers see the title as a heading and no toolbar.

## Data and security

- `supabase/migrations/20261117100900_doc_kind.sql` (enum value), `20261117100901_docs.sql`: `doc_pages` table, before-write trigger (server owns `id/node_id/workspace_id/version/updated_by/updated_at`; parent must be in the same doc; no cycles), cascade soft-delete/restore of subpages, docs-are-leaves trigger, first-page trigger, RLS via `private.my_node_ids(1|3)`, column grants (no DELETE; delete = `deleted_at`), ws broadcast (`{ table: 'doc_pages', ids }`), `search_docs` RPC (security invoker).
- `20261203120000_revoke_anon_grants.sql` revokes Supabase's default anon SELECT on `doc_pages`: anonymous visitors get `42501`, which is intended (pgTAP asserts it).
- Client: `src/data/docs.ts` (`usePages`, `usePage`, `savePage`, `createPage`, `movePage`, `deletePage`), `src/features/docs/{DocPage,PageEditor,PageTree,tree}.tsx|ts`, routed from `src/features/views/NodePage.tsx`.

## Tests

- pgTAP `supabase/tests/database/docs.test.sql` (34): read/write per role (owner, member without access to a private space, view guest, edit guest, other workspace), versioned saves and stale-save conflict, version not settable, anon denied, soft-delete/restore cascade, nesting rules.
- Unit `src/features/docs/tree.test.ts` (page tree building and ranks).
- E2E `e2e/docs.spec.ts` (4): create from the sidebar + autosave + headings + reload; page tree add/nest/rename/reorder/delete/undo; convert selection to task; reload bar and stale-save conflict with a second user.

## Known limits

- `search_docs` exists but the command palette does not call it yet; docs are found by name in the sidebar tree only.
- Conflict handling is last-loaded-wins per page (no merge); the stale editor's unsaved edit is dropped with a toast.
- The reload bar ignores saves by the same person in another tab (`updated_by = me`).

## Review (December)

Found
- **CI failure, `e2e/docs.spec.ts:38` timed out at 45s**: the "New doc" dialog's name field had the list placeholder ("Launch plan") instead of "Team handbook", so the test waited forever for its input. Deterministic, reproduced locally.
- **Lost keystrokes after Enter in the title** (real bug, flaky test): Tiptap's `focus` command focuses the editor on the next animation frame, so characters typed right after Enter went into the title ("WelcomeRe" / content "ad this first."). Failed 3 of 4 repeats once the placeholder was fixed.
- **Test locator collision**: `getByText('Saved')` also matched other tests' sidebar items ("... changes are saved ...") when run alongside the full suite (strict-mode violation).
- RLS reviewed: read/insert/update gated by node permission; no client DELETE; server-owned columns protected by column grants and the trigger; anon has no grants (intended). Realtime sends ids only and viewers refetch through RLS. No changes needed.
- Autosave/conflict, page tree, convert-to-task and the reload bar reviewed in code and covered by e2e; no further bugs found.
- Light, dark and 375px checked with screenshots of a doc (header, toolbar, mobile "Pages" drop-down): no overflow, tokens render correctly in both themes.

Fixed
- `src/features/nodes/CreateNodeDialog.tsx`: doc placeholder "Team handbook".
- `src/features/editor/RichEditor.tsx`: the handle's `focus()` also calls `editor.view.focus()` synchronously (fixes keystrokes landing in the previous field for every caller).
- `e2e/docs.spec.ts`: `getByText('Saved', { exact: true })`.

Results
- `e2e/docs.spec.ts`: 4/4 passed in 3 consecutive runs, plus 16/16 with `--repeat-each=4`.
- pgTAP: all 15 files, 630 tests pass (docs: 34).
- Vitest `src/features/docs` + `src/features/editor`: 26 passed. Typecheck and lint clean.
