/**
 * The shell: sidebar tree (create, rename, colour, delete + undo, favourites, drag and drop),
 * private spaces and sharing, the statuses editor, shared field pickers and the theme.
 * Everything happens in scratch spaces; nothing here touches the seed data.
 */
import type { Locator, Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

import { dayISO, db, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS } from './support/env';
import { expect, listUrl, pageAs, test } from './support/test';

// Other runs clean test-results while this one is going: QA_SHOTS keeps a copy somewhere stable.
async function shot(page: Page, name: string) {
  const buffer = await page.screenshot({ path: `test-results/qa-shell-${name}.png` });
  if (process.env.QA_SHOTS) await writeFile(`${process.env.QA_SHOTS}/qa-shell-${name}.png`, buffer);
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Workspace' });
const treeRow = (page: Page, id: string): Locator => nav(page).locator(`[data-node="${id}"]`);

async function nodeRow(id: string) {
  const { data, error } = await db().from('nodes').select('*').eq('id', id).single();
  if (error) throw error;
  return data as { id: string; name: string; color: string | null; parent_id: string | null; rank: string; deleted_at: string | null; is_private: boolean; settings: Record<string, unknown>; kind: string };
}

async function nodeByName(workspaceId: string, name: string) {
  const { data } = await db().from('nodes').select('*').eq('workspace_id', workspaceId).eq('name', name).is('deleted_at', null);
  return (data ?? [])[0] as { id: string; parent_id: string | null; kind: string; is_private: boolean; color: string | null; icon: string | null } | undefined;
}

async function addNode(scratch: Scratch, input: { kind: 'folder' | 'list'; name: string; parent?: string; rank: string }): Promise<string> {
  const { data, error } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: input.parent ?? scratch.spaceId, kind: input.kind, name: input.name, rank: input.rank, created_by: USERS.alex.id })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

async function openRowMenu(page: Page, id: string) {
  const row = treeRow(page, id);
  await row.hover();
  await row.getByRole('button', { name: 'More actions' }).click();
  return page.getByRole('menu');
}

async function settle(page: Page) {
  // Let colour transitions finish before a screenshot.
  await page.waitForTimeout(300);
}

test.describe('sidebar tree', () => {
  test('create a space, a folder in it and a list in the folder through the dialogs', async ({ page, scratch }) => {
    const name = `QA space ${Math.random().toString(36).slice(2, 7)}`;
    await page.goto(listUrl(scratch));
    try {
      await nav(page).getByRole('button', { name: 'New space' }).click();
      const dialog = page.getByRole('dialog', { name: 'New space' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Create space' })).toBeDisabled();
      await dialog.getByPlaceholder('Marketing').fill(name);
      await dialog.getByRole('button', { name: '#14b8a6' }).click();
      await dialog.getByRole('button', { name: 'rocket' }).click();
      await shot(page, 'create-space-light');
      await dialog.getByRole('button', { name: 'Create space' }).click();
      await expect(dialog).toBeHidden();

      await expect.poll(async () => (await nodeByName(scratch.workspaceId, name))?.id).toBeTruthy();
      const space = (await nodeByName(scratch.workspaceId, name))!;
      expect(space).toMatchObject({ kind: 'space', parent_id: null, color: '#14b8a6', icon: 'rocket', is_private: false });
      await expect(page).toHaveURL(new RegExp(`/n/${space.id}`));
      await expect(treeRow(page, space.id)).toBeVisible();

      // A folder inside it, from the row menu.
      const menu = await openRowMenu(page, space.id);
      await menu.getByRole('menuitem', { name: 'New folder' }).click();
      const folderDialog = page.getByRole('dialog', { name: 'New folder' });
      await folderDialog.getByPlaceholder('Q4 projects').fill('Planning');
      await folderDialog.getByPlaceholder('Q4 projects').press('Enter');
      await expect(folderDialog).toBeHidden();
      await expect.poll(async () => (await nodeByName(scratch.workspaceId, 'Planning'))?.parent_id).toBe(space.id);
      const folder = (await nodeByName(scratch.workspaceId, 'Planning'))!;
      await expect(treeRow(page, folder.id)).toBeVisible();

      // A list inside the folder, from its + button.
      await treeRow(page, folder.id).hover();
      await treeRow(page, folder.id).getByRole('button', { name: 'New list' }).click();
      const listDialog = page.getByRole('dialog', { name: 'New list' });
      await listDialog.getByPlaceholder('Launch plan').fill('Sprint board');
      await listDialog.getByRole('button', { name: 'Create list' }).click();
      await expect.poll(async () => (await nodeByName(scratch.workspaceId, 'Sprint board'))?.parent_id).toBe(folder.id);
      const list = (await nodeByName(scratch.workspaceId, 'Sprint board'))!;
      await expect(treeRow(page, list.id)).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`/n/${list.id}`));
      await shot(page, 'tree-created-light');
    } finally {
      await db().from('nodes').delete().eq('workspace_id', scratch.workspaceId).eq('name', name);
    }
  });

  test('rename inline, by double-click and from the menu; Escape cancels', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    const row = treeRow(page, scratch.listId);
    await expect(row).toBeVisible();

    await row.getByRole('link').dblclick();
    const input = row.getByRole('textbox');
    await expect(input).toBeFocused();
    await input.fill('Renamed by double click');
    await input.press('Enter');
    await expect(row.getByRole('link', { name: 'Renamed by double click' })).toBeVisible();
    await expect.poll(async () => (await nodeRow(scratch.listId)).name).toBe('Renamed by double click');

    const menu = await openRowMenu(page, scratch.listId);
    await menu.getByRole('menuitem', { name: 'Rename' }).click();
    await expect(row.getByRole('textbox')).toBeFocused();
    await row.getByRole('textbox').fill('Should not stick');
    await row.getByRole('textbox').press('Escape');
    await expect(row.getByRole('link', { name: 'Renamed by double click' })).toBeVisible();

    // A rename made elsewhere shows up, and editing starts from the current name.
    await db().from('nodes').update({ name: 'Renamed elsewhere' }).eq('id', scratch.listId);
    await page.reload();
    await expect(row.getByRole('link', { name: 'Renamed elsewhere' })).toBeVisible();
    await row.getByRole('link').dblclick();
    await expect(row.getByRole('textbox')).toHaveValue('Renamed elsewhere');
    await row.getByRole('textbox').press('Escape');
    expect((await nodeRow(scratch.listId)).name).toBe('Renamed elsewhere');
  });

  test('colour from the menu', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    // Other runs add and remove spaces above this one, which can slide the open menu out from
    // under the pointer: start the gesture over if that happens.
    await expect(async () => {
      if (await page.getByRole('menu').count()) await page.keyboard.press('Escape');
      const menu = await openRowMenu(page, scratch.spaceId);
      await menu.getByRole('menuitem', { name: 'Color' }).click({ timeout: 3_000 });
      await page.getByRole('menuitem', { name: '#ef4444' }).click({ timeout: 3_000 });
      await expect.poll(async () => (await nodeRow(scratch.spaceId)).color, { timeout: 3_000 }).toBe('#ef4444');
    }).toPass({ timeout: 30_000 });
    await expect(page.getByRole('menu')).toHaveCount(0);

    // And from the keyboard: the swatches are menu items.
    await openRowMenu(page, scratch.spaceId);
    await page.getByRole('menuitem', { name: 'Color' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('menuitem', { name: '#6366f1' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    // Radix moves roving focus on the next tick.
    await expect(page.getByRole('menuitem', { name: '#8b5cf6' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await nodeRow(scratch.spaceId)).color).toBe('#8b5cf6');
    await expect(page.getByRole('menu')).toHaveCount(0);
  });

  test('delete a list, then undo from the toast', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    const menu = await openRowMenu(page, scratch.listId);
    await menu.getByRole('menuitem', { name: 'Delete' }).click();
    const confirm = page.getByRole('dialog', { name: /^Delete/ });
    await expect(confirm).toContainText('will move to Trash');
    await shot(page, 'delete-confirm-light');
    await confirm.getByRole('button', { name: 'Move to Trash' }).click();
    await expect(treeRow(page, scratch.listId)).toBeHidden();
    await expect.poll(async () => (await nodeRow(scratch.listId)).deleted_at).not.toBeNull();

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(treeRow(page, scratch.listId)).toBeVisible();
    await expect.poll(async () => (await nodeRow(scratch.listId)).deleted_at).toBeNull();
  });

  test('favourites: add from the menu, open from the Favorites section, remove', async ({ page, scratch }) => {
    await page.goto(`/w/${scratch.slug}/home`);
    const name = (await nodeRow(scratch.listId)).name;
    // The favourite shows up as a second link to the list, above the tree.
    const links = nav(page).getByRole('link', { name, exact: true });
    await expect(links).toHaveCount(1);
    let menu = await openRowMenu(page, scratch.listId);
    await menu.getByRole('menuitem', { name: 'Add to favorites' }).click();
    await expect(page.getByText('Favorites', { exact: true })).toBeVisible();
    await expect(links).toHaveCount(2);
    await expect.poll(async () => (await db().from('favorites').select('id').eq('target_id', scratch.listId)).data?.length).toBe(1);
    await links.first().click();
    await expect(page).toHaveURL(new RegExp(`/n/${scratch.listId}`));

    menu = await openRowMenu(page, scratch.listId);
    await menu.getByRole('menuitem', { name: 'Remove from favorites' }).click();
    await expect.poll(async () => (await db().from('favorites').select('id').eq('target_id', scratch.listId)).data?.length).toBe(0);
    await expect(links).toHaveCount(1);
  });

  test('drag to reorder lists and to move a list into a folder (persists)', async ({ page, scratch }) => {
    const second = await addNode(scratch, { kind: 'list', name: 'Second list', rank: 'a1' });
    const folder = await addNode(scratch, { kind: 'folder', name: 'Drop folder', rank: 'a2' });
    await page.goto(listUrl(scratch));
    const first = treeRow(page, scratch.listId);
    await expect(treeRow(page, second)).toBeVisible();

    // Other runs add and remove spaces in the same workspace, which can shift the tree under a
    // drag in flight: retry the gesture (both drops are idempotent) until it lands.
    const dropUntil = async (source: Locator, target: Locator, y: number, landed: () => Promise<boolean>) => {
      await expect(async () => {
        await source.dragTo(target, { targetPosition: { x: 60, y } });
        await expect.poll(landed, { timeout: 3_000 }).toBe(true);
      }).toPass({ timeout: 25_000 });
    };

    // Second list above the first: drop on the top edge of the first row.
    await dropUntil(treeRow(page, second), first, 3, async () => (await nodeRow(second)).rank < (await nodeRow(scratch.listId)).rank);

    // The first list into the folder: drop on the middle of the folder row.
    await dropUntil(treeRow(page, scratch.listId), treeRow(page, folder), 15, async () => (await nodeRow(scratch.listId)).parent_id === folder);

    await page.reload();
    await expect(treeRow(page, scratch.listId)).toBeVisible();
    const ids = await nav(page).locator(`[data-node="${scratch.spaceId}"] ~ div [data-node]`).evaluateAll((els) => els.map((e) => e.getAttribute('data-node')));
    expect(ids.indexOf(second)).toBeLessThan(ids.indexOf(folder));
    expect(ids.indexOf(folder)).toBeLessThan(ids.indexOf(scratch.listId));
  });
});

test.describe('statuses editor', () => {
  test('add, rename, recolour, change category and delete with tasks reassigned', async ({ page, scratch }) => {
    const [review] = await seedTasks(scratch, [{ title: 'Waiting for review', status: 'In review' }]);
    await page.goto(listUrl(scratch));
    const menu = await openRowMenu(page, scratch.spaceId);
    await menu.getByRole('menuitem', { name: 'Statuses…' }).click();
    const dialog = page.getByRole('dialog', { name: /^Statuses for/ });
    await expect(dialog.getByRole('textbox')).toHaveCount(4);
    await shot(page, 'statuses-light');

    // Add a status to Active and rename it.
    await dialog.getByRole('button', { name: 'Add' }).nth(1).click();
    await expect(dialog.getByRole('textbox')).toHaveCount(5);
    const values = await dialog.getByRole('textbox').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    expect(values).toEqual(['To do', 'In progress', 'In review', 'New status', 'Done']);
    const fresh = dialog.getByRole('textbox').nth(3);
    await fresh.fill('Blocked');
    await fresh.press('Enter');
    await expect.poll(async () => (await db().from('statuses').select('name, category').eq('scope_id', scratch.spaceId).eq('name', 'Blocked')).data).toEqual([{ name: 'Blocked', category: 'active' }]);
    // An empty name is not saved: the field goes back to the current one.
    await fresh.fill('');
    await fresh.press('Enter');
    await expect(fresh).toHaveValue('Blocked');

    // Recolour it.
    const blockedRow = dialog.locator('div.group').nth(3);
    await blockedRow.getByRole('button', { name: 'Color' }).click();
    await page.getByRole('button', { name: '#ef4444' }).click();
    await expect.poll(async () => (await db().from('statuses').select('color').eq('scope_id', scratch.spaceId).eq('name', 'Blocked').single()).data?.color).toBe('#ef4444');
    await page.keyboard.press('Escape');

    // Move it to the Done category.
    await blockedRow.getByRole('combobox', { name: 'Category' }).selectOption('done');
    await expect.poll(async () => (await db().from('statuses').select('category').eq('scope_id', scratch.spaceId).eq('name', 'Blocked').single()).data?.category).toBe('done');

    // Delete "In review": its task moves to the other active status.
    const reviewRow = dialog.locator('div.group').nth(2);
    await expect(reviewRow.getByRole('textbox')).toHaveValue('In review');
    await reviewRow.hover();
    await reviewRow.getByRole('button', { name: 'Delete status' }).click();
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: /Delete “In review”/ }));
    if (await confirm.isVisible().catch(() => false)) await confirm.getByRole('button', { name: /Delete/ }).last().click();
    await expect(dialog.getByRole('textbox')).toHaveCount(4);
    expect(await dialog.getByRole('textbox').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).not.toContain('In review');
    await expect.poll(async () => (await taskRow(review!)).status_id).toBe(scratch.statuses['In progress']);
  });

  test('a list can switch to its own statuses and back', async ({ page, scratch }) => {
    await seedTasks(scratch, [{ title: 'Keeps a status', status: 'In progress' }]);
    await page.goto(listUrl(scratch));
    const menu = await openRowMenu(page, scratch.listId);
    await menu.getByRole('menuitem', { name: 'Statuses…' }).click();
    const dialog = page.getByRole('dialog', { name: /^Statuses for/ });
    const toggle = dialog.getByRole('switch', { name: 'Custom statuses' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(dialog.getByRole('button', { name: 'Add' })).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect.poll(async () => (await db().from('statuses').select('name').eq('scope_id', scratch.listId)).data?.length).toBe(4);
    await expect(dialog.getByRole('button', { name: 'Add' }).first()).toBeVisible();
    const own = (await db().from('statuses').select('id, name').eq('scope_id', scratch.listId)).data!;
    const { data: task } = await db().from('tasks').select('status_id').eq('list_id', scratch.listId).single();
    expect(own.find((s) => s.id === task!.status_id)?.name).toBe('In progress');
    await shot(page, 'statuses-list-own-light');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect.poll(async () => (await db().from('statuses').select('name').eq('scope_id', scratch.listId)).data?.length).toBe(0);
    await expect.poll(async () => (await db().from('tasks').select('status_id').eq('list_id', scratch.listId).single()).data?.status_id).toBe(scratch.statuses['In progress']);
  });
});

// ---------------------------------------------------------------------------------------------
// Privacy and sharing
// ---------------------------------------------------------------------------------------------

async function sees(browser: import('@playwright/test').Browser, user: 'sam' | 'jordan' | 'casey', slug: string, name: string): Promise<boolean> {
  const page = await pageAs(browser, user);
  try {
    await page.goto(`/w/${slug}/home`);
    const sidebar = nav(page);
    // Wait for the tree (seeded spaces or the guest's shared items) before judging.
    await expect(sidebar.locator('[data-node]').first()).toBeVisible();
    return await sidebar.getByRole('link', { name, exact: true }).isVisible();
  } finally {
    await page.context().close();
  }
}

test.describe('privacy and sharing', () => {
  test('a private space shared with one member is hidden from everyone else', async ({ page, browser, scratch }) => {
    const name = `QA private ${Math.random().toString(36).slice(2, 7)}`;
    await page.goto(listUrl(scratch));
    try {
      await nav(page).getByRole('button', { name: 'New space' }).click();
      const dialog = page.getByRole('dialog', { name: 'New space' });
      await dialog.getByPlaceholder('Marketing').fill(name);
      await dialog.getByRole('switch', { name: 'Private' }).click();
      await expect(dialog.getByRole('switch', { name: 'Private' })).toHaveAttribute('aria-checked', 'true');
      await dialog.getByRole('button', { name: 'Create space' }).click();
      await expect(dialog).toBeHidden();
      await expect.poll(async () => (await nodeByName(scratch.workspaceId, name))?.is_private).toBe(true);
      const space = (await nodeByName(scratch.workspaceId, name))!;
      await expect(treeRow(page, space.id).locator('svg.lucide-lock')).toBeVisible();

      // Share it with Sam only.
      const menu = await openRowMenu(page, space.id);
      await menu.getByRole('menuitem', { name: 'Sharing & permissions…' }).click();
      const share = page.getByRole('dialog', { name: `Share “${name}”` });
      await expect(share.getByText('Private', { exact: true })).toBeVisible();
      await share.getByRole('combobox', { name: 'Person' }).selectOption(USERS.sam.id);
      await share.getByRole('combobox', { name: 'Permission', exact: true }).selectOption('3');
      await share.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(share.getByText(USERS.sam.name)).toBeVisible();
      await expect.poll(async () => (await db().from('access_grants').select('perm').eq('node_id', space.id).eq('user_id', USERS.sam.id)).data).toEqual([{ perm: 3 }]);
      await shot(page, 'share-private-light');
      await page.keyboard.press('Escape');

      expect(await sees(browser, 'sam', scratch.slug, name)).toBe(true);
      expect(await sees(browser, 'jordan', scratch.slug, name)).toBe(false);
      expect(await sees(browser, 'casey', scratch.slug, name)).toBe(false);

      // Jordan cannot open it by URL either.
      const jordan = await pageAs(browser, 'jordan');
      await jordan.goto(`/w/${scratch.slug}/n/${space.id}`);
      await expect(jordan.getByText(name)).toHaveCount(0);
      await jordan.context().close();
    } finally {
      await db().from('nodes').delete().eq('workspace_id', scratch.workspaceId).eq('name', name);
    }
  });

  test('a guest sees only the list shared with them, and loses it when access is removed', async ({ page, browser, scratch }) => {
    await seedTasks(scratch, [{ title: 'Visible to the client', status: 'To do' }]);
    const listName = (await nodeRow(scratch.listId)).name;
    const spaceName = (await nodeRow(scratch.spaceId)).name;
    const other = await addNode(scratch, { kind: 'list', name: `Internal ${Math.random().toString(36).slice(2, 6)}`, rank: 'a1' });
    await page.goto(listUrl(scratch));
    const menu = await openRowMenu(page, scratch.listId);
    await menu.getByRole('menuitem', { name: 'Sharing & permissions…' }).click();
    const share = page.getByRole('dialog', { name: /^Share/ });
    await share.getByRole('combobox', { name: 'Person' }).selectOption(USERS.casey.id);
    await share.getByRole('combobox', { name: 'Permission', exact: true }).selectOption('1');
    await share.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(share.getByText(USERS.casey.name)).toBeVisible();
    await expect(share.getByRole('combobox', { name: `Permission for ${USERS.casey.name}` })).toHaveValue('1');

    const casey = await pageAs(browser, 'casey');
    await casey.goto(`/w/${scratch.slug}/home`);
    const sidebar = nav(casey);
    await expect(sidebar.getByText('Shared with you')).toBeVisible();
    await expect(sidebar.getByRole('link', { name: listName, exact: true })).toBeVisible();
    await expect(sidebar.getByRole('link', { name: spaceName, exact: true })).toHaveCount(0);
    await expect(sidebar.getByRole('link', { name: (await nodeRow(other)).name, exact: true })).toHaveCount(0);
    await expect(sidebar.getByRole('button', { name: 'New space' })).toHaveCount(0);
    await sidebar.getByRole('link', { name: listName, exact: true }).click();
    await expect(casey.getByText('Visible to the client')).toBeVisible();
    await shot(casey, 'guest-view-light');

    // Remove Casey's access.
    await share.getByRole('button', { name: 'Remove access' }).click();
    await expect.poll(async () => (await db().from('access_grants').select('id').eq('node_id', scratch.listId).eq('user_id', USERS.casey.id)).data?.length).toBe(0);
    await casey.goto(`/w/${scratch.slug}/home`);
    await expect(nav(casey).locator('[data-node]').first()).toBeVisible();
    await expect(nav(casey).getByRole('link', { name: listName, exact: true })).toHaveCount(0);
    await casey.context().close();
  });
});

// ---------------------------------------------------------------------------------------------
// Field pickers
// ---------------------------------------------------------------------------------------------

function zoned(iso: string, tz: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { weekday: parts.weekday, time: `${parts.hour}:${parts.minute}` };
}

test.describe('field pickers', () => {
  test('date picker: quick picks, time toggle, natural language and clear', async ({ page, scratch }) => {
    const [id] = await seedTasks(scratch, [{ title: 'Date me', status: 'To do' }]);
    const { data: profile } = await db().from('profiles').select('timezone').eq('id', USERS.alex.id).single();
    const tz = profile!.timezone as string;
    await page.goto(listUrl(scratch));
    const row = page.getByRole('row').filter({ hasText: 'Date me' });
    const due = row.getByRole('button', { name: /^Due date:/ });

    await due.click();
    const picker = page.getByRole('dialog').filter({ has: page.getByPlaceholder('Type a date: next fri 3pm') });
    await expect(picker.getByPlaceholder('Type a date: next fri 3pm')).toBeFocused();
    await shot(page, 'datepicker-light');
    await picker.getByRole('button', { name: /^Tomorrow/ }).click();
    await expect(picker).toBeHidden();
    await expect.poll(async () => (await taskRow(id!)).due_at?.slice(0, 10)).toBe(dayISO(1).slice(0, 10));
    expect((await taskRow(id!)).due_all_day).toBe(true);
    await expect(due).toContainText('Tomorrow');

    // Add a time, change it, then remove it again.
    await due.click();
    await picker.getByRole('button', { name: 'Add a time' }).click();
    await expect.poll(async () => (await taskRow(id!)).due_all_day).toBe(false);
    expect(zoned((await taskRow(id!)).due_at!, tz).time).toBe('09:00');
    await picker.locator('input[type=time]').fill('14:30');
    await expect.poll(async () => zoned((await taskRow(id!)).due_at!, tz).time).toBe('14:30');
    await picker.getByRole('button', { name: 'Remove time' }).click();
    await expect.poll(async () => (await taskRow(id!)).due_all_day).toBe(true);
    await page.keyboard.press('Escape');

    // Natural language: preview, then Enter.
    await due.click();
    await page.keyboard.type('next fri 3pm');
    await expect(picker.getByText(/↵/)).toContainText('3pm');
    await page.keyboard.press('Enter');
    await expect(picker).toBeHidden();
    await expect.poll(async () => (await taskRow(id!)).due_all_day).toBe(false);
    expect(zoned((await taskRow(id!)).due_at!, tz)).toEqual({ weekday: 'Fri', time: '15:00' });

    // Clear.
    await due.click();
    await picker.getByRole('button', { name: 'Clear' }).click();
    await expect.poll(async () => (await taskRow(id!)).due_at).toBeNull();
  });

  test('pickers work from the keyboard', async ({ page, scratch }) => {
    const [id] = await seedTasks(scratch, [{ title: 'Keyboard only', status: 'To do' }]);
    await page.goto(listUrl(scratch));
    const row = page.getByRole('row').filter({ hasText: 'Keyboard only' });

    // Status: focus the cell, Enter opens, typing filters, Enter picks.
    await row.getByRole('button', { name: /^Status:/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByPlaceholder('Change status…')).toBeFocused();
    await page.keyboard.type('revi');
    // cmdk re-selects the first match after it filters; wait for that like a person would.
    await expect(page.getByRole('option', { name: 'In review' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('option')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await taskRow(id!)).status_id).toBe(scratch.statuses['In review']);
    await expect(page.getByPlaceholder('Change status…')).toBeHidden();

    // Priority: arrows move, Enter picks. The keys stay in the picker: the list behind it must
    // neither move its row focus nor open the task (portals bubble React events to the row).
    await row.getByRole('button', { name: /^Priority:/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('option', { name: 'Urgent' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'High' })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await taskRow(id!)).priority).toBe(2);
    await expect(page.getByRole('option', { name: 'High' })).toBeHidden();
    await expect(page).not.toHaveURL(/[?&]task=/);
    await expect(row.getByRole('button', { name: /^Priority:/ })).toBeFocused();

    // Assignees: type a name, Enter toggles, Escape closes.
    await row.getByRole('button', { name: /^Assignees:/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByPlaceholder('Assign people…')).toBeFocused();
    await page.keyboard.type('jordan');
    await expect(page.getByRole('option', { name: /Jordan Patel/ })).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await taskRow(id!)).assignee_ids).toEqual([USERS.jordan.id]);
    await page.keyboard.press('Escape');
    await expect(page.getByPlaceholder('Assign people…')).toBeHidden();
    // Closing hands focus back to the cell (on the next tick).
    await expect(row.getByRole('button', { name: /^Assignees:/ })).toBeFocused();

    // Dates: ArrowDown leaves the text box for the calendar, arrows move by day and week.
    await row.getByRole('button', { name: /^Due date:/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByPlaceholder('Type a date: next fri 3pm')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    const focusedDay = () => page.evaluate(() => document.activeElement?.getAttribute('data-day'));
    const today = await focusedDay();
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const plus = (key: string, n: number) => {
      const d = new Date(`${key}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };
    await page.keyboard.press('ArrowRight');
    expect(await focusedDay()).toBe(plus(today!, 1));
    await page.keyboard.press('ArrowDown');
    expect(await focusedDay()).toBe(plus(today!, 8));
    await page.keyboard.press('ArrowLeft');
    expect(await focusedDay()).toBe(plus(today!, 7));
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await taskRow(id!)).due_at?.slice(0, 10)).toBe(plus(today!, 7));
    await expect(page.getByPlaceholder('Type a date: next fri 3pm')).toBeHidden();
    await expect(page).not.toHaveURL(/[?&]task=/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Dialogs and pickers in dark mode and on a phone
// ---------------------------------------------------------------------------------------------

async function fitsViewport(page: Page, locator: Locator, label: string) {
  const box = (await locator.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.x, `${label} left edge`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${label} right edge`).toBeLessThanOrEqual(vp.width + 0.5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${label} page overflow`).toBe(true);
}

test('dialogs and pickers look right in dark mode and on a phone', async ({ page, scratch }) => {
  test.setTimeout(120_000);
  await seedTasks(scratch, [{ title: 'Pick a date', status: 'To do', due: dayISO(2) }]);
  const sizes = [
    { name: 'dark', width: 1360, height: 860, scheme: 'dark' as const },
    { name: '375-dark', width: 375, height: 812, scheme: 'dark' as const },
    { name: '375-light', width: 375, height: 812, scheme: 'light' as const },
  ];
  for (const size of sizes) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.emulateMedia({ colorScheme: size.scheme });
    await page.goto(listUrl(scratch));
    const phone = size.width < 768;
    const openNav = async () => {
      // Dialogs opened from the drawer close back to it, so it may already be open.
      if (phone && !(await page.getByRole('dialog', { name: 'Navigation' }).isVisible())) await page.getByRole('button', { name: 'Open sidebar' }).click();
      await expect(treeRow(page, scratch.spaceId)).toBeVisible();
    };

    // New space.
    await openNav();
    await nav(page).getByRole('button', { name: 'New space' }).click();
    const create = page.getByRole('dialog', { name: 'New space' });
    await expect(create).toBeVisible();
    await settle(page);
    await fitsViewport(page, create, 'new space');
    await shot(page, `create-space-${size.name}`);
    await page.keyboard.press('Escape');
    await expect(create).toBeHidden();

    // Statuses.
    await openNav();
    let menu = await openRowMenu(page, scratch.spaceId);
    await menu.getByRole('menuitem', { name: 'Statuses…' }).click();
    const statuses = page.getByRole('dialog', { name: /^Statuses for/ });
    await expect(statuses.getByRole('textbox', { name: 'Status name' }).first()).toBeVisible();
    await settle(page);
    await fitsViewport(page, statuses, 'statuses');
    await shot(page, `statuses-${size.name}`);
    await page.keyboard.press('Escape');
    await expect(statuses).toBeHidden();

    // Share.
    await openNav();
    menu = await openRowMenu(page, scratch.listId);
    await menu.getByRole('menuitem', { name: 'Sharing & permissions…' }).click();
    const share = page.getByRole('dialog', { name: /^Share/ });
    await expect(share.getByRole('combobox', { name: 'Person' })).toBeVisible();
    await settle(page);
    await fitsViewport(page, share, 'share');
    await shot(page, `share-${size.name}`);
    await page.keyboard.press('Escape');
    await expect(share).toBeHidden();
    if (phone) {
      // The drawer it was opened from is still there underneath.
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: 'Navigation' })).toBeHidden();
    }

    // The date picker, from the task panel (a phone shows the list without date columns).
    await page.getByText('Pick a date', { exact: true }).click();
    const panel = page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: /title/i }) });
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: /^Due date:/ }).click();
    const picker = page.getByRole('dialog').filter({ has: page.getByPlaceholder('Type a date: next fri 3pm') });
    await expect(picker).toBeVisible();
    await page.keyboard.type('next mon 10am');
    await settle(page);
    await fitsViewport(page, picker, 'date picker');
    await shot(page, `datepicker-${size.name}`);
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
  }
});

// ---------------------------------------------------------------------------------------------
// Resilience: one broken screen must not blank the app
// ---------------------------------------------------------------------------------------------

test.describe('error boundaries', () => {
  test('a screen that fails to load keeps the sidebar and offers a reload', async ({ page, scratch }) => {
    const trash = /\/src\/features\/trash\/Trash\.tsx/;
    await page.route(trash, (route) => route.abort());
    await page.goto(listUrl(scratch));
    await expect(treeRow(page, scratch.listId)).toBeVisible();
    await nav(page).getByRole('link', { name: 'Trash', exact: true }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'Orbit has been updated' });
    await expect(alert).toBeVisible();
    await expect(nav(page)).toBeVisible();
    await settle(page);
    await shot(page, 'screen-error-light');

    // Going elsewhere recovers without a reload.
    await nav(page).getByRole('link', { name: 'Home', exact: true }).click();
    await expect(alert).toBeHidden();
    await expect(page.getByText(/Good (morning|afternoon|evening)/)).toBeVisible();

    // And Reload fetches the screen again.
    await nav(page).getByRole('link', { name: 'Trash', exact: true }).click();
    await expect(alert).toBeVisible();
    await page.unroute(trash);
    await alert.getByRole('button', { name: 'Reload' }).click();
    await expect(page.getByPlaceholder('Search Trash…')).toBeVisible();
  });

  test('a task panel that fails to open says so and can be dismissed', async ({ page, scratch }) => {
    await seedTasks(scratch, [{ title: 'Unlucky task', status: 'To do' }]);
    await page.route(/\/src\/features\/task\/TaskDetail\.tsx/, (route) => route.abort());
    await page.goto(listUrl(scratch));
    await page.getByText('Unlucky task', { exact: true }).click();
    const alert = page.getByRole('alert').filter({ hasText: /Reload to open this|Something went wrong/ });
    await expect(alert).toBeVisible();
    // The list is still there behind it.
    await expect(page.getByRole('row').filter({ hasText: 'Unlucky task' })).toBeVisible();
    await settle(page);
    await shot(page, 'overlay-error-light');
    await alert.getByRole('button', { name: 'Dismiss' }).click();
    await expect(alert).toBeHidden();
    await expect(page).not.toHaveURL(/[?&]task=/);
    await expect(treeRow(page, scratch.listId)).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------
// Theme and visual tour
// ---------------------------------------------------------------------------------------------

test('theme toggle: light, dark and system, remembered across reloads', async ({ page, scratch }) => {
  await page.goto(listUrl(scratch));
  const html = page.locator('html');
  const pick = async (label: string) => {
    await page.getByRole('button', { name: 'Account' }).click();
    await page.getByRole('menuitem', { name: label }).click();
  };
  await pick('Dark');
  await expect(html).toHaveClass(/\bdark\b/);
  await page.reload();
  await expect(html).toHaveClass(/\bdark\b/);
  expect(await page.evaluate(() => localStorage.getItem('orbit.theme'))).toBe('dark');
  await pick('Light');
  await expect(html).not.toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).not.toHaveClass(/\bdark\b/);
  await pick('System');
  await expect(html).toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).not.toHaveClass(/\bdark\b/);
});

test('visual tour of the main screens in light and dark', async ({ page, scratch }) => {
  test.setTimeout(120_000);
  await seedTasks(scratch, [
    { title: 'Write the launch post', status: 'In progress', priority: 2, assignees: ['alex', 'sam'], due: dayISO(1) },
    { title: 'Review pricing page', status: 'To do', priority: 1, due: dayISO(-1) },
    { title: 'Ship it', status: 'Done' },
  ]);
  const screens: [string, string][] = [
    ['home', `/w/${scratch.slug}/home`],
    ['inbox', `/w/${scratch.slug}/inbox`],
    ['everything', `/w/${scratch.slug}/everything`],
    ['list', listUrl(scratch)],
    ['space', `/w/${scratch.slug}/n/${scratch.spaceId}`],
    ['trash', `/w/${scratch.slug}/trash`],
    ['settings', `/w/${scratch.slug}/settings`],
  ];
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const [name, url] of screens) {
      await page.goto(url);
      await expect(nav(page).locator('[data-node]').first()).toBeVisible();
      await page.waitForLoadState('networkidle').catch(() => {});
      await settle(page);
      await shot(page, `${name}-${scheme}`);
    }
    // The task panel and the user menu.
    await page.goto(listUrl(scratch));
    await page.getByText('Write the launch post', { exact: true }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await settle(page);
    await shot(page, `task-panel-${scheme}`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Account' }).click();
    await settle(page);
    await shot(page, `user-menu-${scheme}`);
    await page.keyboard.press('Escape');
    const menu = await openRowMenu(page, scratch.listId);
    await expect(menu).toBeVisible();
    await settle(page);
    await shot(page, `node-menu-${scheme}`);
    await page.keyboard.press('Escape');
  }
});
