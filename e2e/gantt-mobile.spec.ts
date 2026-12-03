/**
 * Gantt on a phone (run with --project=mobile): a tap opens a task, a swipe scrolls the timeline
 * without moving anything, and a long press picks a bar up so it can be dragged to new dates.
 */
import type { CDPSession, Page } from '@playwright/test';

import { expect, listUrl, test } from './support/test';
import { dayISO, db, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS } from './support/env';

const shot = (name: string) => `${process.env.GANTT_SHOTS ?? 'test-results'}/qa-gantt-${name}.png`;

async function ganttView(s: Scratch): Promise<string> {
  const { data, error } = await db()
    .from('views')
    .insert({ workspace_id: s.workspaceId, node_id: s.listId, scope: 'node', type: 'gantt', name: 'Timeline', config: { v: 1, groupBy: 'none', ganttZoom: 'week', showSubtasks: 'nested', showClosed: true }, owner_id: USERS.alex.id, rank: 'a0' })
    .select('id')
    .single();
  if (error) throw error;
  return `${listUrl(s)}/${data.id}`;
}

const dayOf = (iso: string | null) => iso?.slice(0, 10) ?? null;
const barBody = (page: Page, id: string) => page.locator(`[data-gantt-bar][data-gantt-task="${id}"] > div`).first();

/** One finger: down at `from`, optionally hold, then move to `to` in small steps and lift. */
async function touchDrag(cdp: CDPSession, from: { x: number; y: number }, to: { x: number; y: number }, holdMs: number) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
  if (holdMs) await new Promise((r) => setTimeout(r, holdMs));
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }] });
    await new Promise((r) => setTimeout(r, 16));
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('phone: swipe scrolls, a long press drags a bar, a tap opens the task', async ({ page, scratch }) => {
  const [design] = await seedTasks(scratch, [
    { title: 'Design', status: 'In progress', start: dayISO(-2), due: dayISO(3) },
    { title: 'Build', status: 'To do', start: dayISO(4), due: dayISO(10) },
  ]);
  await page.goto(await ganttView(scratch));
  const grid = page.getByRole('treegrid');
  await expect(barBody(page, design!)).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: shot('phone') });
  const cdp = await page.context().newCDPSession(page);

  // A quick swipe across a bar scrolls the timeline and leaves the dates alone.
  const b = (await barBody(page, design!).boundingBox())!;
  const y = b.y + b.height / 2;
  const before = await grid.evaluate((el) => el.scrollLeft);
  await touchDrag(cdp, { x: b.x + 50, y }, { x: b.x - 30, y }, 0);
  await expect.poll(() => grid.evaluate((el) => el.scrollLeft)).toBeGreaterThan(before + 20);
  await page.waitForTimeout(300);
  expect(dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(-2)));

  // Long press, then drag two days later.
  const c = (await barBody(page, design!).boundingBox())!;
  await touchDrag(cdp, { x: c.x + 50, y: c.y + c.height / 2 }, { x: c.x + 90, y: c.y + c.height / 2 }, 450);
  await expect.poll(async () => dayOf((await taskRow(design!)).start_at)).toBe(dayOf(dayISO(0)));
  expect(dayOf((await taskRow(design!)).due_at)).toBe(dayOf(dayISO(5)));

  // A tap opens the task.
  const d = (await barBody(page, design!).boundingBox())!;
  await page.touchscreen.tap(d.x + 40, d.y + d.height / 2);
  await expect(page).toHaveURL(new RegExp(`task=${design}`));
});
