/**
 * Time tracking end to end: the task panel's timer and manual entries, the running-timer pill,
 * the "Time tracked" column with group sums, and the Timesheet page with its CSV export.
 */
import { readFile } from 'node:fs/promises';

import type { Page } from '@playwright/test';

import { db, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS } from './support/env';
import { expect, listUrl, test } from './support/test';

/** A finished entry for Alex, logged through the service role. */
async function logTime(taskId: string, minutes: number, opts: { billable?: boolean; note?: string; endedAgoMin?: number } = {}) {
  const end = Date.now() - (opts.endedAgoMin ?? 5) * 60_000;
  const { error } = await db()
    .from('time_entries')
    .insert({
      task_id: taskId,
      user_id: USERS.alex.id,
      started_at: new Date(end - minutes * 60_000).toISOString(),
      ended_at: new Date(end).toISOString(),
      billable: opts.billable ?? false,
      note: opts.note ?? '',
    } as never);
  if (error) throw error;
}

async function entries(taskId: string) {
  const { data, error } = await db().from('time_entries').select('*').eq('task_id', taskId).order('started_at');
  if (error) throw error;
  return data;
}

async function openTable(page: Page, scratch: Scratch, config: Record<string, unknown>) {
  const { data, error } = await db()
    .from('views')
    .insert({ workspace_id: scratch.workspaceId, node_id: scratch.listId, type: 'table', name: 'Table', config: { v: 1, showSubtasks: 'separate', ...config }, owner_id: USERS.alex.id, rank: 'a0' })
    .select('id')
    .single();
  if (error) throw error;
  await page.goto(`/w/${scratch.slug}/n/${scratch.listId}/${data.id}`);
  await expect(page.getByRole('grid')).toBeVisible();
}

test.afterEach(async () => {
  // Never leave Alex with a running timer for the next spec.
  await db().from('time_entries').update({ ended_at: new Date().toISOString() } as never).eq('user_id', USERS.alex.id).is('ended_at', null);
});

test('timer and manual time in the task panel, with the running-timer pill', async ({ page, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Write launch post', estimate: 120 }]);
  await page.goto(`${listUrl(scratch)}?task=${id}`);
  const section = page.getByRole('dialog').getByTestId('time-section');
  await expect(section.getByText('No time tracked yet')).toBeVisible();

  await section.getByRole('button', { name: 'Start timer' }).click();
  await expect(section.getByRole('button', { name: 'Stop timer' })).toBeVisible();
  const pill = page.getByRole('group', { name: 'Running timer' });
  await expect(pill).toContainText('Write launch post');
  await expect.poll(async () => (await entries(id!)).filter((e) => !e.ended_at).length).toBe(1);

  // With the panel closed, the pill opens the task and stops the timer from anywhere.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await pill.getByRole('button', { name: 'Write launch post' }).click();
  await expect(section.getByRole('button', { name: 'Stop timer' })).toBeVisible();
  await page.keyboard.press('Escape');
  await pill.getByRole('button', { name: 'Stop timer' }).click();
  await expect(pill).toHaveCount(0);
  await page.goto(`${listUrl(scratch)}?task=${id}`);
  await expect(section.getByRole('button', { name: 'Start timer' })).toBeVisible();

  // Manual entry: a bad duration is explained, a good one is saved.
  await section.getByRole('button', { name: 'Add time' }).click();
  const form = section.getByRole('form', { name: 'Add time' });
  await form.getByLabel('Duration').fill('soon');
  await form.getByRole('button', { name: 'Add time' }).click();
  await expect(form.getByRole('alert')).toHaveText('Enter a duration like 45m, 1h 30m or 2h.');
  await form.getByLabel('Duration').fill('1h 30m');
  await form.getByLabel('Note').fill('First draft');
  await form.getByLabel('Billable').check();
  await form.getByRole('button', { name: 'Add time' }).click();
  await expect(form).toHaveCount(0);

  const list = section.getByRole('list', { name: 'Time entries' });
  await expect(list.getByRole('listitem').filter({ hasText: 'First draft' })).toContainText('1h 30m');
  await expect(section.getByText('1h 30m of 2h')).toBeVisible();
  await expect.poll(async () => (await taskRow(id!)).time_tracked_min).toBe(90);
  const manual = (await entries(id!)).find((e) => e.note === 'First draft')!;
  expect([manual.minutes, manual.billable]).toEqual([90, true]);

  // Delete the timer's (zero-minute) entry.
  await list.getByRole('listitem').filter({ hasNotText: 'First draft' }).getByRole('button', { name: 'Delete time entry' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect.poll(async () => (await entries(id!)).length).toBe(1);
});

test('"Time tracked" column with group and grand totals', async ({ page, scratch }) => {
  const [a, b, c] = await seedTasks(scratch, [
    { title: 'Tracked A', status: 'To do' },
    { title: 'Tracked B', status: 'To do' },
    { title: 'Tracked C', status: 'In progress' },
  ]);
  await logTime(a!, 90);
  await logTime(b!, 30);
  await logTime(c!, 45);
  await openTable(page, scratch, { groupBy: 'status', columns: [{ field: 'status' }, { field: 'time_tracked' }] });
  const grid = page.getByRole('grid');
  await expect(grid.getByRole('button', { name: 'Time tracked: Sum 2h. Change calculation' })).toBeVisible();
  await expect(grid.getByRole('button', { name: 'Time tracked: Sum 45m. Change calculation' }).first()).toBeVisible();
  await expect(grid.getByRole('button', { name: 'Time tracked: Sum 2h 45m. Change calculation' })).toBeVisible();
});

test('timesheet shows my week by day and exports CSV', async ({ page, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Client workshop' }]);
  await logTime(id!, 75, { billable: true, note: 'Prep and run' });
  await page.goto(`/w/${scratch.slug}/timesheet`);
  await expect(page.getByRole('heading', { name: 'Timesheet' })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'Client workshop' });
  await expect(row).toContainText('1h 15m');
  await expect(row).toContainText('Prep and run');
  await expect(page.getByRole('list', { name: 'Totals' }).or(page.getByLabel('Totals'))).toContainText('Billable');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^timesheet-.+\.csv$/);
  const csv = await readFile((await file.path())!, 'utf8');
  expect(csv).toContain('Date,Person,Task ID,Task,List,Start,End,Minutes,Hours,Billable,Note');
  expect(csv).toMatch(/Client workshop,.*,75,1\.25,Yes,Prep and run/);

  // Clicking the task opens it in the panel.
  await row.getByRole('button', { name: 'Client workshop' }).click();
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Task title' })).toHaveValue('Client workshop');
});
