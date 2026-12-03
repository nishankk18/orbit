/**
 * Calendar on a real touch phone (run with --project=mobile, a Pixel 7): taps pick a day and open
 * tasks, finger swipes change the month or week, a vertical swipe does not, and nothing on the
 * phone layout can be dragged. calendar.spec.ts covers the same layout with a mouse at 375px.
 */
import { writeFile } from 'node:fs/promises';

import type { CDPSession, Page } from '@playwright/test';
import { generateNKeysBetween } from 'fractional-indexing';

import { db, type Scratch } from './support/db';
import { USERS } from './support/env';
import { expect, test } from './support/test';

test.skip(({ isMobile }) => !isMobile, 'touch phone only: run with --project=mobile');

const TZ = 'America/New_York';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const todayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
function parts(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  return { y: y!, m: m! - 1, d: d! };
}
function addDays(key: string, n: number): string {
  const { y, m, d } = parts(key);
  return new Date(Date.UTC(y, m, d + n)).toISOString().slice(0, 10);
}
const weekday = (key: string) => new Date(`${key}T00:00:00Z`).getUTCDay() || 7;
const longDay = (key: string) => `${DAYS[weekday(key) - 1]}, ${MONTHS[parts(key).m]} ${parts(key).d}`;
const monthTitle = (y: number, m: number) => {
  const d = new Date(Date.UTC(y, m, 1));
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
const allDay = (key: string) => `${key}T00:00:00.000Z`;

async function shot(page: Page, name: string) {
  const buf = await page.screenshot({ path: `test-results/qa-calendar-touch-${name}.png` });
  if (process.env.CAL_SHOTS) await writeFile(`${process.env.CAL_SHOTS}/qa-calendar-touch-${name}.png`, buf);
}

async function openCalendar(page: Page, scratch: Scratch, tasks: { title: string; due?: string; start?: string }[]) {
  const ranks = generateNKeysBetween(null, null, tasks.length);
  if (tasks.length) {
    const { error } = await db()
      .from('tasks')
      .insert(tasks.map((t, i) => ({ list_id: scratch.listId, title: t.title, due_at: t.due ?? null, start_at: t.start ?? null, rank: ranks[i]!, created_by: USERS.alex.id })));
    if (error) throw error;
  }
  const { data, error } = await db()
    .from('views')
    .insert({ workspace_id: scratch.workspaceId, node_id: scratch.listId, type: 'calendar', name: 'Calendar', config: { v: 1, dateField: 'due_at', calendarMode: 'month', showClosed: true }, owner_id: USERS.alex.id, rank: 'a0' })
    .select('id')
    .single();
  if (error) throw error;
  await page.goto(`/w/${scratch.slug}/n/${scratch.listId}/${data.id}`);
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
}

/** One finger from `from`, `dx`/`dy` pixels, in small steps. */
async function swipe(cdp: CDPSession, from: { x: number; y: number }, dx: number, dy = 0) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
  for (let i = 1; i <= 8; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (dx * i) / 8, y: from.y + (dy * i) / 8 }] });
    await new Promise((r) => setTimeout(r, 16));
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('touch: tap a day for its agenda, tap a task to open it, add one there', async ({ page, scratch }) => {
  const t = todayKey();
  const d = addDays(t, 3);
  await openCalendar(page, scratch, [
    { title: 'Touch review', due: allDay(d) },
    { title: 'Touch span', start: allDay(addDays(d, -1)), due: allDay(addDays(d, 1)) },
    { title: 'Touch backlog' },
  ]);
  const title = page.getByRole('heading', { level: 2 });
  await expect(title).toHaveText(monthTitle(parts(t).y, parts(t).m));
  await expect(page.getByRole('region', { name: `Tasks on ${longDay(t)}` }).getByRole('heading')).toHaveText(`Today · ${longDay(t)}`);
  // Nothing on a phone is draggable: a finger drag scrolls or swipes instead.
  await expect(page.getByRole('region', { name: 'Calendar' }).locator('[draggable="true"]')).toHaveCount(0);

  // Six weeks always reach a few days into the next month, so three days on is in the grid.
  const day = page.locator(`button[data-day="${d}"]`);
  await expect(day).toHaveAccessibleName(`${longDay(d)}, 2 tasks`);
  await day.tap();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  const agenda = page.getByRole('region', { name: `Tasks on ${longDay(d)}` });
  await expect(agenda.getByRole('button', { name: /^Touch (review|span), / })).toHaveCount(2);
  await shot(page, 'agenda-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  await shot(page, 'agenda-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  await agenda.getByRole('button', { name: 'Add' }).tap();
  await page.getByPlaceholder('Task name, then Enter').fill('Added by touch');
  await page.getByPlaceholder('Task name, then Enter').press('Enter');
  await expect(agenda.getByRole('button', { name: /^Added by touch, / })).toBeVisible();
  await shot(page, 'agenda-adding');
  // The row shows optimistically; the insert lands a moment later.
  await expect
    .poll(async () => {
      const { data } = await db().from('tasks').select('due_at').eq('list_id', scratch.listId).eq('title', 'Added by touch').maybeSingle();
      return data?.due_at ? new Date(data.due_at).toISOString() : null;
    })
    .toBe(allDay(d));

  // Regression: with the empty input still open, this tap blurred it, the input closed and pulled
  // the rows up from under the finger, and the tap opened nothing.
  await agenda.getByRole('button', { name: /^Touch review, / }).tap();
  await expect(page).toHaveURL(/[?&]task=/);
  await expect(page.getByRole('dialog').getByRole('textbox', { name: /title/i }).first()).toHaveValue('Touch review');
  await page.goBack();
  await expect(page).not.toHaveURL(/[?&]task=/);

  // Unscheduled covers the calendar on a phone and closes again.
  await page.getByRole('button', { name: /^Unscheduled tasks, 1$/ }).tap();
  const panel = page.getByRole('complementary', { name: 'Unscheduled tasks' });
  await expect(panel.getByRole('button', { name: 'Touch backlog' })).toBeVisible();
  await shot(page, 'unscheduled');
  await panel.getByRole('button', { name: 'Close unscheduled tasks' }).tap();
  await expect(panel).toHaveCount(0);
});

test('touch: a sideways swipe changes the month or week, a vertical one does not', async ({ page, scratch }) => {
  const t = todayKey();
  await openCalendar(page, scratch, [{ title: 'Swipe anchor', due: allDay(t) }]);
  const cdp = await page.context().newCDPSession(page);
  const title = page.getByRole('heading', { level: 2 });
  const { y, m } = parts(t);
  const grid = await page.locator('button[data-day]').nth(17).boundingBox();
  const at = { x: grid!.x + grid!.width / 2, y: grid!.y + grid!.height / 2 };

  await swipe(cdp, { x: at.x + 80, y: at.y }, -160);
  await expect(title).toHaveText(monthTitle(y, m + 1));
  await swipe(cdp, { x: at.x - 80, y: at.y }, 160);
  await expect(title).toHaveText(monthTitle(y, m));
  // Mostly vertical: a scroll, not a month change.
  await swipe(cdp, { x: at.x, y: at.y - 60 }, 70, 140);
  await page.waitForTimeout(300);
  await expect(title).toHaveText(monthTitle(y, m));

  await page.getByRole('button', { name: 'Week', exact: true }).tap();
  await expect(page.locator('button[data-day]')).toHaveCount(7);
  await expect(page.locator(`button[data-day="${t}"]`)).toBeVisible();
  const row = await page.locator('button[data-day]').nth(3).boundingBox();
  await swipe(cdp, { x: row!.x + 100, y: row!.y + row!.height / 2 }, -160);
  // The selected day follows a week on, so its agenda stays in the row.
  await expect(page.locator(`button[data-day="${addDays(t, 7)}"]`)).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'week-swiped');
  await page.getByRole('button', { name: 'Today', exact: true }).tap();
  await expect(page.locator(`button[data-day="${t}"]`)).toHaveAttribute('aria-pressed', 'true');
});
