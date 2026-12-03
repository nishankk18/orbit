# Orbit feature map

✅ built in Phase 1 · 🔜 planned (see `ROADMAP.md`). "ClickUp" / "Monday" note where a feature matches or goes beyond them.

## Workspaces, people and permissions

- ✅ Sign in with a magic link, a password, or Google (enable the provider in Supabase).
- ✅ Multiple workspaces per person; workspace switcher; task IDs with a per-workspace prefix (`ORB-123`).
- ✅ Onboarding with starter templates: Project management, Software development, Marketing, Sales CRM, blank.
- ✅ Roles: owner, admin, member, guest. Guests only see what is shared with them (view / comment / edit / full).
- ✅ Invite by link and email; pending invites with revoke; invite a guest straight from a list's Share dialog.
- ✅ Private spaces, folders and lists, shared with specific people.
- ✅ Every permission enforced in Postgres (row-level security), tested per role.
- 🔜 SSO / SCIM, audit log screen (events are already recorded), per-seat billing.

## Structure

- ✅ Workspace › Space › Folder (nestable) › List, with colours and icons.
- ✅ Drag to reorder and move in the sidebar; drop tasks on a list in the sidebar to move them.
- ✅ Favourites, rename in place, share, delete to Trash with Undo, restore from Trash for 30 days.
- ✅ Statuses per space, overridable per folder or list, each in a category (not started / active / done / closed).
- ✅ Monday-style groups inside a list.
- 🔜 Docs, dashboards, forms and whiteboards as new kinds of items in the same tree.

## Tasks

- ✅ Title, rich description (headings, lists, checklists, code, links, @mentions), status, priority, multiple assignees, watchers.
- ✅ Start and due dates, all-day or timed, in each person's own time zone.
- ✅ Time estimates, sprint points, tags (per space).
- ✅ Subtasks (nested), checklists with assignees, dependencies (waiting on / blocking) and links, attachments (drag, drop and paste).
- ✅ Recurring tasks: daily, weekdays, weekly on chosen days, monthly by date / last day / nth weekday, yearly; on completion or on schedule; end on a date or after N times.
- ✅ Archive, duplicate, move, make a subtask, delete with Undo.
- ✅ Activity history and threaded comments with reactions, @mentions, assigned comments and resolve.

## Custom fields (20 types)

✅ Text, long text, number, money, percent, dropdown, labels, date, people, checkbox, rating, progress, website, email, phone, location, **formula** (40 functions, field references, date maths), **relationship** (link tasks across lists, like Monday's connect boards), **rollup** (sum / average / min / max / count / percent done / list over linked tasks), files. Scoped to a list, folder, space or the whole workspace. Values validated by type in the database.

## Views

Every view shares one engine, so filters, sorts and grouping mean the same thing everywhere. Views can be saved and shared, or kept private; unsaved changes stay yours until you save.

- ✅ **List**: sections per group, columns, nested subtasks, inline add that understands dates and @people, drag to reorder or regroup, keyboard navigation, 10k-row virtualisation.
- ✅ **Board**: Kanban by status or any field, drag between columns, collapsible columns, inline add.
- ✅ **Table**: spreadsheet editing of every field, resizable and reorderable columns, totals, add a field from the header.
- ✅ **Calendar**: month and week, multi-day bars, time grid, drag to reschedule, unscheduled panel.
- ✅ **Gantt**: zoom from days to quarters, drag and resize bars, milestones, dependency arrows you draw by dragging, today line.
- ✅ **Workload**: hours, points or task count per person per day against each person's capacity.
- ✅ Filters with AND/OR groups and per-field operators (relative dates like "overdue", "this week", "next 7 days"), multi-level sort, group by any field (multi-value fields put a task in each group), "Me" mode, show/hide closed and subtasks, search.
- ✅ **Everything**: every task in the workspace.

## Staying on top of work

- ✅ Home / My Work: overdue, today, next 7 days, later, no date; assigned comments.
- ✅ Inbox: mentions, assignments, comments and changes on tasks you watch; read / unread, clear, snooze.
- ✅ Live updates for everyone (no refresh), and avatars showing who else is looking at a list or task.

## Speed

- ✅ Cmd+K palette for tasks, places and actions; keyboard shortcuts (`c` quick add, `g h` home, `?` help).
- ✅ Quick add in plain English: "Send invoice to Northwind tomorrow 3pm !high @sam #billing ~30m every month".
- ✅ Bulk edit (status, assignees, dates, priority, tags, move, archive, delete) as one batch, with Undo.
- ✅ Optimistic everything: changes appear instantly and reconcile with the server and other people's edits.

## Data in and out

- ✅ CSV import with column mapping to built-in and custom fields; CSV export.
- 🔜 One-click importers from ClickUp, Monday, Trello and Asana; public API and webhooks.

## Everywhere

- ✅ Light and dark themes, phone layout, installable app (PWA).
- 🔜 Desktop app, mobile push notifications, Slack / Gmail / GitHub / Google Calendar integrations, Orbit AI.
