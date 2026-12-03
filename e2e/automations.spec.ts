/**
 * Automations end to end: start from a template in a list's menu, fill in its blank, see it run
 * when a task moves to review (assignee and a comment signed "Orbit automation"), read its run
 * history, switch it off, check a member sees it without being able to change it (and hears about
 * the comment from the automation), then delete it and check its comment stays signed.
 */
import type { Page } from '@playwright/test';

import { db, seedTasks } from './support/db';
import { USERS } from './support/env';
import { expect, listUrl, pageAs, test } from './support/test';

async function shots(page: Page, name: string) {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: `test-results/automations-${name}-light.png` });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.screenshot({ path: `test-results/automations-${name}-dark.png` });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: `test-results/automations-${name}-375.png` });
  await page.emulateMedia({ colorScheme: 'light' });
  if (size) await page.setViewportSize(size);
}

test('build an automation from a template, watch it run, and switch it off', async ({ page, browser, scratch }) => {
  await page.goto(listUrl(scratch));
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Automations…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('No automations yet')).toBeVisible();
  await shots(page, 'empty');

  await dialog.getByRole('button', { name: /When moved to review, assign a reviewer/ }).click();
  await dialog.getByRole('button', { name: 'Create automation' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Finish the “assign” action.');
  await dialog.getByRole('combobox', { name: 'Person' }).selectOption({ label: USERS.sam.name });
  await expect(dialog.getByText(`Reads as: When the status changes to In review, assign ${USERS.sam.name} and comment “Ready for review.”`)).toBeVisible();
  await shots(page, 'builder');
  await dialog.getByRole('button', { name: 'Create automation' }).click();

  const row = dialog.getByRole('list', { name: 'Automations' }).getByRole('listitem');
  await expect(row).toHaveCount(1);
  await expect(row.getByText('Assign a reviewer')).toBeVisible();
  await expect(row.getByText('Has not run yet')).toBeVisible();

  // A teammate moves a task to review; the automation runs in the database.
  const [taskId] = await seedTasks(scratch, [{ title: 'Homepage copy' }]);
  const { error } = await db().from('tasks').update({ status_id: scratch.statuses['In review'] }).eq('id', taskId!);
  if (error) throw error;
  const { data: task } = await db().from('tasks').select('assignee_ids').eq('id', taskId!).single();
  expect(task!.assignee_ids).toContain(USERS.sam.id);

  await page.reload();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Automations…' }).click();
  await expect(row.getByText(/Ran 1 time/)).toBeVisible();
  await row.getByRole('button', { name: 'Run history' }).click();
  await expect(dialog.getByRole('list', { name: 'Runs' }).getByText('Homepage copy')).toBeVisible();
  await shots(page, 'history');

  // The comment it left is signed by the automation.
  await dialog.getByRole('button', { name: /Homepage copy/ }).click();
  await expect(page.getByRole('article', { name: 'Comment by Orbit automation' })).toContainText('Ready for review.');

  // Switch it off.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Automations…' }).click();
  await row.getByRole('switch', { name: 'Turn off “Assign a reviewer”' }).click();
  await expect(row.getByRole('switch', { name: 'Turn on “Assign a reviewer”' })).toBeVisible();
  const { data: rule } = await db().from('automations').select('enabled').eq('scope_node_id', scratch.listId).single();
  expect(rule!.enabled).toBe(false);

  // A member can see automations but not change them.
  const sam = await pageAs(browser, 'sam');
  await sam.goto(listUrl(scratch));
  await sam.getByRole('button', { name: 'More', exact: true }).click();
  await sam.getByRole('menuitem', { name: 'Automations…' }).click();
  const samDialog = sam.getByRole('dialog');
  await expect(samDialog.getByText('Assign a reviewer')).toBeVisible();
  await expect(samDialog.getByRole('switch')).toHaveCount(0);
  await expect(samDialog.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(samDialog.getByText('Start from a template')).toHaveCount(0);

  // Sam watches the task now (the automation assigned them): the comment reaches their inbox from
  // the automation, not from whoever moved the task.
  await sam.goto(`/w/${scratch.slug}/inbox`);
  await sam.getByRole('tab', { name: 'All' }).click();
  await expect(sam.locator('#inbox-panel [role="listitem"]').filter({ hasText: 'Homepage copy' }).filter({ hasText: 'Orbit automation commented on' })).toBeVisible();
  await sam.context().close();

  // Deleting the automation keeps its comment signed by it (not "Deleted user").
  await row.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete automation' }).click();
  await expect(dialog.getByText('No automations yet')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto(`${listUrl(scratch)}?task=${taskId}`);
  await expect(page.getByRole('article', { name: 'Comment by Orbit automation' })).toContainText('Ready for review.');
});
