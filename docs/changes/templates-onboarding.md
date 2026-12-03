# Templates and guided onboarding (templates-onboarding)

> The author ran out of disk space before saving this file. The reviewer saved it from their report, whose text stopped partway through the Settings bullet. The rest of the author's section is rebuilt from the same report.

## What users get
- **Save as template** in every space, folder and list menu (not for guests or docs). Name, optional description, and a "Keep assignees" switch that is off by default. It saves the statuses, groups, custom fields, shared views and tasks the saver can see: subtasks, checklists (items reset to unchecked), tags, priority, estimates and repeat rules. Dates are stored relative to the day it was saved. Relationship, rollup and files values are dropped, and people values unless "Keep assignees" is on. Private items are not included (see Review).
- **Use a template** in the New space/folder/list dialog: a "Start blank / Use a template" switch. It lists the workspace's saved templates of that kind, then a built-in gallery (Project management, Software development, Marketing, Sales CRM, moved here from the old onboarding templates). Gallery templates shape themselves to the kind: a whole space, a folder of its lists, or its first list, carrying the space's workflow and fields. Dates move to today. Values, formulas and saved views are pointed at the new fields and groups. A list or folder keeps its saved workflow unless the new place already has the same statuses.
- **Settings → Templates**: see saved templates (kind, author, date), edit the name and description, and delete. Authors can manage their own templates; admins can manage all of them. The same page adds or removes the sample project.
- **Onboarding**: the new-workspace flow offers the gallery (or a blank start) and an "Add a sample project" switch.
- **Home → Get started card**: five first steps (quick add, invite a teammate (admins only), command palette, Board view, Inbox). Each step is ticked from workspace data or from a per-person browser flag. Add or remove the sample project. You can dismiss the card.

## Files
Created: `supabase/migrations/20261117100500_templates.sql`, `supabase/tests/database/templates.test.sql`, `src/data/templates.ts`, `src/features/templates/{gallery.ts, gallery.test.ts, TemplatePicker.tsx, SaveTemplateDialog.tsx, TemplatesSection.tsx, GetStartedCard.tsx, onboarding.ts, useSampleProject.ts}`, `e2e/templates-onboarding.spec.ts`.
Edited: `src/features/nodes/{CreateNodeDialog.tsx, NodeMenu.tsx, dialogs.tsx}`, `src/features/settings/Settings.tsx`, `src/features/auth/Onboarding.tsx`, `src/features/home/Home.tsx`, `src/features/command/{QuickAdd.tsx, CommandPalette.tsx}`, `src/features/views/NodePage.tsx`, `src/features/inbox/Inbox.tsx`, `src/lib/database.types.ts` (regenerated).
Deleted: `src/features/auth/templates.ts` (moved into the gallery).

## Tests (author's results)
- pgTAP `templates.test.sql`: 34/34. Vitest `src/features/templates`: 3/3; `src/features/command`: 88/88.
- Playwright (desktop): "save, use, manage" passes; "Get started card" passed 3 of 4 runs.
- An earlier draft of the migration was applied by someone else's `migration up`. The author then re-applied the final functions with `create or replace` in the container. A fresh reset applies the file as written.

## Review

Reviewed by a second engineer. **Nothing could be run during the review.** The disk was full (ENOSPC), so shell commands would not start and the local Supabase stack returned 503s. No tests ran, no migration was applied, the types were not regenerated and the feature was not tested in a browser. The fixes below are written but not verified. The checks to run are listed after them.

### Found and fixed
1. **Security, high: private work leaked through templates.** All members can read `public.templates`, including the full payload. But `save_template` would save a private item, or a space or folder holding a private child, whenever the saver could open it. A member with a grant on a private list could save it, and any member without access could then read its tasks with `select payload from templates`. The existing test only covered a saver who *cannot* open the private list.
   Fix: new migration `supabase/migrations/20261117100550_templates_private.sql` (`create or replace`, same signatures, grants kept). `save_template` now refuses a root that is private or sits under a private item. The error is "Private items can't be saved as templates, because everyone in the workspace can see templates." `template_node` now leaves out private children even when the saver can open them. In `NodeMenu.tsx`, "Save as template…" is hidden for private items.
   Two pgTAP cases were added to `templates.test.sql` (plan 34 → 36). A member who can open the private list cannot save it. That member's save of the parent space does not contain it.
2. **`CreateNodeDialog.tsx`: the `NOUN` record was missing `doc`.** This was a typecheck error, and the doc dialog read "New undefined" and "Create undefined". Added `doc: 'doc'` and a doc-specific dialog description.
3. **E2E flake.** The "Try it → Command palette visible" step is now wrapped in `expect(async () => …).toPass({ timeout: 20_000 })`, as the author intended.

### Checked, no change needed
- RLS on `templates`: guests and outsiders see nothing. Only `name` and `description` can be updated, by the author or an admin. Inserts go only through the RPC, and anon has no access. Both RPCs check staff membership and edit permission on the parent, and confirm the parent is in the given workspace. A saved template is only read from the caller's workspace.
- Gallery payloads are client-supplied. Members can already create spaces and lists, assignees are limited to workspace members, and workspace fields are matched within the same workspace. Text is length-capped, and names and descriptions render as React text, so there is no XSS.
- Loading, error and empty states are present in the picker and the Settings page. The listbox works with arrow keys. The copy is plain.

### Still to verify (once there is disk space)
- `npx supabase migration up --local --include-all`, then `npm run db:types`, then `npx supabase test db` (expect `templates.test.sql` 36/36).
- `npm run typecheck` and `npm run lint`.
- `PW_NO_WEBSERVER=1 npx playwright test e2e/templates-onboarding.spec.ts --project=desktop --reporter=line`.
- The doc owner should check that `CreateNodeDialog.tsx` still has everything their doc flow needs. The author reformatted and then rewrote the file, so earlier doc-specific changes may have been lost. Only the `NOUN` and description gaps were visible here.

### Known limits (not fixed)
- Templates saved before this fix may already contain private content. There is no source link to detect them, so admins should review templates saved from private items.
- Saved views that filter by status are not remapped, because statuses travel by name. Field and group ids in views are remapped.
- A gallery payload can be up to 4 MB, so one RPC call can insert many rows. Only members can do this, and only where they could already create items.

## Review (December)

Third pass: ran everything the previous review could not.

- **Migration** `20261117100550_templates_private.sql` is applied locally (`migration list` shows it; the live `save_template` and `template_node` bodies contain the private checks). No new migration was needed, and no signatures changed, so `database.types.ts` is unchanged.
- **pgTAP**: `npx supabase test db` all 15 files pass, 608 tests; `templates.test.sql` 36/36, including the two private-item cases.
- **Vitest** `src/features/templates src/features/command src/features/nodes`: 9 files, 91/91.
- **Typecheck and lint**: clean (`npm run typecheck`, `npm run lint`).
- **Playwright** `e2e/templates-onboarding.spec.ts --project=desktop`: 2/2, twice in a row. Earlier runs failed 1 of 2. Traces showed Vite HMR updates and full page reloads from other engineers' edits detaching the open dialog or menu mid-step. That is a shared dev server problem, not a product bug, and it does not happen in CI. The spec was not changed.
- **Browser walkthrough** (alex, Acme): "Save as template…" is shown for the Product space and the Bugs list. It is hidden for the private Leadership space, its child list Hiring (via `private_path`), and docs. I saved Bugs as a template and used it from Marketing → New list → Use a template. All 4 tasks were copied with the same relative dates, assignees were dropped, and statuses were carried. Settings → Templates listed it, and delete with confirm left the empty state. On Home, the Get started card showed 1 of 5, "Add a sample project" opened it with tasks, subtasks and a comment, and "Remove sample project" moved it to Trash. The New doc dialog reads "New doc" and "Create doc". I removed the test template and list afterwards.
- **Found and fixed**: nothing new. The previous review's fixes work as written.
