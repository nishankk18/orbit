# Orbit user acceptance tests (UAT)

Scripts a person runs on **staging** before a release (see [TESTING.md §5](TESTING.md#5-release-criteria)).
Each journey is a table of numbered steps with the expected result. Mark each step Pass / Fail and
write the bug link next to any failure. Run in Chrome desktop unless the journey says otherwise,
in light mode, then repeat J3 in dark mode.

**Setup.** Use a fresh workspace per run. You need four inboxes you control:
- **Olivia** (owner): creates the workspace.
- **Mo** (member): invited by Olivia.
- **Gus** (guest): invited to one space only.
- **Cleo** (client): never signs in; receives share links and fills in forms.

The local demo logins (`alex@orbit.test` etc.) are fine for a dry run, but sign-off happens on
staging with real email delivery. "Undo" means the toast's Undo button or Cmd/Ctrl+Z.

| ID | Journey | Persona |
|---|---|---|
| J1 | Sign up and onboarding | Owner |
| J2 | Invites and seats | Owner, Member, Guest |
| J3 | Daily work in all six views | Member |
| J4 | Guest access | Guest |
| J5 | Client portal and approvals | Client, Member |
| J6 | Admin settings | Owner/Admin |
| J7 | Import and export | Admin |
| J8 | Notifications and the daily digest | Member |
| J9 | Bulk edit and undo | Member |
| J10 | Trash and restore | Member, Owner |
| J11 | Search and the command palette | Member |
| J12 | Time tracking and the timesheet | Member |
| J13 | Phone and installed app | Member |
| J14 | Keyboard-only and screen reader | Member |
| J15 | Orbit AI | Member |
| J16 | Templates | Admin, Member |
| J17 | Automations | Owner, Member |
| J18 | Overview dashboard | Member |
| J19 | Intake forms | Member, Client |
| J20 | Docs / wiki | Member |
| J21 | Account and billing | Owner, Member |
| J22 | Marketing pages | Visitor |

---

## J1 · Owner sign up and onboarding

| # | Step | Expected result |
|---|---|---|
| 1.1 | Signed out, open `/`. | Landing page shows. "Get started" / "Sign in" go to `/signin`. |
| 1.2 | On `/signin`, enter Olivia's email and ask for a magic link. | "Check your email" message. The email arrives within 1 minute and its link opens Orbit signed in. |
| 1.3 | Sign out, then sign in with "Password instead" and a wrong password. | A clear error, no detail about whether the account exists. |
| 1.4 | First sign-in lands on `/onboarding`. Enter a workspace name. | The slug is suggested from the name and can be edited. |
| 1.5 | Pick a gallery template (e.g. Project management) and turn on "Add a sample project". Finish. | Lands on Home in `/w/<slug>/home`. The sidebar shows the template's space and the sample project. |
| 1.6 | Look at Home. | "Get started" card with five steps. Steps already done are ticked. |
| 1.7 | Do "Quick add" from the card (or press `Q`), type `Call the venue tomorrow !1`. | Task created with due date tomorrow and Urgent priority. The step is ticked. |
| 1.8 | Reload the page. | Everything from 1.5–1.7 persists. The Get started ticks persist. |
| 1.9 | Open the account menu (bottom of the sidebar) and switch theme Light → Dark → System. | Theme changes at once, and the choice survives a reload. |

## J2 · Invites and seats

| # | Step | Expected result |
|---|---|---|
| 2.1 | Olivia: Settings › Members › Invite. Enter Mo's email, role Member. | Seat line reads "Uses 1 member seat. N of 5 left on the Free plan." |
| 2.2 | Send. | The invite is listed as pending. If email isn't configured, a copyable link is shown instead. |
| 2.3 | Mo opens the email in Gmail and Apple Mail. | The email renders correctly in light and dark mode, the button works, and the plain-text version is readable. |
| 2.4 | Mo follows the link while signed out. | Sign-in, then `/invite/<token>` accepts, and Mo lands in the workspace as Member. |
| 2.5 | Forward the same link to a different signed-in account and open it. | Refused: the invite is for another address. |
| 2.6 | Olivia invites Gus as Guest on one space only. | "Guests are free." No seat used. |
| 2.7 | Olivia invites members until the Free limit, then one more. | The 6th member invite is blocked, with a message pointing to Billing or inviting as a guest. |
| 2.8 | Olivia revokes a pending invite. | It disappears, and its link now says the invite is no longer valid. |
| 2.9 | Olivia changes Mo's role to Admin, then back. | The change takes effect without a reload on Mo's side (Settings appear/disappear). |

## J3 · Member daily work across all six views

| # | Step | Expected result |
|---|---|---|
| 3.1 | Mo creates a list "Launch" (sidebar `+`). Adds 5 tasks with quick add. | Tasks appear at the bottom in order. Each shows status "To do". |
| 3.2 | **List**: group by Status, change a task's status from the cell, drag a task to another group. | Status changes at once. The drag moves the task to the group under the drop point, and its status follows. |
| 3.3 | **Board**: drag a card between columns and reorder within a column. Reload. | The order and status persist. Each column count updates. |
| 3.4 | **Table**: edit a cell with the keyboard (arrows, Enter, Esc). Add a Number custom field and check the column footer sum. | Editing works without the mouse. The footer shows Sum, and its calculation can be changed. |
| 3.5 | **Calendar**: drag a task to another day. Switch Month/Week. Click an empty day to create a task. | The due date moves. The new task is due that day. |
| 3.6 | **Gantt**: drag a bar to move it and drag its edge to resize. Add a dependency. | Start/due update. The dependency line is drawn. Moving the predecessor never silently breaks the order. |
| 3.7 | **Workload**: see the people × days grid and drag a task to another person/day. | The assignee and date change. Capacity colours update. |
| 3.8 | Open a task (click its title). In the panel: add description, checklist, comment with `@Olivia`, attachment, subtask, Repeat "every week". | Each saves, appears in Activity, and survives a reload. Olivia gets a mention notification. |
| 3.9 | Settings › My profile: change the time zone to one 10+ hours away. Return to the list. | All-day due dates stay on the same calendar day. Timed dates shift by the offset. |
| 3.10 | Save a filtered, sorted view as a new shared view. | Teammates see it in the view tabs. Your unsaved draft changes are marked until saved or reset. |
| 3.11 | Open the list in a second window as Olivia and change a task. | Mo's window updates within a few seconds, and "Also viewing" shows Olivia in the task panel. |
| 3.12 | Repeat 3.2–3.8 in dark mode. | Text is readable everywhere, with no invisible borders or chips. |

## J4 · Guest access

| # | Step | Expected result |
|---|---|---|
| 4.1 | Gus signs in. | The sidebar shows only the space he was invited to. Home/Inbox only reference tasks there. |
| 4.2 | Gus pastes a task URL from another space. | "Not found" (no hint that it exists). |
| 4.3 | Gus opens Cmd+K and searches for a title from another space. | No results from spaces he can't see. |
| 4.4 | With comment permission, Gus comments and approves a task where he is an approver. | Both work. The menu doesn't offer edit actions he can't take. |
| 4.5 | Gus's view-only grant: try to edit a field. | Cells are read-only. No Save as template, Forms or Automations menu items. |

## J5 · Client portal and approvals

| # | Step | Expected result |
|---|---|---|
| 5.1 | Mo (full access): list menu › Share › Public link, set expiry 7 days, comments shown. Create. | The link is shown once with Copy. |
| 5.2 | Cleo opens `/s/<token>` in a private window. | Shows the workspace and list name, progress "N of M done", List and Board tabs, and comments. There are no emails, custom fields, time entries or attachments. |
| 5.3 | Mo clicks "New link". Cleo reloads the old URL. | "This link is no longer active". |
| 5.4 | Mo turns the link off, and separately creates one that expired (set the date in the past on staging). | The page shows "no longer active" / "This link has expired". The Share dialog shows "Expired". |
| 5.5 | Mo: task panel › Approvals › Request approval from Olivia. | Olivia gets a notification. Activity reads "asked Olivia … to approve this". |
| 5.6 | Olivia: Home shows "Waiting for your approval". Click Approve. | The card disappears live. Mo is notified "approved". |
| 5.7 | Olivia changes her answer to "Request changes" with a note. | Mo is notified with the note quoted. Activity records it. |

## J6 · Admin settings

| # | Step | Expected result |
|---|---|---|
| 6.1 | Settings › General: rename the workspace, upload a logo. | The sidebar header updates. Public pages (forms, share links) show the new name/logo. |
| 6.2 | Settings › Members: change roles, remove a member. | The removed member loses access at once (their open tab shows the workspace is unavailable). Their tasks remain. |
| 6.3 | Settings › Statuses (per space/list): add, rename, recolour, reorder, delete a status in use. | Deleting asks which status to move tasks to. Chips update in every view. |
| 6.4 | Settings › Custom fields: add one of each type. Hide one from a list. | Each type edits correctly in Table and task panel. |
| 6.5 | Space menu › Share: make a space private and grant one person. | Others no longer see it in the sidebar, search or Home. |
| 6.6 | Member (not admin) opens `/w/<slug>/settings/members`. | Read-only or hidden admin sections. No admin actions offered. |

## J7 · Import and export

| # | Step | Expected result |
|---|---|---|
| 7.1 | Settings › Import & export › Import CSV with 50 rows (title, status, assignee email, due date, a custom field). | The mapping screen pre-matches columns. Unknown statuses can be mapped or created. |
| 7.2 | Import. | 50 tasks created. Dates land on the right day. Rows with problems are reported, not silently dropped. |
| 7.3 | Undo the import (if offered) or trash the tasks. | They are gone from views and restorable from Trash. |
| 7.4 | Export the list as CSV and open it in Excel/Numbers. | Same columns as the header list, UTF-8 (accents survive), one row per task. |
| 7.5 | Owner: Export the whole workspace (JSON). | The download contains workspace, members, nodes, tasks, comments. No password hashes or tokens. |

## J8 · Notifications and the daily digest

| # | Step | Expected result |
|---|---|---|
| 8.1 | Olivia assigns Mo a task and @mentions him in another. | Mo's Inbox (Important tab) shows both, live, with an unread badge. |
| 8.2 | Mo: Settings › Notifications: turn off "Tasks you follow: new comments". Olivia comments on a followed task. | No notification for Mo. Mentions still arrive. |
| 8.3 | Mo mutes a list from the sidebar menu. Olivia changes a field there. | Nothing in Mo's inbox. Assignments to Mo still arrive. |
| 8.4 | Reply to Mo's comment. | "replied to you on …" notification, even if Mo doesn't follow the task. |
| 8.5 | Create a task due in ~24h assigned to Mo. Wait for the cron. | One "due soon" notification. Moving the due date re-arms it once. |
| 8.6 | Inbox: mark read, clear, snooze until tomorrow, switch tabs All/Unread/Cleared. | Each row moves to the right tab. The badge matches the number of unread rows. |
| 8.7 | Digest on (Settings › Notifications). Next morning around 8am in Mo's zone. | One email per workspace: overdue, due today, mentions, newly assigned. Readable in Gmail and Apple Mail, light and dark. The unsubscribe/settings link works. |

## J9 · Bulk edit and undo

| # | Step | Expected result |
|---|---|---|
| 9.1 | In List, select 10 tasks (checkbox, Shift-click for a range). | The bulk bar shows "10 selected". |
| 9.2 | Bulk: set status, priority, assignee, due date, tag, Repeat. | All 10 change at once. One toast per action, each with Undo. |
| 9.3 | Undo the last two actions. | The values return exactly, including for tasks another person edited in between (their newer edit wins). |
| 9.4 | Bulk move to another list, then Undo. | The tasks return to the original list and position. |
| 9.5 | Bulk delete, then Undo. | All 10 are back. |

## J10 · Trash and restore

| # | Step | Expected result |
|---|---|---|
| 10.1 | Delete a task, a list with tasks, and a doc. | Each disappears and is listed in Trash (`/w/<slug>/trash`) with who and when. |
| 10.2 | Restore the list. | It returns with its tasks, views and fields. |
| 10.3 | Delete forever (asks for confirmation). | Gone. It can't be restored. |
| 10.4 | A member who can't see a private list opens Trash. | Its trashed items are not shown. |

## J11 · Search and the command palette

| # | Step | Expected result |
|---|---|---|
| 11.1 | Cmd/Ctrl+K, type part of a task title. | Matching tasks first, then lists/spaces and commands. Enter opens the task. |
| 11.2 | Type a word that only appears in a comment, then one only in a checklist item. | The task shows with "In comment: …" / "In checklist: …" and the match. |
| 11.3 | Search for text from a private list you can't see. | No result. |
| 11.4 | Type a command ("Go to Inbox", "Toggle theme"). | It runs. |
| 11.5 | Open an unknown address `/w/<slug>/nope`. | The "Page not found" page keeps the sidebar and links to Home. |

## J12 · Time tracking and the timesheet

| # | Step | Expected result |
|---|---|---|
| 12.1 | Task panel › Time › Start. | The clock runs. The sidebar pill shows the task and clock. |
| 12.2 | Start a timer on another task. | The first one stops, and a toast says which. |
| 12.3 | Add time by hand: "1h 30m", yesterday, billable. | The entry is listed. "Time tracked" column and List group headers update. |
| 12.4 | Try "25h" and a future date. | Rejected with a clear message. |
| 12.5 | Open Timesheet. Step back a week and forward. Export CSV. | Day totals and Total / Billable / Non-billable figures are right. The CSV matches the screen. |
| 12.6 | Open the same task in a second tab and stop the timer there. | The first tab updates. |

## J13 · Phone and installed app (real iPhone Safari and Android Chrome)

| # | Step | Expected result |
|---|---|---|
| 13.1 | Open staging on a 375px-wide phone. | The sidebar is a drawer. Nothing overflows sideways. Tap targets are at least 44px. |
| 13.2 | Home: complete a task, change a due date from the row. | Both work by tap. |
| 13.3 | List, Board, Calendar, Gantt, Table on phone. | Each is usable: the board scrolls sideways, the table scrolls with the first column sticky, and the calendar agenda is readable. |
| 13.4 | Open a task: edit fields, comment, attach a photo from the camera. | All work. The keyboard doesn't hide the input. |
| 13.5 | Add to Home Screen. Launch from the icon. | Opens full-screen with the Orbit icon and theme colour. |
| 13.6 | Airplane mode, edit a task title, then reconnect. | The offline banner shows. The edit syncs on reconnect, or a clear error says it didn't save. |
| 13.7 | Deploy a new version to staging while the app is open. | A "New version available" toast with Reload. Nothing is lost. |

## J14 · Keyboard-only and screen reader

Unplug the mouse. Run once with VoiceOver + Safari (macOS) and once with NVDA + Firefox (Windows).

| # | Step | Expected result |
|---|---|---|
| 14.1 | Load the app and press Tab. | "Skip to content" appears first and moves focus to the main area. |
| 14.2 | Tab through the sidebar, open a list, switch views with the keyboard. | Focus is always visible. Order follows the screen. No traps. |
| 14.3 | `?` opens shortcuts. `Q` quick-adds. Cmd+K searches. Esc closes each. | Focus returns to where it was after closing. |
| 14.4 | List: move between rows with arrows, open a task with Enter, edit fields in the panel, close with Esc. | Each control announces its name and value, e.g. "Status: In progress", "Due date: Tomorrow", "Assignees: Sam Lee". |
| 14.5 | Board/Calendar: move a task without dragging (status/date pickers or move menu). | Possible. Screen reader announces the result. |
| 14.6 | Home "Next 7 days" strip: pick a day. | Announced as e.g. "Thu 3: 1 task due". The task list below is announced politely. |
| 14.7 | Toasts (Undo) and errors. | Announced. Undo is reachable by keyboard before it disappears. |
| 14.8 | 200% browser zoom and macOS "Reduce motion". | No clipped content. Animations are reduced. |

## J15 · Orbit AI

| # | Step | Expected result |
|---|---|---|
| 15.1 | Task panel › Summarize. | A short summary of status, subtasks and comments. Copy / Summarize again / Dismiss work. |
| 15.2 | List menu › Status report…. | Summary, done, in progress, at risk, next up for 7 days. Copy works. |
| 15.3 | Task menu › Break into subtasks…. Untick two, Add. | Only the ticked ones are created. Undo removes them. |
| 15.4 | Empty list › Plan with AI: describe a goal. | Suggested tasks to tick and add. |
| 15.5 | Staging without an API key. | "Orbit AI is not set up on this server yet…" with no retry. |
| 15.6 | Exhaust the daily cap (staging: lower it). | A clear "used all of today's AI requests" message. Nothing else breaks. |

## J16 · Templates

| # | Step | Expected result |
|---|---|---|
| 16.1 | List menu › Save as template (Keep assignees off). | Saved. Listed in Settings › Templates. |
| 16.2 | New list › Use a template › pick it. | Statuses, groups, fields, shared views and tasks are copied. Assignees are empty. |
| 16.3 | Built-in gallery: create a space from "Software development". | The space has the expected lists and fields. |
| 16.4 | Settings › Templates: rename, delete (author or admin only). | A member can't delete someone else's template. |
| 16.5 | Guest: list menu. | No "Save as template". |

## J17 · Automations

| # | Step | Expected result |
|---|---|---|
| 17.1 | Olivia: list menu › Automations… › template "assign new tasks to me". | The sentence preview reads correctly. Saved and on. |
| 17.2 | Mo creates a task in the list. | It is assigned to Olivia within a second. Run history shows it. |
| 17.3 | Build: When status changes to Done → add comment "Thanks!" + set priority Low. | Marking a task done posts a comment signed "Orbit automation" (not "Deleted user") and sets the priority. |
| 17.4 | Make an action fail (move to a list that was deleted). | The person's change still succeeds. The run history shows the error. |
| 17.5 | Mo (edit access, not full): open Automations. | Can see the list and history. Can't create/edit/toggle. |
| 17.6 | Automation on a space, task in a nested list. | It fires. The list shows "Set on “Space”". |

## J18 · Overview dashboard

| # | Step | Expected result |
|---|---|---|
| 18.1 | Open a list/space Overview. | Progress, Project health, Due dates, Tasks per person, Completed per week, Time tracked, Open by priority. |
| 18.2 | Make 3 of 10 open tasks overdue. | Health reads "Off track" with the reason in a plain sentence. |
| 18.3 | Click "Overdue". | Opens the List view filtered to the same tasks as the count (unsaved filter). |
| 18.4 | Complete a task. | Progress and Completed per week update. |

## J19 · Intake forms

| # | Step | Expected result |
|---|---|---|
| 19.1 | Mo: list menu › Forms… › New. Add Description, Due date, Priority, one custom field. Turn it on and copy the link. | The builder preview matches. |
| 19.2 | Cleo opens `/f/<token>` signed out and submits with a required field empty. | Inline error, focus moves to the first problem, and the error clears as she types. |
| 19.3 | Cleo submits a valid response. | Thank-you page. A task appears at the bottom of the list with all values. Activity reads "recorded a response to the form …". Mo is notified. |
| 19.4 | Turn the form off, and reload Cleo's page. | "This form isn't accepting responses". |
| 19.5 | Owner deletes the workspace. Cleo submits again. | Refused (the form is gone). |

## J20 · Docs / wiki

| # | Step | Expected result |
|---|---|---|
| 20.1 | Space menu › New doc. | Opens on a blank first page. The doc appears in the sidebar. |
| 20.2 | Add pages and subpages. Rename, move up/down, nest and un-nest. Delete a parent, then Undo. | The tree updates. Undo restores subpages too. |
| 20.3 | Type with headings, code, quote, link, @mention. | "Saving… / Saved". Reload keeps everything. The mention notifies. |
| 20.4 | Olivia edits the same page in another window. | Mo sees "Updated by Olivia" with Reload. Mo's text is not replaced under the cursor. |
| 20.5 | Both edit and save at once. | The second saver sees "Someone else changed this page…" and gets the other version. |
| 20.6 | Select text › Convert to task › pick list. | The task is created. The text becomes a chip that opens it. |
| 20.7 | Close the tab with unsaved typing. | The browser asks to confirm. |

## J21 · Account and billing

| # | Step | Expected result |
|---|---|---|
| 21.1 | Signed out: "Forgot password?" › email › link. | `/reset-password` lets you set a new password. The old one stops working. |
| 21.2 | My profile › Password: set one (magic-link user), then change it. | Both work. |
| 21.3 | Settings › Billing (owner). | Current plan, seats used with bar, guests free, Free/Pro/Business cards. |
| 21.4 | Upgrade on staging with the Polar sandbox. | Returns to Billing with the new plan after the webhook. Seat limit lifted. **Never on production.** |
| 21.5 | Settings › General › Danger zone › Transfer ownership to Mo. | Mo is owner. Olivia becomes admin. |
| 21.6 | Delete workspace (type its name). | Members lose it. Public forms/links stop working. Recoverable by support for 30 days. |
| 21.7 | Mo: My profile › Delete my account while sole owner of a shared workspace. | Blocked, with a link to transfer or delete. After transferring, deletion succeeds and Mo can't sign in. |

## J22 · Marketing pages

| # | Step | Expected result |
|---|---|---|
| 22.1 | Signed out: `/`, `/pricing`, `/security`, `/terms`, `/privacy`, `/changelog`. | All load fast, with no console errors. Links between them work. |
| 22.2 | Pricing seat calculator: 3, 12, 40 seats on Pro and Business. | The totals equal seats × price. No hidden minimums. |
| 22.3 | Light and dark, 375px and 1440px. | Readable, nothing overflows, and screenshots match the theme. |
| 22.4 | Terms/Privacy. | The "Template pending legal review" banner shows until legal signs off. |
| 22.5 | Signed in, open `/`. | Goes to the workspace, not the landing page. |
| 22.6 | View source / Lighthouse SEO. | Title, description, Open Graph tags. `robots.txt` and `sitemap.xml` are served. |

---

## Sign-off

| Journey | Tester | Date | Environment / build | Result | Bugs |
|---|---|---|---|---|---|
| J1 | | | | | |
| … | | | | | |
