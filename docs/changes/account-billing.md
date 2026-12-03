# Account lifecycle and billing scaffolding

## What people get

- **Forgot password**: "Forgot password?" next to the password field on sign-in opens `/reset-password`, which emails a reset link (Supabase `resetPasswordForEmail`). The link signs them in on that page and they choose a new password. Expired or used links say so and offer a new one.
- **Password in My profile**: a Password panel to set one (magic-link and Google users) or change it.
- **Delete my account** (My profile): first shows what will happen. If they are the only owner of a workspace that has other people in it, deletion is blocked with a link to transfer ownership or delete that workspace (and likewise for a workspace still being billed). Workspaces with only them in it are deleted with the account. They confirm by typing their email. Their tasks and comments stay, shown as "Deleted user"; they are taken off task assignees and watchers, and their shared views stay with the team.
- **Transfer ownership** and **Delete workspace** (Settings > General > Danger zone, owner only). Deleting asks for the workspace name.
- **Export the whole workspace** (Settings > Import & export, owners and admins): one JSON file with the workspace, members (name, email, role), nodes, access grants, statuses, groups, tags, custom fields, tasks (including custom field values and descriptions), checklists and items, relations, comments, attachment metadata and shared views.
- **Settings > Billing**: current plan, member seats used (with a bar against the Free limit, pending invites included), guests (free), plan cards for Free / Pro $8 / Business $14 per seat per month (AI and automations in all), "Upgrade" (Polar checkout) and "Manage billing" / "Switch plan" (Polar customer portal). Without Polar configured, upgrading shows "Billing is not set up on this server yet…". After checkout it polls until the webhook has landed.
- **Invite dialog**: under Role, "Guests are free." or "Uses 1 member seat. 3 of 5 left on the Free plan." / "Adds 2 paid seats ($16 a month on Pro)." and a warning with an Upgrade link when the Free seats would run out.
- **Free plan limit**: inviting a sixth member (members plus pending member invites), accepting an invite over the limit, or promoting a guest to member at the limit fails with a clear message pointing to Billing or to inviting as a guest.

## Decisions

- **Deleting a workspace is a soft delete with a 30-day purge.** `delete_workspace` snapshots the member rows into `workspace_deletions`, then removes all members, invites, favourites and notifications. Every policy is membership-based, so nothing in it is reachable from that moment, without touching any existing policy. A daily pg_cron job (`orbit-purge-workspaces`) hard-deletes workspaces 30 days later (the cascade removes everything). Support can restore within the window by re-inserting the snapshot with the service role. Chosen over an immediate cascade because a mistaken delete is unrecoverable otherwise, and over a `deleted_at` flag because that would need every policy and helper changed.
- Deletion is refused while a paid subscription is still renewing (cancel at period end first), so nobody keeps getting charged for a deleted workspace.
- **Account deletion**: `/api/account/delete` (Worker) checks the typed email, runs `prepare_account_deletion()` as the user (refuses when blocked, retires sole-member workspaces, unassigns, hands shared views over), then deletes the auth user with the service role. Foreign keys already `set null` on authored content and cascade memberships, grants, notifications and the profile.
- **Seat enforcement lives in triggers** on `invites` (insert, and accept) and `workspace_members` (guest→member), so it holds whichever RPC creates the invite or changes the role; `create_invite` and `accept_invite` were not redefined.
- **Plans** are a table (`plans`); the effective plan is the subscription's while its status is `active`, `trialing` or `past_due`, else Free. `workspace_entitlements` is a view filtered by membership (members cannot read `subscriptions`, which holds Polar customer ids; admins can).
- **Polar**: the workspace is the Polar customer (`external_customer_id = workspace id`), and `workspace_id`/`plan` ride in the checkout metadata. The webhook maps the plan from the product id (so plan changes in the portal are seen), verifies the Standard Webhooks signature (5 minute tolerance, constant-time `crypto.subtle.verify`; Polar's secret is used as UTF-8 bytes like its SDK, a `whsec_` secret is also tried base64-decoded) and calls `billing_apply_subscription` (service role only), which ignores out-of-order events by `modified_at` and late events for an older subscription.
- `src/lib/supabase.ts`: the untyped `db` handle is now typed from the schema-less client. Adding the first view made `ReturnType<typeof supabase.from>` resolve to the view overload, which broke every `db.from(...)` call in the app.

## Files

Created
- `supabase/migrations/20261117101000_account_billing.sql`
- `supabase/tests/database/account_billing.test.sql`
- `worker/account.ts`, `worker/billing.ts`, `worker/service.ts`, `worker/account.test.ts`, `worker/billing.test.ts`
- `src/data/account.ts`
- `src/features/auth/ResetPassword.tsx`
- `src/features/account/AccountPanels.tsx`, `src/features/account/WorkspaceLifecycle.tsx`
- `src/features/billing/BillingSection.tsx`, `src/features/billing/SeatNote.tsx`
- `e2e/account-billing.spec.ts`

Edited (small, surgical)
- `worker/index.ts` (4 routes), `worker/http.ts` (optional Env vars)
- `src/App.tsx` (`/reset-password` route), `src/features/auth/SignIn.tsx` ("Forgot password?" link)
- `src/features/settings/Settings.tsx` (Billing section), `GeneralSection.tsx` (owner rows in Danger zone), `ProfileSection.tsx` (password + delete panels), `ImportSection.tsx` (workspace export panel), `InviteDialog.tsx` (seat note)
- `src/features/task/Comments.tsx` (authorless, non-automation comments read "Deleted user")
- `src/lib/supabase.ts` (`db` handle type, see above), `src/lib/database.types.ts` (regenerated)
- `supabase/tests/database/security.test.sql`: its fixture workspace has more than 5 members and creates member invites, so it now gets a Business subscription first.
- `.dev.vars.example` (service key and Polar variables)

## Configuration

Worker secrets/vars: `SUPABASE_SERVICE_ROLE_KEY` (account deletion, webhook), `POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET`, `POLAR_SERVER` (`sandbox` for sandbox-api.polar.sh), `POLAR_PRODUCT_PRO`, `POLAR_PRODUCT_BUSINESS`. In Polar: two per-seat monthly products, a webhook to `<origin>/api/billing/webhook` with the `subscription.*` events. Nothing is required to run: without them, upgrading explains that billing is not set up and account deletion answers that it is not set up.

## Tests

- pgTAP `account_billing.test.sql`: 46 assertions, all pass (plans, entitlements visibility, clients cannot write subscriptions or call the webhook RPC, Free limit on invite/accept/promotion with guests free, upgrade lifts it, webhook ordering, transfer and delete permissions and name check, renewing subscription blocks deletion, account deletion blocked vs. sole-member workspace retired, unassignment, shared views kept, export for admins only, purge). `npx supabase test db`: every suite passes except two schema-wide checks in `security.test.sql` that fail on other features' tables/functions (`doc_pages`, `ai_usage`, `public_share`, `public_form`, `submit_form`, `digest_*` granted to anon); this feature's anon grants were removed.
- Vitest `worker/account.test.ts`, `worker/billing.test.ts`: 20 tests pass (checkout not configured / forbidden / bad plan / Polar request body / sandbox; portal; webhook stores with the service key, maps plan from product, rejects bad signature and replays, ignores other events, 503 without secret; `whsec_` secrets; account deletion confirm, message pass-through, order of RPC then admin delete, no changes without a service key, needs a session).
- Playwright `e2e/account-billing.spec.ts` (desktop): 9 pass. Full forgot-password flow through Mailpit, expired link, password in profile, Billing page (light/dark/375 screenshots, no horizontal scroll), checkout not configured and redirect when configured (mocked /api), paid plan display, invite seat notes and the enforced limit, export download contents, transfer ownership, delete workspace, delete account blocked and confirmed (mocked /api).

## Known limits

- Seat quantity is not pushed to Polar when members change; the checkout uses the product as configured in Polar. Syncing seats (Polar seat-based pricing or a usage meter) is the next step.
- Values of "People" custom fields still hold a deleted user's id (shown as "Former member"). Activity entries by a deleted user show "Orbit", as system entries do.
- A deleted user's uploaded attachments stay with the workspace (they belong to the team); purging a workspace does not delete its Storage objects yet.
- The export is built in one RPC call; a very large workspace could hit the statement timeout and would need a paged or background export.
- Restoring a deleted workspace is a support task (re-insert the `workspace_deletions.members` snapshot with the service role); there is no UI for it.
- A reset link must be opened in the browser that requested it (PKCE).

## Review (December)

What was checked: forgot/reset and change password, account deletion (Worker + `prepare_account_deletion`), transfer ownership, soft delete + purge, export, Polar checkout/portal/webhook, seat limits and the invite dialog copy. Security focus: who can call each RPC/route, webhook verification, workspace-id IDOR, what the export and a deleted workspace still expose.

Found and fixed
- **Deleting an account failed for anyone who had ever created a task, comment, node or custom field** (in practice: every real user). Their `created_by` is `on delete set null`, but each table's BEFORE UPDATE trigger pins `created_by := old.created_by`, which silently undid the SET NULL; the FK check then rejected the auth delete. The Worker had already run `prepare_account_deletion`, so the person was left half deleted (workspaces retired, unassigned, account still there). The e2e test mocks `/api` and pgTAP never deleted the auth user, so nothing caught it. Fix: `20261203130600_account_deletion_authors.sql` adds a `zz_release_deleted_author` BEFORE UPDATE trigger (runs after the pinning ones) on tasks, comments, nodes and custom_fields that clears `created_by` only when that user no longer exists. Verified on the local data: deleting every demo user now succeeds (rolled back).
- **A second checkout could start a second subscription** (stale tab or another admin while the plan is already paid), billing the workspace twice. `/api/billing/checkout` now answers 409 "already has a paid plan, use Manage billing" while the subscription is active, trialing or past due.
- Webhook: the workspace now comes from the Polar customer's `external_id` first (set only by our own checkout call), with checkout metadata as the fallback, instead of the other way round.

Checked and fine
- Every workspace-scoped RPC/route checks the caller's role in that workspace (`transfer_ownership`/`delete_workspace` owner, `export_workspace` owner/admin, checkout/portal owner/admin via RLS as the user; the portal's Polar customer id comes from the RLS-filtered `subscriptions` row). `billing_apply_subscription` is service-role only.
- Webhook: Standard Webhooks HMAC over `id.timestamp.body`, verified before parsing, 5 minute window, constant-time verify; out-of-order and stale-subscription events are ignored in SQL.
- Export: owners/admins only, and admins already see everything (node perm 4); private views and deleted comments are left out; no tokens or hashes are included.
- A deleted workspace: share links go inactive (their creator has no permission any more), invites are deleted, digests and due-soon notifications join `workspace_members`. Public forms are another engineer's fix (security-forms).
- Seat triggers cover create invite, accept, guest promotion and accepting a member invite as an existing guest; there is no other path that updates an invite's role.

Known limits (not changed)
- `secure_password_change = false` (Supabase default): a signed-in session can change the password without the current one, and account deletion needs only the session plus the typed email. Turning it on needs a reauthentication (emailed nonce) step in the Password panel.
- Two simultaneous member invites on Free can both pass the seat check (no lock); the overshoot is at most the number of concurrent requests.
- Recurrences and scheduled automations keep creating tasks inside a deleted workspace until the purge (nobody can see them; the purge removes them).
- A deleted user's time entries are removed with the account (`time_entries.user_id` cascades), so the team's tracked totals drop.

Tests
- pgTAP `account_billing.test.sql`: 50/50 (new: solo also writes a task, comment and time entry; after `prepare_account_deletion` the auth user is deleted as Auth would, and the task and comment stay authorless). `npx supabase test db`: 15 files, 630 tests, PASS.
- Vitest `worker/account.test.ts` + `worker/billing.test.ts`: 21/21 (new: second checkout refused with 409 and no Polar call).
- Playwright `e2e/account-billing.spec.ts` (desktop): 9/9. The forgot-password test failed once in three full runs against the shared local stack (Mailpit/Auth mail shared by other sessions) and passed 4/4 on repeat.
- `npm run typecheck`, `npm run lint`: clean.
