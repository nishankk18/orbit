/**
 * Home (My Work) and Inbox end to end. Other test runs share the workspace and keep assigning
 * work to the demo users, so every assertion looks for this test's own rows (unique titles) and
 * compares counts with the database (or with each other) rather than with fixed numbers.
 */
import { copyFileSync, mkdirSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';

import { expect, listUrl, pageAs, test } from './support/test';
import { dayISO, db, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS, type UserKey } from './support/env';

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/** Screenshots go to test-results; QA_SHOTS_DIR keeps a copy that another run cannot wipe. */
async function shot(page: Page, name: string) {
  const path = `test-results/qa-home-inbox-${name}.png`;
  // Theme switches animate colours for a moment; let them settle first.
  await page.waitForTimeout(350);
  await page.screenshot({ path, fullPage: true });
  const keep = process.env.QA_SHOTS_DIR;
  if (keep) {
    mkdirSync(keep, { recursive: true });
    copyFileSync(path, `${keep}/${name}.png`);
  }
}

const tag = () => Math.random().toString(36).slice(2, 6).toUpperCase();
const homeUrl = (s: Scratch) => `/w/${s.slug}/home`;
const inboxUrl = (s: Scratch) => `/w/${s.slug}/inbox`;

type SectionKey = 'overdue' | 'today' | 'next7' | 'later' | 'none' | 'done';
const section = (page: Page, key: SectionKey) => page.locator(`#home-section-${key}`);
const sectionRow = (page: Page, key: SectionKey, title: string) => section(page, key).getByRole('listitem').filter({ hasText: title });
const anyHomeRow = (page: Page, title: string) => page.locator('[id^="home-section-"] [role="listitem"]').filter({ hasText: title });

/** Expand a section (Done recently starts collapsed) and page through "Show more" until `title` shows. */
async function revealIn(page: Page, key: SectionKey, title: string): Promise<Locator> {
  const toggle = section(page, key).locator('h3 button');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  const row = sectionRow(page, key, title);
  for (let i = 0; i < 10 && !(await row.count()); i++) {
    const more = section(page, key).getByRole('button', { name: /^Show \d+ more$/ });
    if (!(await more.count())) break;
    await more.click();
  }
  return row;
}

async function insertComment(scratch: Scratch, taskId: string, text: string, opts: { by: UserKey; mentions?: UserKey[]; assignee?: UserKey }) {
  const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
  const { data, error } = await db()
    .from('comments')
    .insert({
      workspace_id: scratch.workspaceId,
      list_id: scratch.listId,
      task_id: taskId,
      body,
      body_text: text,
      mentions: (opts.mentions ?? []).map((u) => USERS[u].id),
      assignee_id: opts.assignee ? USERS[opts.assignee].id : null,
      created_by: USERS[opts.by].id,
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

type NotificationRow = { id: number; kind: string; read_at: string | null; cleared_at: string | null; snoozed_until: string | null };

async function notificationsFor(user: UserKey, taskId: string): Promise<NotificationRow[]> {
  const { data, error } = await db().from('notifications').select('id, kind, read_at, cleared_at, snoozed_until').eq('user_id', USERS[user].id).eq('task_id', taskId);
  if (error) throw error;
  return data as NotificationRow[];
}

async function notificationFor(user: UserKey, taskId: string, kind: string): Promise<NotificationRow> {
  let found: NotificationRow | undefined;
  await expect.poll(async () => (found = (await notificationsFor(user, taskId)).find((n) => n.kind === kind))).toBeTruthy();
  return found!;
}

/** What the sidebar badge should say: unread, not cleared, not snoozed. */
async function unreadInDb(user: UserKey, ws: string): Promise<number> {
  const { count, error } = await db()
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', ws)
    .eq('user_id', USERS[user].id)
    .is('read_at', null)
    .is('cleared_at', null)
    .or(`snoozed_until.is.null,snoozed_until.lte."${new Date().toISOString()}"`);
  if (error) throw error;
  return count ?? 0;
}

async function sidebarBadge(page: Page): Promise<number> {
  const link = page.getByRole('navigation', { name: 'Workspace' }).getByRole('link', { name: /^Inbox/ });
  const text = (await link.textContent()) ?? '';
  const m = /(\d+)\+?\s*$/.exec(text);
  return m ? Number(m[1]) : 0;
}

/** The badge agrees with the database (polled: other runs may be notifying this user too). */
async function expectBadgeMatchesDb(page: Page, user: UserKey, ws: string) {
  await expect
    .poll(async () => {
      const [shown, actual] = await Promise.all([sidebarBadge(page), unreadInDb(user, ws)]);
      return shown === Math.min(actual, 99) ? 'match' : `badge ${shown}, db ${actual}`;
    })
    .toBe('match');
}

const inboxRow = (page: Page, title: string) => page.locator('#inbox-panel [role="listitem"]').filter({ hasText: title });
const isUnread = (row: Locator) => row.locator('[data-main]').filter({ hasText: /^Unread\./ });

async function rowAction(row: Locator, label: string) {
  await row.hover();
  await row.getByRole('button', { name: label, exact: true }).click();
}

/** Undo from the toast that announced `what` (earlier toasts may still be up). */
async function undo(page: Page, what: string) {
  await page.locator('[data-sonner-toast]').filter({ hasText: what }).last().getByRole('button', { name: 'Undo' }).click();
}

async function statValue(page: Page, label: string): Promise<number> {
  const text = (await page.getByRole('region', { name: 'At a glance' }).getByRole('button', { name: new RegExp(label) }).textContent()) ?? '';
  return Number(/\d+/.exec(text)?.[0] ?? NaN);
}

/**
 * Waits for the page's Realtime channel on `topic` (list:<id>, user:<id>) to be joined. Broadcast
 * does not replay what was sent before the join was acknowledged, and under load the join can
 * trail the page's first fetch by seconds, so a change made in that gap would never arrive.
 * Call before page.goto.
 */
function realtimeJoins(page: Page): (topic: string) => Promise<void> {
  const asked = new Map<string, string>();
  const joined = new Set<string>();
  const parse = (data: string | Buffer): { ref?: unknown; topic?: string; event?: string; payload?: { status?: string } } | null => {
    if (typeof data !== 'string') return null;
    try {
      const m = JSON.parse(data);
      // Protocol 2.0.0 frames are [join_ref, ref, topic, event, payload]; 1.0.0 ones are objects.
      return Array.isArray(m) ? { ref: m[1], topic: m[2], event: m[3], payload: m[4] } : m;
    } catch {
      return null;
    }
  };
  page.on('websocket', (ws) => {
    if (!ws.url().includes('/realtime/')) return;
    ws.on('framesent', (f) => {
      const m = parse(f.payload);
      if (m?.event === 'phx_join' && m.topic) asked.set(String(m.ref), m.topic);
    });
    ws.on('framereceived', (f) => {
      const m = parse(f.payload);
      const topic = m?.event === 'phx_reply' && m.payload?.status === 'ok' ? asked.get(String(m.ref)) : undefined;
      if (topic) joined.add(topic);
    });
  });
  return (topic) => expect.poll(() => joined.has(`realtime:${topic}`), { message: `joined ${topic}`, timeout: 20_000 }).toBe(true);
}

/** How long a change made elsewhere may take to arrive over Realtime on a busy machine. */
const LIVE = { timeout: 15_000 };

/** Two boxes share some pixels. */
function overlaps(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** With the sidebar collapsed, the shell's "Open sidebar" button floats over the page: the header must make room. */
async function expectHeaderClearOfSidebarButton(page: Page, heading: string) {
  const opener = (await page.getByRole('button', { name: 'Open sidebar' }).boundingBox())!;
  const h1 = page.getByRole('heading', { name: heading, level: 1 });
  const icon = (await h1.locator('xpath=preceding-sibling::*[1]').boundingBox())!;
  expect(overlaps(opener, icon)).toBe(false);
  expect(overlaps(opener, (await h1.boundingBox())!)).toBe(false);
}

const sectionCount = (page: Page, key: SectionKey) =>
  section(page, key)
    .count()
    .then(async (n) => (n ? Number(/\d+/.exec((await section(page, key).locator('h3 button').textContent()) ?? '')?.[0] ?? 0) : 0));

// ---------------------------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------------------------

test.describe('Home', () => {
  test('sections hold my tasks by due date, and the at-a-glance card agrees', async ({ page, scratch }) => {
    const t = tag();
    const titles = {
      overdue: `Overdue ${t}`,
      today: `Today ${t}`,
      soon: `Soon ${t}`,
      later: `Later ${t}`,
      none: `Undated ${t}`,
      done: `Finished ${t}`,
      old: `Long done ${t}`,
      sams: `Sams only ${t}`,
      trashed: `Trashed ${t}`,
    };
    await seedTasks(scratch, [
      { title: titles.overdue, status: 'To do', assignees: ['alex'], due: dayISO(-2), priority: 1 },
      { title: titles.today, status: 'In progress', assignees: ['alex', 'sam'], due: dayISO(0) },
      { title: titles.soon, status: 'To do', assignees: ['alex'], due: dayISO(3) },
      { title: titles.later, status: 'To do', assignees: ['alex'], due: dayISO(9) },
      { title: titles.none, status: 'To do', assignees: ['alex'], priority: 1 },
      { title: titles.done, status: 'Done', assignees: ['alex'], due: dayISO(-1) },
      { title: titles.sams, status: 'To do', assignees: ['sam'], due: dayISO(0) },
    ]);
    // Closed ten days ago: older than "Done recently" looks.
    const { error } = await db()
      .from('tasks')
      .insert({ list_id: scratch.listId, title: titles.old, status_id: scratch.statuses['Done'], assignee_ids: [USERS.alex.id], completed_at: new Date(Date.now() - 10 * 86_400_000).toISOString(), rank: 'b1', created_by: USERS.alex.id });
    if (error) throw error;
    // And one in the trash (an insert always starts live).
    const [trashed] = await seedTasks(scratch, [{ title: titles.trashed, status: 'To do', assignees: ['alex'], due: dayISO(0), rank: 'b2' }]);
    await db().from('tasks').update({ deleted_at: new Date().toISOString() }).eq('id', trashed!);
    expect((await taskRow(trashed!)).deleted_at).not.toBeNull();

    await page.goto(homeUrl(scratch));
    await expect(page.getByRole('heading', { name: 'Home', level: 1 })).toBeVisible();
    await expect(await revealIn(page, 'overdue', titles.overdue)).toBeVisible();
    await expect(await revealIn(page, 'today', titles.today)).toBeVisible();
    await expect(await revealIn(page, 'next7', titles.soon)).toBeVisible();
    await expect(await revealIn(page, 'later', titles.later)).toBeVisible();
    await expect(await revealIn(page, 'none', titles.none)).toBeVisible();
    // Done recently is collapsed until asked for.
    await expect(section(page, 'done').locator('h3 button')).toHaveAttribute('aria-expanded', 'false');
    await expect(await revealIn(page, 'done', titles.done)).toBeVisible();
    // Each task shows up once, in its own section; other people's, old and trashed work does not.
    for (const title of [titles.overdue, titles.today, titles.soon, titles.later, titles.none, titles.done]) await expect(anyHomeRow(page, title)).toHaveCount(1);
    for (const title of [titles.sams, titles.old, titles.trashed]) await expect(page.getByText(title)).toHaveCount(0);

    // Rows say where the task lives and when it is due.
    const crumb = (await db().from('nodes').select('name').eq('id', scratch.listId).single()).data!.name as string;
    await expect(sectionRow(page, 'overdue', titles.overdue)).toContainText(crumb);
    // A short title is never cut short to make room for a long list path.
    for (const title of [titles.overdue, titles.today, titles.none]) {
      const text = anyHomeRow(page, title).locator('[data-main] > span > span').first();
      await expect(text).toHaveText(title);
      expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await expect(sectionRow(page, 'today', titles.today).getByRole('button', { name: /^Due Today/ })).toBeVisible();
    await expect(sectionRow(page, 'overdue', titles.overdue).getByRole('button', { name: /^Priority: Urgent/ })).toBeVisible();

    // The at-a-glance numbers are the section sizes (polled: other runs may be adding work).
    await expect.poll(async () => (await statValue(page, 'Overdue')) === (await sectionCount(page, 'overdue'))).toBe(true);
    await expect.poll(async () => (await statValue(page, 'Due today')) === (await sectionCount(page, 'today'))).toBe(true);
    const week = await statValue(page, 'This week');
    expect(week).toBeGreaterThanOrEqual(await statValue(page, 'Due today'));
    expect(week).toBeLessThanOrEqual((await sectionCount(page, 'today')) + (await sectionCount(page, 'next7')));

    // The agenda strip lists what is due on the picked day.
    const glance = page.getByRole('region', { name: 'At a glance' });
    const strip = glance.getByRole('button', { pressed: false }).filter({ hasText: /^\w{3} \d+$/ });
    await expect(strip).toHaveCount(6);
    await strip.nth(2).click(); // three days from today
    await expect(glance.getByRole('button', { name: titles.soon })).toBeVisible();
    // Clicking a stat jumps to its section.
    await glance.getByRole('button', { name: /Overdue/ }).click();
    await expect(section(page, 'overdue').locator('h3 button')).toBeFocused();

    // The line under the greeting.
    await expect(page.getByText(/\d+ due today( and \d+ overdue)?\./)).toBeVisible();

    const greeting = page.getByText(/^Good (morning|afternoon|evening)/);
    await greeting.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    await shot(page, 'home-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, 'home-dark');
    await page.setViewportSize({ width: 375, height: 812 });
    await greeting.scrollIntoViewIfNeeded();
    await shot(page, 'home-375-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(sectionRow(page, 'overdue', titles.overdue)).toBeVisible();
    await shot(page, 'home-375');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    // On a phone the overview cards follow the task list.
    await page.getByRole('region', { name: 'Assigned comments' }).scrollIntoViewIfNeeded();
    await shot(page, 'home-375-cards');
    // Every row control stays on screen.
    const row = sectionRow(page, 'overdue', titles.overdue);
    await row.scrollIntoViewIfNeeded();
    const box = (await row.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(375);
    await expect(row.getByRole('button', { name: 'Mark complete', exact: true })).toBeInViewport();
  });

  test('the layout fits the room it has: tablet widths, a phone, a collapsed sidebar', async ({ page, scratch }) => {
    const t = tag();
    await seedTasks(scratch, [{ title: `Fits ${t}`, status: 'To do', assignees: ['alex'], due: dayISO(-1), priority: 2 }]);
    await page.goto(homeUrl(scratch));
    const row = await revealIn(page, 'overdue', `Fits ${t}`);
    const tasks = page.getByRole('region', { name: 'My tasks' });
    const overview = page.getByRole('complementary', { name: 'Overview' });
    const title = row.locator('[data-main] > span > span').first();

    // Wide: the overview sits beside the tasks.
    expect((await overview.boundingBox())!.x).toBeGreaterThan((await tasks.boundingBox())!.x + 300);
    // 1024 with the sidebar open leaves too little room for both side by side (regression: the
    // titles used to be cut to a few letters there), so the overview goes underneath.
    await page.setViewportSize({ width: 1024, height: 800 });
    await expect.poll(async () => (await overview.boundingBox())!.y > (await tasks.boundingBox())!.y + 100).toBe(true);
    await expect(title).toHaveText(`Fits ${t}`);
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.mouse.move(0, 0);
    await shot(page, 'home-1024');
    // A tablet beside the sidebar: where the task lives goes under its title.
    await page.setViewportSize({ width: 768, height: 900 });
    const crumb = row.locator('[data-main] > span > span').nth(1);
    await expect.poll(async () => (await crumb.boundingBox())!.y > (await title.boundingBox())!.y + 8).toBe(true);
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await shot(page, 'home-768');

    // On a phone the date under the greeting is not broken across lines.
    await page.setViewportSize({ width: 375, height: 812 });
    const date = page.getByText(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \w{3} \d{1,2}$/);
    await expect(date).toBeVisible();
    expect((await date.boundingBox())!.height).toBeLessThan(26);
    // A number in the at-a-glance card (under the tasks here) jumps to its section by scrolling this
    // page only. Regression: the app shell scrolled too, and the header slid off the top for good.
    await page.getByRole('region', { name: 'At a glance' }).getByRole('button', { name: /Overdue/ }).click();
    await expect(section(page, 'overdue').locator('h3 button')).toBeFocused();
    await expect(section(page, 'overdue').locator('h3 button')).toBeInViewport();
    await page.waitForTimeout(600); // the smooth scroll
    expect((await page.getByRole('heading', { name: 'Home', level: 1 }).boundingBox())!.y).toBeGreaterThanOrEqual(0);
    await expect(page.getByRole('button', { name: 'New task' }).first()).toBeInViewport({ ratio: 1 });
    await shot(page, 'home-375-after-jump');

    // A collapsed sidebar: its "Open sidebar" button must not sit on the page title.
    await page.setViewportSize({ width: 1360, height: 860 });
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    try {
      await expectHeaderClearOfSidebarButton(page, 'Home');
      await page.goto(inboxUrl(scratch));
      await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
      await expectHeaderClearOfSidebarButton(page, 'Inbox');
      await shot(page, 'inbox-sidebar-collapsed');
    } finally {
      await page.getByRole('button', { name: 'Open sidebar' }).click();
      await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
    }
  });

  test('a collapsed section stays collapsed after a reload', async ({ page, scratch }) => {
    const t = tag();
    await seedTasks(scratch, [{ title: `Fold me ${t}`, status: 'To do', assignees: ['alex'], due: dayISO(4) }]);
    await page.goto(homeUrl(scratch));
    const toggle = section(page, 'next7').locator('h3 button');
    await expect(await revealIn(page, 'next7', `Fold me ${t}`)).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(sectionRow(page, 'next7', `Fold me ${t}`)).toHaveCount(0);
    await page.reload();
    await expect(section(page, 'next7').locator('h3 button')).toHaveAttribute('aria-expanded', 'false');
    await expect(sectionRow(page, 'next7', `Fold me ${t}`)).toHaveCount(0);
    await section(page, 'next7').locator('h3 button').click();
    await expect(sectionRow(page, 'next7', `Fold me ${t}`)).toBeVisible();
  });

  test('completing from the keyboard keeps focus in the list', async ({ page, scratch }) => {
    const t = tag();
    // Due today (all day) at ranks a0/a1: both sort to the top of Today, Kb one first.
    await seedTasks(scratch, [
      { title: `Kb one ${t}`, status: 'To do', assignees: ['alex'], due: dayISO(0), priority: 1 },
      { title: `Kb two ${t}`, status: 'To do', assignees: ['alex'], due: dayISO(0), priority: 1 },
    ]);
    await page.goto(homeUrl(scratch));
    const one = await revealIn(page, 'today', `Kb one ${t}`);
    await expect(sectionRow(page, 'today', `Kb two ${t}`)).toBeVisible();
    await one.getByRole('button', { name: 'Mark complete', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(sectionRow(page, 'today', `Kb one ${t}`)).toHaveCount(0);
    // Focus went to a neighbour's title, not back to the top of the page.
    const focused = page.locator(':focus');
    await expect(focused).toHaveAttribute('data-main');
    expect(await focused.evaluate((el) => !!el.closest('[id^="home-section-"]'))).toBe(true);
    await undo(page, 'Task completed');
    await expect(sectionRow(page, 'today', `Kb one ${t}`)).toBeVisible();
  });

  test('empty states for someone with nothing assigned', async ({ browser }) => {
    // Casey (a guest) has no tasks, comments or notifications in the seed.
    const page = await pageAs(browser, 'casey');
    await page.goto('/w/acme-inc/home');
    await expect(page.getByText('You’re all caught up')).toBeVisible();
    await expect(page.getByText('No comments waiting on you.')).toBeVisible();
    await shot(page, 'home-empty-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, 'home-empty-dark');
    await page.setViewportSize({ width: 375, height: 812 });
    await shot(page, 'home-empty-375');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    await page.setViewportSize({ width: 1360, height: 860 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/w/acme-inc/inbox');
    await page.getByRole('tab', { name: /^All/ }).click();
    await expect(page.getByText('You’re all caught up')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark all read' })).toBeDisabled();
    await shot(page, 'inbox-empty-light');
    await page.getByRole('tab', { name: 'Cleared' }).click();
    await expect(page.getByText('Nothing cleared')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Restore all' })).toBeDisabled();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 375, height: 812 });
    await shot(page, 'inbox-empty-375-dark');
    await page.getByRole('tab', { name: /^All/ }).click();
    await page.context().close();
  });

  test('change status and mark complete from Home, with Undo', async ({ page, scratch }) => {
    const t = tag();
    const [a, b] = await seedTasks(scratch, [
      { title: `Status me ${t}`, status: 'To do', assignees: ['alex'], due: dayISO(0) },
      { title: `Complete me ${t}`, status: 'To do', assignees: ['alex'], due: dayISO(0) },
    ]);
    await page.goto(homeUrl(scratch));
    const row = await revealIn(page, 'today', `Status me ${t}`);
    await row.getByRole('button', { name: /^Status: To do/ }).click();
    await page.getByRole('option', { name: 'In progress' }).click();
    await expect(row.getByRole('button', { name: /^Status: In progress/ })).toBeVisible();
    await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['In progress']);

    // Mark complete: the row leaves Today for Done recently.
    const done = await revealIn(page, 'today', `Complete me ${t}`);
    await done.hover();
    await done.getByRole('button', { name: 'Mark complete', exact: true }).click();
    await expect(sectionRow(page, 'today', `Complete me ${t}`)).toHaveCount(0);
    await expect.poll(async () => (await taskRow(b!)).status_id).toBe(scratch.statuses['Done']);
    const closed = await revealIn(page, 'done', `Complete me ${t}`);
    await expect(closed).toBeVisible();
    await expect(closed.getByRole('button', { name: 'Reopen', exact: true })).toBeAttached();

    // Undo puts it back.
    await undo(page, 'Task completed');
    await expect(sectionRow(page, 'today', `Complete me ${t}`)).toBeVisible();
    await expect.poll(async () => (await taskRow(b!)).status_id).toBe(scratch.statuses['To do']);

    // Reopen from Done recently.
    const again = await revealIn(page, 'today', `Complete me ${t}`);
    await again.hover();
    await again.getByRole('button', { name: 'Mark complete', exact: true }).click();
    const reopen = await revealIn(page, 'done', `Complete me ${t}`);
    await reopen.hover();
    await reopen.getByRole('button', { name: 'Reopen', exact: true }).click();
    await expect(sectionRow(page, 'today', `Complete me ${t}`)).toBeVisible();
    await expect.poll(async () => (await taskRow(b!)).status_category).toBe('todo');
  });

  test('reschedule from the date popover moves the task between sections', async ({ page, scratch }) => {
    const t = tag();
    const [late, undated] = await seedTasks(scratch, [
      { title: `Behind ${t}`, status: 'To do', assignees: ['alex'], due: dayISO(-3) },
      { title: `Someday ${t}`, status: 'To do', assignees: ['alex'], priority: 1 },
    ]);
    await page.goto(homeUrl(scratch));

    // The due chip opens the picker; Today moves the task out of Overdue.
    const row = await revealIn(page, 'overdue', `Behind ${t}`);
    await row.getByRole('button', { name: /^Due .*Change due date$/ }).click();
    const picker = page.getByRole('dialog').filter({ hasText: 'Due date' });
    await expect(picker).toBeVisible();
    await shot(page, 'home-date-popover');
    await picker.getByRole('button', { name: /^Today \w{3}$/ }).click();
    await expect(picker).toBeHidden();
    await expect(sectionRow(page, 'overdue', `Behind ${t}`)).toHaveCount(0);
    await expect(sectionRow(page, 'today', `Behind ${t}`)).toBeVisible();
    await expect.poll(async () => (await taskRow(late!)).due_at).toMatch(new RegExp(`^${dayISO(0).slice(0, 10)}`));

    // In 2 weeks: Later.
    await sectionRow(page, 'today', `Behind ${t}`).getByRole('button', { name: /^Due .*Change due date$/ }).click();
    await page.getByRole('button', { name: /^In 2 weeks \w{3}$/ }).click();
    await expect(await revealIn(page, 'later', `Behind ${t}`)).toBeVisible();

    // A task with no date gets one from the row's calendar button.
    const someday = await revealIn(page, 'none', `Someday ${t}`);
    await someday.hover();
    await someday.getByRole('button', { name: 'Set due date', exact: true }).click();
    await page.getByRole('button', { name: /^Tomorrow \w{3}$/ }).click();
    await expect(sectionRow(page, 'none', `Someday ${t}`)).toHaveCount(0);
    await expect(await revealIn(page, 'next7', `Someday ${t}`)).toBeVisible();
    await expect.poll(async () => (await taskRow(undated!)).due_at).toMatch(new RegExp(`^${dayISO(1).slice(0, 10)}`));

    // Clear takes it back to No due date.
    await sectionRow(page, 'next7', `Someday ${t}`).getByRole('button', { name: /^Due .*Change due date$/ }).click();
    await page.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(await revealIn(page, 'none', `Someday ${t}`)).toBeVisible();
    await expect.poll(async () => (await taskRow(undated!)).due_at).toBeNull();
  });

  test('assigned comments arrive live and resolve with Undo', async ({ page, scratch }) => {
    const t = tag();
    const [id] = await seedTasks(scratch, [{ title: `Comment host ${t}`, status: 'To do' }]);
    const joined = realtimeJoins(page);
    await page.goto(homeUrl(scratch));
    const card = page.getByRole('region', { name: 'Assigned comments' });
    await expect(card).toBeVisible();
    await expect(card.getByText(`Please sign off ${t}`)).toHaveCount(0);
    await joined(`user:${USERS.alex.id}`);

    const commentId = await insertComment(scratch, id!, `Please sign off ${t}`, { by: 'sam', assignee: 'alex' });
    const item = card.getByRole('listitem').filter({ hasText: `Please sign off ${t}` });
    await expect(item).toBeVisible(LIVE);
    await expect(item).toContainText('Sam Lee');
    await expect(item.getByRole('button', { name: new RegExp(`Comment host ${t}`) })).toBeVisible();
    await shot(page, 'home-assigned-comment');

    await item.getByRole('button', { name: 'Resolve comment from Sam Lee' }).click();
    await expect(item).toHaveCount(0);
    await expect.poll(async () => (await db().from('comments').select('resolved_at').eq('id', commentId).single()).data?.resolved_at).not.toBeNull();
    await undo(page, 'Comment resolved');
    await expect(item).toBeVisible();
    await expect.poll(async () => (await db().from('comments').select('resolved_at').eq('id', commentId).single()).data?.resolved_at).toBeNull();

    // The task link opens the task.
    await item.getByRole('button', { name: new RegExp(`Comment host ${t}`) }).click();
    await expect(page.getByRole('dialog', { name: `Comment host ${t}` })).toBeVisible();
  });

  test('New task opens Quick add assigned to me, and the task lands on Home', async ({ page, scratch }) => {
    const t = tag();
    const listName = (await db().from('nodes').select('name').eq('id', scratch.listId).single()).data!.name as string;
    await page.goto(homeUrl(scratch));
    await page.getByRole('button', { name: 'New task' }).first().click();
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: 'Task name' }) });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Alex Rivera')).toBeVisible();
    await dialog.getByRole('button', { name: /Change list$|^Choose a list$/ }).click();
    await page.getByPlaceholder('Search lists…').fill(listName);
    await page.getByRole('option', { name: new RegExp(listName) }).click();
    await expect(dialog.getByRole('button', { name: new RegExp(`${listName}\\. Change list$`) })).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Task name' }).fill(`Quick one ${t}`);
    await shot(page, 'home-quick-add');
    await dialog.getByRole('textbox', { name: 'Task name' }).press('Enter');
    await expect(dialog).toBeHidden();

    // Home was not watching this brand-new list; it finds it once Quick add closes.
    await expect(await revealIn(page, 'none', `Quick one ${t}`)).toBeVisible({ timeout: 10_000 });
    const { data } = await db().from('tasks').select('assignee_ids').eq('list_id', scratch.listId).eq('title', `Quick one ${t}`).single();
    expect(data!.assignee_ids).toEqual([USERS.alex.id]);
  });

  test('work assigned by someone else shows up live', async ({ page, scratch }) => {
    const t = tag();
    const [watched, fresh] = await seedTasks(scratch, [
      { title: `Already mine ${t}`, status: 'To do', assignees: ['alex'], due: dayISO(5) },
      { title: `Handed over ${t}`, status: 'To do', assignees: ['sam'], due: dayISO(0) },
    ]);
    const other = await import('./support/db').then((m) => m.scratchList('home live other list'));
    try {
      const [elsewhere] = await seedTasks(other, [{ title: `Elsewhere ${t}`, status: 'To do', assignees: ['sam'], priority: 1 }]);
      const joined = realtimeJoins(page);
      await page.goto(homeUrl(scratch));
      await expect(await revealIn(page, 'next7', `Already mine ${t}`)).toBeVisible();
      await expect(page.getByText(`Handed over ${t}`)).toHaveCount(0);
      await joined(`list:${scratch.listId}`);
      await joined(`user:${USERS.alex.id}`);

      // Alex is added to a task in a list Home already watches: it arrives over the list channel.
      await db().from('tasks').update({ assignee_ids: [USERS.sam.id, USERS.alex.id] }).eq('id', fresh!);
      await expect(sectionRow(page, 'today', `Handed over ${t}`)).toBeVisible(LIVE);

      // ...and in a list it has never loaded: the assignment notification tells it to look again.
      await db().from('tasks').update({ assignee_ids: [USERS.alex.id] }).eq('id', elsewhere!);
      await expect(await revealIn(page, 'none', `Elsewhere ${t}`)).toBeVisible(LIVE);

      // Moving a due date elsewhere moves the row here; unassigning removes it.
      await db().from('tasks').update({ due_at: dayISO(-1) }).eq('id', watched!);
      await expect(sectionRow(page, 'overdue', `Already mine ${t}`)).toBeVisible(LIVE);
      await db().from('tasks').update({ assignee_ids: [USERS.sam.id] }).eq('id', watched!);
      await expect(anyHomeRow(page, `Already mine ${t}`)).toHaveCount(0, LIVE);
    } finally {
      await other.cleanup();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------------------------

test.describe('Inbox', () => {
  test('a mention from Alex reaches Sam live; opening it reads it', async ({ browser, page, scratch }) => {
    const t = tag();
    const title = `Mention host ${t}`;
    const [id] = await seedTasks(scratch, [{ title, status: 'To do', assignees: ['alex'] }]);
    const ref = `${scratch.prefix}-${(await taskRow(id!)).number}`;

    const sam = await pageAs(browser, 'sam');
    const samJoined = realtimeJoins(sam);
    await sam.goto(inboxUrl(scratch));
    await expect(sam.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
    await expect(inboxRow(sam, title)).toHaveCount(0);
    await samJoined(`user:${USERS.sam.id}`);

    // Alex mentions Sam through the comment composer.
    await page.goto(`${listUrl(scratch)}?task=${id}`);
    const panel = page.getByRole('dialog', { name: title });
    const composer = panel.getByRole('textbox', { name: 'Comment' });
    await composer.click();
    await page.keyboard.type(`Numbers look off ${t}, can you check `);
    await page.keyboard.type('@Sam');
    await expect(page.getByRole('listbox', { name: 'Mention someone' }).getByRole('option', { name: /Sam Lee/ })).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(panel.getByText(`Numbers look off ${t}`).first()).toBeVisible();

    // Sam's inbox gets it without a reload, worded as a sentence with the comment quoted.
    const row = inboxRow(sam, title);
    await expect(row).toBeVisible(LIVE);
    await expect(row.locator('[data-main]')).toContainText(`Alex Rivera mentioned you in ${ref} ${title}`);
    await expect(row).toContainText(`Numbers look off ${t}, can you check @Sam Lee`);
    await expect(isUnread(row)).toHaveCount(1);
    await expectBadgeMatchesDb(sam, 'sam', scratch.workspaceId);
    const notification = await notificationFor('sam', id!, 'mention');
    expect(notification.read_at).toBeNull();
    await shot(sam, 'inbox-mention-light');

    // Opening it shows the task and marks it read.
    await row.locator('[data-main]').click();
    await expect(sam.getByRole('dialog', { name: title })).toBeVisible();
    await expect(sam).toHaveURL(new RegExp(`task=${id}`));
    await expect(isUnread(row)).toHaveCount(0);
    await expect.poll(async () => (await notificationFor('sam', id!, 'mention')).read_at).not.toBeNull();
    await expectBadgeMatchesDb(sam, 'sam', scratch.workspaceId);
    await sam.context().close();
  });

  test('filters, read and unread, clear and restore', async ({ browser, scratch }) => {
    const t = tag();
    const titles = { assigned: `Assigned row ${t}`, mention: `Mention row ${t}`, asks: `Asked row ${t}` };
    const [assigned, mention, asks] = await seedTasks(scratch, [
      { title: titles.assigned, status: 'To do', assignees: ['sam'] },
      { title: titles.mention, status: 'To do' },
      { title: titles.asks, status: 'To do' },
    ]);
    await insertComment(scratch, mention!, `Have a look @Sam Lee ${t}`, { by: 'alex', mentions: ['sam'] });
    await insertComment(scratch, asks!, `Owner needed ${t}`, { by: 'jordan', assignee: 'sam' });
    await notificationFor('sam', asks!, 'comment_assigned');

    const page = await pageAs(browser, 'sam');
    await page.goto(inboxUrl(scratch));
    // Start from All whatever was picked last time.
    await page.getByRole('tab', { name: /^All/ }).click();
    const rows = Object.values(titles);
    for (const title of rows) await expect(inboxRow(page, title)).toBeVisible();
    await expect(inboxRow(page, titles.assigned).locator('[data-main]')).toContainText(`Someone assigned you`);
    await expect(inboxRow(page, titles.asks).locator('[data-main]')).toContainText(`Jordan Patel assigned you a comment on`);

    const expectOnly = async (visible: string[]) => {
      for (const title of rows) await expect(inboxRow(page, title)).toHaveCount(visible.includes(title) ? 1 : 0);
    };
    // Assignments, mentions and assigned comments are all Important (notifications.spec.ts covers what is not).
    await page.getByRole('tab', { name: 'Important' }).click();
    await expect(page.getByRole('tab', { name: 'Important' })).toHaveAttribute('aria-selected', 'true');
    await expectOnly(rows);
    await page.getByRole('tab', { name: /^Unread/ }).click();
    await expectOnly(rows);
    // The filter tabs follow the arrow keys.
    await page.getByRole('tab', { name: /^Unread/ }).press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Cleared' })).toBeFocused();
    await expect(page.getByRole('tab', { name: 'Cleared' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByRole('tab', { name: /^Unread/ })).toHaveAttribute('aria-selected', 'true');
    await expectOnly(rows);

    // Mark read in Unread: it leaves the tab, and the badge follows.
    await rowAction(inboxRow(page, titles.mention), 'Mark as read');
    await expect(inboxRow(page, titles.mention)).toHaveCount(0);
    await expect.poll(async () => (await notificationFor('sam', mention!, 'mention')).read_at).not.toBeNull();
    await expectBadgeMatchesDb(page, 'sam', scratch.workspaceId);
    // The Unread tab's own count is the badge.
    await expect.poll(async () => Number(/\d+/.exec((await page.getByRole('tab', { name: /^Unread/ }).textContent()) ?? '')?.[0] ?? 0)).toBe(await sidebarBadge(page));

    // Back to unread from All.
    await page.getByRole('tab', { name: /^All/ }).click();
    const read = inboxRow(page, titles.mention);
    await expect(isUnread(read)).toHaveCount(0);
    await rowAction(read, 'Mark as unread');
    await expect(isUnread(read)).toHaveCount(1);
    await expect.poll(async () => (await notificationFor('sam', mention!, 'mention')).read_at).toBeNull();
    await expectBadgeMatchesDb(page, 'sam', scratch.workspaceId);

    // Clear: gone from All, waiting in Cleared, and back with Restore.
    await rowAction(inboxRow(page, titles.assigned), 'Clear');
    await expect(inboxRow(page, titles.assigned)).toHaveCount(0);
    await expect.poll(async () => (await notificationFor('sam', assigned!, 'assigned')).cleared_at).not.toBeNull();
    await expectBadgeMatchesDb(page, 'sam', scratch.workspaceId);
    await page.getByRole('tab', { name: 'Cleared' }).click();
    await expect(inboxRow(page, titles.assigned)).toBeVisible();
    await expectOnly([titles.assigned]);
    await shot(page, 'inbox-cleared');
    await rowAction(inboxRow(page, titles.assigned), 'Restore');
    await expect(inboxRow(page, titles.assigned)).toHaveCount(0);
    await page.getByRole('tab', { name: /^All/ }).click();
    await expect(inboxRow(page, titles.assigned)).toBeVisible();
    await expect.poll(async () => (await notificationFor('sam', assigned!, 'assigned')).cleared_at).toBeNull();

    // Clear has an Undo too.
    await rowAction(inboxRow(page, titles.asks), 'Clear');
    await expect(inboxRow(page, titles.asks)).toHaveCount(0);
    await undo(page, 'Notification cleared');
    await expect(inboxRow(page, titles.asks)).toBeVisible();
    await expect.poll(async () => (await notificationFor('sam', asks!, 'comment_assigned')).cleared_at).toBeNull();
    await page.context().close();
  });

  test('snooze hides a row (and takes it off the badge at once) until it is due again', async ({ browser, scratch }) => {
    const t = tag();
    const [a] = await seedTasks(scratch, [{ title: `Snooze me ${t}`, status: 'To do', assignees: ['sam'] }]);
    const n = await notificationFor('sam', a!, 'assigned');

    const page = await pageAs(browser, 'sam');
    await page.goto(inboxUrl(scratch));
    await page.getByRole('tab', { name: /^All/ }).click();
    const row = inboxRow(page, `Snooze me ${t}`);
    await expect(row).toBeVisible();
    await expectBadgeMatchesDb(page, 'sam', scratch.workspaceId);
    const before = await sidebarBadge(page);

    // Hold the write back, so what shows is the optimistic update alone.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/rest\/v1\/notifications\?id=in/, async (route) => {
      if (route.request().method() === 'PATCH') await held;
      await route.continue();
    });
    await row.hover();
    await row.getByRole('button', { name: 'Snooze', exact: true }).click();
    const menu = page.getByRole('menu');
    await expect(menu.getByText('Snooze until')).toBeVisible();
    await shot(page, 'inbox-snooze-menu');
    await menu.getByRole('menuitem', { name: /In 1 hour/ }).click();
    await expect(row).toHaveCount(0);
    // Regression: the badge used to wait for the server before dropping the snoozed row.
    await expect.poll(() => sidebarBadge(page), { timeout: 2_000 }).toBe(before - 1);
    release();
    await page.unrouteAll({ behavior: 'wait' });

    await expect.poll(async () => (await notificationFor('sam', a!, 'assigned')).snoozed_until).not.toBeNull();
    const until = new Date((await notificationFor('sam', a!, 'assigned')).snoozed_until!).getTime();
    expect(until).toBeGreaterThan(Date.now() + 55 * 60_000);
    await expectBadgeMatchesDb(page, 'sam', scratch.workspaceId);

    // Time passes (the snooze is moved into the past): the row is back after the next fetch.
    await db().from('notifications').update({ snoozed_until: new Date(Date.now() - 60_000).toISOString() }).eq('id', n.id);
    await page.reload();
    await expect(inboxRow(page, `Snooze me ${t}`)).toBeVisible();
    await expectBadgeMatchesDb(page, 'sam', scratch.workspaceId);
    await page.context().close();
  });

  /** A notification snoozed until a few seconds from now; returns its title. */
  async function snoozedBriefly(scratch: Scratch, seconds: number): Promise<string> {
    const title = `Wakes soon ${tag()}`;
    const [id] = await seedTasks(scratch, [{ title, status: 'To do', assignees: ['sam'] }]);
    const n = await notificationFor('sam', id!, 'assigned');
    await db().from('notifications').update({ snoozed_until: new Date(Date.now() + seconds * 1000).toISOString() }).eq('id', n.id);
    return title;
  }

  /** Requests to the notifications table, to catch a refetch loop. */
  function countNotificationRequests(page: Page): { count: number } {
    const seen = { count: 0 };
    page.on('request', (r) => {
      if (r.url().includes('/rest/v1/notifications') && r.method() !== 'OPTIONS') seen.count += 1;
    });
    return seen;
  }

  test('a snooze that ends while the inbox is open brings the row back by itself', async ({ browser, scratch }) => {
    const title = await snoozedBriefly(scratch, 6);
    const page = await pageAs(browser, 'sam');
    await page.goto(inboxUrl(scratch));
    // Collapsing the sidebar must not stop snoozes from waking (its hook is the one that wakes them).
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(page.getByRole('navigation', { name: 'Workspace' })).toHaveCount(0);
    await page.getByRole('tab', { name: /^All/ }).click();
    await expect(page.getByRole('tab', { name: /^All/ })).toHaveAttribute('aria-selected', 'true');
    const requests = countNotificationRequests(page);
    await expect(inboxRow(page, title)).toHaveCount(0);
    await expect(inboxRow(page, title)).toBeVisible({ timeout: 15_000 });
    // Once awake, the inbox goes quiet. A refetch loop makes thousands of requests a second; other
    // runs notifying this user at the same time account for a handful.
    requests.count = 0;
    await page.waitForTimeout(2_000);
    expect(requests.count).toBeLessThan(25);
    await page.context().close();
  });

  // FIXME(shared): useSnoozeWake in src/data/inbox.ts (mounted by the Sidebar) invalidates
  // ['inbox', ws] from inside its refetchInterval callback. TanStack calls that callback on every
  // query update, including the start of the refetch the invalidation itself causes, while the data
  // still holds the snooze that just ended, so it invalidates again, cancelling every inbox fetch:
  // about 5,000 requests a second (seen in a trace), and the woken row never loads.
  test('a snooze that ends with the sidebar open wakes without a request storm', async ({ browser, scratch }) => {
    const title = await snoozedBriefly(scratch, 6);
    const page = await pageAs(browser, 'sam');
    await page.goto(inboxUrl(scratch));
    await page.getByRole('tab', { name: /^All/ }).click();
    const requests = countNotificationRequests(page);
    await expect(inboxRow(page, title)).toHaveCount(0);
    await expect(inboxRow(page, title)).toBeVisible({ timeout: 15_000 });
    // Once awake, the inbox goes quiet. A refetch loop makes thousands of requests a second; other
    // runs notifying this user at the same time account for a handful.
    requests.count = 0;
    await page.waitForTimeout(2_000);
    expect(requests.count).toBeLessThan(25);
    await expectBadgeMatchesDb(page, 'sam', scratch.workspaceId);
    await page.context().close();
  });

  test('keyboard triage: j/k move, u toggles read, e clears, Enter opens', async ({ browser, scratch }) => {
    const t = tag();
    // Created in this order, so they list newest first: Third, Second, First.
    const ids = await seedTasks(scratch, [
      { title: `First key ${t}`, status: 'To do', assignees: ['sam'] },
      { title: `Second key ${t}`, status: 'To do', assignees: ['sam'] },
      { title: `Third key ${t}`, status: 'To do', assignees: ['sam'] },
    ]);
    await notificationFor('sam', ids[0]!, 'assigned');
    const page = await pageAs(browser, 'sam');
    await page.goto(inboxUrl(scratch));
    await page.getByRole('tab', { name: /^All/ }).click();
    const third = inboxRow(page, `Third key ${t}`);
    const second = inboxRow(page, `Second key ${t}`);
    const first = inboxRow(page, `First key ${t}`);
    await expect(first).toBeVisible();

    await third.locator('[data-main]').focus();
    await page.keyboard.press('j');
    await expect(second.locator('[data-main]')).toBeFocused();
    await page.keyboard.press('j');
    await expect(first.locator('[data-main]')).toBeFocused();
    await page.keyboard.press('k');
    await expect(second.locator('[data-main]')).toBeFocused();

    // u: read, and again: unread.
    await expect(isUnread(second)).toHaveCount(1);
    await page.keyboard.press('u');
    await expect(isUnread(second)).toHaveCount(0);
    await expect.poll(async () => (await notificationFor('sam', ids[1]!, 'assigned')).read_at).not.toBeNull();
    await page.keyboard.press('u');
    await expect(isUnread(second)).toHaveCount(1);

    // e: cleared, and focus moves on to the next row.
    await page.keyboard.press('e');
    await expect(second).toHaveCount(0);
    await expect(first.locator('[data-main]')).toBeFocused();
    await expect.poll(async () => (await notificationFor('sam', ids[1]!, 'assigned')).cleared_at).not.toBeNull();

    // Enter opens the focused row's task and reads it.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: `First key ${t}` })).toBeVisible();
    await expect.poll(async () => (await notificationFor('sam', ids[0]!, 'assigned')).read_at).not.toBeNull();
    await page.context().close();
  });

  test('reading a row in Unread hands the focus to the next one when the task closes', async ({ browser, scratch }) => {
    const t = tag();
    const ids = await seedTasks(scratch, [
      { title: `Unread after ${t}`, status: 'To do', assignees: ['sam'] },
      { title: `Unread first ${t}`, status: 'To do', assignees: ['sam'] },
    ]);
    await notificationFor('sam', ids[1]!, 'assigned');
    const page = await pageAs(browser, 'sam');
    await page.goto(inboxUrl(scratch));
    await page.getByRole('tab', { name: /^Unread/ }).click();
    const first = inboxRow(page, `Unread first ${t}`);
    await expect(inboxRow(page, `Unread after ${t}`)).toBeVisible();
    await first.locator('[data-main]').focus();
    await page.keyboard.press('Enter');
    const panel = page.getByRole('dialog', { name: `Unread first ${t}` });
    await expect(panel).toBeVisible();
    // Read now, so it has left the Unread list under the open panel.
    await expect(first).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    // Regression: focus used to fall to the page, and j then skipped a row.
    const focused = page.locator('#inbox-panel [data-main]:focus');
    await expect(focused).toHaveCount(1);
    // ...on the row that took its place (another run's notification may have slipped in between).
    const next = await focused.evaluate((el) => el.textContent ?? '');
    expect(next).not.toContain(`Unread first ${t}`);
    await page.context().close();
  });

  test('Mark all read', async ({ browser, scratch }) => {
    // Jordan, so the read state of Sam's inbox other tests look at is left alone.
    const t = tag();
    const [id] = await seedTasks(scratch, [{ title: `Bulk read ${t}`, status: 'To do', assignees: ['jordan'] }]);
    await notificationFor('jordan', id!, 'assigned');
    const { data: before } = await db().from('notifications').select('id').eq('user_id', USERS.jordan.id).eq('workspace_id', scratch.workspaceId).is('read_at', null);
    const restore = (before ?? []).map((r) => r.id as number);
    const page = await pageAs(browser, 'jordan');
    try {
      await page.goto(inboxUrl(scratch));
      await page.getByRole('tab', { name: /^All/ }).click();
      const row = inboxRow(page, `Bulk read ${t}`);
      await expect(isUnread(row)).toHaveCount(1);
      await page.getByRole('button', { name: 'Mark all read' }).click();
      await expect(isUnread(row)).toHaveCount(0);
      await expect(page.locator('#inbox-panel [data-main]').filter({ hasText: /^Unread\./ })).toHaveCount(0);
      await expect.poll(async () => (await notificationFor('jordan', id!, 'assigned')).read_at).not.toBeNull();
      await expectBadgeMatchesDb(page, 'jordan', scratch.workspaceId);
      await page.getByRole('tab', { name: /^Unread/ }).click();
      await expect(inboxRow(page, `Bulk read ${t}`)).toHaveCount(0);
    } finally {
      // Put Jordan's other notifications back the way they were.
      if (restore.length) await db().from('notifications').update({ read_at: null }).in('id', restore);
      await page.context().close();
    }
  });

  test('inbox in dark mode and on a phone', async ({ browser, scratch }) => {
    const t = tag();
    const [id] = await seedTasks(scratch, [{ title: `Phone check with a longer title to wrap ${t}`, status: 'To do', assignees: ['sam'] }]);
    await insertComment(scratch, id!, `A reply that runs long enough to wrap onto a second line on a phone ${t}`, { by: 'alex', mentions: ['sam'] });
    await notificationFor('sam', id!, 'mention');
    const page = await pageAs(browser, 'sam');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(inboxUrl(scratch));
    await page.getByRole('tab', { name: /^All/ }).click();
    await expect(inboxRow(page, `Phone check with a longer title to wrap ${t}`).first()).toBeVisible();
    await shot(page, 'inbox-dark');

    await page.setViewportSize({ width: 375, height: 812 });
    await page.emulateMedia({ colorScheme: 'light' });
    const row = inboxRow(page, `Phone check with a longer title to wrap ${t}`).first();
    await expect(row).toBeVisible();
    await shot(page, 'inbox-375');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    // One menu holds the row actions on a phone.
    await row.getByRole('button', { name: 'Notification actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Mark as read' })).toBeVisible();
    await shot(page, 'inbox-375-menu');
    await page.getByRole('menuitem', { name: 'Mark as read' }).click();
    await expect(isUnread(row)).toHaveCount(0);
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, 'inbox-375-dark');
    await page.context().close();
  });
});
