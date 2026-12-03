import { expect, listUrl, test } from './support/test';
import { seedTasks, taskRow } from './support/db';

test('create a task in plain English, open it and comment', async ({ page, scratch }) => {
  await seedTasks(scratch, [{ title: 'Existing task', status: 'To do' }]);
  await page.goto(listUrl(scratch));
  await expect(page.getByText('Existing task')).toBeVisible();

  // Inline add understands dates, priority and people.
  await page.getByRole('button', { name: 'Add task' }).first().click();
  const input = page.getByPlaceholder(/Task name/);
  await input.fill('Write the release notes tomorrow !high @sam');
  await input.press('Enter');
  const row = page.getByRole('row').filter({ hasText: 'Write the release notes' });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: /^Due date:/ })).toContainText('Tomorrow');

  // Open the task panel and post a comment.
  await row.getByText('Write the release notes', { exact: true }).click();
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('textbox', { name: /title/i }).first()).toHaveValue(/Write the release notes/);
  const composer = panel.getByRole('textbox', { name: 'Comment' });
  await composer.click();
  await page.keyboard.type('Draft is in the doc');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(panel.getByText('Draft is in the doc').first()).toBeVisible();
  await expect(composer).toHaveText('');
});

test('status changes are saved and survive a reload', async ({ page, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Ship it', status: 'To do' }]);
  await page.goto(listUrl(scratch));
  const row = page.getByRole('row').filter({ hasText: 'Ship it' });
  await row.getByRole('button', { name: /^Status:/ }).click();
  await page.getByRole('option', { name: 'In progress' }).click();
  await expect.poll(async () => (await taskRow(id!)).status_id).toBe(scratch.statuses['In progress']);
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: 'Ship it' })).toBeVisible();
});
