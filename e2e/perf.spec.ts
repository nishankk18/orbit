/**
 * Performance on a big list: 10,000 tasks (some with subtasks, assignees, dates, estimates and a
 * custom dropdown value) in one scratch list, opened in every view. Records how long each view
 * takes from navigation to its first rows, how scrolling behaves, and how quickly a status change
 * shows. Numbers go to the test output as `[perf]` lines.
 *
 * By default this runs against the dev server, where React's development build does several times
 * the work per render. To measure a production build instead:
 *   npx vite build --outDir /tmp/orbit-dist && npx vite preview --outDir /tmp/orbit-dist --port 4199
 *   PERF_BASE=http://127.0.0.1:4199 npx playwright test --project=desktop e2e/perf.spec.ts
 * Frame-time budgets are only enforced there; on the dev server they are recorded.
 */
import { writeFileSync } from 'node:fs';

import { createClient } from '@supabase/supabase-js';
import type { Locator, Page } from '@playwright/test';
import { generateNKeysBetween } from 'fractional-indexing';

import { db, scratchList, type Scratch } from './support/db';
import { localSupabase, PASSWORD, USERS } from './support/env';
import { expect, test } from './support/test';

const TOTAL = 10_000;
const SUBTASKS = 2_000;
const BATCH = 1_000;

/** A production build to measure instead of the dev server (see above). */
const BASE = process.env.PERF_BASE ?? '';
const PRODUCTION = !!BASE;

/** Budgets. */
const FIRST_ROWS_MS = 3_000;
const INTERACTION_MS = 300;
/** 95th percentile frame while scrolling: smooth in production, "not stuck" in development. */
const SCROLL_P95_MS = PRODUCTION ? 50 : 250;

async function shot(page: Page, name: string) {
  await page.waitForTimeout(150);
  const buf = await page.screenshot({ path: `test-results/qa-perf-${name}.png` });
  if (process.env.QA_SHOTS) writeFileSync(`${process.env.QA_SHOTS}/qa-perf-${name}.png`, buf);
}

const results: Record<string, number | string> = {};
function record(name: string, value: number | string) {
  results[name] = value;
  console.log(`[perf] ${name}: ${typeof value === 'number' ? `${Math.round(value)}ms` : value}`);
}

let scratch: Scratch;
let dropdownId: string;
const views: Record<string, string> = {};

const pad = (i: number) => String(i).padStart(5, '0');
function dayISO(offset: number): string {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + offset)).toISOString();
}

/**
 * Inserts the tasks as Alex (signed in through the API, not the browser's saved session), so the
 * activity trigger records him as the actor: assigning him to his own tasks notifies no one, and
 * nobody else's inbox fills up with 10,000 "assigned to you" notifications while this runs.
 */
async function seedBigList(s: Scratch) {
  const { url, anonKey } = localSupabase();
  const alex = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: signInError } = await alex.auth.signInWithPassword({ email: USERS.alex.email, password: PASSWORD });
  if (signInError) throw signInError;

  const statusIds = ['To do', 'In progress', 'In review', 'Done'].map((n) => s.statuses[n]!);
  const options = ['s', 'm', 'l'].map((k) => `opt-${k}`);
  const ranks = generateNKeysBetween(null, null, TOTAL - SUBTASKS);
  const subRanks = generateNKeysBetween(null, null, SUBTASKS);
  const ids = Array.from({ length: TOTAL }, () => crypto.randomUUID());
  const rows = ids.map((id, i) => {
    const sub = i >= TOTAL - SUBTASKS;
    const due = i % 10 < 7 ? (i % 61) - 30 : null;
    return {
      id,
      list_id: s.listId,
      parent_id: sub ? ids[i - (TOTAL - SUBTASKS)] : null,
      title: `Perf ${pad(i)}`,
      status_id: statusIds[i % 4],
      priority: i % 5,
      assignee_ids: i % 3 === 0 ? [USERS.alex.id] : [],
      due_at: due === null ? null : dayISO(due),
      start_at: due !== null && i % 4 === 0 ? dayISO(due - 3) : null,
      estimate_min: i % 2 ? 30 + (i % 8) * 15 : null,
      rank: sub ? subRanks[i - (TOTAL - SUBTASKS)] : ranks[i],
      custom: i % 3 === 0 ? { [dropdownId]: options[(i / 3) % 3] } : {},
    };
  });
  for (let i = 0; i < rows.length; i += BATCH) {
    const { error } = await alex.from('tasks').insert(rows.slice(i, i + BATCH));
    if (error) throw error;
  }
  // Only this seeding session: a global sign-out would revoke the saved sessions other tests use.
  await alex.auth.signOut({ scope: 'local' });
}

test.beforeAll(async () => {
  test.setTimeout(240_000);
  scratch = await scratchList('perf 10k');
  const { data: f, error: fe } = await db()
    .from('custom_fields')
    .insert({
      workspace_id: scratch.workspaceId,
      scope_id: scratch.spaceId,
      type: 'dropdown',
      name: 'Effort',
      rank: 'a0',
      config: { options: ['s', 'm', 'l'].map((k, i) => ({ id: `opt-${k}`, label: k.toUpperCase(), color: ['#10b981', '#f59e0b', '#ef4444'][i] })) },
    })
    .select('id')
    .single();
  if (fe) throw fe;
  dropdownId = f.id as string;
  const t0 = Date.now();
  await seedBigList(scratch);
  record('seed 10,000 tasks', Date.now() - t0);

  const configs: [string, Record<string, unknown>][] = [
    ['list', { groupBy: 'status', showSubtasks: 'nested', columns: [{ field: 'assignees' }, { field: 'due_at' }, { field: 'priority' }, { field: dropdownId }] }],
    ['board', { groupBy: 'status', showSubtasks: 'hidden', columns: [{ field: 'assignees' }, { field: 'due_at' }, { field: 'priority' }] }],
    ['table', { groupBy: 'none', showSubtasks: 'separate' }],
    ['calendar', { dateField: 'due_at', calendarMode: 'month', showSubtasks: 'separate', showClosed: true }],
    ['gantt', { groupBy: 'none', ganttZoom: 'week', showSubtasks: 'nested', showClosed: true }],
    ['workload', { workloadMetric: 'estimate', workloadSpan: 'two_weeks', showSubtasks: 'separate' }],
  ];
  for (const [i, [type, config]] of configs.entries()) {
    const { data, error } = await db()
      .from('views')
      .insert({ workspace_id: scratch.workspaceId, node_id: scratch.listId, scope: 'node', type, name: type[0]!.toUpperCase() + type.slice(1), config: { v: 1, ...config }, owner_id: null, rank: `a${i}` })
      .select('id')
      .single();
    if (error) throw error;
    views[type] = data.id as string;
  }
});

test.afterAll(async () => {
  console.log(`[perf] summary ${JSON.stringify(results)}`);
  await scratch?.cleanup();
});

const viewUrl = (type: string) => `${BASE}/w/${scratch.slug}/n/${scratch.listId}/${views[type]}`;

/** The saved session belongs to the dev server's origin; a production preview signs in itself. */
async function signIn(page: Page) {
  if (!PRODUCTION) return;
  await page.goto(`${BASE}/signin`);
  await page.getByRole('button', { name: /password instead/i }).click();
  await page.getByPlaceholder('you@company.com').fill(USERS.alex.email);
  await page.locator('input[type=password]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL(/\/w\/[^/]+\/home/, { timeout: 20_000 });
}

/**
 * Records, in the page, when each view's first row is laid out: milliseconds since navigation
 * start (performance.now()), so neither Playwright's polling nor its own latency is counted.
 */
const PROBES: Record<string, { container: string; text: string }> = {
  list: { container: '[role=grid][aria-label="List tasks"]', text: '^Perf \\d{5}$' },
  board: { container: '[role=region][aria-label="Board board"]', text: '^Perf \\d{5}$' },
  table: { container: '[role=grid][aria-label="Table table"]', text: '^Perf \\d{5}$' },
  calendar: { container: '[role=region][aria-label="Calendar"]', text: '^Perf \\d{5}$' },
  gantt: { container: '[role=treegrid][aria-label="Gantt timeline"]', text: '^Perf \\d{5}$' },
  workload: { container: '[role=grid][aria-label^="Workload"]', text: `^${USERS.alex.name}` },
};

function installFirstRowProbe(probes: typeof PROBES) {
  const w = window as unknown as { __firstRow?: Record<string, number> };
  w.__firstRow = {};
  const found = (container: string, text: RegExp) => {
    for (const root of document.querySelectorAll(container)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (text.test(n.textContent ?? '') && (n.parentElement?.getBoundingClientRect().height ?? 0) > 0) return true;
      }
    }
    return false;
  };
  const check = () => {
    for (const [type, p] of Object.entries(probes)) {
      if (w.__firstRow![type] === undefined && found(p.container, new RegExp(p.text))) w.__firstRow![type] = performance.now();
    }
  };
  const start = () => new MutationObserver(check).observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start);
}

/** Navigates to a view and returns the time from navigation start to its first row. */
async function timeToFirstRows(page: Page, type: string, first: (page: Page) => Locator): Promise<number> {
  await page.goto(viewUrl(type));
  await expect(first(page)).toBeVisible({ timeout: 20_000 });
  const ms = await page.evaluate((t) => (window as unknown as { __firstRow?: Record<string, number> }).__firstRow?.[t], type);
  if (ms === undefined) throw new Error(`no first-row time for ${type}`);
  return ms;
}

const perfRow = (scope: Locator) => scope.getByText(/^Perf \d{5}$/).first();

const FIRST: Record<string, (page: Page) => Locator> = {
  list: (page) => perfRow(page.getByRole('grid', { name: 'List tasks' })),
  board: (page) => perfRow(page.getByRole('region', { name: 'Board board' })),
  table: (page) => perfRow(page.getByRole('grid', { name: 'Table table' })),
  calendar: (page) => perfRow(page.getByRole('region', { name: 'Calendar' })),
  gantt: (page) => perfRow(page.getByRole('treegrid', { name: 'Gantt timeline' })),
  workload: (page) => page.getByRole('rowheader', { name: new RegExp(`^${USERS.alex.name}`) }).first(),
};

test('every view shows its first rows quickly on 10,000 tasks', async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  await page.addInitScript(installFirstRowProbe, PROBES);
  // Warm the server's module graph and the browser cache, so the first measurement is not theirs.
  await page.goto(viewUrl('list'));
  await expect(FIRST.list!(page)).toBeVisible({ timeout: 30_000 });

  // How long the 10,000 rows take to arrive, on their own.
  if (!PRODUCTION) {
    const fetchMs = await page.evaluate(async (listId) => {
      const path = '/src/data/tasks.ts';
      const { fetchTasksForLists } = await import(/* @vite-ignore */ path);
      const t0 = performance.now();
      const rows = await fetchTasksForLists([listId]);
      if (rows.length < 10_000) throw new Error(`only ${rows.length} rows`);
      return performance.now() - t0;
    }, scratch.listId);
    record('fetch 10,000 rows', fetchMs);
  }

  for (const type of ['list', 'board', 'table', 'calendar', 'gantt', 'workload']) {
    const ms = await timeToFirstRows(page, type, FIRST[type]!);
    record(`first rows · ${type}`, ms);
    await shot(page, `${type}${PRODUCTION ? '-prod' : ''}`);
    expect.soft(ms, `${type} first rows`).toBeLessThan(FIRST_ROWS_MS);
  }
});

/**
 * Scrolls like a fast fling (120px a frame, about 7,000px a second) for two seconds while sampling
 * frame times, then jumps to the very bottom and reports what is painted there.
 */
async function flingThenBottom(scroller: Locator) {
  return scroller.evaluate(async (el) => {
    const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));
    const frames: number[] = [];
    let last = await nextFrame();
    for (let i = 0; i < 120; i++) {
      el.scrollTop += 120;
      const t = await nextFrame();
      frames.push(t - last);
      last = t;
    }
    const t0 = performance.now();
    el.scrollTop = el.scrollHeight;
    await nextFrame();
    await nextFrame();
    const jump = performance.now() - t0;
    await new Promise((r) => setTimeout(r, 250));
    const sorted = [...frames].sort((a, b) => a - b);
    const rect = el.getBoundingClientRect();
    // Rows painted in the bottom half of the scroller: a blank area means virtualisation lagged.
    const painted = [...el.querySelectorAll('[role=row]')].filter((r) => {
      const b = r.getBoundingClientRect();
      return b.bottom > rect.top + rect.height / 2 && b.top < rect.bottom;
    }).length;
    return {
      p50: sorted[Math.floor(sorted.length / 2)] ?? 0,
      p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
      max: sorted[sorted.length - 1] ?? 0,
      long: frames.filter((f) => f > 50).length,
      jump,
      atBottom: Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop) < 2,
      painted,
    };
  });
}

for (const type of ['list', 'table'] as const) {
  test(`${type}: scrolling through 10,000 tasks stays smooth and reaches the bottom`, async ({ page }) => {
    test.setTimeout(90_000);
    await signIn(page);
    await page.goto(viewUrl(type));
    await expect(FIRST[type]!(page)).toBeVisible({ timeout: 20_000 });
    const scroller = type === 'list' ? page.getByRole('grid', { name: 'List tasks' }) : page.getByRole('grid', { name: 'Table table' });
    const r = await flingThenBottom(scroller);
    record(`scroll · ${type}`, `frames p50 ${r.p50.toFixed(1)}ms, p95 ${r.p95.toFixed(1)}ms, max ${r.max.toFixed(1)}ms, ${r.long}/120 over 50ms; jump to bottom ${Math.round(r.jump)}ms`);
    expect(r.atBottom).toBe(true);
    expect(r.painted).toBeGreaterThan(3);
    await expect(perfRow(scroller)).toBeVisible();
    expect.soft(r.p95, `${type} p95 frame while scrolling`).toBeLessThan(SCROLL_P95_MS);
    await shot(page, `${type}-bottom${PRODUCTION ? '-prod' : ''}`);
  });
}

/**
 * Starts a timer in the page at the next click on a menu option and resolves with the time until
 * `done(title)` holds in the DOM. Measured in the page so Playwright's own latency is not counted.
 */
function timeFromOptionClick(page: Page, title: string, done: 'status-left-group' | 'priority-high'): Promise<number> {
  return page.evaluate(
    ({ t, kind }) =>
      new Promise<number>((resolve, reject) => {
        let t0 = 0;
        const start = (e: Event) => {
          if (!t0 && (e.target as Element).closest('[role=option]')) t0 = performance.now();
        };
        document.addEventListener('pointerdown', start, true);
        document.addEventListener('click', start, true);
        const rowOf = () => [...document.querySelectorAll('[role=row]')].find((r) => [...r.querySelectorAll('[data-row-title]')].some((s) => s.textContent === t));
        const check = () => {
          const row = rowOf();
          // A grouped list moves the task to its new status group, far below: it leaves this one.
          if (kind === 'status-left-group') return !row || !row.querySelector('button[aria-label="Status: To do"]');
          return !!row && /High/.test(row.querySelector('button[aria-label^="Priority:"]')?.textContent ?? '');
        };
        const mo = new MutationObserver(() => {
          if (t0 && check()) {
            mo.disconnect();
            resolve(performance.now() - t0);
          }
        });
        mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
        setTimeout(() => reject(new Error(`${kind} never showed`)), 10_000);
      }),
    { t: title, kind: done },
  );
}

test('edits on a 10,000-task list show at once', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  await page.goto(viewUrl('list'));
  const grid = page.getByRole('grid', { name: 'List tasks' });
  await expect(perfRow(grid)).toBeVisible({ timeout: 20_000 });
  const todo = grid.getByRole('row').filter({ has: page.getByRole('button', { name: 'Status: To do' }) });

  // In place: priority.
  const first = todo.nth(2);
  const title1 = (await first.locator('[data-row-title]').textContent())!;
  await first.getByRole('button', { name: /^Priority:/ }).click();
  await expect(page.getByRole('option', { name: 'High' })).toBeVisible();
  const priority = timeFromOptionClick(page, title1, 'priority-high');
  await page.getByRole('option', { name: 'High' }).click();
  const priorityMs = await priority;
  record('priority change → row updated', priorityMs);

  // Regrouping: status (the row moves to another group).
  const second = todo.nth(4);
  const title2 = (await second.locator('[data-row-title]').textContent())!;
  await second.getByRole('button', { name: /^Status:/ }).click();
  await expect(page.getByRole('option', { name: 'In review' })).toBeVisible();
  const status = timeFromOptionClick(page, title2, 'status-left-group');
  await page.getByRole('option', { name: 'In review' }).click();
  const statusMs = await status;
  record('status change → row moved', statusMs);

  expect(priorityMs).toBeLessThan(INTERACTION_MS);
  expect(statusMs).toBeLessThan(INTERACTION_MS);
  // And both reached the server.
  await expect
    .poll(async () => (await db().from('tasks').select('title, priority, status_id').eq('list_id', scratch.listId).in('title', [title1, title2]).order('title')).data)
    .toEqual(
      [
        { title: title1, priority: 2, status_id: expect.any(String) },
        { title: title2, priority: expect.any(Number), status_id: scratch.statuses['In review'] },
      ].sort((a, b) => (a.title < b.title ? -1 : 1)),
    );
  await shot(page, `after-edits${PRODUCTION ? '-prod' : ''}`);
});
