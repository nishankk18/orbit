/**
 * The Table view on a touch phone (run with --project=mobile): column menus and row checkboxes
 * are always shown (there is no hover), a tap edits a cell, and a swipe scrolls sideways with the
 * Name column pinned. Screenshots land in test-results/qa-table-mobile-*.png.
 */
import type { Page } from '@playwright/test';

import { db, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS } from './support/env';
import { expect, listUrl, test } from './support/test';

async function tableView(s: Scratch, config: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await db()
    .from('views')
    .insert({ workspace_id: s.workspaceId, node_id: s.listId, type: 'table', name: 'Table', config: { v: 1, groupBy: 'none', ...config }, owner_id: USERS.alex.id, rank: 'a0' })
    .select('id')
    .single();
  if (error) throw error;
  return `${listUrl(s)}/${data.id}`;
}

async function shoot(page: Page, name: string) {
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
  });
  await page.screenshot({ path: `${process.env.QA_SHOTS ?? 'test-results'}/qa-table-mobile-${name}.png` });
}

test('phone: menus without hover, tap to edit, swipe sideways with Name pinned', async ({ page, scratch }) => {
  const { data: field, error } = await db()
    .from('custom_fields')
    .insert({ workspace_id: scratch.workspaceId, scope_id: scratch.listId, type: 'text', name: 'Notes', config: {}, rank: 'a0', created_by: USERS.alex.id })
    .select('id')
    .single();
  if (error) throw error;
  const [alpha] = await seedTasks(scratch, [
    { title: 'Alpha with a fairly long name', status: 'To do', priority: 2, assignees: ['alex'] },
    { title: 'Beta', status: 'In progress', priority: 1 },
  ]);
  await page.goto(await tableView(scratch));
  const grid = page.getByRole('grid');
  await expect(grid).toBeVisible();
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

  // No hover on a phone: the column menu buttons and row checkboxes show all the time.
  await expect(grid.getByRole('button', { name: 'Status column options' })).toHaveCSS('opacity', '1');
  await expect(grid.getByRole('checkbox', { name: 'Select Beta' })).toHaveCSS('opacity', '1');
  // The Status label keeps clear of its always-visible menu button.
  const label = grid.getByRole('columnheader').filter({ hasText: /^Status$/ }).locator('[title="Status"] span');
  const button = grid.getByRole('button', { name: 'Status column options' });
  expect((await label.boundingBox())!.x + (await label.boundingBox())!.width).toBeLessThanOrEqual((await button.boundingBox())!.x);
  await page.emulateMedia({ colorScheme: 'light' });
  await shoot(page, 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shoot(page, 'dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // A tap opens the column menu.
  await button.tap();
  await expect(page.getByRole('menuitem', { name: 'Sort ascending' })).toBeInViewport();
  await shoot(page, 'menu');
  await page.getByRole('menuitem', { name: 'Sort descending' }).tap();
  await expect(page.getByRole('menu')).toBeHidden();

  // A tap on a text cell edits it.
  const notes = grid.getByRole('row').filter({ hasText: 'Alpha with a fairly long name' }).getByRole('button', { name: /^Notes:/ });
  await notes.scrollIntoViewIfNeeded();
  await notes.tap();
  const input = grid.getByRole('textbox');
  await expect(input).toBeFocused();
  await input.fill('Typed on a phone');
  await input.press('Enter');
  await expect.poll(async () => ((await taskRow(alpha!)).custom as Record<string, unknown>)[field.id]).toBe('Typed on a phone');

  // A swipe left scrolls the columns under the pinned Name column.
  await grid.evaluate((el) => (el.scrollLeft = 0));
  const cdp = await page.context().newCDPSession(page);
  const box = (await grid.boundingBox())!;
  const y = box.y + 120;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width - 20, y }] });
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + box.width - 20 - i * 20, y }] });
    await new Promise((r) => setTimeout(r, 16));
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => grid.evaluate((el) => el.scrollLeft)).toBeGreaterThan(50);
  const name = grid.getByRole('row').filter({ hasText: 'Beta' }).getByRole('rowheader');
  expect(Math.round((await name.boundingBox())!.x)).toBe(Math.round(box.x));
  await shoot(page, 'scrolled');
});
