/**
 * Search that finds comments and checklist items, the bulk Repeat action, the 404 page, the
 * offline banner and the skip link, end to end.
 */
import type { Page } from '@playwright/test';

import { expect, listUrl, test } from './support/test';
import { db, dayISO, seedTasks, taskRow } from './support/db';
import { USERS } from './support/env';

const uniq = () => Math.random().toString(36).slice(2, 7);
const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });
const rowOf = (page: Page, title: string) => page.getByRole('row').filter({ has: page.getByText(title, { exact: true }) });

async function ready(page: Page) {
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
}

test('Cmd+K finds a task by its comment and by its checklist item', async ({ page, scratch }) => {
  const word = `zebra${uniq()}`;
  const [taskId, otherId] = await seedTasks(scratch, [{ title: 'Payroll review' }, { title: 'Vendor calls' }]);
  const comment = await db()
    .from('comments')
    .insert({ task_id: taskId, body: { type: 'doc' }, body_text: `Numbers for ${word} are final`, created_by: USERS.alex.id });
  expect(comment.error).toBeNull();
  const checklist = await db().from('checklists').insert({ task_id: otherId }).select('id').single();
  expect(checklist.error).toBeNull();
  const item = await db().from('checklist_items').insert({ checklist_id: checklist.data!.id, title: `Ring the ${word} supplier` });
  expect(item.error).toBeNull();

  await page.goto(listUrl(scratch));
  await ready(page);
  await page.keyboard.press('ControlOrMeta+k');
  await palette(page).getByRole('combobox').fill(word);
  const fromComment = palette(page).getByRole('option', { name: new RegExp(`Payroll review, In comment: Numbers for ${word}`) });
  await expect(fromComment).toBeVisible();
  await expect(palette(page).getByRole('option', { name: new RegExp(`Vendor calls, In checklist: Ring the ${word} supplier`) })).toBeVisible();
  await fromComment.click();
  await expect(page).toHaveURL(new RegExp(`task=${taskId}`));
});

test('bulk Repeat sets one rule on every selected task', async ({ page, scratch }) => {
  const [datedId, undatedId] = await seedTasks(scratch, [{ title: 'Dated chore', due: dayISO(2) }, { title: 'Undated chore' }]);
  await page.goto(listUrl(scratch));
  for (const t of ['Dated chore', 'Undated chore']) {
    const row = rowOf(page, t);
    await row.hover();
    await row.getByRole('button', { name: 'Select' }).click();
  }
  await page.getByRole('button', { name: 'Repeat', exact: true }).click();
  await page.getByRole('radio', { name: 'Daily' }).check();
  await page.locator('form').getByRole('button', { name: 'Repeat', exact: true }).click();

  await expect.poll(async () => (await taskRow(datedId!)).recurrence?.freq ?? null).toBe('day');
  await expect.poll(async () => (await taskRow(undatedId!)).recurrence?.freq ?? null).toBe('day');
  expect((await taskRow(undatedId!)).due_at, 'an undated task gets a date to repeat from').not.toBeNull();
  expect(Date.parse((await taskRow(datedId!)).due_at), 'a dated task keeps its date').toBe(Date.parse(dayISO(2)));
});

test('unknown addresses show a 404 page', async ({ page, scratch }) => {
  await page.goto('/no-such-page');
  await expect(page.getByText('Page not found')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to Orbit' })).toBeVisible();

  await page.goto(`/w/${scratch.slug}/no-such-page`);
  await ready(page);
  await expect(page.getByText('Page not found')).toBeVisible();
  await page.getByRole('link', { name: 'Go to Home' }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${scratch.slug}/home$`));
});

test('an offline banner shows while the connection is down', async ({ page, context, scratch }) => {
  await page.goto(listUrl(scratch));
  await ready(page);
  const banner = page.getByRole('status').filter({ hasText: 'You are offline' });
  await context.setOffline(true);
  await expect(banner).toBeVisible();
  await context.setOffline(false);
  await expect(banner).toBeHidden();
});

test('the first Tab offers a skip link to the main content', async ({ page, scratch }) => {
  await page.goto(listUrl(scratch));
  await ready(page);
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#main')).toBeFocused();
});
