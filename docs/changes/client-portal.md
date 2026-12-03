# Client portal: public share links and approvals

## What users get

**Public link (Share dialog → "Public link")**
- People with full access to a space, folder or list can create a read-only public link, choose when it expires (never, 7, 30 or 90 days), and choose whether comments are shown.
- The link is shown once, right after it is created, with a Copy button. Only a hash of the token is stored. "New link" replaces it, and the old link stops working. "Turn off link" revokes it. An expired link shows an "Expired" badge.
- `/s/:token` needs no sign-in. It shows Orbit branding, the workspace name, the item name, progress ("3 of 8 done") and the expiry date. It has a List view (grouped by status) and a Board view (columns by status name, so lists that share status names share a column). The choice is remembered per browser. Clicking a task opens a read-only dialog with status, assignees, dates, priority, description and, if the link allows it, comments.
- The page has states for loading, a failed load (with Try again), an empty item, "Link not found", "This link has expired" and "This link is no longer active" (turned off, replaced, item deleted, or its creator lost access).
- The page shows only safe fields: title, status, priority, dates, assignee display names, plain-text description, and comments (only if the link allows them). It never shows emails, custom fields, time, attachments or ids of people. A link shows only what its creator can still see, so a private list inside a shared space stays hidden.

**Approvals (task panel → "Approvals")**
- Anyone who can edit a task can use "Request approval" to pick one or more people, or "Add approver" once some are picked. They can remove an approver, or "Ask again" (resets a decided answer to waiting).
- Approvers see "You were asked to approve this task" with **Approve** and **Request changes** buttons. Request changes takes an optional note. They can change their answer later ("Approve instead" / "Request changes instead"). Guests with comment permission can approve; people who can only view are refused, with a clear message.
- Every request and decision writes an activity event ("asked Sam Lee to approve this", "requested changes: “…”"). Notifications go to approvers (asked you to approve) and to the requester (approved / requested changes on, quoting the note). These have their own Inbox icons.
- Home has a **"Waiting for your approval"** card, shown only when something is waiting, with one-click Approve and a link to the task. It refreshes live through the user channel. The task panel refreshes live through the task channel.

## Files

Created
- `supabase/migrations/20261117100300_client_portal.sql`: `share_links`, `create_share_link`, `public_share` (anon, security definer), `approval_state`, `task_approvals`, `request_approval`, `remove_approval`, `decide_approval`, `private.approval_event`, realtime part triggers.
- `supabase/tests/database/client_portal.test.sql`: 40 pgTAP tests.
- `src/data/portal.ts`: share-link and approval queries and mutations.
- `src/features/portal/PublicLink.tsx`: the Share dialog section.
- `src/features/portal/PublicShare.tsx`: the `/s/:token` page.
- `src/features/portal/publicModel.ts` and `publicModel.test.ts`: status columns and progress.
- `src/features/portal/Approvals.tsx`: the task panel section.
- `src/features/portal/WaitingApprovals.tsx`: the Home card.
- `src/features/portal/portal.test.ts`: approval summary, expiry, inbox sentences and activity phrases.
- `e2e/client-portal.spec.ts`

Edited (small, surgical)
- `src/App.tsx`: lazy `/s/:token` route.
- `src/features/nodes/ShareDialog.tsx`: renders `<PublicLinkSection>` for full-access users.
- `src/features/task/TaskDetail.tsx`: renders `<Approvals>` after Dependencies.
- `src/features/home/Home.tsx`: renders `<WaitingApprovals>` at the top of the aside.
- `src/data/realtime.ts`: `task_approvals` added to `TASK_PARTS`.
- `src/features/inbox/model.ts`: sentences for `approval_requested`, `approved`, `changes_requested`; the decision note is quoted as the excerpt.
- `src/features/inbox/Inbox.tsx`: icons for those kinds.
- `src/features/task/activityText.ts`: activity phrases for the three verbs.
- `src/lib/database.types.ts`: regenerated.

## Design notes
- I put the public read in a security definer RPC (`public_share`) rather than the Worker: it is one round trip, works in e2e without the Worker, and uses the same permission helper (`private.user_node_perm`) as everything else. The token is capped at 256 bytes before hashing, as `invite_preview` does.
- `share_links` has no client INSERT or DELETE. Clients can UPDATE only `expires_at`, `show_comments` and `revoked_at`, and only with full access (RLS). `token_hash` is not selectable. Each node has at most one live link (partial unique index).
- `task_approvals` has no client writes at all. Rows are readable wherever the task is readable. The RPCs check edit permission (to request) or comment permission (to decide) and insert the event and notifications themselves. `events_notify` ignores `entity_type = 'approval'`, so nothing is notified twice.

## Tests
- `npx supabase test db supabase/tests/database/client_portal.test.sql`: 40/40 pass. Covered: who can create, read and revoke links; the hash-only token; no direct inserts; anon results (unknown, huge, live, expired, revoked and replaced tokens); private lists excluded; no emails, custom fields or comments unless allowed; approval request, decide and read permissions for viewers, guests and outsiders; notifications and activity events.
- `npx vitest run src/features/portal`: 7 pass. Inbox and activity suites still pass (88 in the related files).
- `PW_NO_WEBSERVER=1 npx playwright test e2e/client-portal.spec.ts --project=desktop`: 2/2 pass. They cover creating a link, viewing it signed out (list, board, task dialog), an unknown link, expiry and turning off; and Alex requesting approval, Sam seeing it on Home and requesting changes with a note, then Alex's panel updating live and the Inbox notification.
- `npm run typecheck` / `npm run lint`: no errors or warnings in these files. At the time of writing, other in-progress features had errors (`workspace_entitlements` types and so on).

## Known limits
- The link is shown only once. Someone who loses it makes a new one, which replaces the old.
- One live link per item, with preset expiry choices only (no custom date).
- The public page is a snapshot when loaded (no realtime), returns at most 2,000 tasks, and shows subtasks as ordinary rows. The anon RPC has no rate limit beyond the 192-bit token.
- Approvals do not change task status automatically, and are not visible on the public page.
- In the Share dialog's header, the "Share" button on node pages has no accessible name below the `sm` breakpoint (its label is `hidden sm:inline`). This was already there; I did not fix it here.

## Review (December)

Finished the review's leftovers.
- **Review migration is applied.** `20261117100350_client_portal_review.sql` is in the local migration history, and the live `share_links` update policy has the `revoked_at is null` guard (a turned-off or replaced link cannot be switched back on). pgTAP checks this ("a turned-off link cannot be switched back on").
- **Revoke and expiry** are covered end to end by the first spec: an expired link shows "This link has expired" and an "Expired" badge in the Share dialog; "Turn off link" makes the old URL show "This link is no longer active", even after the expiry is cleared again.
- **Guest approval e2e (planned, never written) is now in `e2e/client-portal.spec.ts`.** Casey (a guest) gets comment access to a scratch space; Alex asks Casey to approve; Casey requests changes with a note, then uses "Approve instead". Alex's open panel follows each answer live. When Casey is dropped to view-only, the row still shows but the Approve / Request changes buttons are gone.
- No code bugs found; no app code changed.

Results: Playwright `e2e/client-portal.spec.ts` (desktop) 3/3 pass. pgTAP: all 15 files, 620 tests pass. Vitest `src/features/portal` passes (part of the 102 below).
- Re-check (second pass, same day): typecheck and oxlint clean; Vitest command/bulk/portal/time/shell 102/102; pgTAP 629/630 (the one failure is `permissions.test.sql` #39 "everything came back", outside this area). Playwright could not be re-run: the shared dev server on 5173 was down (connection refused) and this pass does not start servers, so the e2e counts above are from the first pass.
- Local DB re-checked: `20261117100350` is in the migration history, the `share_links` update policy still has the `revoked_at is null` guard.
