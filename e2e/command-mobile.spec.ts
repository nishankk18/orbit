/**
 * The palette, quick add and the shortcuts list on a phone (run with --project=mobile): no keyboard
 * shortcuts to lean on, so everything is reached by tapping, and the palette is a full-screen sheet.
 */
import type { Page } from '@playwright/test';

import { expect, listUrl, test } from './support/test';
import { db, seedTasks } from './support/db';

const SHOTS = process.env.QA_SHOTS ?? 'test-results';
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/qa-command-mobile-${name}.png`, animations: 'disabled' });

const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });
const quickAdd = (page: Page) => page.getByRole('dialog', { name: 'New task' });
// The drawer by its DOM, since a modal on top hides it from the accessibility tree while it is open.
const drawer = (page: Page) => page.locator('[role="dialog"]:has(> nav[aria-label="Workspace"])');

/** Through the drawer's Search button, the way a phone gets to the palette. */
async function openPalette(page: Page) {
  await page.getByRole('button', { name: 'Open sidebar' }).tap();
  await expect(drawer(page)).toBeVisible();
  await drawer(page).getByRole('button', { name: /^Search/ }).tap();
  await expect(palette(page)).toBeVisible();
}

for (const scheme of ['light', 'dark'] as const) {
  test(`phone (${scheme}): the palette is a full-screen sheet that finds and opens a task`, async ({ page, scratch }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const tag = Math.random().toString(36).slice(2, 7);
    await seedTasks(scratch, [{ title: `Phone lookup ${tag}`, status: 'In progress' }]);
    await page.goto(listUrl(scratch));
    await expect(page.getByRole('main').getByText(`Phone lookup ${tag}`)).toBeVisible();

    await openPalette(page);
    const box = await palette(page).boundingBox();
    const viewport = page.viewportSize()!;
    expect(box).toMatchObject({ x: 0, y: 0, width: viewport.width });
    // The short placeholder fits; the hints footer is left out.
    await expect(palette(page).getByRole('combobox')).toHaveAttribute('placeholder', 'Search tasks and places…');
    await expect(palette(page).getByText('to move')).toBeHidden();
    await shot(page, `${scheme}-palette`);

    await palette(page).getByRole('combobox').fill(`phone lookup ${tag}`);
    const hit = palette(page).getByRole('option', { name: new RegExp(`Phone lookup ${tag}`) });
    await expect(hit).toBeVisible();
    await shot(page, `${scheme}-palette-results`);
    await hit.tap();
    await expect(palette(page)).toBeHidden();
    await expect(page.getByRole('dialog', { name: `Phone lookup ${tag}` })).toBeVisible();
    // The drawer the palette was opened from is not left open under the task.
    await expect(drawer(page)).toHaveCount(0);

    // Cancel closes it without doing anything, back to the drawer it came from.
    await page.goto(listUrl(scratch));
    await openPalette(page);
    await palette(page).getByRole('button', { name: 'Cancel' }).tap();
    await expect(palette(page)).toBeHidden();
    await expect(drawer(page)).toBeVisible();
  });
}

test('phone: quick add from the palette creates and opens with the icon button', async ({ page, scratch }) => {
  await page.goto(listUrl(scratch));
  await expect(page.getByRole('main')).toBeVisible();
  await openPalette(page);
  await palette(page).getByRole('option', { name: /^Create task/ }).tap();
  await expect(quickAdd(page)).toBeVisible();
  await expect(drawer(page)).toHaveCount(0);
  const title = quickAdd(page).getByRole('textbox', { name: 'Task name' });
  await title.fill('Call the venue tomorrow !high');
  await expect(quickAdd(page).getByRole('button', { name: /^Priority: High/ })).toBeVisible();
  // The dialog fits the screen.
  const box = (await quickAdd(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await shot(page, 'quickadd');

  await quickAdd(page).getByRole('button', { name: 'Create and open' }).tap();
  await expect(quickAdd(page)).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Call the venue' })).toBeVisible();
  await expect
    .poll(async () => (await db().from('tasks').select('title, priority, due_all_day').eq('list_id', scratch.listId)).data)
    .toEqual([{ title: 'Call the venue', priority: 2, due_all_day: true }]);
});

test('phone: the shortcuts list opens from the palette without raising the keyboard', async ({ page, scratch }) => {
  await page.goto(listUrl(scratch));
  await expect(page.getByRole('main')).toBeVisible();
  await openPalette(page);
  await palette(page).getByRole('combobox').fill('keyboard');
  await palette(page).getByRole('option', { name: /^Keyboard shortcuts/ }).tap();
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(drawer(page)).toHaveCount(0);
  await expect(dialog.getByRole('searchbox', { name: 'Search shortcuts' })).not.toBeFocused();
  await expect(dialog.getByRole('heading', { level: 3 }).first()).toHaveText('Global');
  const box = (await dialog.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await shot(page, 'shortcuts');
});
