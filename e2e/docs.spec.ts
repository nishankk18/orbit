/**
 * Docs: create one from the sidebar, write and autosave, manage the page tree, turn selected text
 * into a task, and see someone else's save (a reload bar, and a conflict that loads their version).
 */
import type { Locator, Page } from '@playwright/test';

import { db, type Scratch } from './support/db';
import { USERS } from './support/env';
import { expect, pageAs, test } from './support/test';

const nav = (page: Page) => page.getByRole('navigation', { name: 'Workspace' });
const treeRow = (page: Page, id: string): Locator => nav(page).locator(`[data-node="${id}"]`);
const pagesNav = (page: Page) => page.getByRole('navigation', { name: 'Pages in this doc' });
const content = (page: Page) => page.getByRole('textbox', { name: 'Page content' });

async function seedDoc(scratch: Scratch, name: string): Promise<{ docId: string; pageId: string }> {
  const { data, error } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'doc', name, rank: 'b0', created_by: USERS.alex.id })
    .select('id')
    .single();
  if (error) throw error;
  const { data: pages } = await db().from('doc_pages').select('id').eq('node_id', data.id);
  return { docId: data.id as string, pageId: pages![0]!.id as string };
}

async function pageRow(id: string) {
  const { data, error } = await db().from('doc_pages').select('*').eq('id', id).single();
  if (error) throw error;
  return data as { title: string; content_text: string; version: number; parent_page_id: string | null; deleted_at: string | null; content: unknown };
}

async function livePages(docId: string) {
  const { data } = await db().from('doc_pages').select('id, title, parent_page_id, rank').eq('node_id', docId).is('deleted_at', null).order('rank');
  return (data ?? []) as { id: string; title: string; parent_page_id: string | null }[];
}

test('create a doc from the sidebar, write in it and it saves itself', async ({ page, scratch }) => {
  await page.goto(`/w/${scratch.slug}/n/${scratch.listId}`);
  const row = treeRow(page, scratch.spaceId);
  await row.hover();
  await row.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: 'New doc' }).click();
  const dialog = page.getByRole('dialog', { name: 'New doc' });
  await dialog.getByPlaceholder('Team handbook').fill('Handbook');
  await dialog.getByRole('button', { name: 'Create doc' }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByRole('heading', { name: 'Handbook' })).toBeVisible();
  const { data: doc } = await db().from('nodes').select('id').eq('parent_id', scratch.spaceId).eq('kind', 'doc').single();
  const pageId = (await livePages(doc!.id))[0]!.id;

  await page.getByRole('textbox', { name: 'Page title' }).fill('Welcome');
  await page.getByRole('textbox', { name: 'Page title' }).press('Enter');
  await page.keyboard.type('Read this first. ');
  await page.keyboard.type('@Sam');
  await page.getByRole('option', { name: /Sam Lee/ }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await expect.poll(async () => (await pageRow(pageId)).content_text).toContain('Read this first. @Sam Lee');
  expect((await pageRow(pageId)).title).toBe('Welcome');
  await expect(pagesNav(page).getByRole('button', { name: 'Welcome', exact: true })).toBeVisible();

  // Headings from the page toolbar.
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Heading 2' }).click();
  await page.keyboard.type('Setup');
  await expect(content(page).getByRole('heading', { name: 'Setup', level: 2 })).toBeVisible();

  // Reloading shows what was saved.
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(content(page)).toContainText('Read this first.');
  await expect(content(page).getByRole('heading', { name: 'Setup' })).toBeVisible();
});

test('add, nest, rename, reorder and delete pages', async ({ page, scratch }) => {
  const { docId, pageId } = await seedDoc(scratch, 'Wiki');
  await db().from('doc_pages').update({ title: 'Home' }).eq('id', pageId);
  await page.goto(`/w/${scratch.slug}/n/${docId}`);
  await expect(pagesNav(page).getByRole('button', { name: 'Home', exact: true })).toBeVisible();

  await pagesNav(page).getByRole('button', { name: 'Add page' }).click();
  // The new page opens, blank.
  await expect(pagesNav(page).getByRole('button', { name: 'Untitled', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('main').getByRole('textbox', { name: 'Page title' }).fill('Process');
  await expect.poll(async () => (await livePages(docId)).map((p) => p.title)).toEqual(['Home', 'Process']);

  // A subpage of Process, renamed from its menu.
  await pagesNav(page).getByRole('button', { name: 'Add a page inside Process' }).click();
  await expect.poll(async () => (await livePages(docId)).length).toBe(3);
  const process = (await livePages(docId)).find((p) => p.title === 'Process')!;
  const child = (await livePages(docId)).find((p) => p.parent_page_id === process.id)!;
  await pagesNav(page).getByRole('button', { name: 'Actions for Untitled' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await pagesNav(page).getByRole('textbox', { name: 'Page title' }).fill('Hiring');
  await pagesNav(page).getByRole('textbox', { name: 'Page title' }).press('Enter');
  await expect.poll(async () => (await pageRow(child.id)).title).toBe('Hiring');

  // Out of Process, then above it.
  await pagesNav(page).getByRole('button', { name: 'Actions for Hiring' }).click();
  await page.getByRole('menuitem', { name: 'Move out of Process' }).click();
  await expect.poll(async () => (await pageRow(child.id)).parent_page_id).toBeNull();
  await pagesNav(page).getByRole('button', { name: 'Actions for Hiring' }).click();
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  await expect.poll(async () => (await livePages(docId)).map((p) => p.title)).toEqual(['Home', 'Hiring', 'Process']);
  await expect(pagesNav(page).getByRole('button', { name: /^(Home|Hiring|Process)$/ })).toHaveText(['Home', 'Hiring', 'Process']);

  // Delete, then Undo.
  await pagesNav(page).getByRole('button', { name: 'Actions for Process' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(pagesNav(page).getByRole('button', { name: 'Process', exact: true })).toBeHidden();
  await expect.poll(async () => (await livePages(docId)).length).toBe(2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(pagesNav(page).getByRole('button', { name: 'Process', exact: true })).toBeVisible();
});

test('turn selected text into a task in a chosen list, linked as a chip', async ({ page, scratch }) => {
  const { docId, pageId } = await seedDoc(scratch, 'Meeting notes');
  await page.goto(`/w/${scratch.slug}/n/${docId}`);
  await content(page).click();
  await page.keyboard.type('Book the venue');
  await page.keyboard.press('Shift+Home');
  await page.getByRole('button', { name: 'Convert to task' }).click();
  const { data: list } = await db().from('nodes').select('name').eq('id', scratch.listId).single();
  await page.getByPlaceholder('Search lists…').fill(list!.name);
  await page.getByRole('option', { name: new RegExp(list!.name) }).click();

  const chip = content(page).locator('[data-task-ref]');
  await expect(chip).toHaveText('Book the venue');
  const { data: tasks } = await db().from('tasks').select('id, title').eq('list_id', scratch.listId);
  expect(tasks).toEqual([expect.objectContaining({ title: 'Book the venue' })]);
  await expect.poll(async () => JSON.stringify((await pageRow(pageId)).content)).toContain(tasks![0]!.id);

  await chip.click();
  await expect(page).toHaveURL(new RegExp(`task=${tasks![0]!.id}`));
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Task title' })).toHaveValue('Book the venue');
});

test("someone else's save shows a reload bar, and a stale save loads their version", async ({ page, browser, scratch }) => {
  const { docId, pageId } = await seedDoc(scratch, 'Spec');
  await db().from('doc_pages').update({ title: 'Plan' }).eq('id', pageId);
  await page.goto(`/w/${scratch.slug}/n/${docId}`);
  await expect(page.getByRole('textbox', { name: 'Page title' })).toHaveValue('Plan');

  const sam = await pageAs(browser, 'sam');
  try {
    await sam.goto(`/w/${scratch.slug}/n/${docId}`);
    await content(sam).click();
    await sam.keyboard.type('Sam wrote this');
    await expect(sam.getByText('Saved', { exact: true })).toBeVisible();

    const bar = page.getByRole('status').filter({ hasText: 'Updated by Sam Lee' });
    await expect(bar).toBeVisible({ timeout: 10_000 });
    await bar.getByRole('button', { name: 'Reload' }).click();
    await expect(content(page)).toContainText('Sam wrote this');
    await expect(bar).toBeHidden();

    // Sam saves again; Alex types without reloading, so Alex's save is the stale one.
    await content(sam).click();
    await sam.keyboard.press('End');
    await sam.keyboard.type(' twice');
    await expect.poll(async () => (await pageRow(pageId)).content_text).toBe('Sam wrote this twice');
    await content(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' and Alex');
    await expect(page.getByText('Someone else changed this page while you were editing')).toBeVisible();
    await expect(content(page)).toContainText('Sam wrote this twice');
    expect((await pageRow(pageId)).content_text).toBe('Sam wrote this twice');
  } finally {
    await sam.context().close();
  }
});
