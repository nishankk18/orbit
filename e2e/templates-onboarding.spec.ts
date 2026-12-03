/**
 * Templates and onboarding, end to end: saving a list as a template from its menu, building a new
 * list from it and a folder from the gallery, managing templates in Settings, and the Home "Get
 * started" card with the sample project. Everything is made in scratch spaces and removed after.
 */
import type { Page } from '@playwright/test';

import { db, dayISO, seedTasks } from './support/db';
import { USERS } from './support/env';
import { expect, test } from './support/test';

const nav = (page: Page) => page.getByRole('navigation', { name: 'Workspace' });
const rand = () => Math.random().toString(36).slice(2, 7);

test('save a list as a template, use it, and manage it in Settings', async ({ page, scratch }) => {
  const [parent] = await seedTasks(scratch, [{ title: 'Draft the brief', status: 'In progress', due: dayISO(2), assignees: ['alex'] }]);
  await seedTasks(scratch, [{ title: 'Gather examples', parent }]);
  const name = `Launch kit ${rand()}`;

  try {
    await page.goto(`/w/${scratch.slug}/n/${scratch.listId}`);
    const row = nav(page).locator(`[data-node="${scratch.listId}"]`);
    await row.hover();
    await row.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Save as template…' }).click();

    const save = page.getByRole('dialog', { name: 'Save as template' });
    await save.getByLabel('Template name').fill(name);
    await expect(save.getByRole('switch', { name: 'Keep assignees' })).toHaveAttribute('aria-checked', 'false');
    await save.getByRole('button', { name: 'Save template' }).click();
    await expect(page.getByText(`Saved “${name}” as a template`)).toBeVisible();
    await expect(save).toBeHidden();

    // A new list from it, in the same space.
    const space = nav(page).locator(`[data-node="${scratch.spaceId}"]`);
    await space.hover();
    await space.getByRole('button', { name: 'New list' }).click();
    const create = page.getByRole('dialog', { name: 'New list' });
    await create.getByRole('button', { name: 'Use a template' }).click();
    await create.getByRole('option', { name: new RegExp(name) }).click();
    await create.getByRole('button', { name: 'Create list' }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await expect(page.getByText('Draft the brief')).toBeVisible();

    const { data: copies } = await db().from('nodes').select('id').eq('parent_id', scratch.spaceId).eq('name', name);
    const { data: tasks } = await db().from('tasks').select('title, assignee_ids, parent_id').eq('list_id', copies![0]!.id);
    expect(tasks).toHaveLength(2);
    expect(tasks!.every((t) => t.assignee_ids.length === 0)).toBe(true);
    expect(tasks!.filter((t) => t.parent_id)).toHaveLength(1);

    // A folder from the gallery carries its own workflow and fields.
    await space.hover();
    await space.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'New folder' }).click();
    const folder = page.getByRole('dialog', { name: 'New folder' });
    await folder.getByRole('button', { name: 'Use a template' }).click();
    await folder.getByRole('option', { name: /Sales CRM/ }).click();
    await folder.getByRole('button', { name: 'Create folder' }).click();
    await expect(page.getByRole('heading', { name: 'Sales CRM' })).toBeVisible();
    const { data: folders } = await db().from('nodes').select('id, settings').eq('parent_id', scratch.spaceId).eq('kind', 'folder');
    expect(folders![0]!.settings).toMatchObject({ own_statuses: true });
    const { data: pipeline } = await db().from('nodes').select('id').eq('parent_id', folders![0]!.id).eq('name', 'Pipeline');
    const { count: deals } = await db().from('tasks').select('id', { count: 'exact', head: true }).eq('list_id', pipeline![0]!.id);
    expect(deals).toBe(4);

    // Settings: rename, then delete.
    await page.goto(`/w/${scratch.slug}/settings/templates`);
    await page.getByRole('button', { name: `Edit ${name}` }).click();
    const edit = page.getByRole('dialog', { name: 'Edit template' });
    await edit.getByLabel('Name').fill(`${name} v2`);
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(`${name} v2`)).toBeVisible();
    await page.getByRole('button', { name: `Delete ${name} v2` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete template' }).click();
    await expect(page.getByText(`${name} v2`)).toHaveCount(0);
  } finally {
    await db().from('templates').delete().like('name', `${name}%`);
  }
});

test('Get started card ticks steps and adds and removes the sample project', async ({ page, scratch }) => {
  const cleanup = async () => {
    await db().from('nodes').delete().eq('workspace_id', scratch.workspaceId).contains('settings', { sample: true }).eq('created_by', USERS.alex.id);
  };
  await cleanup();
  try {
    await page.goto(`/w/${scratch.slug}/home`);
    const card = page.getByRole('region', { name: /Get started|You’re all set/ });
    await expect(card).toBeVisible();

    // The command menu step ticks once it has been opened.
    await expect(card.locator('[data-step="palette"]')).not.toHaveAttribute('data-done', 'true');
    // Retried: once in four runs the first click landed while the dev server was reloading.
    await expect(async () => {
      await card.locator('[data-step="palette"]').getByRole('button', { name: 'Try it' }).click({ timeout: 3_000 });
      await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await page.keyboard.press('Escape');
    await expect(card.locator('[data-step="palette"]')).toHaveAttribute('data-done', 'true');

    // Sample project: added, opened, then removed to Trash.
    await card.getByRole('button', { name: 'Add a sample project' }).click();
    await expect(page.getByRole('heading', { name: 'Sample project' })).toBeVisible();
    await expect(page.getByText('Homepage design').first()).toBeVisible();
    const { data: sample } = await db().from('nodes').select('id').eq('workspace_id', scratch.workspaceId).contains('settings', { sample: true }).is('deleted_at', null);
    expect(sample).toHaveLength(1);
    const { count } = await db().from('tasks').select('id', { count: 'exact', head: true }).in('list_id', (await db().from('nodes').select('id').eq('parent_id', sample![0]!.id)).data!.map((n) => n.id)).is('parent_id', null);
    expect(count).toBe(12);

    await page.goto(`/w/${scratch.slug}/home`);
    await card.getByRole('button', { name: 'Remove sample project' }).click();
    await expect(card.getByRole('button', { name: 'Add a sample project' })).toBeVisible();
    await expect(nav(page).getByText('Sample project')).toHaveCount(0);

    // Dismissed for good on this browser.
    await card.getByRole('button', { name: 'Dismiss Get started' }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Home' })).toBeVisible();
    await expect(page.getByRole('region', { name: /Get started/ })).toHaveCount(0);
  } finally {
    await cleanup();
  }
});
