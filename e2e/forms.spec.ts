/**
 * Intake forms end to end: build a form from a list's menu, fill it in signed out, find the task it
 * made (with its custom value, assignee and inbox notification), then turn the form off.
 */
import type { Page } from '@playwright/test';

import { db } from './support/db';
import { USERS } from './support/env';
import { expect, listUrl, pageAs, test } from './support/test';

async function shots(page: Page, name: string) {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: `test-results/forms-${name}-light.png`, fullPage: true });
  await page.emulateMedia({ colorScheme: 'dark' });
  // Inputs fade between colours: let them settle.
  await page.waitForTimeout(300);
  await page.screenshot({ path: `test-results/forms-${name}-dark.png`, fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });
}

test('build a form, answer it signed out, and turn it off', async ({ page, browser, scratch }) => {
  const { data: field, error } = await db()
    .from('custom_fields')
    .insert({ workspace_id: scratch.workspaceId, scope_id: scratch.spaceId, type: 'dropdown', name: 'Team', config: { options: [{ id: 'o-design', label: 'Design', color: '#6366f1' }, { id: 'o-eng', label: 'Engineering', color: '#22c55e' }] } })
    .select('id')
    .single();
  if (error) throw error;

  await page.goto(listUrl(scratch));
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Forms…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('No forms yet')).toBeVisible();
  await dialog.getByRole('button', { name: 'New form' }).click();

  await dialog.getByRole('textbox', { name: 'Form name' }).or(dialog.locator('input').first()).first().fill('Design requests');
  await dialog.getByRole('combobox', { name: 'Add a question' }).selectOption({ label: 'Team' });
  await dialog.getByRole('switch', { name: 'Question 3 required' }).click();
  await dialog.getByRole('combobox', { name: 'Assign new tasks to' }).selectOption({ label: USERS.sam.name });
  await dialog.getByPlaceholder('Thanks! Your response was sent.').fill('Thanks, the design team will reply within a day.');

  // The preview checks answers without saving anything.
  await dialog.getByRole('radio', { name: 'Preview' }).or(dialog.getByRole('button', { name: 'Preview' })).first().click();
  await expect(dialog.getByRole('heading', { name: 'Design requests' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Submit' }).click();
  await expect(dialog.getByText('This question is required.').first()).toBeVisible();
  await dialog.getByRole('radio', { name: 'Build' }).or(dialog.getByRole('button', { name: 'Build' })).first().click();

  await dialog.getByRole('button', { name: 'Create form' }).click();
  await expect(page.getByText('Form created. Copy its link to share it.')).toBeVisible();
  await shots(page, 'builder');
  await expect(dialog.getByRole('button', { name: 'Copy link' })).toBeVisible();

  const { data: form } = await db().from('forms').select('id, public_token, fields').eq('list_id', scratch.listId).single();
  expect(form!.fields).toHaveLength(3);

  // A visitor with no account.
  const visitor = await browser.newPage({ storageState: { cookies: [], origins: [] } });
  await visitor.goto(`/f/${form!.public_token}`);
  await expect(visitor.getByRole('heading', { name: 'Design requests' })).toBeVisible();
  await visitor.getByRole('button', { name: 'Submit' }).click();
  await expect(visitor.getByText('This question is required.')).toHaveCount(2);
  await expect(visitor.getByLabel('Title')).toBeFocused();
  await visitor.getByLabel('Title').fill('New landing page hero');
  await expect(visitor.getByText('This question is required.')).toHaveCount(1);
  await visitor.getByLabel('Details').fill('Something bold.\nBlue, please.');
  await visitor.getByLabel('Team').selectOption({ label: 'Design' });
  await shots(visitor, 'public');
  await visitor.setViewportSize({ width: 375, height: 812 });
  await visitor.screenshot({ path: 'test-results/forms-public-375.png', fullPage: true });
  expect(await visitor.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await visitor.getByRole('button', { name: 'Submit' }).click();
  await expect(visitor.getByText('Response sent')).toBeVisible();
  await expect(visitor.getByText('Thanks, the design team will reply within a day.')).toBeVisible();

  const { data: task } = await db().from('tasks').select('id, title, description_text, assignee_ids, custom').eq('list_id', scratch.listId).single();
  expect(task).toMatchObject({ title: 'New landing page hero', description_text: 'Something bold.\nBlue, please.', assignee_ids: [USERS.sam.id], custom: { [field!.id]: 'o-design' } });
  const { data: notes } = await db().from('notifications').select('user_id, kind').eq('task_id', task!.id);
  expect(notes).toEqual([{ user_id: USERS.sam.id, kind: 'form' }]);

  // The task shows up in the list.
  await expect(page.getByText('New landing page hero')).toBeVisible();

  // Turning the form off closes the link.
  await dialog.getByRole('button', { name: 'All forms' }).click();
  await dialog.getByRole('switch', { name: 'Turn off Design requests' }).click();
  await expect(dialog.getByText('Turned off')).toBeVisible();
  await expect.poll(async () => (await db().from('forms').select('enabled').eq('id', form!.id).single()).data?.enabled).toBe(false);
  await visitor.goto(`/f/${form!.public_token}`);
  await expect(visitor.getByRole('heading', { name: 'This form is not available' })).toBeVisible();
  await visitor.close();
});

test('a wrong link says the form is not available', async ({ browser }) => {
  const visitor = await browser.newPage({ storageState: { cookies: [], origins: [] } });
  await visitor.goto('/f/not-a-real-token');
  await expect(visitor.getByRole('heading', { name: 'This form is not available' })).toBeVisible();
  await visitor.close();
});

test('a guest who can edit the list does not get "Forms…"', async ({ browser, scratch }) => {
  const { error } = await db().from('access_grants').insert({ workspace_id: scratch.workspaceId, node_id: scratch.listId, user_id: USERS.casey.id, perm: 3 });
  expect(error).toBeNull();
  const casey = await pageAs(browser, 'casey');
  await casey.goto(listUrl(scratch));
  await casey.getByRole('button', { name: 'More', exact: true }).click();
  await expect(casey.getByRole('menuitem', { name: 'Sharing & permissions…' })).toBeVisible();
  await expect(casey.getByRole('menuitem', { name: 'Forms…' })).toHaveCount(0);
  await casey.context().close();
});
