# Intake forms

## What users get

- **Forms… in a list's menu** (sidebar and list header "More" menu; not shown to guests). Opens a dialog listing the list's forms: turn each on or off, copy its link, delete it (with a confirmation), or open it in the builder. Empty, loading and error states included.
- **Builder**: form name, intro text, questions (title is always there and always required; add Description, Due date, Priority and any of the list's custom fields of a type a stranger can answer: text, long text, number, currency, percent, date, dropdown, labels, checkbox, rating, URL, email, phone). Each question has a label, help text, a Required switch, move up/down and remove buttons (keyboard accessible, no drag needed). Defaults for new tasks: assignee and status. Optional thank-you message. "Accepting responses" switch. **Preview** tab renders the real form; submitting there only checks the answers.
- **Public page `/f/<token>`**, no sign-in: workspace name and logo/initial, the form, "Powered by Orbit". Client-side validation (required, email, URL, dates, numbers) with focus on the first problem and errors that clear as you type; server errors shown inline; a success screen with the thank-you message and "Send another response". Off or unknown links show "This form is not available". Light, dark and 375px checked.
- **Each response becomes a task** at the bottom of the list, with title, description (paragraphs kept), priority, due date, custom values, the default status and assignee. The activity feed reads "recorded a response to the form “…”". The assignee (or, with nobody assigned, the form's creator) gets an inbox notification "Someone submitted “Form”: ORB-12 Title" instead of a generic "assigned you".

## Security and abuse limits

- `forms` RLS: only people who can edit the list (perm ≥ 3) read or change its forms. Column grants: the token, author and workspace are the server's; a form never changes list. `form_submissions` has no client access at all. Anon has no table privileges on either.
- Signed-out access is only through two security definer RPCs looked up by token: `public_form(token)` (name, intro, workspace branding, questions; no ids) and `submit_form(token, payload)`.
- `submit_form` validates every answer against its field type (reuses `private.valid_field_value` from `update_tasks`, plus email/URL/date/priority checks), skips questions whose field was deleted or no longer reaches the list, caps the payload at 64 KB and tokens at 64 chars, limits each form to 30 responses per 10 minutes (row lock on the form so the count is exact), and silently thanks-but-drops submissions with the hidden `website` honeypot filled. Default assignee / notification recipient must still be a member who can see the list.

## Files

Created
- `supabase/migrations/20261117100800_forms.sql` — tables, RLS, grants, `private.rank_after`, `private.form_questions`, `public.public_form`, `public.submit_form`.
- `supabase/tests/database/forms.test.sql` — 41 pgTAP tests.
- `src/data/forms.ts` — `useForms`, `createForm`, `updateForm`, `deleteForm`, `fetchPublicForm`, `submitForm`, `formUrl`.
- `src/features/forms/model.ts` (+ `model.test.ts`) — question building, answer validation, payload shaping.
- `src/features/forms/FormView.tsx` — the fillable form (public page and preview).
- `src/features/forms/PublicFormPage.tsx` — `/f/:token`.
- `src/features/forms/FormsDialog.tsx` — list of forms and the builder.
- `e2e/forms.spec.ts`.

Edited (small, surgical)
- `src/App.tsx` — lazy route `/f/:token` (outside the session guard).
- `src/features/nodes/dialogs.tsx` — `{ type: 'forms' }` dialog.
- `src/features/nodes/NodeMenu.tsx` — "Forms…" item for lists.
- `src/features/inbox/model.ts` — sentence for the `form` notification kind.
- `src/features/task/activityText.ts` — phrase for the `submitted` event verb.
- `src/lib/database.types.ts` — regenerated.

## Tests

- pgTAP `forms.test.sql`: 41/41 pass (editor/guest/outsider access, column grants, lists-only, anon cannot read forms/nodes/tasks/fields/submissions, public_form with bad/oversized/disabled tokens and dropped questions, every validation error, task contents, event, notifications, honeypot, rate limit).
- Vitest `src/features/forms`: 5/5 pass (plus inbox and activity suites still green, 72 total in those paths).
- Playwright `e2e/forms.spec.ts --project=desktop`: 2/2 pass (build via the list menu, preview validation, signed-out submission, task + custom value + assignee + notification in the DB, turning the form off, wrong link).
- typecheck and oxlint clean for my files.

## Known limits

- No file uploads, people pickers, conditional logic or CAPTCHA; the rate limit is per form, not per visitor IP (the RPC cannot see the IP without a Worker in front).
- No "regenerate link"; turning a form off or deleting it is the way to kill a leaked link.
- Forms are not broadcast over Realtime; the dialog refetches after its own writes.
- The migration was applied to the shared local DB by another engineer's `migration up` before my last edits, so I re-ran the changed function definitions with `create or replace` locally; a fresh `db reset` applies the file as is.

## Review (December)

Found
- **Security: a deleted workspace's forms kept working.** `delete_workspace` and account deletion call `private.retire_workspace`, which removes every member and parks the workspace in `workspace_deletions` until the 30-day purge. `public_form`/`submit_form` (granted to anon) only checked `enabled` and the list, so anyone with the link still saw the workspace name and logo and could write tasks into a workspace nobody could see.
- `public_share` does not have this hole: it requires the link's creator to still read the item (`private.user_node_perm`, which joins `workspace_members`), and a retired workspace has no members. Now covered by a test.
- Guest lockout (`20261117100850_forms_review.sql`) verified: the RLS policies require `my_staff_workspace_ids()`, the pgTAP tests cover a guest with edit access, and the UI hides "Forms…" from guests.
- Builder, `/f/:token`, validation and abuse limits re-read; no further issues. Soft-deleting a space or folder marks its lists deleted too, so the `l.deleted_at is null` check covers ancestors.

Fixed
- `supabase/migrations/20261203130000_forms_live_workspace.sql`: `public_form` and `submit_form` (`create or replace`, same signatures, so grants stay) treat a workspace in `workspace_deletions` like a turned-off form: no data, and "This form is not accepting responses." (P0002).

Tests
- pgTAP `forms.test.sql`: 52/52 (7 new: before deletion the form and share link work; after `delete_workspace` the form returns null, `submit_form` raises P0002, no task is written, and the share link reports `inactive`). Full `supabase test db`: 15 files, 615 tests, all pass.
- Playwright `e2e/forms.spec.ts --project=desktop`: 3/3 (new: a guest with edit access on the list sees "Sharing & permissions…" but no "Forms…" in the list menu).
- Vitest `src/features/forms`: 5/5. typecheck and lint clean.
