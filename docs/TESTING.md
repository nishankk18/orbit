# Testing Orbit

How Orbit is tested, what is automated today, what is still done by hand, and what is not covered
yet. If a row says **not yet**, nothing in the repo does it. Don't assume a gap is covered just
because a tool for it is listed.

Status key: **Automated (CI)** runs on every push and pull request · **Automated (local)** is
scripted but not in CI · **Manual** has a written procedure that a person follows · **Not yet** has
no tooling or procedure.

Companion documents: [UAT.md](UAT.md) (acceptance scripts per persona and feature),
[EXPLORATORY.md](EXPLORATORY.md) (exploratory charters and a usability test script),
[OPERATIONS.md](OPERATIONS.md) (deploy, release smoke test, monitoring, restore drill).

## 1. Quick reference

```bash
npm run typecheck   # app, Worker and e2e TypeScript projects
npm run lint        # oxlint
npm test            # Vitest: unit, component and Worker tests (no network, no database)
npm run test:db     # pgTAP against the local Supabase (needs `npm run db:start`)
npm run test:e2e    # Playwright: desktop, mobile, then perf (needs the local stack + seed)
npm run smoke -- <url>   # post-deploy checks against a running deployment
```

Before running e2e or pgTAP locally: `colima start` (if Docker is down), `npm run db:start`,
`npm run db:reset` (applies every migration in order, then `supabase/seed.sql`). Demo logins and
the password are in `docs/DEVELOPMENT.md`. To run Playwright against a dev server you already started, set
`PW_NO_WEBSERVER=1` so the run doesn't stop that server when it finishes.

## 2. The test pyramid at a glance

| Layer | Tool | Where | Size today | Status |
|---|---|---|---|---|
| Static checks | `tsc`, oxlint | `tsconfig*.json`, `.oxlintrc*` | 3 TS projects | Automated (CI) |
| Unit (pure logic) | Vitest (node env) | `src/**/*.test.ts`, `src/lib`, `src/engine`, `src/data` | ~78 test files with the rows below | Automated (CI) |
| Component | Vitest + Testing Library (jsdom per file) | `src/**/*.test.tsx` | part of the 78 | Automated (CI) |
| Worker / API | Vitest + `worker/testing/harness.ts` | `worker/*.test.ts` | 7 files | Automated (CI) |
| Build output / headers | Vitest | `scripts/headers.test.ts` | 1 file | Automated (CI) |
| Database (RLS, RPCs, triggers) | pgTAP | `supabase/tests/database/*.test.sql` | 15 files | Automated (CI) |
| End-to-end | Playwright (Chromium) | `e2e/*.spec.ts` | 36 specs | Desktop: Automated (CI). Mobile, perf: Automated (local) |
| Accessibility | axe-core via `@axe-core/playwright` | `e2e/a11y.spec.ts` | 6 tests | Automated (CI); manual passes in UAT |
| Post-deploy smoke | Node script | `scripts/smoke.mjs` | 1 script | Automated (local, run by hand after deploys) |
| Acceptance | Written scripts | `docs/UAT.md` | every persona and feature | Manual |
| Exploratory / usability | Charters, session script | `docs/EXPLORATORY.md` | 15 charters, 5-user script | Manual |

## 3. Every test type

### 3.1 Static analysis: types and lint
- **Tool:** TypeScript (`tsc -b`, plus `worker/tsconfig.json` and `e2e/tsconfig.json`), oxlint.
- **Run:** `npm run typecheck`, `npm run lint`.
- **Covers:** type drift between `src/lib/database.types.ts` and the code (run `npm run db:types`
  after every migration), unused code, React hook rules.
- **Status:** Automated (CI, job `checks`). Both must have zero errors to merge.

### 3.2 Unit tests
- **Tool:** Vitest, `environment: 'node'` by default (`vitest.config.ts`).
- **Where:** next to the code as `*.test.ts`. The densest coverage is in `src/lib` (dates, rank,
  NLP quick add, recurrence including DST), `src/engine` (fields, filters, formulas, pipeline),
  `src/data` (optimistic reconcile, undo), view models (`src/features/views/**`), the inbox and
  home models, and feature helpers (time, portal, forms, templates, automations, docs).
- **Run:** `npm test`, or `npx vitest run <paths>`; `npm run test:watch` while working.
- **Rule:** a new pure module ships with a test. Fix a bug in pure code by writing a failing test first.
- **Status:** Automated (CI).

### 3.3 Component tests
- **Tool:** Vitest + `@testing-library/react`. A file opts in to a DOM with
  `// @vitest-environment jsdom` on its first line.
- **Where:** `src/**/*.test.tsx` (command palette, quick add, shortcuts dialog, task panel parts,
  editor, settings, marketing pages…).
- **Use for:** behaviour of one component that needs no database: keyboard handling, parsing chips,
  empty and error states. Anything that needs RLS or Realtime goes to e2e.
- **Status:** Automated (CI).

### 3.4 Database tests: the pgTAP RLS matrix
- **Tool:** pgTAP through `supabase test db`.
- **Where:** `supabase/tests/database/`.
  - `permissions.test.sql`: the role × action matrix (owner, admin, member, guest, non-member, anon)
    for nodes, tasks, comments, attachments, views, members, invites.
  - `security.test.sql`, `hardening.test.sql`: column grants, `security definer` functions, storage
    policies, things a client must never be able to write.
  - One file per feature: `time_tracking`, `notifications`, `search`, `client_portal`, `ai`,
    `templates`, `automations`, `dashboards`, `forms`, `docs`, `account_billing`, plus `recurrence`
    (SQL recurrence matches `src/lib/recurrence.ts`).
- **Run:** `npm run test:db` (all files). Every file runs in a transaction and rolls back, but it
  shares the database with your local leftovers, so tests must create their own users and
  workspaces and never depend on seed or demo rows.
- **Rule:** every new table, policy or RPC gets rows in its feature file for *each* role, including
  the "must fail" cases (`throws_ok`, zero rows visible).
- **Status:** Automated (CI, job `e2e`, on a fresh `supabase db reset`).

### 3.5 Worker / API tests
- **Tool:** Vitest with `worker/testing/harness.ts`: an `Env` with fake bindings and a `fetch` stub
  that records every outgoing call (Supabase Auth, PostgREST, Polar, Anthropic, email) and answers
  from a route table. No test touches the network.
- **Where:** `worker/*.test.ts`: routing and auth (`index`), invites email (`inviteEmail`),
  AI (`ai`: quota, prompt shape, errors), billing webhooks with signature checks (`billing`),
  daily digest (`digest`), account deletion (`account`), client error intake (`errors`).
- **Gaps:** the Worker never runs against the real database in CI. `e2e/security.spec.ts` covers
  part of that locally when `npm run dev:worker` is running. **Not yet:** contract tests between
  the Worker's PostgREST calls and the real schema.
- **Status:** Automated (CI) for the unit level.

### 3.6 Integration tests
- **What:** the SPA + Supabase (Postgres, RLS, Auth, Storage, Realtime) working together.
- **How:** the Playwright suite *is* the integration layer: it runs the real SPA against the real
  local Supabase, seeding through `e2e/support/db.ts` (service-role helpers that create a scratch
  workspace/list per test). The `/api` Worker is mocked with `page.route` in CI.
- **Status:** Automated (CI) for SPA ↔ Supabase. **Not yet:** SPA ↔ Worker ↔ Supabase in CI (the
  Worker is not started there).

### 3.7 End-to-end (E2E)
- **Tool:** Playwright, Chromium only. Config: `playwright.config.ts`. Projects: `desktop`
  (1360×860), `mobile` (Pixel 7, `*mobile.spec.ts`), `perf` (`perf.spec.ts`, runs last).
- **Where:** `e2e/`, one spec per area (auth, shell, list, board, table, calendar, gantt, workload,
  task, command, home-inbox, settings, realtime, security, every second-wave feature…).
- **Run:** `npm run test:e2e` (all projects), or
  `npx playwright test e2e/<file>.spec.ts --project=desktop`.
  Failures keep a trace: `npx playwright show-trace test-results/<test>/trace.zip`.
- **Rules:** use roles and accessible names, not CSS selectors. Make each test create its own data
  with the `scratch` fixture. Mock `/api/*` with `page.route`. Don't use fixed sleeps except to let
  animations settle.
- **Status:** `desktop`: Automated (CI). `mobile` and `perf`: Automated (local) only; run them
  before a release (see §5).

### 3.8 Realtime and multi-user
- **Tool:** Playwright with two browser contexts signed in as different people.
- **Where:** `e2e/realtime.spec.ts` (live list changes, presence "Also viewing", offline then
  reconnect, someone who can't see a list never receives it), plus live parts of
  `notifications`, `time-tracking`, `docs` (the "Updated by X" bar) and `client-portal` specs.
- **Status:** Automated (CI). **Not yet:** more than two people at once, or Realtime under load
  (the local server throttles broadcasts after floods; see the perf project's ordering note).

### 3.9 Accessibility
- **Automated:** `e2e/a11y.spec.ts` scans sign-in, Home, Inbox, Settings, all six views and the
  task panel, in light and dark mode, with axe-core (WCAG 2.0/2.1 A and AA tags). Serious and
  critical violations fail the test. Minor and moderate ones are printed for a person to judge.
  Status: Automated (CI).
- **Rules the scan enforces that are easy to break:**
  - Colour tokens: `--ink-3`, `--ink-4`, `--warn`, `--ok`, `--danger` and `--accent-ink` are text
    colours and must keep 4.5:1 on `canvas`, `panel`, `muted` and their `-soft` backgrounds in
    both themes (`src/index.css`). Status and tag chips use `color-mix(… 45%, var(--ink))` for
    their text for the same reason.
  - Label in name (WCAG 2.5.3): if a control has an `aria-label`, it must contain the visible text
    ("Doesn’t repeat. Set up repeat", "Due date: Tomorrow"). Avatars are `role="img"` named by
    the person, with initials drawn as CSS content.
- **Manual:** keyboard-only pass and screen-reader pass (VoiceOver + Safari, NVDA + Firefox) on
  the journeys in [UAT.md §J14](UAT.md); 200% zoom and 375px reflow; reduced-motion. Status: Manual.
- **Not yet:** axe scans of the second-wave screens (timesheet, docs, forms builder and public
  form, share page, automations, billing, marketing pages), and of the mobile layout.

### 3.10 Visual regression
- **Status: Not yet.** No `toHaveScreenshot` baselines exist. Light/dark and 375px layouts are
  checked by eye in UAT. When added: Playwright `toHaveScreenshot` on a fixed seed with a frozen
  clock (`page.clock`), Linux-only baselines generated in CI, for the six views, the task panel,
  Home and the marketing landing page.

### 3.11 Cross-browser and device
- **Automated:** Chromium desktop (CI) and Chromium emulating a Pixel 7 (local, `mobile` project).
- **Manual:** Safari macOS, Safari iOS (real iPhone), Firefox, Chrome Android, run from
  [UAT.md](UAT.md) J1, J3 and J13 before a release.
- **Not yet:** Playwright `firefox` and `webkit` projects; a device cloud.

### 3.12 Performance and load
- **Client performance:** `e2e/perf.spec.ts` seeds 10,000 tasks and measures time to first rows
  in each view, scroll frame times (p95) and status-change latency; results print as `[perf]`
  lines. Frame budgets are enforced only against a production build (`PERF_BASE`, see the spec
  header). Status: Automated (local).
- **Bundle size:** the marketing note records the landing bundle; no budget gate. Status: Manual.
- **Load (server):** **Not yet.** No k6/Artillery scripts. Before a public launch: concurrent users
  editing one list (Realtime fan-out), the `update_tasks` RPC under contention, digest cron for
  many workspaces, the public form endpoint under a burst.

### 3.13 Security
| Kind | Tool / where | Status |
|---|---|---|
| SAST | GitHub CodeQL, `security-extended` queries (`.github/workflows/codeql.yml`), on push, PR and weekly | Automated (CI) |
| Dependency audit | `npm audit --omit=dev --audit-level=high` (CI job `audit`); Dependabot for dev tooling | Automated (CI) |
| Secrets | `.dev.vars`, `wrangler secret put`; nothing secret in the repo (public repo). GitHub secret scanning | Manual review + GitHub default |
| Authorization (data) | pgTAP role matrix and per-feature tests (§3.4) | Automated (CI) |
| Authorization (app/API) | `e2e/security.spec.ts`: what each role reaches via UI, PostgREST, search, Realtime and Storage; stored links never run script; invite links bound to their recipient | Automated (CI; the Worker part runs only when the Worker is up) |
| Rate limits | Worker unit tests (`errors`, `ai` daily cap, `index`); `forms` pgTAP for public submission throttling | Automated (CI) at unit level. **Not yet:** a live burst test against the deployed limiter |
| CSP and headers | `scripts/headers.test.ts` (generated `_headers`, no source map links); `scripts/smoke.mjs` checks the live headers; CSP violation reports land in logs (OPERATIONS.md) | Automated (CI) + post-deploy |
| DAST | OWASP ZAP baseline against staging | **Not yet.** Planned: `zap-baseline.py -t https://staging.<domain>` before launch, then monthly |
| Pen test | External | **Not yet** |

### 3.14 Migrations
- **Rule:** migrations are append-only once pushed. A new one is named with a later timestamp.
- **Checks:** CI starts from an empty database and applies every migration in order
  (`supabase db reset`) before pgTAP and e2e, which proves the chain applies cleanly. After a
  migration, `npm run db:types` and commit the regenerated types; `typecheck` catches drift.
- **Manual before deploy:** `npx supabase db push --dry-run` against staging, read the list.
- **Not yet:** an "upgrade from the last released schema with real-looking data" test (apply new
  migrations on top of a restored staging snapshot). The restore drill in OPERATIONS.md is the
  closest thing.

### 3.15 Offline and PWA
- **Automated:** `e2e/realtime.spec.ts` "offline" test (edits made while offline sync on
  reconnect); the offline banner and "New version available" toast are covered in
  `search-polish.spec.ts`.
- **Manual:** install the PWA on iOS and Android, launch from the home screen, deploy a new version
  and see the reload prompt (UAT J13).
- **Not yet:** service-worker cache behaviour in CI (the dev server does not register the SW).

### 3.16 Time zones and DST
- **Automated:** `src/lib/dates.test.ts` and `src/lib/recurrence.test.ts` (New York and Sydney
  across DST, all-day dates as UTC midnight, day keys in the viewer's zone); `recurrence.test.sql`
  checks the database recurrence matches; digest tests send at ~8am in the profile zone.
  Playwright runs in the machine's zone, and some specs set `timezoneId`.
- **Manual:** UAT J3.9 (change profile time zone and confirm dates stay on the same day).
- **Not yet:** a CI matrix that runs e2e in several `TZ` values.

### 3.17 Email rendering
- **Automated:** `worker/inviteEmail.test.ts` and `worker/digest.test.ts` check content,
  escaping and the plain-text part.
- **Manual:** send an invite and a digest to Gmail, Outlook and Apple Mail, check light and dark
  (UAT J2 and J8).
- **Not yet:** a rendering service (Litmus / Email on Acid) or HTML snapshot tests.

### 3.18 Network chaos
- **Automated (partial):** offline → online sync (realtime spec); Worker error paths are mocked in
  the AI, billing and error specs (`page.route` returning 4xx/5xx).
- **Manual:** Chrome DevTools "Slow 3G" and offline toggling while editing (EXPLORATORY.md C7).
- **Not yet:** latency/packet-loss injection in automated runs (e.g. `toxiproxy` in front of
  Supabase), dropped Realtime sockets mid-drag.

### 3.19 Usability
- **Manual:** the 5-user moderated test script in [EXPLORATORY.md §3](EXPLORATORY.md), run before
  each major release. Findings go into GitHub issues labelled `usability`.

### 3.20 User acceptance (UAT)
- **Manual:** [UAT.md](UAT.md), numbered step / expected result tables for every persona journey
  and second-wave feature. Run fully before the first public release, then the journeys touched by
  a release.

### 3.21 Beta
- **Not yet.** Planned: a closed beta workspace group on production with a feedback link in the
  account menu, client error reporting on (`/api/errors`), and a weekly triage of reports and
  `client_error` logs. Exit: two weeks without a new S1/S2 bug.

### 3.22 Smoke and synthetic monitoring
- **Post-deploy smoke:** `npm run smoke -- <url>` (app shell, deep link, bundle, no public source
  maps, `/api/health`, error-report endpoints, security headers), then the 5-minute manual smoke
  test in OPERATIONS.md. Status: Automated script, run by hand.
- **Synthetic monitoring:** uptime checks on `/api/health` and `/` (OPERATIONS.md → Monitoring).
  Status: Manual setup per environment. **Not yet:** a scheduled synthetic sign-in + create-task
  journey (e.g. Playwright on a cron against a dedicated production test workspace).

## 4. Writing tests: house rules
- Test behaviour through the public surface: functions for pure code, roles and names for UI, SQL
  as a given role for RLS.
- Each test owns its data (scratch workspace/list, unique titles with a random tag). Never depend
  on `seed.sql` rows or on another test's leftovers. CI starts from an empty database.
- Task writes in app code go through `updateTasks`/`createTasks`; tests may seed through the
  service-role helpers in `e2e/support/db.ts`.
- Accessibility is part of "done": new screens get added to `e2e/a11y.spec.ts`, and new text colours
  are checked against 4.5:1 in both themes.
- A flaky test is a bug. Fix it or delete it, and don't add retries. CI allows one retry only to
  surface flakes in the report.

## 5. Release criteria

### Entry criteria (a release candidate may start testing when)
1. The branch is merged to `main` and CI is green: typecheck, lint, unit, build, pgTAP,
   Playwright desktop, dependency audit, CodeQL (no new high/critical alerts).
2. Every feature in the release has its known limits written down in the pull request that ships it.
3. Migrations apply on a fresh database (CI) and `db push --dry-run` against staging lists only
   the expected files.
4. Staging is deployed from the candidate commit and `npm run smoke -- https://staging.<domain>`
   passes.

### Exit criteria (the release may ship when)
1. Locally, against staging-equivalent data: `npx playwright test --project=mobile` and the `perf`
   project pass, with perf numbers no worse than 20% over the previous release.
2. UAT journeys touched by the release pass on staging ([UAT.md](UAT.md)), including J14
   (keyboard-only) and J13 (mobile) for any UI change.
3. Zero open S1 (data loss, security, cannot sign in) or S2 (core journey blocked, no workaround)
   bugs. S3/S4 bugs are triaged and listed in the release notes.
4. axe scan: zero serious/critical violations; manual screen-reader pass on changed screens.
5. Security: no unresolved high/critical CodeQL or `npm audit` findings, and RLS tests exist for
   every new table/RPC.
6. Rollback plan checked: the release has no destructive migration, or the migration has a tested
   forward fix.

### Release checklist
- [ ] CI green on the release commit (link the run).
- [ ] Known limits noted in the release pull requests; CHANGELOG / `/changelog` page entry written.
- [ ] `npm run db:types` committed if migrations changed.
- [ ] Staging: `db push` → deploy → `npm run smoke` → manual smoke test (OPERATIONS.md).
- [ ] Mobile and perf Playwright projects run locally; results noted in the release issue.
- [ ] UAT journeys for changed areas signed off (name + date in the release issue).
- [ ] Cross-browser spot check: Safari macOS, Safari iOS, Firefox.
- [ ] Emails (invite, digest, password reset) received and readable in Gmail and Apple Mail.
- [ ] Production: `db push` → deploy → `npm run smoke` → manual smoke test.
- [ ] Source maps archived for the release (OPERATIONS.md step 5).
- [ ] Watch `client_error` and `csp_violation` logs for 15 minutes; uptime checks green.
- [ ] Announce; leave the release issue open for 48 hours for regressions.

## 6. Known gaps, in priority order
1. Mobile and perf Playwright projects are not in CI.
2. The `/api` Worker is never exercised against a real database in CI.
3. No visual regression baselines.
4. No Firefox/WebKit automation.
5. No load tests or DAST.
6. axe scans cover only the core screens (see §3.9).
7. No scheduled synthetic journey in production.
