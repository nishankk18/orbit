/**
 * Calendar view end to end: tasks on their days in the viewer's profile zone (America/New_York
 * for the demo users), spans, "+N more", navigation and shortcuts, week time grid, drag to
 * reschedule (month, week, Unscheduled panel), click to create, weekends, and the phone layout.
 */
import { writeFile } from 'node:fs/promises';

import type { Locator, Page } from '@playwright/test';
import { generateNKeysBetween } from 'fractional-indexing';

import { db, taskRow, type Scratch } from './support/db';
import { USERS } from './support/env';
import { expect, pageAs, test } from './support/test';

// ---------------------------------------------------------------------------------------------
// Dates (the profile zone, not the browser's)
// ---------------------------------------------------------------------------------------------

const TZ = 'America/New_York';
const PX_PER_MIN = 48 / 60;

function keyIn(tz: string, at = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}
const todayKey = () => keyIn(TZ);
function parts(key: string) {
  const [y, m, d] = key.split('-').map(Number);
  return { y: y!, m: m! - 1, d: d! };
}
function addDays(key: string, n: number): string {
  const { y, m, d } = parts(key);
  return new Date(Date.UTC(y, m, d + n)).toISOString().slice(0, 10);
}
/** 1 = Monday ... 7 = Sunday. */
function weekday(key: string): number {
  const { y, m, d } = parts(key);
  return new Date(Date.UTC(y, m, d)).getUTCDay() || 7;
}
const mondayOf = (key: string) => addDays(key, 1 - weekday(key));
/**
 * The Monday of the week holding the 15th of this month. That week and the next are always in the
 * month grid, whatever today is, so tests that drag across a week stay on screen.
 */
const midMonday = () => mondayOf(`${todayKey().slice(0, 8)}15`);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const longDay = (key: string) => `${DAYS[weekday(key) - 1]}, ${MONTHS[parts(key).m]} ${parts(key).d}`;
const monthTitle = (key: string) => `${MONTHS[parts(key).m]} ${parts(key).y}`;

function offsetMin(utcMs: number, tz: string): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(utcMs)
      .map((x) => [x.type, x.value]),
  );
  return (Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!) - utcMs) / 60_000;
}
/** The instant of a wall-clock time on a day in New York. */
function nyISO(key: string, h: number, min = 0): string {
  const { y, m, d } = parts(key);
  const guess = Date.UTC(y, m, d, h, min);
  let ts = guess - offsetMin(guess, TZ) * 60_000;
  ts = guess - offsetMin(ts, TZ) * 60_000;
  return new Date(ts).toISOString();
}
const allDay = (key: string) => `${key}T00:00:00.000Z`;
const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);

// ---------------------------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------------------------

type CalTask = { title: string; due?: string | null; dueAllDay?: boolean; start?: string | null; startAllDay?: boolean; estimate?: number; status?: string };

async function seed(scratch: Scratch, tasks: CalTask[]): Promise<string[]> {
  // Real rank keys: the app builds new ranks after the last one, and a malformed key ("a000" ends
  // in a zero) would make that throw, so a create from the calendar would silently do nothing.
  const ranks = generateNKeysBetween(null, null, tasks.length);
  const { data, error } = await db()
    .from('tasks')
    .insert(
      tasks.map((t, i) => ({
        list_id: scratch.listId,
        title: t.title,
        status_id: scratch.statuses[t.status ?? 'To do'] ?? null,
        due_at: t.due ?? null,
        due_all_day: t.dueAllDay ?? true,
        start_at: t.start ?? null,
        start_all_day: t.startAllDay ?? true,
        estimate_min: t.estimate ?? null,
        rank: ranks[i]!,
        created_by: USERS.alex.id,
      })),
    )
    .select('id, title');
  if (error) throw error;
  return tasks.map((t) => data.find((r) => r.title === t.title)!.id);
}

async function calendarView(scratch: Scratch, config: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await db()
    .from('views')
    .insert({
      workspace_id: scratch.workspaceId,
      node_id: scratch.listId,
      type: 'calendar',
      name: 'Calendar',
      config: { v: 1, dateField: 'due_at', calendarMode: 'month', showSubtasks: 'separate', showClosed: true, ...config },
      owner_id: USERS.alex.id,
      rank: 'a0',
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id;
}

async function openCalendar(page: Page, scratch: Scratch, config: Record<string, unknown> = {}): Promise<string> {
  const viewId = await calendarView(scratch, config);
  await page.goto(`/w/${scratch.slug}/n/${scratch.listId}/${viewId}`);
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  return viewId;
}

async function tasksTitled(scratch: Scratch, title: string) {
  const { data, error } = await db().from('tasks').select('*').eq('list_id', scratch.listId).eq('title', title);
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------------------------------------
// Page helpers
// ---------------------------------------------------------------------------------------------

/** Screenshots for visual QA. CAL_SHOTS keeps a copy elsewhere, since parallel runs clear test-results. */
async function shot(page: Page, name: string) {
  const buf = await page.screenshot({ path: `test-results/qa-calendar-${name}.png` });
  if (process.env.CAL_SHOTS) await writeFile(`${process.env.CAL_SHOTS}/qa-calendar-${name}.png`, buf);
}

/** Light, dark and (unless skipped) 375px wide; leaves the page light at its desktop size. */
async function shots(page: Page, name: string, opts: { phone?: boolean } = {}) {
  await shot(page, `${name}-light`);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400); // cells ease their colours
  await shot(page, `${name}-dark`);
  await page.emulateMedia({ colorScheme: 'light' });
  if (opts.phone === false) return;
  const size = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(400);
  await shot(page, `${name}-375`);
  if (size) await page.setViewportSize(size);
  await page.waitForTimeout(200);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A task chip, bar or block, by the start of its accessible name. */
const task = (page: Page, title: string) => page.getByRole('button', { name: new RegExp(`^${escapeRe(title)}, `) });
const dayCell = (page: Page, key: string) => page.locator(`[data-day="${key}"]`);
const dayColumn = (page: Page, key: string) => page.getByRole('group', { name: longDay(key), exact: true });

async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error('not visible');
  return b;
}

async function expectStartsIn(chip: Locator, cell: Locator) {
  const c = await box(chip);
  const d = await box(cell);
  expect(c.x).toBeGreaterThanOrEqual(d.x - 1);
  expect(c.x).toBeLessThan(d.x + d.width / 2);
  expect(c.y).toBeGreaterThan(d.y);
}

/** The chip sits over the day cell: its middle is inside the cell's columns and below its top. */
async function expectOver(chip: Locator, cell: Locator) {
  const c = await box(chip);
  const d = await box(cell);
  const mid = c.x + c.width / 2;
  expect(mid).toBeGreaterThan(d.x);
  expect(mid).toBeLessThan(d.x + d.width);
  expect(c.y).toBeGreaterThan(d.y);
  expect(c.y + c.height).toBeLessThanOrEqual(d.y + d.height + 1);
}

/** Step the month grid to the month holding `key` with the Previous/Next buttons. */
async function gotoMonth(page: Page, key: string) {
  const now = parts(todayKey());
  const to = parts(key);
  const diff = (to.y - now.y) * 12 + (to.m - now.m);
  for (let i = 0; i < Math.abs(diff); i++) await page.getByRole('button', { name: diff > 0 ? 'Next month' : 'Previous month' }).click();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(monthTitle(key));
}

async function switchMode(page: Page, mode: 'Month' | 'Week') {
  await page.getByRole('button', { name: mode, exact: true }).click();
  await expect(page.getByRole('button', { name: mode, exact: true })).toHaveAttribute('aria-pressed', 'true');
}

type Point = { x: number; y: number };

/**
 * Press, move in small steps the way a hand does, and (unless `hold`) release. Playwright's
 * dragTo jumps straight to the target, which skips the frames where the calendar reacts to the
 * drag (a popover stepping aside, the hover preview).
 */
async function dragSteps(page: Page, from: Point, to: Point, opts: { hold?: boolean } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
    await page.waitForTimeout(16);
  }
  if (!opts.hold) await page.mouse.up();
}

/** Where two boxes overlap, or null. */
function overlap(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return r > x && bottom > y ? { x, y, width: r - x, height: bottom - y } : null;
}

// ---------------------------------------------------------------------------------------------
// Month
// ---------------------------------------------------------------------------------------------

test.describe('in a browser on Tokyo time', () => {
  // The browser's zone differs from the profile's: days must follow the profile.
  test.use({ timezoneId: 'Asia/Tokyo' });

  test('month grid puts tasks on their days in the profile time zone and highlights today', async ({ page, scratch }) => {
    const t = todayKey();
    const d1 = addDays(t, 1);
    await seed(scratch, [
      // 11:30pm in New York is the next day in UTC and in Tokyo.
      { title: 'Late call', due: nyISO(d1, 23, 30), dueAllDay: false },
      { title: 'Morning standup', due: nyISO(d1, 9, 0), dueAllDay: false },
      { title: 'All-day review', due: allDay(addDays(t, 2)) },
      { title: 'Due today', due: allDay(t) },
    ]);
    await openCalendar(page, scratch);

    await expect(page.getByRole('heading', { name: monthTitle(t) })).toBeVisible();
    // Today: one cell, marked current and labelled as today.
    await expect(page.locator('[aria-current="date"]')).toHaveAttribute('data-day', t);
    await expect(dayCell(page, t)).toHaveAccessibleName(new RegExp(`^${longDay(t)}, today, 1 task`));

    await expect(task(page, 'Late call')).toContainText('11:30pm');
    await expect(task(page, 'Morning standup')).toContainText('9am');
    await expectOver(task(page, 'Late call'), dayCell(page, d1));
    await expectOver(task(page, 'Morning standup'), dayCell(page, d1));
    await expectOver(task(page, 'All-day review'), dayCell(page, addDays(t, 2)));
    await expectOver(task(page, 'Due today'), dayCell(page, t));
    // Timed tasks come after all-day ones and in time order.
    const late = await box(task(page, 'Late call'));
    const early = await box(task(page, 'Morning standup'));
    expect(early.y).toBeLessThan(late.y);
    await expect(dayCell(page, d1)).toHaveAccessibleName(new RegExp(`^${longDay(d1)}, 2 tasks`));

    await shots(page, 'month');
  });

  test('week grid and click-to-create use profile-zone times', async ({ page, scratch }) => {
    const t = todayKey();
    await seed(scratch, [{ title: 'Nine in New York', due: nyISO(t, 9, 0), dueAllDay: false, estimate: 60 }]);
    await openCalendar(page, scratch, { calendarMode: 'week' });
    const col = dayColumn(page, t);
    const colBox = await box(col);
    expect(Math.round((await box(task(page, 'Nine in New York'))).y - colBox.y)).toBe(9 * 60 * PX_PER_MIN);

    await col.click({ position: { x: 20, y: (16 * 60 + 40) * PX_PER_MIN } });
    await expect(page.getByText(/New task · .*, 4:30pm/)).toBeVisible();
    await page.getByPlaceholder('Task name, then Enter').fill('Tokyo slot task');
    await page.getByPlaceholder('Task name, then Enter').press('Enter');
    await expect.poll(async () => (await tasksTitled(scratch, 'Tokyo slot task')).length).toBe(1);
    expect(iso((await tasksTitled(scratch, 'Tokyo slot task'))[0]!.due_at)).toBe(nyISO(t, 16, 30));
  });
});

test('a drag across the end of daylight saving time keeps the wall-clock time', async ({ page, scratch }) => {
  // New York leaves daylight saving time on Sunday, November 1, 2026: Friday 9:30am EDT moved to
  // Monday must be 9:30am EST, which is three days and one hour later in absolute time.
  const from = '2026-10-30';
  const to = '2026-11-02';
  test.skip(todayKey() > '2026-10-31', 'the fixed dates are in the past by now');
  const [id] = await seed(scratch, [{ title: 'Across the change', due: nyISO(from, 9, 30), dueAllDay: false }]);
  await openCalendar(page, scratch);
  await gotoMonth(page, from);
  await task(page, 'Across the change').dragTo(dayCell(page, to), { targetPosition: { x: 30, y: 70 } });
  await expect.poll(async () => iso((await taskRow(id!)).due_at)).toBe('2026-11-02T14:30:00.000Z');
  expect(nyISO(from, 9, 30)).toBe('2026-10-30T13:30:00.000Z');
  await expect(task(page, 'Across the change')).toContainText('9:30am');
});

test('someone who can only view sees the calendar but cannot change it', async ({ browser, scratch }) => {
  const day = addDays(midMonday(), 1);
  await seed(scratch, [{ title: 'Read only task', due: allDay(day) }, { title: 'Undated read only' }]);
  const viewId = await calendarView(scratch);
  const { error } = await db().from('access_grants').insert({ workspace_id: scratch.workspaceId, node_id: scratch.spaceId, user_id: USERS.casey.id, perm: 1, created_by: USERS.alex.id });
  if (error) throw error;
  const casey = await pageAs(browser, 'casey');
  await casey.goto(`/w/${scratch.slug}/n/${scratch.listId}/${viewId}`);
  await expect(task(casey, 'Read only task')).toBeVisible();
  await expect(task(casey, 'Read only task')).not.toHaveAttribute('draggable', 'true');
  await expect(task(casey, 'Read only task')).not.toHaveAttribute('aria-keyshortcuts', /Alt/);
  // Days are not buttons and clicking one opens nothing.
  await expect(dayCell(casey, day)).toHaveAttribute('role', 'group');
  await dayCell(casey, addDays(day, 1)).click({ position: { x: 40, y: 80 } });
  await expect(casey.getByPlaceholder('Task name, then Enter')).toHaveCount(0);
  await casey.getByRole('button', { name: /^Unscheduled tasks, / }).click();
  const panel = casey.getByRole('complementary', { name: 'Unscheduled tasks' });
  await expect(panel.getByRole('button', { name: 'Undated read only' })).not.toHaveAttribute('draggable', 'true');
  await expect(panel.getByRole('button', { name: 'Add a task without a date' })).toHaveCount(0);
  await switchMode(casey, 'Week');
  await expect(casey.locator('[data-add-day]')).toHaveCount(0);
  await casey.context().close();
});

test('multi-day tasks are bars across their days, continuing into the next week', async ({ page, scratch }) => {
  const mon = midMonday();
  await seed(scratch, [
    { title: 'Three day span', start: allDay(mon), due: allDay(addDays(mon, 2)) },
    { title: 'Weekend crossing', start: allDay(addDays(mon, 4)), due: allDay(addDays(mon, 8)) },
    { title: 'Single day', due: allDay(addDays(mon, 1)) },
  ]);
  await openCalendar(page, scratch);

  const span = task(page, 'Three day span');
  await expect(span).toHaveCount(1);
  await expect(span).toHaveAccessibleName(/Three day span, \w+ \d+ – \w+ \d+/);
  const bar = await box(span);
  const first = await box(dayCell(page, mon));
  const third = await box(dayCell(page, addDays(mon, 2)));
  expect(bar.x).toBeLessThan(first.x + 8);
  expect(bar.x + bar.width).toBeGreaterThan(third.x + third.width - 8);
  // Bars sit above single-day chips on the days they share.
  expect(bar.y).toBeLessThan((await box(task(page, 'Single day'))).y);

  // Friday to Tuesday: one piece in each week row.
  const crossing = task(page, 'Weekend crossing');
  await expect(crossing).toHaveCount(2);
  await expectStartsIn(crossing.first(), dayCell(page, addDays(mon, 4)));
  expect((await box(crossing.first())).x + (await box(crossing.first())).width).toBeGreaterThan((await box(dayCell(page, addDays(mon, 6)))).x + 50);
  await expectStartsIn(crossing.last(), dayCell(page, addDays(mon, 7)));
  await expectOver(crossing.last(), dayCell(page, addDays(mon, 7)));

  // With weekends hidden it still reads as one bar per week, across the gap.
  await page.getByRole('switch', { name: 'Show weekends' }).click();
  await expect(dayCell(page, addDays(mon, 5))).toHaveCount(0);
  await expect(crossing).toHaveCount(2);
  await expectStartsIn(crossing.first(), dayCell(page, addDays(mon, 4)));
  await expectStartsIn(crossing.last(), dayCell(page, addDays(mon, 7)));
  await shots(page, 'spans', { phone: false });
});

test('"+N more" lists the whole day and opens a task', async ({ page, scratch }) => {
  const day = addDays(midMonday(), 2);
  const titles = Array.from({ length: 7 }, (_, i) => `Busy ${i + 1}`);
  await seed(scratch, titles.map((title) => ({ title, due: allDay(day) })));
  await openCalendar(page, scratch);

  const more = page.getByRole('button', { name: new RegExp(`^\\d+ more tasks on ${longDay(day)}$`) });
  await expect(more).toBeVisible();
  const shown = await page.getByRole('button', { name: /^Busy \d, / }).count();
  const hidden = Number((await more.textContent())!.match(/\d+/)![0]);
  expect(shown).toBeGreaterThan(0);
  expect(shown + hidden).toBe(7);
  await expectOver(more, dayCell(page, day));

  await more.click();
  const list = page.getByRole('group', { name: `Tasks on ${longDay(day)}` });
  await expect(list.getByRole('button', { name: /^Busy \d, / })).toHaveCount(7);
  await shots(page, 'more-popover', { phone: false });

  // Add from the popover: the new task lands on that day.
  await page.getByRole('button', { name: 'Add a task on this day' }).click();
  await page.getByPlaceholder('Task name').fill('Added in popover');
  await page.getByPlaceholder('Task name').press('Enter');
  await expect.poll(async () => (await tasksTitled(scratch, 'Added in popover'))[0]?.due_at ?? null).not.toBeNull();
  const [added] = await tasksTitled(scratch, 'Added in popover');
  expect(iso(added!.due_at)).toBe(allDay(day));
  expect(added!.due_all_day).toBe(true);
  await expect(list.getByRole('button', { name: /^Added in popover, / })).toBeVisible();

  // With the (now empty) input still open, a click on a task opens it. The input used to sit above
  // the list, so the press that blurred it pulled the rows up and the click landed on another one.
  await expect(page.getByPlaceholder('Task name')).toBeFocused();
  await list.getByRole('button', { name: /^Busy 6, / }).click();
  await expect(page).toHaveURL(/[?&]task=/);
  await expect(page.getByRole('dialog').getByRole('textbox', { name: /title/i }).first()).toHaveValue('Busy 6');
});

test('a task dragged out of "+N more" can land on a day the list was covering', async ({ page, scratch }) => {
  // Regression: the popover's positioning wrapper kept catching the pointer after the list faded
  // out for the drag, so the days underneath never took the drop and the task stayed put.
  const day = addDays(midMonday(), 2);
  const target = addDays(day, 7);
  const titles = Array.from({ length: 7 }, (_, i) => `Stack ${i + 1}`);
  const ids = await seed(scratch, titles.map((title) => ({ title, due: allDay(day) })));
  await openCalendar(page, scratch);

  await page.getByRole('button', { name: new RegExp(`^\\d+ more tasks on ${longDay(day)}$`) }).click();
  const list = page.getByRole('group', { name: `Tasks on ${longDay(day)}` });
  const row = list.getByRole('button', { name: /^Stack 7, / });
  await expect(row).toBeVisible();
  await page.waitForTimeout(300); // the open animation

  // A point on next week's cell that the popover sits on top of.
  const spot = overlap(await box(list), await box(dayCell(page, target)));
  expect(spot, 'the popover should cover part of the target day').not.toBeNull();
  const to = { x: spot!.x + spot!.width / 2, y: spot!.y + spot!.height / 2 };
  const r = await box(row);
  await dragSteps(page, { x: r.x + 40, y: r.y + r.height / 2 }, to, { hold: true });
  // Mid-drag the list is out of the way and the day under the pointer lights up.
  await expect(dayCell(page, target)).toHaveClass(/bg-accent-soft/);
  await page.mouse.up();

  await expect.poll(async () => iso((await taskRow(ids[6]!)).due_at)).toBe(allDay(target));
  await expect(list).toHaveCount(0);
  await expectOver(task(page, 'Stack 7'), dayCell(page, target));
  // The popover can open again afterwards and still takes clicks.
  await page.getByRole('button', { name: new RegExp(`^\\d+ more tasks on ${longDay(day)}$`) }).click();
  await list.getByRole('button', { name: /^Stack 6, / }).click();
  await expect(page).toHaveURL(/[?&]task=/);
});

test('previous, next and today, by button and by keyboard', async ({ page, scratch }) => {
  const t = todayKey();
  await seed(scratch, [{ title: 'Anchor task', due: allDay(t) }]);
  await openCalendar(page, scratch);
  const title = page.getByRole('heading', { level: 2 });
  const { y, m } = parts(t);
  const monthKey = (n: number) => new Date(Date.UTC(y, m + n, 1)).toISOString().slice(0, 10);

  await expect(title).toHaveText(monthTitle(t));
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(title).toHaveText(monthTitle(monthKey(1)));
  await page.getByRole('button', { name: 'Previous month' }).click();
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(title).toHaveText(monthTitle(monthKey(-1)));
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(title).toHaveText(monthTitle(t));

  // Shortcuts work once focus is in the calendar.
  // Each period change hands focus to the same day in the new period, so keys keep working.
  const focusedDay = page.locator('[data-day]:focus');
  await dayCell(page, t).focus();
  await page.keyboard.press('n');
  await expect(title).toHaveText(monthTitle(monthKey(1)));
  await expect(focusedDay).toHaveAttribute('data-day', new RegExp(`^${monthKey(1).slice(0, 8)}`));
  await page.keyboard.press('j');
  await expect(title).toHaveText(monthTitle(monthKey(2)));
  await expect(focusedDay).toHaveAttribute('data-day', new RegExp(`^${monthKey(2).slice(0, 8)}`));
  await page.keyboard.press('k');
  await expect(title).toHaveText(monthTitle(monthKey(1)));
  await expect(focusedDay).toHaveAttribute('data-day', new RegExp(`^${monthKey(1).slice(0, 8)}`));
  await page.keyboard.press('p');
  await expect(title).toHaveText(monthTitle(t));
  await expect(focusedDay).toHaveCount(1);
  await page.keyboard.press('n');
  await expect(title).toHaveText(monthTitle(monthKey(1)));
  await expect(focusedDay).toHaveCount(1);
  await page.keyboard.press('t');
  await expect(title).toHaveText(monthTitle(t));
  await expect(dayCell(page, t)).toBeFocused();

  // Arrow keys walk the days; Enter opens the new-task popover there; Escape returns focus.
  await dayCell(page, t).focus();
  await page.keyboard.press('ArrowRight');
  await expect(dayCell(page, addDays(t, 1))).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dayCell(page, addDays(t, 8))).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByPlaceholder('Task name, then Enter')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('Task name, then Enter')).toHaveCount(0);
  await expect(dayCell(page, addDays(t, 8))).toBeFocused();

  // Week mode steps a week at a time.
  await switchMode(page, 'Week');
  const mon = mondayOf(addDays(t, 8));
  await expect(title).toContainText(`${parts(mon).d}`);
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(dayColumn(page, addDays(mon, 7))).toBeVisible();
  await page.getByRole('region', { name: 'Calendar' }).press('t');
  await expect(dayColumn(page, t)).toBeVisible();
});

test('dragging a task to another day moves it by exactly that many days and keeps its time', async ({ page, scratch }) => {
  const t = addDays(midMonday(), 1); // a Tuesday
  const [timedId, allDayId, spanId] = await seed(scratch, [
    { title: 'Timed handoff', due: nyISO(t, 14, 45), dueAllDay: false, start: nyISO(t, 14, 0), startAllDay: false },
    { title: 'All-day chore', due: allDay(t) },
    { title: 'Two day span', start: allDay(addDays(t, 1)), due: allDay(addDays(t, 2)) },
  ]);
  await openCalendar(page, scratch);

  await task(page, 'Timed handoff').dragTo(dayCell(page, addDays(t, 3)), { targetPosition: { x: 30, y: 60 } });
  await expect.poll(async () => iso((await taskRow(timedId!)).due_at)).toBe(nyISO(addDays(t, 3), 14, 45));
  const timed = await taskRow(timedId!);
  expect(iso(timed.start_at)).toBe(nyISO(addDays(t, 3), 14, 0));
  expect(timed.due_all_day).toBe(false);
  await expectOver(task(page, 'Timed handoff'), dayCell(page, addDays(t, 3)));

  await task(page, 'All-day chore').dragTo(dayCell(page, addDays(t, 2)), { targetPosition: { x: 30, y: 70 } });
  await expect.poll(async () => iso((await taskRow(allDayId!)).due_at)).toBe(allDay(addDays(t, 2)));
  expect((await taskRow(allDayId!)).due_all_day).toBe(true);

  // A span grabbed by its second day and dropped on day +5 moves three days and keeps its length.
  const span = task(page, 'Two day span');
  const b = await box(span);
  await span.dragTo(dayCell(page, addDays(t, 5)), { sourcePosition: { x: b.width * 0.75, y: b.height / 2 }, targetPosition: { x: 30, y: 70 } });
  await expect.poll(async () => iso((await taskRow(spanId!)).due_at)).toBe(allDay(addDays(t, 5)));
  expect(iso((await taskRow(spanId!)).start_at)).toBe(allDay(addDays(t, 4)));

  // Undo puts the span back.
  await page.locator('[data-sonner-toast][data-front="true"]').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => iso((await taskRow(spanId!)).due_at)).toBe(allDay(addDays(t, 2)));

  // Alt+Arrow nudges a focused task a day (or a week) at a time.
  await task(page, 'All-day chore').focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(async () => iso((await taskRow(allDayId!)).due_at)).toBe(allDay(addDays(t, 3)));
  await expect(task(page, 'All-day chore')).toBeFocused();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(async () => iso((await taskRow(allDayId!)).due_at)).toBe(allDay(addDays(t, 10)));
});

test('clicking an empty day creates a task due that day', async ({ page, scratch }) => {
  const day = addDays(midMonday(), 2);
  await openCalendar(page, scratch);

  const cell = dayCell(page, day);
  const c = await box(cell);
  await cell.click({ position: { x: c.width / 2, y: c.height - 12 } });
  await expect(page.getByText(new RegExp(`New task · ${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][weekday(day) - 1]}, `))).toBeVisible();
  await shots(page, 'create-popover', { phone: false });
  const input = page.getByPlaceholder('Task name, then Enter');
  await input.fill('Planned from the calendar');
  await input.press('Enter');
  await expect(task(page, 'Planned from the calendar')).toBeVisible();
  await expectOver(task(page, 'Planned from the calendar'), cell);
  await expect.poll(async () => (await tasksTitled(scratch, 'Planned from the calendar')).length).toBe(1);
  const [made] = await tasksTitled(scratch, 'Planned from the calendar');
  expect(iso(made!.due_at)).toBe(allDay(day));
  expect(made!.due_all_day).toBe(true);
});

test('weekends can be hidden, and the choice sticks', async ({ page, scratch }) => {
  const sat = addDays(midMonday(), 5);
  await seed(scratch, [{ title: 'Weekend chore', due: allDay(sat) }]);
  await openCalendar(page, scratch);
  const toggle = page.getByRole('switch', { name: 'Show weekends' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(dayCell(page, sat)).toBeVisible();
  await expect(task(page, 'Weekend chore')).toBeVisible();

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(dayCell(page, sat)).toHaveCount(0);
  await expect(dayCell(page, addDays(sat, 1))).toHaveCount(0);
  await expect(dayCell(page, addDays(sat, 2))).toBeVisible();
  await expect(task(page, 'Weekend chore')).toHaveCount(0);
  // Five columns of weekday headings.
  const heads = await page.locator('.sticky.top-0.grid > div').allTextContents();
  expect(heads.map((h) => h.toUpperCase())).toEqual(['MON', 'TUE', 'WED', 'THU', 'FRI']);
  await shots(page, 'no-weekends', { phone: false });

  await page.reload();
  await expect(page.getByRole('switch', { name: 'Show weekends' })).toHaveAttribute('aria-checked', 'false');
  await expect(dayCell(page, sat)).toHaveCount(0);
  await page.getByRole('switch', { name: 'Show weekends' }).click();
  await expect(dayCell(page, sat)).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Week
// ---------------------------------------------------------------------------------------------

test('week view: timed tasks in the time grid, all-day tasks in their lane', async ({ page, scratch }) => {
  const t = todayKey();
  await seed(scratch, [
    { title: 'Focus block', due: nyISO(t, 10, 0), dueAllDay: false, estimate: 90 },
    { title: 'Ranged review', start: nyISO(t, 13, 0), startAllDay: false, due: nyISO(t, 14, 30), dueAllDay: false },
    { title: 'All-day launch', due: allDay(t) },
    // Three overlapping tasks share the column; the short one gets a one-line block.
    { title: 'Overlap long', due: nyISO(t, 15, 0), dueAllDay: false, estimate: 60 },
    { title: 'Overlap short', due: nyISO(t, 15, 15), dueAllDay: false, estimate: 15 },
    { title: 'Overlap late', due: nyISO(t, 15, 30), dueAllDay: false, estimate: 60 },
  ]);
  await openCalendar(page, scratch, { calendarMode: 'week' });
  const mon = mondayOf(t);
  const sun = addDays(mon, 6);
  await expect(page.getByRole('heading', { level: 2 })).toContainText(`${parts(sun).d}, ${parts(sun).y}`);
  await expect(page.locator('[aria-current="date"]')).toContainText(String(parts(t).d));

  const col = dayColumn(page, t);
  const focus = task(page, 'Focus block');
  await expect(focus).toHaveAccessibleName(/10 – 11:30am/);
  const colBox = await box(col);
  const f = await box(focus);
  expect(Math.round(f.y - colBox.y)).toBe(10 * 60 * PX_PER_MIN);
  expect(Math.round(f.height)).toBe(90 * PX_PER_MIN - 1);
  const r = await box(task(page, 'Ranged review'));
  expect(Math.round(r.y - colBox.y)).toBe(13 * 60 * PX_PER_MIN);
  expect(Math.round(r.height)).toBe(90 * PX_PER_MIN - 1);
  // The all-day task is in the strip above the grid.
  const a = await box(task(page, 'All-day launch'));
  expect(a.y + a.height).toBeLessThan(colBox.y + 7 * 60 * PX_PER_MIN);
  expect(a.x + a.width / 2).toBeGreaterThan(colBox.x);
  expect(a.x + a.width / 2).toBeLessThan(colBox.x + colBox.width);

  // Overlapping blocks sit side by side within the day, and a narrow one-line block leads with its
  // title (it used to give all its width to the time and show no title at all).
  const blocks = await Promise.all(['Overlap long', 'Overlap short', 'Overlap late'].map((n) => box(task(page, n))));
  for (const bl of blocks) {
    expect(bl.x).toBeGreaterThanOrEqual(colBox.x);
    expect(bl.x + bl.width).toBeLessThanOrEqual(colBox.x + colBox.width + 1);
  }
  expect(blocks[0]!.x).toBeLessThan(blocks[1]!.x);
  expect(blocks[1]!.x).toBeLessThan(blocks[2]!.x);
  const shortTitle = await box(task(page, 'Overlap short').getByText('Overlap short'));
  expect(shortTitle.x).toBeLessThan(blocks[1]!.x + 12);
  expect(shortTitle.width).toBeGreaterThan(20);

  await shots(page, 'week');
});

test('week view: dragging a block changes its day and time in 15-minute steps', async ({ page, scratch }) => {
  const t = todayKey();
  const mon = mondayOf(t);
  const target = t === mon ? addDays(mon, 1) : mon;
  const [id, allDayId, rangedId] = await seed(scratch, [
    { title: 'Movable block', due: nyISO(t, 10, 0), dueAllDay: false, estimate: 60 },
    { title: 'All-day to timed', due: allDay(t) },
    { title: 'Ranged block', start: nyISO(t, 8, 0), startAllDay: false, due: nyISO(t, 9, 0), dueAllDay: false },
  ]);
  await openCalendar(page, scratch, { calendarMode: 'week' });

  // Grabbed 10 minutes below its top and let go at 1:47pm: it starts at 1:37pm, snapped to 1:30pm.
  const block = task(page, 'Movable block');
  const col = dayColumn(page, target);
  await block.dragTo(col, { sourcePosition: { x: 20, y: 10 * PX_PER_MIN }, targetPosition: { x: 40, y: (13 * 60 + 47) * PX_PER_MIN } });
  await expect.poll(async () => iso((await taskRow(id!)).due_at)).toBe(nyISO(target, 13, 30));
  const moved = await taskRow(id!);
  expect(moved.due_all_day).toBe(false);
  expect(moved.estimate_min).toBe(60);
  const colBox = await box(col);
  expect(Math.round((await box(block)).y - colBox.y)).toBe((13 * 60 + 30) * PX_PER_MIN);

  // A start→due block moves both ends and keeps its length.
  await task(page, 'Ranged block').dragTo(dayColumn(page, t), { sourcePosition: { x: 20, y: 4 }, targetPosition: { x: 40, y: (15 * 60 + 9) * PX_PER_MIN } });
  await expect.poll(async () => iso((await taskRow(rangedId!)).start_at)).toBe(nyISO(t, 15, 0));
  expect(iso((await taskRow(rangedId!)).due_at)).toBe(nyISO(t, 16, 0));

  // An all-day task dropped into the grid gets that time.
  await task(page, 'All-day to timed').dragTo(dayColumn(page, t), { targetPosition: { x: 40, y: (11 * 60 + 20) * PX_PER_MIN } });
  await expect.poll(async () => (await taskRow(allDayId!)).due_all_day).toBe(false);
  expect(iso((await taskRow(allDayId!)).due_at)).toBe(nyISO(t, 11, 15));

  // Stretching the bottom edge changes the estimate, in quarter hours.
  const b = await box(block);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height - 2);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) await page.mouse.move(b.x + b.width / 2, b.y + b.height - 2 + i * 7);
  await page.mouse.up();
  await expect.poll(async () => (await taskRow(id!)).estimate_min).toBe(105);
  await shots(page, 'week-after-drag', { phone: false });
});

test('week view: clicking a time slot or a day heading creates a task there', async ({ page, scratch }) => {
  const t = todayKey();
  await openCalendar(page, scratch, { calendarMode: 'week' });

  const col = dayColumn(page, t);
  await col.click({ position: { x: 30, y: (15 * 60 + 20) * PX_PER_MIN } });
  await expect(page.getByText(/New task · .*, 3pm/)).toBeVisible();
  await shots(page, 'week-create', { phone: false });
  await page.getByPlaceholder('Task name, then Enter').fill('Slot task');
  await page.getByPlaceholder('Task name, then Enter').press('Enter');
  await expect.poll(async () => (await tasksTitled(scratch, 'Slot task')).length).toBe(1);
  const [slot] = await tasksTitled(scratch, 'Slot task');
  expect(iso(slot!.due_at)).toBe(nyISO(t, 15, 0));
  expect(slot!.due_all_day).toBe(false);
  await page.keyboard.press('Escape');
  await expect(task(page, 'Slot task')).toHaveAccessibleName(/3 – 3:30pm/);

  await page.getByRole('button', { name: `Add an all-day task on ${longDay(t)}` }).click();
  await page.getByPlaceholder('Task name, then Enter').fill('Heading task');
  await page.getByPlaceholder('Task name, then Enter').press('Enter');
  await expect.poll(async () => (await tasksTitled(scratch, 'Heading task')).length).toBe(1);
  const [head] = await tasksTitled(scratch, 'Heading task');
  expect(iso(head!.due_at)).toBe(allDay(t));
  expect(head!.due_all_day).toBe(true);
});

// ---------------------------------------------------------------------------------------------
// Unscheduled
// ---------------------------------------------------------------------------------------------

test('unscheduled panel: drag a task onto a day, or back to take its date away', async ({ page, scratch }) => {
  const t = todayKey();
  const [backlogId, laterId, datedId] = await seed(scratch, [{ title: 'Backlog item' }, { title: 'Someday item' }, { title: 'Dated item', due: allDay(t) }]);
  await openCalendar(page, scratch);

  const toggle = page.getByRole('button', { name: /^Unscheduled tasks, \d+$/ });
  await expect(toggle).toHaveAccessibleName('Unscheduled tasks, 2');
  await toggle.click();
  const panel = page.getByRole('complementary', { name: 'Unscheduled tasks' });
  await expect(panel.getByRole('button', { name: 'Backlog item' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Someday item' })).toBeVisible();
  await shots(page, 'unscheduled');

  const day = addDays(midMonday(), 1);
  await panel.getByRole('button', { name: 'Backlog item' }).dragTo(dayCell(page, day), { targetPosition: { x: 30, y: 70 } });
  await expect.poll(async () => iso((await taskRow(backlogId!)).due_at)).toBe(allDay(day));
  await expect(toggle).toHaveAccessibleName('Unscheduled tasks, 1');
  await expect(panel.getByRole('button', { name: 'Backlog item' })).toHaveCount(0);
  await expectOver(task(page, 'Backlog item'), dayCell(page, day));

  // Scheduled task dropped on the panel loses its date.
  await task(page, 'Dated item').dragTo(panel);
  await expect.poll(async () => (await taskRow(datedId!)).due_at).toBeNull();
  await expect(panel.getByRole('button', { name: 'Dated item' })).toBeVisible();

  // In the week view a drop on the time grid schedules at that time.
  await switchMode(page, 'Week');
  await panel.getByRole('button', { name: 'Someday item' }).dragTo(dayColumn(page, t), { targetPosition: { x: 40, y: (9 * 60 + 10) * PX_PER_MIN } });
  await expect.poll(async () => iso((await taskRow(laterId!)).due_at)).toBe(nyISO(t, 9, 0));
  expect((await taskRow(laterId!)).due_all_day).toBe(false);

  // The panel remembers it was open.
  await page.reload();
  await expect(page.getByRole('complementary', { name: 'Unscheduled tasks' })).toBeVisible();
  // A click on a task while the add input is open and empty opens that task (the input closing
  // must not move the list under the pointer).
  const rowBefore = await box(panel.getByRole('button', { name: 'Dated item' }));
  await page.getByRole('button', { name: 'Add a task without a date' }).click();
  await expect(page.getByPlaceholder('Task name, then Enter')).toBeFocused();
  expect((await box(panel.getByRole('button', { name: 'Dated item' }))).y).toBe(rowBefore.y);
  await shots(page, 'unscheduled-adding', { phone: false });
  await panel.getByRole('button', { name: 'Dated item' }).click();
  await expect(page).toHaveURL(/[?&]task=/);
  await expect(page.getByRole('dialog').getByRole('textbox', { name: /title/i }).first()).toHaveValue('Dated item');
  await page.goBack();
  await page.getByRole('button', { name: 'Close unscheduled tasks' }).click();
  await expect(page.getByRole('complementary', { name: 'Unscheduled tasks' })).toHaveCount(0);
});

test('plotting by start date moves tasks without one to Unscheduled', async ({ page, scratch }) => {
  const t = midMonday();
  await seed(scratch, [
    { title: 'Has start', start: allDay(addDays(t, 1)) },
    { title: 'Due only', due: allDay(addDays(t, 2)) },
  ]);
  await openCalendar(page, scratch);
  await expect(task(page, 'Due only')).toBeVisible();
  await expect(task(page, 'Has start')).toHaveCount(0);
  await page.getByRole('button', { name: 'Plotting by due date' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Start date' }).click();
  await expectOver(task(page, 'Has start'), dayCell(page, addDays(t, 1)));
  await expect(task(page, 'Due only')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Unscheduled tasks, / })).toHaveAccessibleName('Unscheduled tasks, 1');
});

// ---------------------------------------------------------------------------------------------
// Adding the view, and phones
// ---------------------------------------------------------------------------------------------

test('a Calendar view can be added from the + View menu', async ({ page, scratch }) => {
  const t = todayKey();
  await seed(scratch, [{ title: 'Shows on the calendar', due: allDay(t) }]);
  await page.goto(`/w/${scratch.slug}/n/${scratch.listId}`);
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Calendar/ }).click();
  await expect(page.getByRole('region', { name: 'Calendar' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Calendar' })).toHaveAttribute('aria-selected', 'true');
  await expectOver(task(page, 'Shows on the calendar'), dayCell(page, t));
  const { data } = await db().from('views').select('type').eq('node_id', scratch.listId);
  expect((data ?? []).map((v) => v.type)).toContain('calendar');
});

test('phone: month dots and the tapped day’s agenda', async ({ page, scratch }) => {
  const t = todayKey();
  const d2 = addDays(t, 2);
  await page.setViewportSize({ width: 375, height: 812 });
  await seed(scratch, [
    { title: 'Phone morning', due: nyISO(d2, 8, 15), dueAllDay: false },
    { title: 'Phone all day', due: allDay(d2) },
    { title: 'Phone today', due: allDay(t) },
    { title: 'Phone undated' },
  ]);
  await openCalendar(page, scratch);

  const day = dayCell(page, d2);
  await expect(day).toHaveAccessibleName(`${longDay(d2)}, 2 tasks`);
  await expect(day.locator('.rounded-full.size-1\\.5')).toHaveCount(2);
  const agenda = page.getByRole('region', { name: `Tasks on ${longDay(t)}` });
  await expect(agenda.getByRole('heading')).toHaveText(`Today · ${longDay(t)}`);
  await expect(agenda.getByRole('button', { name: /^Phone today, / })).toBeVisible();
  await shot(page, 'phone-month-light');

  await day.click();
  await expect(day).toHaveAttribute('aria-pressed', 'true');
  const dayAgenda = page.getByRole('region', { name: `Tasks on ${longDay(d2)}` });
  await expect(dayAgenda.getByRole('button', { name: /^Phone/ })).toHaveCount(2);
  // All-day first, then by time.
  await expect(dayAgenda.getByRole('button', { name: /^Phone/ }).first()).toHaveAccessibleName(/^Phone all day/);
  await expect(dayAgenda.getByRole('button', { name: /^Phone morning/ })).toContainText('8:15am');

  await dayAgenda.getByRole('button', { name: 'Add' }).click();
  await page.getByPlaceholder('Task name, then Enter').fill('Phone added');
  await page.getByPlaceholder('Task name, then Enter').press('Enter');
  await expect.poll(async () => (await tasksTitled(scratch, 'Phone added')).length).toBe(1);
  expect(iso((await tasksTitled(scratch, 'Phone added'))[0]!.due_at)).toBe(allDay(d2));
  await expect(dayAgenda.getByRole('button', { name: /^Phone added, / })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await shot(page, 'phone-month-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Tapping a task opens it.
  await dayAgenda.getByRole('button', { name: /^Phone morning, / }).click();
  await expect(page).toHaveURL(/[?&]task=/);
  await page.goBack();

  // Week mode on a phone: one row of days.
  await switchMode(page, 'Week');
  await expect(page.locator('button[data-day]')).toHaveCount(7);
  await shot(page, 'phone-week-light');

  // Unscheduled opens over the calendar.
  await page.getByRole('button', { name: /^Unscheduled tasks, / }).click();
  await expect(page.getByRole('complementary', { name: 'Unscheduled tasks' }).getByRole('button', { name: 'Phone undated' })).toBeVisible();
  await shot(page, 'phone-unscheduled-light');
});

// ---------------------------------------------------------------------------------------------
// More week, selection, filters and live updates
// ---------------------------------------------------------------------------------------------

test('week view: all-day strip drops, keyboard minutes, weekends hidden', async ({ page, scratch }) => {
  const t = todayKey();
  const mon = mondayOf(t);
  const [timedId, nudgeId] = await seed(scratch, [
    { title: 'Timed to all-day', due: nyISO(t, 16, 0), dueAllDay: false, estimate: 45 },
    { title: 'Nudged block', due: nyISO(t, 9, 0), dueAllDay: false },
  ]);
  await openCalendar(page, scratch, { calendarMode: 'week' });

  // Dropped on the all-day strip, a timed task becomes all day on that day.
  const fri = addDays(mon, 4);
  const header = page.locator(`[data-add-day="${fri}"]`);
  const h = await box(header.locator('xpath=..'));
  // The strip sits right under the day headings: aim just below Friday's.
  await task(page, 'Timed to all-day').dragTo(page.locator('body'), { targetPosition: { x: h.x + h.width / 2, y: h.y + h.height + 10 } });
  await expect.poll(async () => (await taskRow(timedId!)).due_all_day).toBe(true);
  expect(iso((await taskRow(timedId!)).due_at)).toBe(allDay(fri));

  // Alt+ArrowDown/Up move a block by 15 minutes; Alt+ArrowRight by a day.
  await task(page, 'Nudged block').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(async () => iso((await taskRow(nudgeId!)).due_at)).toBe(nyISO(t, 9, 15));
  await expect(task(page, 'Nudged block')).toBeFocused();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(async () => iso((await taskRow(nudgeId!)).due_at)).toBe(nyISO(t, 9, 30));
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(async () => iso((await taskRow(nudgeId!)).due_at)).toBe(nyISO(t, 9, 15));
  // Presses faster than the block re-renders (key repeat) each still count.
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(async () => iso((await taskRow(nudgeId!)).due_at)).toBe(nyISO(t, 10, 0));

  // Hiding weekends leaves five columns.
  await page.getByRole('switch', { name: 'Show weekends' }).click();
  await expect(dayColumn(page, addDays(mon, 5))).toHaveCount(0);
  await expect(dayColumn(page, addDays(mon, 6))).toHaveCount(0);
  for (let i = 0; i < 5; i++) await expect(dayColumn(page, addDays(mon, i))).toBeVisible();
  await shots(page, 'week-no-weekends', { phone: false });
});

test('click opens a task; Cmd/Ctrl+click selects it for bulk actions', async ({ page, scratch }) => {
  const day = addDays(midMonday(), 2);
  await seed(scratch, [
    { title: 'First pick', due: allDay(day) },
    { title: 'Second pick', due: allDay(addDays(day, 1)) },
  ]);
  await openCalendar(page, scratch);
  await task(page, 'First pick').click({ modifiers: ['ControlOrMeta'] });
  await task(page, 'Second pick').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByText('selected', { exact: true })).toBeVisible();
  // The bulk bar's count (scoped: the sidebar's Inbox badge uses the same styling).
  await expect(page.getByText('selected', { exact: true }).locator('xpath=preceding-sibling::span')).toHaveText('2');
  await shots(page, 'selection', { phone: false });
  await page.getByRole('region', { name: 'Calendar' }).press('Escape');
  await expect(page.getByText('selected', { exact: true })).toHaveCount(0);

  await task(page, 'Second pick').click();
  await expect(page).toHaveURL(/[?&]task=/);
  await expect(page.getByRole('dialog').getByRole('textbox', { name: /title/i }).first()).toHaveValue('Second pick');
});

test('search narrows the calendar and says when nothing matches', async ({ page, scratch }) => {
  const day = addDays(midMonday(), 1);
  await seed(scratch, [
    { title: 'Quarterly report', due: allDay(day) },
    { title: 'Team lunch', due: allDay(day) },
  ]);
  await openCalendar(page, scratch);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByPlaceholder('Search tasks…').fill('quarterly');
  await expect(task(page, 'Quarterly report')).toBeVisible();
  await expect(task(page, 'Team lunch')).toHaveCount(0);
  await page.getByPlaceholder('Search tasks…').fill('zzz nothing');
  await expect(page.getByText('No tasks match the current search and filters.')).toBeVisible();
  await expect(task(page, 'Quarterly report')).toHaveCount(0);
});

test('a move made by someone else shows up live', async ({ page, browser, scratch }) => {
  const day = addDays(midMonday(), 1);
  const [id] = await seed(scratch, [{ title: 'Shared deadline', due: allDay(day) }]);
  const viewId = await openCalendar(page, scratch);
  const sam = await pageAs(browser, 'sam');
  // Broadcasts are not replayed: wait until Sam's page has joined the list's channel, or a move
  // made in between is (correctly, for this test) never seen.
  const frames: string[] = [];
  sam.on('websocket', (ws) => ws.on('framereceived', (f) => void frames.push(String(f.payload))));
  const joined = () => frames.some((f) => f.includes(`realtime:list:${scratch.listId}"`) && f.includes('phx_reply') && f.includes('"ok"'));
  await sam.goto(`/w/${scratch.slug}/n/${scratch.listId}/${viewId}`);
  await expect(task(sam, 'Shared deadline')).toBeVisible();
  await expectOver(task(sam, 'Shared deadline'), dayCell(sam, day));
  await expect.poll(joined, { timeout: 15_000 }).toBe(true);

  await task(page, 'Shared deadline').dragTo(dayCell(page, addDays(day, 2)), { targetPosition: { x: 30, y: 70 } });
  await expect.poll(async () => iso((await taskRow(id!)).due_at)).toBe(allDay(addDays(day, 2)));
  const received = () => frames.some((f) => f.includes(`realtime:list:${scratch.listId}tasks`) && f.includes(id!));
  await expect.poll(received, { message: 'the move reached Sam over Realtime' }).toBe(true);
  await expect.poll(async () => {
    const c = await box(task(sam, 'Shared deadline'));
    const d = await box(dayCell(sam, addDays(day, 2)));
    return c.x > d.x && c.x < d.x + d.width;
  }).toBe(true);
  await sam.context().close();
});

test('phone: swiping the grid changes the month', async ({ page, scratch }) => {
  const t = todayKey();
  await page.setViewportSize({ width: 375, height: 812 });
  await openCalendar(page, scratch);
  const title = page.getByRole('heading', { level: 2 });
  await expect(title).toHaveText(monthTitle(t));
  const swipe = async (dx: number) => {
    const grid = await box(page.locator('button[data-day]').nth(17));
    await page.evaluate(
      ({ x, y, dx }) => {
        const el = document.elementFromPoint(x, y)!;
        const touch = (cx: number) => new Touch({ identifier: 1, target: el, clientX: cx, clientY: y });
        el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [touch(x)], changedTouches: [touch(x)] }));
        el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [touch(x + dx)] }));
      },
      { x: grid.x + grid.width / 2, y: grid.y + grid.height / 2, dx },
    );
  };
  const { y, m } = parts(t);
  await swipe(-120);
  await expect(title).toHaveText(monthTitle(new Date(Date.UTC(y, m + 1, 1)).toISOString().slice(0, 10)));
  await swipe(120);
  await swipe(120);
  await expect(title).toHaveText(monthTitle(new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10)));
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(title).toHaveText(monthTitle(t));
});

// ---------------------------------------------------------------------------------------------
// Narrow screens and drag feedback
// ---------------------------------------------------------------------------------------------

test('on a narrow window the toolbar wraps instead of covering the title', async ({ page, scratch }) => {
  // Regression: between phone and desktop widths the controls slid over the month title and the
  // Next button (the left group shrank to nothing instead of the row wrapping).
  const t = todayKey();
  await seed(scratch, [{ title: 'Narrow window task', due: allDay(t) }]);
  await openCalendar(page, scratch);
  for (const width of [1024, 900, 768, 640]) {
    await page.setViewportSize({ width, height: 860 });
    const title = page.getByRole('heading', { level: 2 });
    await expect(title).toHaveText(monthTitle(t));
    const next = await box(page.getByRole('button', { name: 'Next month' }));
    const head = await box(title);
    for (const name of [/^Plotting by/, /^Unscheduled tasks/, /^Today$/]) {
      const other = await box(page.getByRole('button', { name }));
      expect(overlap(next, other), `${width}px: Next month vs ${name}`).toBeNull();
      if (name.source !== '^Today$') expect(overlap(head, other), `${width}px: title vs ${name}`).toBeNull();
    }
    // The whole title shows, and nothing runs off the right edge.
    expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect((await box(page.getByRole('button', { name: /^Unscheduled tasks/ }))).x + 10).toBeLessThan(width);
    await expectOver(task(page, 'Narrow window task'), dayCell(page, t));
  }
  await page.setViewportSize({ width: 768, height: 860 });
  await shots(page, 'tablet-768', { phone: false });
  await switchMode(page, 'Week');
  await expect(page.getByRole('heading', { level: 2 })).toContainText(String(parts(mondayOf(t)).d));
  await shots(page, 'tablet-768-week', { phone: false });
});

test('while dragging, the days or the time it would land on are shown', async ({ page, scratch }) => {
  const mon = midMonday();
  const t = todayKey();
  const next = weekday(t) < 7 ? addDays(t, 1) : addDays(t, -1);
  const [spanId, blockId] = await seed(scratch, [
    { title: 'Span to move', start: allDay(addDays(mon, 1)), due: allDay(addDays(mon, 3)) },
    { title: 'Block to move', due: nyISO(t, 10, 0), dueAllDay: false, estimate: 60 },
    ...Array.from({ length: 6 }, (_, i) => ({ title: `All day ${i + 1}`, due: allDay(t) })),
  ]);
  await openCalendar(page, scratch);

  // Month: the span's new days light up while it is held over the next week.
  const bar = await box(task(page, 'Span to move'));
  const cell = await box(dayCell(page, addDays(mon, 8)));
  await dragSteps(page, { x: bar.x + 10, y: bar.y + bar.height / 2 }, { x: cell.x + 20, y: cell.y + 60 }, { hold: true });
  for (const d of [8, 9, 10]) await expect(dayCell(page, addDays(mon, d))).toHaveClass(/bg-accent-soft/);
  await expect(dayCell(page, addDays(mon, 11))).not.toHaveClass(/bg-accent-soft/);
  await expect(task(page, 'Span to move')).toHaveClass(/opacity-40/);
  await shots(page, 'month-dragging', { phone: false });
  await page.mouse.up();
  await expect.poll(async () => iso((await taskRow(spanId!)).due_at)).toBe(allDay(addDays(mon, 10)));
  await expect(page.locator('[data-day].bg-accent-soft')).toHaveCount(0);

  // Week: a snapped ghost shows the time it would get, in the column under the pointer.
  // Switching modes keeps the focused day (today) in view.
  await switchMode(page, 'Week');
  await expect(dayColumn(page, t)).toBeVisible();
  const block = await box(task(page, 'Block to move'));
  const col = await box(dayColumn(page, next));
  const grid = await box(dayColumn(page, t));
  // Grabbed 10 minutes into the block, let go at 12:07pm: it starts at 11:57, snapped to noon.
  await dragSteps(page, { x: block.x + 20, y: block.y + 10 * PX_PER_MIN }, { x: col.x + 30, y: grid.y + (12 * 60 + 7) * PX_PER_MIN }, { hold: true });
  // The ghost is decoration (aria-hidden): the block itself says the same once it has moved.
  const ghost = page.locator('div[aria-hidden].shadow-lift', { hasText: '12 – 1pm' });
  await expect(ghost).toBeVisible();
  const g = await box(ghost);
  expect(g.x).toBeGreaterThan(col.x);
  expect(g.x).toBeLessThan(col.x + col.width);
  await shots(page, 'week-dragging', { phone: false });
  await page.mouse.up();
  await expect.poll(async () => iso((await taskRow(blockId!)).due_at)).toBe(nyISO(next, 12, 0));
  await expect(ghost).toHaveCount(0);

  // Six all-day tasks: three lanes with "+N more" until the strip is expanded.
  const strip = page.getByRole('button', { name: /^All day \d, / });
  await expect(strip).toHaveCount(2);
  await expect(page.getByRole('button', { name: `4 more tasks on ${longDay(t)}` })).toBeVisible();
  await page.getByRole('button', { name: 'Show every all-day task' }).click();
  await expect(strip).toHaveCount(6);
  await shots(page, 'week-all-day-expanded', { phone: false });
  await page.getByRole('button', { name: 'Show fewer all-day tasks' }).click();
  await expect(strip).toHaveCount(2);
});
