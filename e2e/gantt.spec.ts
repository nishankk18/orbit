/**
 * Gantt view end to end: adding the view, bars and milestones, zoom, the Today line, dragging and
 * stretching bars, scheduling an undated row, dependency arrows (drawn, created, removed, shown
 * red when violated), the task pane's sections and subtasks, and opening a task from a row. Also:
 * auto-scroll while dragging, timed and start-only dates, selection, a viewer without edit rights,
 * resizing the pane, a space timeline across lists, a long virtualised list, and a visual tour in
 * light, dark and at 375px. Touch gestures are in gantt-mobile.spec.ts.
 */
import type { Locator, Page } from '@playwright/test';

import { expect, listUrl, pageAs, test } from './support/test';
import { dayISO, db, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS } from './support/env';

/** Screenshots for visual QA; GANTT_SHOTS keeps them out of test-results, which other runs wipe. */
const shot = (name: string) => `${process.env.GANTT_SHOTS ?? 'test-results'}/qa-gantt-${name}.png`;

const PX: Record<string, number> = { day: 40, week: 20, month: 6, quarter: 2 };

/** A saved Gantt view on the scratch list (or another node of it); returns its URL. */
async function ganttView(s: Scratch, config: Record<string, unknown> = {}, nodeId = s.listId): Promise<string> {
  const { data, error } = await db()
    .from('views')
    .insert({
      workspace_id: s.workspaceId,
      node_id: nodeId,
      scope: 'node',
      type: 'gantt',
      name: 'Timeline',
      config: { v: 1, groupBy: 'none', ganttZoom: 'week', showSubtasks: 'nested', showClosed: true, ...config },
      owner_id: USERS.alex.id,
      rank: 'a0',
    })
    .select('id')
    .single();
  if (error) throw error;
  return `/w/${s.slug}/n/${nodeId}/${data.id}`;
}

async function relate(from: string, to: string): Promise<string> {
  const { data, error } = await db().from('task_relations').insert({ from_task_id: from, to_task_id: to, kind: 'blocks', created_by: USERS.alex.id }).select('id').single();
  if (error) throw error;
  return data.id;
}

async function relations(taskIds: string[]) {
  const { data, error } = await db().from('task_relations').select('id, from_task_id, to_task_id, kind').in('from_task_id', taskIds);
  if (error) throw error;
  return data;
}

const dayOf = (iso: string | null) => iso?.slice(0, 10) ?? null;
const timeline = (page: Page) => page.getByRole('treegrid');
const bar = (page: Page, id: string) => page.locator(`[data-gantt-bar][data-gantt-task="${id}"]`);
/** The bar's body (or a milestone's diamond box), without its connector and title. */
const barBody = (page: Page, id: string) => bar(page, id).locator('> div').first();
const paneRow = (page: Page, title: string) => timeline(page).getByRole('row').filter({ hasText: title });

async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error('not visible');
  return b;
}

/** A mouse drag in small steps, the way a person moves. */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 12) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
  await page.mouse.up();
}

/** Press on a bar's connector dot and move onto `target`; the caller releases (or checks the tip first). */
async function startLink(page: Page, fromId: string, target: Locator) {
  await bar(page, fromId).hover();
  const dot = await box(bar(page, fromId).locator('[data-part="link"]'));
  const to = await box(target);
  const a = { x: dot.x + dot.width / 2, y: dot.y + dot.height / 2 };
  const b = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (let i = 1; i <= 16; i++) await page.mouse.move(a.x + ((b.x - a.x) * i) / 16, a.y + ((b.y - a.y) * i) / 16);
}

/**
 * Resolves once the page's Realtime channel for `topic` (e.g. `list:<id>`) has joined. Broadcasts
 * sent before the join are not replayed, so a test that writes from outside waits for this first.
 * Call it before the page navigates, so the socket is seen from its start.
 */
function channelJoined(page: Page, topic: string): Promise<void> {
  return new Promise((resolve) => {
    page.on('websocket', (ws) =>
      ws.on('framereceived', (f) => {
        const text = typeof f.payload === 'string' ? f.payload : f.payload.toString();
        if (text.includes(`realtime:${topic}"`) && text.includes('phx_reply') && text.includes('"status":"ok"')) resolve();
      }),
    );
  });
}

async function openGantt(page: Page, url: string) {
  await page.goto(url);
  await expect(timeline(page)).toBeVisible();
}

test.describe('gantt', () => {
  // Several suites share one dev server while they run; wait out a restart rather than fail on it.
  test.beforeEach(async ({ request }) => {
    await expect.poll(async () => (await request.get('/').catch(() => null))?.ok() ?? false, { timeout: 30_000 }).toBe(true);
  });

  test('add a Gantt view: bars, a milestone and an unscheduled row', async ({ page, scratch }) => {
    const [design, build, launch, backlog] = await seedTasks(scratch, [
      { title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3), assignees: ['alex'] },
      { title: 'Build', status: 'To do', start: dayISO(4), due: dayISO(10), assignees: ['sam', 'jordan'] },
      { title: 'Launch', status: 'To do', due: dayISO(12) },
      { title: 'Backlog idea', status: 'To do' },
    ]);
    await page.goto(listUrl(scratch));
    await page.getByRole('button', { name: 'View', exact: true }).click();
    await page.getByRole('menuitem', { name: /Gantt/ }).click();
    await expect(page).toHaveURL(new RegExp(`/n/${scratch.listId}/[0-9a-f-]{36}`));
    await expect(page.getByRole('tab', { name: 'Gantt' })).toHaveAttribute('aria-selected', 'true');
    await expect(timeline(page)).toBeVisible();
    // The defaults were saved alongside it, so List and Board are still there.
    await expect(page.getByRole('tab', { name: 'List' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Board' })).toBeVisible();

    await expect(page.getByText('3 of 4 scheduled')).toBeVisible();
    // Week zoom: 20px a day. Design covers six days, Build seven.
    expect((await box(barBody(page, design!))).width).toBeCloseTo(120, 0);
    expect((await box(barBody(page, build!))).width).toBeCloseTo(140, 0);
    // Build starts the day after Design ends.
    expect((await box(barBody(page, build!))).x - (await box(barBody(page, design!))).x).toBeCloseTo(120, 0);
    // Due date only: a milestone (a diamond, no resize handles), centred on its day.
    await expect(bar(page, launch!).locator('[data-part="end"]')).toHaveCount(0);
    expect((await box(barBody(page, launch!))).width).toBeLessThan(20);
    await expect(bar(page, backlog!)).toHaveCount(0);
    await expect(paneRow(page, 'Launch')).toHaveAttribute('aria-label', /Launch, Due /);
    await expect(paneRow(page, 'Backlog idea')).toHaveAttribute('aria-label', 'Backlog idea, no dates');
    await expect(paneRow(page, 'Design')).toContainText('6d');
    await expect(paneRow(page, 'Build')).toContainText('7d');

    // The view survives a reload as a saved view.
    await page.reload();
    await expect(bar(page, design!)).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot('overview-light') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(200);
    await page.screenshot({ path: shot('overview-dark') });
  });

  test('zoom levels change the scale and the header', async ({ page, scratch }) => {
    const [design] = await seedTasks(scratch, [
      { title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) },
      { title: 'Launch', status: 'To do', due: dayISO(12) },
    ]);
    await openGantt(page, await ganttView(scratch));
    const header = timeline(page);
    for (const zoom of ['day', 'week', 'month', 'quarter'] as const) {
      const label = zoom[0]!.toUpperCase() + zoom.slice(1);
      await page.getByRole('button', { name: label, exact: true }).click();
      await expect(page.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-pressed', 'true');
      // Six days, at least the minimum width a bar keeps to stay grabbable.
      await expect.poll(async () => Math.round((await box(barBody(page, design!))).width)).toBe(Math.max(6, 6 * PX[zoom]!));
      await expect(bar(page, design!)).toBeInViewport();
      await page.waitForTimeout(250);
      await page.screenshot({ path: shot(`zoom-${zoom}`) });
    }
    // Today in the profile zone, as the app sees it (not the runner's).
    const now = new Date(dayISO(0));
    const year = now.getUTCFullYear();
    await expect(header.getByText(`Q${Math.floor(now.getUTCMonth() / 3) + 1} ${year}`)).toBeVisible();
    await page.getByRole('button', { name: 'Month', exact: true }).click();
    await expect(header.getByText(String(year), { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Day', exact: true }).click();
    // Day zoom marks today's date in the header.
    await expect(header.getByText(now.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' }) + ` ${year}`).first()).toBeVisible();
  });

  test('the Today button and T bring today back into view', async ({ page, scratch }) => {
    await seedTasks(scratch, [
      { title: 'Long ago', status: 'To do', start: dayISO(-200), due: dayISO(-190) },
      { title: 'Now', status: 'In progress', start: dayISO(-1), due: dayISO(1) },
    ]);
    await openGantt(page, await ganttView(scratch));
    const now = page.locator('[data-gantt-now]');
    await expect(now).toBeInViewport();
    // The Today line is where now is: inside today's column.
    await timeline(page).evaluate((el) => (el.scrollLeft = 0));
    await expect(now).not.toBeInViewport();
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(now).toBeInViewport();
    const tl = await box(timeline(page));
    // Centred on the timeline part of the screen (right of the 320px task list), once the smooth scroll ends.
    await expect.poll(async () => Math.abs((await box(now)).x - (tl.x + 320 + (tl.width - 320) / 2))).toBeLessThan(4);

    await timeline(page).evaluate((el) => (el.scrollLeft = 0));
    await expect(now).not.toBeInViewport();
    await timeline(page).focus();
    await page.keyboard.press('t');
    await expect(now).toBeInViewport();
  });

  test('drag a bar to move both dates, and its ends to change one', async ({ page, scratch }) => {
    const [design, milestone] = await seedTasks(scratch, [
      { title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) },
      { title: 'Ship', status: 'To do', due: dayISO(8) },
    ]);
    await openGantt(page, await ganttView(scratch));
    const b = await box(barBody(page, design!));
    const y = b.y + b.height / 2;

    // Move by three days (60px at week zoom).
    await drag(page, { x: b.x + 50, y }, { x: b.x + 110, y });
    await expect.poll(async () => dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(1)));
    expect(dayOf((await taskRow(design!)).due_at)).toBe(dayOf(dayISO(6)));
    await expect.poll(async () => Math.round((await box(barBody(page, design!))).x - b.x)).toBe(60);

    // Stretch the right end two days: only the due date changes.
    const end = await box(bar(page, design!).locator('[data-part="end"]'));
    await drag(page, { x: end.x + end.width / 2, y }, { x: end.x + end.width / 2 + 40, y });
    await expect.poll(async () => dayOf((await taskRow(design!)).due_at)).toBe(dayOf(dayISO(8)));
    expect(dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(1)));

    // Pull the left end back two days: only the start date changes.
    const start = await box(bar(page, design!).locator('[data-part="start"]'));
    await drag(page, { x: start.x + start.width / 2, y }, { x: start.x + start.width / 2 - 40, y });
    await expect.poll(async () => dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(-1)));
    expect(dayOf((await taskRow(design!)).due_at)).toBe(dayOf(dayISO(8)));
    await expect(paneRow(page, 'Design')).toContainText('10d');

    // A milestone moves its due date.
    const m = await box(barBody(page, milestone!));
    await drag(page, { x: m.x + m.width / 2, y: m.y + m.height / 2 }, { x: m.x + m.width / 2 - 40, y: m.y + m.height / 2 });
    await expect.poll(async () => dayOf((await taskRow(milestone!)).due_at)).toBe(dayOf(dayISO(6)));
    expect((await taskRow(milestone!)).start_at).toBeNull();

    // Undo puts the milestone back. Its entry is registered once the server answers, which can be
    // a moment after the row is saved: wait for the toast that offers it.
    await expect(page.getByText('Due date moved')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => dayOf((await taskRow(milestone!)).due_at)).toBe(dayOf(dayISO(8)));
  });

  test('a bar dragged to the edge scrolls the timeline along with it', async ({ page, scratch }) => {
    const [design] = await seedTasks(scratch, [{ title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) }]);
    await openGantt(page, await ganttView(scratch));
    const b = await box(barBody(page, design!));
    const tl = await box(timeline(page));
    const y = b.y + b.height / 2;
    const scrollLeft = () => timeline(page).evaluate((el) => el.scrollLeft);
    const before = await scrollLeft();
    // Hold the bar just right of the task list: the timeline keeps scrolling back in time.
    await page.mouse.move(b.x + 50, y);
    await page.mouse.down();
    const to = tl.x + 320 + 12;
    for (let i = 1; i <= 16; i++) await page.mouse.move(b.x + 50 + ((to - b.x - 50) * i) / 16, y);
    await expect.poll(scrollLeft).toBeLessThan(before - 400);
    // The tip follows the dates under the pointer, which are now weeks back.
    await expect(page.getByText(/ · 6 days$/)).toBeVisible();
    await page.mouse.up();
    await expect.poll(async () => dayOf((await taskRow(design!)).start_at)! < dayOf(dayISO(-20))!).toBe(true);
    const t = await taskRow(design!);
    // Still six days long.
    expect((Date.parse(t.due_at) - Date.parse(t.start_at)) / 864e5).toBe(5);
    await expect(bar(page, design!)).toBeInViewport();
  });

  test('click-drag across an undated row gives it dates', async ({ page, scratch }) => {
    const [anchor, undated] = await seedTasks(scratch, [
      { title: 'Anchor', status: 'To do', start: dayISO(0), due: dayISO(0) },
      { title: 'Needs dates', status: 'To do' },
    ]);
    await openGantt(page, await ganttView(scratch));
    await expect(page.getByText('1 of 2 scheduled')).toBeVisible();
    // Anchor's bar marks today's column; the undated row is the next one down.
    const a = await box(barBody(page, anchor!));
    const row = await box(paneRow(page, 'Needs dates'));
    const y = row.y + row.height / 2;
    await page.mouse.move(a.x + 50, y);
    await expect(timeline(page).getByText('Drag to set dates')).toBeVisible();
    await page.screenshot({ path: shot('schedule-hint') });
    await drag(page, { x: a.x + 30, y }, { x: a.x + 30 + 80, y });
    await expect.poll(async () => dayOf((await taskRow(undated!)).start_at)).toBe(dayOf(dayISO(1)));
    const t = await taskRow(undated!);
    expect(dayOf(t.due_at)).toBe(dayOf(dayISO(5)));
    expect(t.start_all_day).toBe(true);
    expect(t.due_all_day).toBe(true);
    await expect(bar(page, undated!)).toBeVisible();
    await expect(page.getByText('2 of 2 scheduled')).toBeVisible();
  });

  test('dependency arrows: drawn, violated in red, created by dragging and removed from the popover', async ({ page, scratch }) => {
    const [design, build, launch, qa] = await seedTasks(scratch, [
      { title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) },
      { title: 'Build', status: 'To do', start: dayISO(4), due: dayISO(10) },
      { title: 'Launch', status: 'To do', due: dayISO(12) },
      { title: 'QA pass', status: 'To do', start: dayISO(8), due: dayISO(14) },
    ]);
    await relate(design!, build!);
    // QA starts before Build ends: violated.
    await relate(build!, qa!);
    await openGantt(page, await ganttView(scratch));

    const ok = page.getByRole('button', { name: 'Design blocks Build', exact: true });
    const late = page.getByRole('button', { name: 'Build blocks QA pass, starts too early' });
    await expect(ok).toBeAttached();
    await expect(late).toBeAttached();
    await expect(late.locator('path.stroke-danger')).toHaveCount(1);
    await expect(ok.locator('path.stroke-danger')).toHaveCount(0);
    await page.screenshot({ path: shot('dependencies-light') });

    // Drag from Design's connector onto Launch's milestone.
    await startLink(page, design!, barBody(page, launch!));
    await expect(page.getByText('Blocks “Launch”')).toBeVisible();
    await page.screenshot({ path: shot('dependency-drawing') });
    await page.mouse.up();
    await expect.poll(async () => (await relations([design!])).filter((r) => r.to_task_id === launch).length).toBe(1);
    await expect(page.getByRole('button', { name: 'Design blocks Launch', exact: true })).toBeAttached();

    // Click the Design → Build arrow just before its head, and remove it.
    const b = await box(barBody(page, build!));
    await page.mouse.click(b.x - 9, b.y + b.height / 2);
    const pop = page.getByRole('dialog');
    await expect(pop.getByText('must finish before')).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot('dependency-popover') });
    await pop.getByRole('button', { name: 'Remove dependency' }).click();
    await expect.poll(async () => (await relations([design!])).filter((r) => r.to_task_id === build).length).toBe(0);
    await expect(ok).toHaveCount(0);

    // The violated arrow's popover says so.
    const q = await box(barBody(page, qa!));
    await page.mouse.click(q.x - 9, q.y + q.height / 2);
    await expect(page.getByRole('dialog').getByText('scheduled to start before its blocker is done')).toBeVisible();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(200);
    await page.screenshot({ path: shot('dependency-popover-dark') });
  });

  test('dependency rules: a loop is refused, a duplicate is a no-op, and Undo removes a new one', async ({ page, scratch }) => {
    const [design, build, launch] = await seedTasks(scratch, [
      { title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) },
      { title: 'Build', status: 'To do', start: dayISO(4), due: dayISO(10) },
      { title: 'Launch', status: 'To do', start: dayISO(11), due: dayISO(12) },
    ]);
    await relate(design!, build!);
    await openGantt(page, await ganttView(scratch));
    await expect(page.getByRole('button', { name: 'Design blocks Build', exact: true })).toBeAttached();

    // Build → Design would close a loop: the tip says so before the drop, and nothing is saved.
    await startLink(page, build!, barBody(page, design!));
    await expect(page.getByText('“Design” already blocks this, so that would make a loop')).toBeVisible();
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect(await relations([build!])).toHaveLength(0);

    // Design → Build again: already there.
    await startLink(page, design!, barBody(page, build!));
    await expect(page.getByText('“Build” already waits on this')).toBeVisible();
    await page.mouse.up();
    await page.waitForTimeout(400);
    expect(await relations([design!])).toHaveLength(1);

    // Build → Launch, dropped on Launch's row in the task list rather than its bar.
    await startLink(page, build!, paneRow(page, 'Launch'));
    await expect(page.getByText('Blocks “Launch”')).toBeVisible();
    await page.mouse.up();
    await expect.poll(async () => (await relations([build!])).map((r) => r.to_task_id)).toEqual([launch]);
    await expect(page.getByRole('button', { name: 'Build blocks Launch', exact: true })).toBeAttached();
    // Undo is offered once the server has it.
    await expect(page.getByText('Dependency added')).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(async () => (await relations([build!])).length).toBe(0);
    await expect(page.getByRole('button', { name: 'Build blocks Launch', exact: true })).toHaveCount(0);
  });

  test('keyboard: Alt+arrows move a task, Alt+Shift+arrows stretch it, Escape cancels a drag', async ({ page, scratch }) => {
    const [design, idea] = await seedTasks(scratch, [
      { title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) },
      { title: 'Idea', status: 'To do' },
    ]);
    await openGantt(page, await ganttView(scratch));
    const b = await box(barBody(page, design!));
    const y = b.y + b.height / 2;

    // Escape mid-drag puts the bar back and saves nothing.
    await page.mouse.move(b.x + 50, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(b.x + 50 + i * 10, y);
    await expect(page.getByText(/· 6 days$/)).toBeVisible();
    await page.screenshot({ path: shot('dragging') });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect.poll(async () => Math.round((await box(barBody(page, design!))).x - b.x)).toBe(0);
    await page.waitForTimeout(300);
    expect(dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(-2)));

    // Focusing the timeline lands on the first row; two nudges save as one change.
    await timeline(page).focus();
    await expect(timeline(page)).toHaveAttribute('aria-activedescendant', (await paneRow(page, 'Design').getAttribute('id'))!);
    await page.keyboard.press('Alt+ArrowRight');
    await page.keyboard.press('Alt+ArrowRight');
    await expect.poll(async () => dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(0)));
    expect(dayOf((await taskRow(design!)).due_at)).toBe(dayOf(dayISO(5)));
    await page.keyboard.press('Alt+Shift+ArrowLeft');
    await expect.poll(async () => dayOf((await taskRow(design!)).due_at)).toBe(dayOf(dayISO(4)));
    expect(dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(0)));

    // On a row without dates, Alt+arrow schedules it for today.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Alt+ArrowRight');
    await expect.poll(async () => dayOf((await taskRow(idea!)).start_at)).toBe(dayOf(dayISO(0)));
    expect(dayOf((await taskRow(idea!)).due_at)).toBe(dayOf(dayISO(0)));
    await expect(bar(page, idea!)).toBeVisible();

    // Enter opens the focused task.
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`task=${idea}`));
  });

  test('a reschedule shows up live for another member', async ({ page, browser, scratch }) => {
    const [design] = await seedTasks(scratch, [{ title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) }]);
    const url = await ganttView(scratch);
    const sam = await pageAs(browser, 'sam');
    const joined = channelJoined(sam, `list:${scratch.listId}`);
    await openGantt(sam, url);
    await openGantt(page, url);
    await joined;
    const before = await box(barBody(sam, design!));
    const b = await box(barBody(page, design!));
    await drag(page, { x: b.x + 50, y: b.y + b.height / 2 }, { x: b.x + 90, y: b.y + b.height / 2 });
    await expect.poll(async () => dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(0)));
    await expect.poll(async () => Math.round((await box(barBody(sam, design!))).x - before.x), { timeout: 10_000 }).toBe(40);
    await sam.context().close();
  });

  test('empty states: no tasks, nothing scheduled, nothing matching', async ({ page, scratch }) => {
    const joined = channelJoined(page, `list:${scratch.listId}`);
    await page.goto(await ganttView(scratch));
    await expect(page.getByText('Nothing on the timeline yet')).toBeVisible();
    await page.screenshot({ path: shot('empty') });

    // A task added elsewhere turns the empty state into a timeline.
    await joined;
    const [only] = await seedTasks(scratch, [{ title: 'Unscheduled', status: 'To do' }]);
    await expect(timeline(page)).toBeVisible();
    await expect(page.getByText('Drag across a row to give a task dates')).toBeVisible();
    await expect(page.getByText('0 of 1 scheduled')).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot('none-scheduled') });

    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByPlaceholder('Search tasks…').fill('zzz no such task');
    await expect(page.getByText('No tasks match the current search and filters.')).toBeVisible();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(200);
    await page.screenshot({ path: shot('no-match-dark') });
    expect(only).toBeTruthy();
  });

  test('task pane: collapse sections, fold subtasks, and open a task from its row', async ({ page, scratch }) => {
    const [parent, , other] = await seedTasks(scratch, [
      { title: 'Website relaunch', status: 'In progress', start: dayISO(-3), due: dayISO(9) },
      { title: 'Placeholder', status: 'To do' },
      { title: 'Copy deck', status: 'To do', start: dayISO(2), due: dayISO(5) },
    ]);
    await seedTasks(scratch, [
      { title: 'Hero section', status: 'In progress', start: dayISO(-3), due: dayISO(1), parent },
      { title: 'Pricing page', status: 'To do', start: dayISO(2), due: dayISO(9), parent },
    ]);
    await openGantt(page, await ganttView(scratch, { groupBy: 'status' }));
    const section = (name: string) => timeline(page).getByRole('row', { name: new RegExp(`^${name}, \\d+ tasks?$`) });

    // Subtasks are nested under their parent.
    await expect(paneRow(page, 'Hero section')).toHaveAttribute('aria-level', '3');
    await expect(paneRow(page, 'Website relaunch')).toHaveAttribute('aria-expanded', 'true');
    await page.screenshot({ path: shot('pane-grouped') });
    await paneRow(page, 'Website relaunch').getByRole('button', { name: 'Hide subtasks' }).click();
    await expect(paneRow(page, 'Hero section')).toHaveCount(0);
    await expect(paneRow(page, 'Website relaunch')).toHaveAttribute('aria-expanded', 'false');
    await paneRow(page, 'Website relaunch').getByRole('button', { name: 'Show subtasks' }).click();
    await expect(paneRow(page, 'Pricing page')).toBeVisible();

    // Sections collapse and expand.
    await expect(section('To do')).toHaveAttribute('aria-expanded', 'true');
    await section('To do').click();
    await expect(section('To do')).toHaveAttribute('aria-expanded', 'false');
    await expect(paneRow(page, 'Copy deck')).toHaveCount(0);
    await expect(bar(page, other!)).toHaveCount(0);
    await page.screenshot({ path: shot('pane-collapsed') });
    await section('To do').click();
    await expect(paneRow(page, 'Copy deck')).toBeVisible();
    await expect(bar(page, other!)).toBeVisible();

    // Clicking a row opens the task.
    await paneRow(page, 'Copy deck').getByText('Copy deck', { exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`task=${other}`));
    await expect(page.getByRole('dialog').getByRole('textbox', { name: /title/i }).first()).toHaveValue('Copy deck');
  });

  test('a click on a bar opens its task', async ({ page, scratch }) => {
    const [design] = await seedTasks(scratch, [{ title: 'Design review', status: 'In progress', start: dayISO(-1), due: dayISO(2) }]);
    await openGantt(page, await ganttView(scratch));
    await barBody(page, design!).click();
    await expect(page).toHaveURL(new RegExp(`task=${design}`));
    await expect(page.getByRole('dialog').getByRole('textbox', { name: /title/i }).first()).toHaveValue('Design review');
    // A click is not a drag: the dates stay.
    expect(dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(-1)));
  });

  test('Cmd-click selects bars without opening them, and Escape clears the selection', async ({ page, scratch }) => {
    const [design, build] = await seedTasks(scratch, [
      { title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) },
      { title: 'Build', status: 'To do', start: dayISO(4), due: dayISO(10) },
    ]);
    await openGantt(page, await ganttView(scratch));
    await barBody(page, design!).click({ modifiers: ['ControlOrMeta'] });
    await barBody(page, build!).click({ modifiers: ['ControlOrMeta'] });
    // The bulk bar takes over from there.
    await expect(page.getByText('selected', { exact: true })).toBeVisible();
    await expect(paneRow(page, 'Design')).toHaveAttribute('aria-selected', 'true');
    await expect(paneRow(page, 'Build')).toHaveAttribute('aria-selected', 'true');
    expect(page.url()).not.toContain('task=');
    await page.waitForTimeout(200);
    await page.screenshot({ path: shot('selected-light') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(200);
    await page.screenshot({ path: shot('selected-dark') });
    await page.keyboard.press('Escape');
    await expect(paneRow(page, 'Design')).toHaveAttribute('aria-selected', 'false');
  });

  test('timed dates keep their time of day, and a start-only bar stretches into a range', async ({ page, scratch }) => {
    // Mid-afternoon UTC, so the same calendar day in the demo profiles' zone; no DST change within a week of now.
    const at = (offset: number, h: number, m: number) => {
      const d = new Date();
      return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + offset, h, m)).toISOString();
    };
    const start = at(-1, 14, 30);
    const due = at(2, 18, 0);
    const { data, error } = await db()
      .from('tasks')
      .insert({ list_id: scratch.listId, title: 'Timed', start_at: start, start_all_day: false, due_at: due, due_all_day: false, rank: 'a0', created_by: USERS.alex.id })
      .select('id')
      .single();
    if (error) throw error;
    const timed = data.id as string;
    const [startOnly] = await seedTasks(scratch, [{ title: 'Kickoff', status: 'To do', start: dayISO(1), rank: 'a1' }]);
    await openGantt(page, await ganttView(scratch));

    // Two days later (40px at week zoom), at the same times of day.
    const b = await box(barBody(page, timed));
    await drag(page, { x: b.x + 30, y: b.y + b.height / 2 }, { x: b.x + 70, y: b.y + b.height / 2 });
    await expect.poll(async () => Date.parse((await taskRow(timed)).start_at)).toBe(Date.parse(start) + 2 * 864e5);
    const t = await taskRow(timed);
    expect(Date.parse(t.due_at)).toBe(Date.parse(due) + 2 * 864e5);
    expect(t.start_all_day).toBe(false);
    expect(t.due_all_day).toBe(false);

    // A start date alone draws a one-day bar; pulling its right end out gives it a due date.
    await expect(paneRow(page, 'Kickoff')).toHaveAttribute('aria-label', /Kickoff, Starts /);
    const s = await box(barBody(page, startOnly!));
    expect(s.width).toBeCloseTo(20, 0);
    await bar(page, startOnly!).hover();
    const end = await box(bar(page, startOnly!).locator('[data-part="end"]'));
    await drag(page, { x: end.x + end.width / 2, y: end.y + end.height / 2 }, { x: end.x + end.width / 2 + 60, y: end.y + end.height / 2 });
    await expect.poll(async () => dayOf((await taskRow(startOnly!)).due_at)).toBe(dayOf(dayISO(4)));
    expect(dayOf((await taskRow(startOnly!)).start_at)).toBe(dayOf(dayISO(1)));
    expect((await taskRow(startOnly!)).due_all_day).toBe(true);
    await expect(paneRow(page, 'Kickoff')).toContainText('4d');
  });

  test('someone who can only comment sees the timeline but cannot change it', async ({ browser, scratch }) => {
    const [design, undated] = await seedTasks(scratch, [
      { title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) },
      { title: 'Undated', status: 'To do' },
      { title: 'Build', status: 'To do', start: dayISO(4), due: dayISO(10) },
    ]);
    const { error } = await db().from('access_grants').insert({ workspace_id: scratch.workspaceId, node_id: scratch.spaceId, user_id: USERS.casey.id, perm: 2, created_by: USERS.alex.id });
    expect(error).toBeNull();
    const url = await ganttView(scratch);
    const casey = await pageAs(browser, 'casey');
    await openGantt(casey, url);
    await expect(bar(casey, design!)).toBeVisible();
    // No handles, no connector, no "Add task" row.
    await bar(casey, design!).hover();
    await expect(bar(casey, design!).locator('[data-part]')).toHaveCount(0);
    await expect(timeline(casey).getByRole('button', { name: 'Add task' })).toHaveCount(0);

    // A drag pans instead of moving the bar.
    const b = await box(barBody(casey, design!));
    await drag(casey, { x: b.x + 50, y: b.y + b.height / 2 }, { x: b.x + 110, y: b.y + b.height / 2 });
    await casey.waitForTimeout(400);
    expect(dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(-2)));
    // An undated row only says so.
    const row = await box(paneRow(casey, 'Undated'));
    await casey.mouse.move(b.x + 50, row.y + row.height / 2);
    await expect(timeline(casey).getByText('No dates', { exact: true })).toBeVisible();
    await casey.screenshot({ path: shot('viewer') });
    await drag(casey, { x: b.x + 30, y: row.y + row.height / 2 }, { x: b.x + 110, y: row.y + row.height / 2 });
    await casey.waitForTimeout(400);
    expect((await taskRow(undated!)).due_at).toBeNull();

    // The keyboard says why instead of failing silently.
    await timeline(casey).focus();
    await casey.keyboard.press('Alt+ArrowRight');
    await expect(casey.getByText('You can view this task but not change its dates.')).toBeAttached();
    expect(dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(-2)));

    // Opening still works.
    await barBody(casey, design!).click();
    await expect(casey).toHaveURL(new RegExp(`task=${design}`));
    await casey.context().close();
  });

  test('task list: add a task, resize the pane by dragging or keys, double-click to reset', async ({ page, scratch }) => {
    await seedTasks(scratch, [{ title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) }]);
    await openGantt(page, await ganttView(scratch));

    await timeline(page).getByRole('button', { name: 'Add task' }).click();
    await page.keyboard.type('Write the brief');
    await page.keyboard.press('Enter');
    await expect(paneRow(page, 'Write the brief')).toHaveAttribute('aria-label', 'Write the brief, no dates');
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await db().from('tasks').select('title').eq('list_id', scratch.listId).eq('title', 'Write the brief')).data?.length).toBe(1);

    const sep = page.getByRole('separator', { name: 'Resize task list' });
    await expect(sep).toHaveAttribute('aria-valuenow', '320');
    const s = await box(sep);
    await drag(page, { x: s.x + s.width / 2, y: s.y + 300 }, { x: s.x + s.width / 2 - 100, y: s.y + 300 }, 8);
    await expect(sep).toHaveAttribute('aria-valuenow', '220');
    // Narrower than 300 there is no room for avatars; the duration stays until 220.
    await expect(paneRow(page, 'Design')).toContainText('6d');
    await sep.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(sep).toHaveAttribute('aria-valuenow', '204');
    await expect(paneRow(page, 'Design')).not.toContainText('6d');
    await page.screenshot({ path: shot('pane-narrow') });
    // The width is remembered.
    await page.waitForTimeout(400);
    await page.reload();
    await expect(page.getByRole('separator', { name: 'Resize task list' })).toHaveAttribute('aria-valuenow', '204');
    await page.getByRole('separator', { name: 'Resize task list' }).dblclick();
    await expect(page.getByRole('separator', { name: 'Resize task list' })).toHaveAttribute('aria-valuenow', '320');
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => localStorage.getItem('orbit.gantt.leftWidth'))).toBeNull();
  });

  test('a space timeline groups by list and draws dependencies across lists', async ({ page, scratch }) => {
    const { data: second, error } = await db()
      .from('nodes')
      .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name: 'Second list', rank: 'b0', created_by: USERS.alex.id })
      .select('id')
      .single();
    if (error) throw error;
    const [design, done] = await seedTasks(scratch, [
      { title: 'Design the onboarding flow with a name long enough to run past the bar', status: 'In progress', start: dayISO(-2), due: dayISO(3) },
      { title: 'Research', status: 'Done', start: dayISO(-8), due: dayISO(-4) },
    ]);
    const { data: other } = await db()
      .from('tasks')
      .insert({ list_id: second.id, title: 'Build', start_at: dayISO(5), due_at: dayISO(9), rank: 'a0', created_by: USERS.alex.id })
      .select('id')
      .single();
    await relate(design!, other!.id);
    await openGantt(page, await ganttView(scratch, { groupBy: 'list' }, scratch.spaceId));
    const section = (name: string) => timeline(page).getByRole('row', { name: new RegExp(`^${name}, \\d+ tasks?$`) });
    await expect(section('Second list')).toBeVisible();
    await expect(section('List .*')).toHaveAttribute('aria-label', /, 2 tasks$/);
    // A list name too long for the pane ends in an ellipsis, not a letter cut in half.
    const name = section('List .*').getByText(/^List /);
    expect(await name.evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
    expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    await expect(bar(page, other!.id)).toBeVisible();
    await expect(page.getByRole('button', { name: /blocks Build$/ })).toBeAttached();
    // Done tasks are drawn faded and struck through, with full progress.
    await expect(bar(page, done!)).toHaveClass(/opacity-55/);
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot('space-light') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(200);
    await page.screenshot({ path: shot('space-dark') });

    // Collapsing the second list hides its bar and the arrow into it.
    await section('Second list').click();
    await expect(bar(page, other!.id)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /blocks Build$/ })).toHaveCount(0);
  });

  test('a long list renders a window of rows, and bars far down still drag', async ({ page, scratch }) => {
    const rows = Array.from({ length: 80 }, (_, k) => ({ title: `Row ${k}`, status: 'To do', start: dayISO(-1), due: dayISO(2), rank: `r${String(k).padStart(3, '0')}` }));
    const { data, error } = await db()
      .from('tasks')
      .insert(rows.map((r) => ({ list_id: scratch.listId, title: r.title, status_id: scratch.statuses['To do'], start_at: r.start, due_at: r.due, rank: r.rank, created_by: USERS.alex.id })))
      .select('id, title');
    if (error) throw error;
    const id = data.find((r) => r.title === 'Row 70')!.id as string;
    await openGantt(page, await ganttView(scratch));
    expect(await timeline(page).getByRole('row').count()).toBeLessThan(60);
    await timeline(page).focus();
    await page.keyboard.press('End');
    await expect(paneRow(page, 'Row 79')).toBeInViewport();
    await bar(page, id).scrollIntoViewIfNeeded();
    const b = await box(barBody(page, id));
    await drag(page, { x: b.x + 30, y: b.y + b.height / 2 }, { x: b.x + 70, y: b.y + b.height / 2 });
    await expect.poll(async () => dayOf((await taskRow(id)).start_at)).toBe(dayOf(dayISO(1)));
    expect(dayOf((await taskRow(id)).due_at)).toBe(dayOf(dayISO(4)));
  });

  test('visual tour: grouped sections, subtasks, dependencies and zoom in light, dark and at phone width', async ({ page, scratch }) => {
    const [web, , copy, launch] = await seedTasks(scratch, [
      { title: 'Website relaunch', status: 'In progress', start: dayISO(-3), due: dayISO(9), assignees: ['alex', 'sam'] },
      { title: 'Write the brief', status: 'To do' },
      { title: 'Copy deck', status: 'To do', start: dayISO(2), due: dayISO(5), assignees: ['jordan'] },
      { title: 'Launch', status: 'To do', due: dayISO(12) },
      { title: 'Research', status: 'Done', start: dayISO(-9), due: dayISO(-4) },
    ]);
    const [hero, pricing] = await seedTasks(scratch, [
      { title: 'Hero section', status: 'Done', start: dayISO(-3), due: dayISO(1), parent: web },
      { title: 'Pricing page', status: 'In progress', start: dayISO(2), due: dayISO(9), parent: web },
    ]);
    await relate(hero!, pricing!);
    await relate(pricing!, launch!);
    // Pricing starts before the copy is done: drawn red.
    await relate(copy!, pricing!);
    await openGantt(page, await ganttView(scratch, { groupBy: 'status' }));
    await expect(page.getByRole('button', { name: 'Copy deck blocks Pricing page, starts too early' })).toBeAttached();

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 1360, height: 860 });
      await page.getByRole('button', { name: 'Week', exact: true }).click();
      await page.getByRole('button', { name: 'Today', exact: true }).click();
      await page.waitForTimeout(500);
      await page.screenshot({ path: shot(`tour-${scheme}`) });

      // The cue on a row without dates, then a bar mid-drag with its tip.
      const c = await box(barBody(page, copy!));
      const row = await box(paneRow(page, 'Write the brief'));
      await page.mouse.move(c.x + 30, row.y + row.height / 2);
      await expect(timeline(page).getByText('Drag to set dates')).toBeVisible();
      await page.screenshot({ path: shot(`tour-${scheme}-hint`) });
      await page.mouse.move(c.x + 30, c.y + c.height / 2);
      await page.mouse.down();
      for (let i = 1; i <= 6; i++) await page.mouse.move(c.x + 30 + i * 8, c.y + c.height / 2);
      await expect(page.getByText(/ · 4 days$/)).toBeVisible();
      await page.screenshot({ path: shot(`tour-${scheme}-drag`) });
      await page.keyboard.press('Escape');
      await page.mouse.up();

      for (const zoom of ['Day', 'Quarter'] as const) {
        await page.getByRole('button', { name: zoom, exact: true }).click();
        await page.waitForTimeout(400);
        await page.screenshot({ path: shot(`tour-${scheme}-${zoom.toLowerCase()}`) });
      }

      await page.getByRole('button', { name: 'Week', exact: true }).click();
      await page.setViewportSize({ width: 375, height: 812 });
      await page.getByRole('button', { name: 'Today', exact: true }).click();
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
      // The narrow pane shortens a section's pill with an ellipsis instead of cutting it off.
      const section = timeline(page).getByRole('row', { name: /^In progress, 3 tasks$/ });
      const label = section.getByText('In progress', { exact: true });
      expect(await label.evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
      expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
      const count = await box(section.getByText('3', { exact: true }));
      expect(count.x + count.width).toBeLessThanOrEqual((await box(section)).x + (await box(section)).width);
      await page.screenshot({ path: shot(`tour-${scheme}-375`) });
    }
    // Nothing was saved by the cancelled drags.
    expect(dayOf((await taskRow(copy!)).start_at)).toBe(dayOf(dayISO(2)));
  });

  test('phone width: the pane narrows and the timeline still works', async ({ page, scratch }) => {
    const [design, build] = await seedTasks(scratch, [
      { title: 'Design the onboarding flow end to end', status: 'In progress', start: dayISO(-2), due: dayISO(3) },
      { title: 'Build', status: 'To do', start: dayISO(4), due: dayISO(10) },
      { title: 'Launch', status: 'To do', due: dayISO(12) },
      { title: 'Backlog idea', status: 'To do' },
    ]);
    await relate(design!, build!);
    await page.setViewportSize({ width: 375, height: 812 });
    await openGantt(page, await ganttView(scratch));
    await expect(bar(page, design!)).toBeVisible();
    // No sideways scroll on the page itself; only the timeline scrolls.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot('mobile-light') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(200);
    await page.screenshot({ path: shot('mobile-dark') });

    // The dependency popover fits on a phone, and its names open the tasks.
    const b = await box(barBody(page, build!));
    await page.mouse.click(b.x - 9, b.y + b.height / 2);
    const pop = page.getByRole('dialog');
    await expect(pop.getByText('must finish before')).toBeVisible();
    await page.waitForTimeout(300);
    const p = await box(pop);
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.x + p.width).toBeLessThanOrEqual(375);
    await page.screenshot({ path: shot('mobile-popover-dark') });
    await pop.getByRole('button', { name: 'Build', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`task=${build}`));
  });
});
