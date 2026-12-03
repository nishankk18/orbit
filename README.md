<div align="center">

<img src="docs/images/logo.svg" alt="Orbit logo" width="88" height="88">

# Orbit

### Work management that's fast, simple and fair.

**The open-source alternative to ClickUp and Monday.com.** Lists, boards, tables, calendars, Gantt and workload in one realtime workspace, with AI, automations and free guests in every plan.

<p>
  <a href="https://github.com/nishankk18/orbit/stargazers"><img src="https://img.shields.io/github/stars/nishankk18/orbit?style=flat-square&color=6E6BFF&logo=github&logoColor=white&label=Stars" alt="GitHub stars" height="20"></a>&nbsp;
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-4338CA?style=flat-square" alt="License: AGPL-3.0" height="20"></a>&nbsp;
  <a href="https://github.com/nishankk18/orbit/commits/main"><img src="https://img.shields.io/github/last-commit/nishankk18/orbit?style=flat-square&color=22D3EE" alt="Last commit" height="20"></a>&nbsp;
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" height="20">&nbsp;
  <img src="https://img.shields.io/badge/TypeScript-6-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" height="20">&nbsp;
  <img src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20RLS-3ECF8E?style=flat-square&logo=supabase&logoColor=white" alt="Supabase" height="20">&nbsp;
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat-square" alt="PRs welcome" height="20"></a>
</p>

<p>
  <a href="#-quick-start"><strong>Quick start</strong></a> &nbsp;&middot;&nbsp;
  <a href="#-features"><strong>Features</strong></a> &nbsp;&middot;&nbsp;
  <a href="#-screenshots"><strong>Screenshots</strong></a> &nbsp;&middot;&nbsp;
  <a href="#-how-orbit-compares"><strong>Compare</strong></a> &nbsp;&middot;&nbsp;
  <a href="docs/ROADMAP.md"><strong>Roadmap</strong></a> &nbsp;&middot;&nbsp;
  <a href="https://github.com/nishankk18/orbit/issues/new/choose"><strong>Report a bug</strong></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.png">
  <img src="docs/images/banner-light.png" alt="Orbit: lists, boards, tables, calendars, Gantt and workload in one realtime workspace" width="100%">
</picture>

</div>

---

<p align="center">
  <img src="docs/images/demo.gif" alt="Orbit demo: switching views, dragging a card, Cmd+K search and opening a task" width="100%">
  <br><em>List → Board → drag a card → Cmd+K → open a task. Everything updates instantly.</em>
</p>

## ✦ Why Orbit

We read thousands of reviews of ClickUp, Monday.com, Asana and friends ([our research](docs/RESEARCH.md)). The same complaints came up again and again: **it's slow**, **it's complicated**, **notifications are noise**, **guests cost a seat**, and **AI is a paid add-on**. Orbit is built to fix exactly those.

| You told us | What Orbit does |
| :--- | :--- |
| "ClickUp is so slow to load between tasks" | Every change is optimistic and shows instantly. Lists of **10,000 tasks** render their first rows in about **0.5 s** and scroll at 60 fps. |
| "Too many options, steep learning curve" | One engine behind six views, sensible defaults, onboarding templates and a sample project. Type tasks in plain English. |
| "I miss @mentions in the flood of notifications" | An **Important** inbox tab (mentions, assignments, replies), mute any task or list, and a once-a-day email digest. |
| "Clients and guests need paid seats" | **Guests are always free**, on every plan. Share a read-only client portal with a link. |
| "AI costs extra per seat" | Summaries, status reports and "break into subtasks" are **included in every plan**. |
| "Automations have monthly run caps" | Automations run inside Postgres with **no run limits**. |
| "Switching tools loses my data" | CSV import with field mapping, full workspace export to JSON, and you can self-host the whole thing. |

## ✦ Features

<table>
<tr>
<td width="50%" valign="top">

### 🗂️ Organise everything
- **Workspace › Space › Folder › List** hierarchy, private spaces, favourites
- Tasks with **subtasks, checklists, dependencies**, attachments, watchers
- **Recurring tasks**: weekdays, nth weekday, last day of month, "every other Friday"
- **20 custom field types**, including **formulas** (40 functions), **relationships** and **rollups**
- Monday-style **groups** inside a list
- **Templates** for lists, folders and spaces, plus a built-in gallery

</td>
<td width="50%" valign="top">

### 👀 Six views, one engine
- **List**, **Board**, **Table**, **Calendar**, **Gantt** and **Workload**
- Filters with AND/OR groups and relative dates ("overdue", "next 7 days")
- Multi-level sort, group by any field, saved and shared views
- Drag to reorder, regroup, reschedule and draw dependencies
- **Overview dashboard** on every space, folder and list with zero setup, plus a project health score

</td>
</tr>
<tr>
<td width="50%" valign="top">

### ⚡ Built for speed
- Optimistic writes with version-based reconcile and **Undo everywhere**
- **Cmd+K** palette that searches tasks, comments, checklists and places
- **Quick add in plain English**: `Send invoice tomorrow 3pm !high @sam every month`
- Keyboard shortcuts, bulk edit, restorable Trash
- **Realtime** updates and live presence avatars

</td>
<td width="50%" valign="top">

### 🤝 Work with your team and clients
- Roles (owner, admin, member, guest) enforced by **Postgres row-level security**
- **Client portal**: share a read-only list or board by link
- **Approvals** that guests can give
- **Intake forms**: public forms that create tasks
- **Docs and wiki** pages next to your tasks
- Threaded comments, reactions, @mentions, assigned comments

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🤖 Orbit AI (included)
- **Summarize** a task and its whole discussion
- **Status report** for a list, folder or space covering the last 7 days
- **Break into subtasks** and **Plan with AI** on an empty list
- Every suggestion is previewed first and undoable

</td>
<td width="50%" valign="top">

### ⚙️ Automate and track
- **Automations**: "When status changes to Done, then…" with presets and run history
- **Time tracking**: one-click timers, manual entries, billable flag, timesheets, CSV export
- **Notifications** you control: mute, per-type toggles, daily digest, due-soon reminders
- Light and dark themes, phone layout, installable **PWA**

</td>
</tr>
</table>

> See the complete list in [**docs/FEATURES.md**](docs/FEATURES.md).

## ✦ Screenshots

<p align="center">
  <img src="docs/images/board.png" alt="Board view" width="100%">
  <br><em>Board: drag cards between statuses, or group the columns by any field</em>
</p>

<table>
<tr>
<td width="50%"><img src="docs/images/list.png" alt="List view"><p align="center"><em>List with groups, subtasks and inline editing</em></p></td>
<td width="50%"><img src="docs/images/gantt.png" alt="Gantt view"><p align="center"><em>Gantt with dependencies and milestones</em></p></td>
</tr>
<tr>
<td width="50%"><img src="docs/images/table.png" alt="Table view"><p align="center"><em>Monday-style table with group totals</em></p></td>
<td width="50%"><img src="docs/images/overview.png" alt="Overview dashboard"><p align="center"><em>Overview dashboard with zero setup</em></p></td>
</tr>
</table>

<details>
<summary><strong>📸 More screenshots (calendar, workload, task panel, Cmd+K, automations, docs, forms, dark mode, mobile)</strong></summary>
<br>

| | |
| :---: | :---: |
| <img src="docs/images/calendar.png" alt="Calendar view"><br><em>Calendar</em> | <img src="docs/images/workload.png" alt="Workload view"><br><em>Workload against capacity</em> |
| <img src="docs/images/task.png" alt="Task panel"><br><em>Task panel with time tracking</em> | <img src="docs/images/command.png" alt="Cmd+K"><br><em>Cmd+K search</em> |
| <img src="docs/images/automations.png" alt="Automations"><br><em>Automations builder</em> | <img src="docs/images/docs.png" alt="Docs"><br><em>Docs and wiki</em> |
| <img src="docs/images/forms.png" alt="Intake form"><br><em>Public intake form</em> | <img src="docs/images/home.png" alt="Home"><br><em>Home: your work, by due date</em> |
| <img src="docs/images/task-activity.png" alt="Task page"><br><em>Time tracking and comments</em> | <img src="docs/images/dark-list.png" alt="Dark list"><br><em>Dark mode list</em> |
| <img src="docs/images/board-dark.png" alt="Dark mode"><br><em>Dark mode board</em> | <img src="docs/images/mobile.png" alt="Mobile" width="260">&nbsp;<img src="docs/images/mobile-board.png" alt="Mobile board" width="260"><br><em>Phone layout</em> |

</details>

## ✦ How Orbit compares

| | **Orbit** | ClickUp | Monday.com | Asana |
| :--- | :---: | :---: | :---: | :---: |
| Open source and self-hostable | ✅ | ❌ | ❌ | ❌ |
| List, Board, Table, Calendar, Gantt, Workload | ✅ | ✅ | ✅ | ✅ |
| Free guests on every plan | ✅ | Limited | Limited | Limited |
| AI included without a per-seat add-on | ✅ | Paid add-on | Paid add-on | Paid tiers |
| Automations without monthly run caps | ✅ | Capped by plan | Capped by plan | Capped by plan |
| Formulas, relationships and rollups | ✅ | ✅ | ✅ | Partial |
| Plain-English quick add | ✅ | Partial | ❌ | ❌ |
| Undo for bulk edits and deletes | ✅ | Partial | Partial | Partial |
| Permissions enforced in the database (RLS) | ✅ | n/a | n/a | n/a |

<sub>Competitor plans change often; this table reflects their public plan pages and reviews at the time of writing. Corrections welcome.</sub>

## ✦ Quick start

**You need:** Node 22+ and Docker (Docker Desktop or [Colima](https://github.com/abiosoft/colima)).

```bash
git clone https://github.com/nishankk18/orbit.git
cd orbit
npm install
cp .env.example .env.local
npm run db:start      # local Supabase in Docker (the first run downloads images)
npm run db:reset      # schema + demo data
npm run dev           # http://127.0.0.1:5173
```

Sign in with a demo account. The password is `orbit-demo-pass`, and these accounts only exist on your machine:

| Email | Role |
| :--- | :--- |
| `alex@orbit.test` | Owner of the "Acme Inc" workspace |
| `sam@orbit.test` | Member who can see the private Leadership space |
| `jordan@orbit.test` | Member |
| `casey@orbit.test` | Guest with comment access to Marketing |

<details>
<summary><strong>Optional: AI, email, billing and the API worker</strong></summary>
<br>

The `/api` Cloudflare Worker handles invite emails, Orbit AI, the daily digest, billing and error reports. Run it next to the app:

```bash
cp .dev.vars.example .dev.vars   # add your own keys here; this file is git-ignored
npm run dev:worker               # http://127.0.0.1:8787, proxied by Vite at /api
```

| Variable | What it turns on |
| :--- | :--- |
| `ANTHROPIC_API_KEY` | Orbit AI (summaries, status reports, breakdowns) |
| `EMAIL_FROM` | Invite and digest emails (Cloudflare Email Sending) |
| `POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET` | Paid plans through Polar |
| `SUPABASE_SERVICE_ROLE_KEY` | Account deletion and scheduled jobs |

Everything works without them; the related buttons explain that the feature isn't set up yet.

Magic-link emails land in the local inbox at http://127.0.0.1:54324. To try Orbit with 10,000 tasks, run `select private.seed_perf_tasks('<list id>', 10000);` in Supabase Studio (http://127.0.0.1:54323).

</details>

## ✦ Architecture

```mermaid
flowchart LR
  subgraph Browser
    A["React 19 SPA<br/>TanStack Query + Zustand"] --> E["View engine<br/>filters, sorts, groups, formulas"]
  end
  A -- "RPC + REST (JWT)" --> P[("Postgres<br/>row-level security")]
  A <-- "Realtime broadcast" --> R["Supabase Realtime"]
  A -- "/api/*" --> W["Cloudflare Worker<br/>AI · email · billing · digest"]
  W -- "user JWT / service role" --> P
  P -- "triggers write events" --> N["Notifications · automations · activity"]
  W --> X["Anthropic · Polar · Email"]
```

- **Postgres is the source of truth for permissions.** Every table has row-level security, checked by security-definer helpers and covered by a per-role pgTAP test matrix.
- **One write path for tasks.** All task edits go through the `update_tasks` RPC, which validates custom fields and bumps a version. The client applies changes optimistically and reconciles by version.
- **One view engine.** List, Board, Table, Calendar, Gantt and Workload all use the same `buildRowModel`, so a filter means the same thing everywhere.

More in [**docs/ARCHITECTURE.md**](docs/ARCHITECTURE.md).

<details>
<summary><strong>Tech stack</strong></summary>
<br>

| Layer | Tools |
| :--- | :--- |
| App | React 19, TypeScript, Vite 8, Tailwind CSS v4, React Router 7 |
| Data | TanStack Query and Virtual, Zustand, fractional indexing |
| Editing | Tiptap v3, pragmatic-drag-and-drop, cmdk, chrono-node |
| Backend | Supabase (Postgres, Auth, Storage, Realtime), pg_cron |
| Edge | Cloudflare Workers (`/api`), Cloudflare Email |
| Testing | Vitest, pgTAP, Playwright (desktop and mobile), axe-core |

</details>

## ✦ Project layout

```
supabase/migrations   schema, row-level security, triggers, RPCs
supabase/tests        pgTAP: the permission matrix, recurrence, every feature's security rules
src/lib               dates, ordering, quick-add parser, recurrence, types
src/engine            the view engine: fields, filters, formulas, grouping
src/data              queries, optimistic mutations, live updates
src/features          screens: views, task panel, home, inbox, docs, forms, automations, settings, …
worker/               Cloudflare Worker for /api
e2e/                  Playwright tests
docs/                 features, roadmap, architecture, operations, research
```

## ✦ Testing

```bash
npm run typecheck   # app, Worker and e2e
npm run lint        # oxlint
npm test            # unit tests: view engine, dates, recurrence, quick add, reconcile, views…
npm run test:db     # pgTAP: the permission matrix and every feature's security rules
npm run test:e2e    # Playwright against the local stack
```

The full strategy (every test type, what is automated or manual, and the release checklist) is in
[**docs/TESTING.md**](docs/TESTING.md). Acceptance scripts are in [docs/UAT.md](docs/UAT.md), and
exploratory charters and a usability test script are in [docs/EXPLORATORY.md](docs/EXPLORATORY.md).

## ✦ Deploy

Orbit runs on **Supabase** (database, auth, storage, realtime) and **Cloudflare Workers** (the app and `/api`). The step-by-step guide, including the production auth settings you must turn on, is in [**docs/OPERATIONS.md**](docs/OPERATIONS.md).

## ✦ Roadmap

- [x] The core: hierarchy, tasks, 20 field types, six views, realtime, Cmd+K, quick add, bulk edit with Undo
- [x] Time tracking, automations, forms, docs, dashboards, templates, client portal, approvals, Orbit AI
- [x] Notification controls, email digest, search across comments and checklists
- [ ] One-click importers from ClickUp, Monday, Trello and Asana
- [ ] Public REST API and outgoing webhooks
- [ ] Goals and sprints, Slack / GitHub / Google Calendar integrations
- [ ] Real-time co-editing for docs

Orbit is **pre-1.0**: it works end to end, but expect rough edges. The full plan is in [**docs/ROADMAP.md**](docs/ROADMAP.md).

## ✦ Contributing

Contributions are welcome, from typo fixes to whole features.

| | |
| :--- | :--- |
| 🐛 **Found a bug?** | [Open an issue](https://github.com/nishankk18/orbit/issues/new?template=bug_report.md) with steps to reproduce |
| 💡 **Have an idea?** | [Suggest a feature](https://github.com/nishankk18/orbit/issues/new?template=feature_request.md) |
| 🛠️ **Want to code?** | Read [CONTRIBUTING.md](CONTRIBUTING.md), then pick an issue |
| 🔒 **Security issue?** | Please report it privately, as described in [SECURITY.md](SECURITY.md) |

If Orbit is useful to you, **a ⭐ helps a lot**: it's how other people find the project.

## ✦ Star history

<a href="https://star-history.com/#nishankk18/orbit&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=nishankk18/orbit&type=Date&theme=dark">
    <img alt="Star history chart" src="https://api.star-history.com/svg?repos=nishankk18/orbit&type=Date" width="600">
  </picture>
</a>

## ✦ License

Orbit is licensed under the [**GNU Affero General Public License v3.0**](LICENSE). You can use, change and self-host it freely. If you run a modified version as a service for others, you must share your changes under the same license.

<div align="center">
<br>
<img src="docs/images/logo.svg" alt="" width="32" height="32">
<br>
<sub>Built with React, Supabase and Cloudflare.</sub>
</div>
