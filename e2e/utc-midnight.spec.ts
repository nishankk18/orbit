/**
 * Just after UTC midnight it is still the evening before in the demo users' zone (New York), so
 * "today" on the runner (UTC on CI) and in the app disagree for a few hours. The browser clock is
 * pinned into that window here, and the test helpers are asked about the same instant, so a
 * helper or a screen that counts days in the wrong zone fails every run, not only late at night.
 */
import { dayISO, dayKey, db, seedTasks, taskRow } from './support/db';
import { expect, listUrl, test } from './support/test';

/** The last UTC 00:30 before now: in the past, so the saved session's tokens still look fresh. */
function pinned(): Date {
  const now = new Date();
  const at = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 30);
  return new Date(at <= now.getTime() ? at : at - 86_400_000);
}

test('helpers count days in the profile zone, not the runner zone', () => {
  const late = new Date('2026-12-04T00:30:00Z');
  expect(dayKey(0, late)).toBe('2026-12-03');
  expect(dayISO(1, late)).toBe('2026-12-04T00:00:00.000Z');
});

test('just after UTC midnight: Tomorrow, quick picks and repeats agree with the helpers', async ({ page, scratch }) => {
  const now = pinned();
  // NY's day is the UTC day before, or the window is wrong and this test proves nothing.
  expect(dayKey(0, now)).not.toBe(now.toISOString().slice(0, 10));
  const [dueTomorrow, undated, repeating] = await seedTasks(scratch, [
    { title: 'Due tomorrow', status: 'To do', due: dayISO(1, now) },
    { title: 'Undated', status: 'To do' },
    { title: 'Daily chore', status: 'To do', due: dayISO(0, now) },
  ]);
  await page.clock.setSystemTime(now);

  // Labels: a date the helpers call tomorrow reads "Tomorrow".
  await page.goto(`${listUrl(scratch)}?task=${dueTomorrow}`);
  const panel = page.getByRole('dialog');
  const prop = (label: string) => panel.getByRole('group', { name: label, exact: true });
  await expect(prop('Due date')).toContainText('Tomorrow', { timeout: 20_000 });

  // Quick picks: "Tomorrow" stores the day the helpers call tomorrow.
  await page.goto(`${listUrl(scratch)}?task=${undated}`);
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue('Undated', { timeout: 20_000 });
  await prop('Due date').getByRole('button').first().click();
  await page.getByRole('button', { name: /^Tomorrow/ }).click();
  await expect.poll(async () => (await taskRow(undated!)).due_at?.slice(0, 10)).toBe(dayKey(1, now));

  // Repeats: completing a daily task due today files the next one for tomorrow.
  await page.goto(`${listUrl(scratch)}?task=${repeating}`);
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue('Daily chore', { timeout: 20_000 });
  await prop('Repeat').getByRole('button', { name: 'Set up repeat' }).click();
  const editor = page.getByRole('dialog').filter({ hasText: 'Create the next task' });
  await editor.getByRole('radio', { name: 'Daily' }).check();
  await editor.getByRole('button', { name: 'Repeat', exact: true }).click();
  await expect.poll(async () => (await taskRow(repeating!)).recurrence).toMatchObject({ freq: 'day' });
  await panel.getByRole('button', { name: 'Mark complete' }).click();
  // (Not the toast: Sonner times itself off the pinned clock and can close before it is read.)
  const next = async () => (await db().from('tasks').select('due_at').eq('list_id', scratch.listId).eq('title', 'Daily chore').neq('id', repeating!)).data ?? [];
  await expect.poll(async () => (await next()).map((t) => t.due_at?.slice(0, 10))).toEqual([dayKey(1, now)]);
});
