/**
 * Orbit on a phone (Pixel 7 project): the drawer sidebar, navigation, the list view, the task
 * panel as a full-screen sheet, and no sideways page scroll on any main screen.
 */
import type { Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

import { dayISO, seedTasks, taskRow } from './support/db';
import { expect, listUrl, test } from './support/test';

// Other runs clean test-results while this one is going: QA_SHOTS keeps a copy somewhere stable.
async function shot(page: Page, name: string) {
  const buffer = await page.screenshot({ path: `test-results/qa-mobile-${name}.png` });
  if (process.env.QA_SHOTS) await writeFile(`${process.env.QA_SHOTS}/qa-mobile-${name}.png`, buffer);
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Workspace' });
const drawer = (page: Page) => page.getByRole('dialog', { name: 'Navigation' });

/** The widest element sticking out past the right edge, for a readable failure. */
async function overflow(page: Page): Promise<{ scrollWidth: number; innerWidth: number; culprit: string | null }> {
  return page.evaluate(() => {
    const w = window.innerWidth;
    let culprit: string | null = null;
    let worst = w;
    for (const el of document.querySelectorAll<HTMLElement>('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width && r.right > worst + 0.5) {
        // Ignore content inside its own horizontal scroller (boards, tables, tab strips).
        let p = el.parentElement;
        let clipped = false;
        while (p && p !== document.body) {
          const s = getComputedStyle(p);
          if (s.overflowX !== 'visible' && p.getBoundingClientRect().right <= w + 0.5) {
            clipped = true;
            break;
          }
          p = p.parentElement;
        }
        if (!clipped) {
          worst = r.right;
          culprit = `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 80)} right=${Math.round(r.right)}`;
        }
      }
    }
    return { scrollWidth: document.documentElement.scrollWidth, innerWidth: w, culprit };
  });
}

async function expectNoSideScroll(page: Page, label: string) {
  const o = await overflow(page);
  expect(o.scrollWidth, `${label}: ${o.culprit ?? ''}`).toBeLessThanOrEqual(o.innerWidth);
  // And the page cannot be panned sideways either.
  await page.evaluate(() => window.scrollTo(200, window.scrollY));
  expect(await page.evaluate(() => window.scrollX), label).toBe(0);
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(250);
}

test('the drawer sidebar opens, navigates and closes', async ({ page, scratch }) => {
  await page.goto(`/w/${scratch.slug}/home`);
  await expect(page.getByText(/Good (morning|afternoon|evening), Alex/)).toBeVisible();
  // No permanent sidebar on a phone.
  await expect(nav(page)).toHaveCount(0);
  await shot(page, 'home-light');

  const open = page.getByRole('button', { name: 'Open sidebar' });
  await open.click();
  await expect(drawer(page)).toBeVisible();
  await expect(nav(page).locator('[data-node]').first()).toBeVisible();
  await settle(page);
  await shot(page, 'drawer-light');

  // Escape closes it and gives focus back to the button.
  await page.keyboard.press('Escape');
  await expect(drawer(page)).toBeHidden();
  await expect(open).toBeFocused();

  // Tapping the backdrop closes it.
  await open.click();
  await expect(drawer(page)).toBeVisible();
  await page.mouse.click(page.viewportSize()!.width - 20, 400);
  await expect(drawer(page)).toBeHidden();

  // A nav item navigates and closes the drawer.
  await open.click();
  await nav(page).getByRole('link', { name: /^Inbox/ }).first().click();
  await expect(page).toHaveURL(/\/inbox$/);
  await expect(drawer(page)).toBeHidden();

  // So does a list in the tree.
  await page.getByRole('button', { name: 'Open sidebar' }).click();
  const listName = (await nav(page).locator(`[data-node="${scratch.listId}"]`).getByRole('link').textContent())!;
  await nav(page).locator(`[data-node="${scratch.listId}"]`).getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/n/${scratch.listId}`));
  await expect(drawer(page)).toBeHidden();
  await expect(page.getByRole('heading', { name: listName })).toBeVisible();

  // Tree actions are reachable without hover on a touch screen.
  await page.getByRole('button', { name: 'Open sidebar' }).click();
  const row = nav(page).locator(`[data-node="${scratch.listId}"]`);
  await expect(row.getByRole('button', { name: 'More actions' })).toBeVisible();
  await expect.poll(() => row.getByRole('button', { name: 'More actions' }).evaluate((el) => getComputedStyle(el.parentElement!).opacity)).toBe('1');
  await row.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
  await settle(page);
  await shot(page, 'drawer-menu-light');

  // Creating a list from there lands on it with the drawer out of the way.
  await page.getByRole('menuitem', { name: 'Rename' }).press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  const name = `Phone list ${Math.random().toString(36).slice(2, 6)}`;
  await nav(page).locator(`[data-node="${scratch.spaceId}"]`).getByRole('button', { name: 'New list' }).click();
  const dialog = page.getByRole('dialog', { name: 'New list' });
  await dialog.getByPlaceholder('Launch plan').fill(name);
  await settle(page);
  await shot(page, 'create-list-light');
  await dialog.getByRole('button', { name: 'Create list' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(drawer(page)).toBeHidden();
  await expect(dialog).toBeHidden();
});

test('the list view is usable on a phone and the task opens full screen', async ({ page, scratch }) => {
  const [id] = await seedTasks(scratch, [
    { title: 'Call the venue about the date', status: 'To do', due: dayISO(1), priority: 2, assignees: ['alex'] },
    { title: 'Print the badges', status: 'In progress' },
  ]);
  await page.goto(listUrl(scratch));
  const row = page.getByRole('row').filter({ hasText: 'Call the venue' });
  await expect(row).toBeVisible();
  await settle(page);
  await shot(page, 'list-light');
  await expectNoSideScroll(page, 'list');

  // Add a task with the inline composer.
  await page.getByRole('button', { name: 'Add task' }).first().click();
  const input = page.getByPlaceholder(/Task name/);
  await input.fill('Book the photographer');
  await input.press('Enter');
  await expect(page.getByRole('row').filter({ hasText: 'Book the photographer' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Open the task: the panel covers the whole screen.
  await row.getByText('Call the venue about the date', { exact: true }).click();
  const panel = page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: /title/i }) });
  await expect(panel).toBeVisible();
  await settle(page);
  const box = (await panel.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.x).toBeLessThanOrEqual(0.5);
  expect(Math.round(box.width)).toBe(vp.width);
  expect(Math.round(box.height)).toBe(vp.height);
  await shot(page, 'task-panel-light');
  await expectNoSideScroll(page, 'task panel');

  // Change the status from the panel.
  await panel.getByRole('button', { name: /^Status:|In progress|To do/ }).first().click();
  await page.getByRole('option', { name: 'In review' }).click();
  await expect.poll(async () => (await taskRow(id!)).status_id).toBe(scratch.statuses['In review']);

  await panel.getByRole('button', { name: 'Close' }).first().click();
  await expect(panel).toBeHidden();
  await expect(page).not.toHaveURL(/[?&]task=/);
});

test('no main screen scrolls sideways at 375px, in light and dark', async ({ page, scratch }) => {
  test.setTimeout(150_000);
  // The narrowest phone we support (the Pixel 7 is 412px).
  await page.setViewportSize({ width: 375, height: 812 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await seedTasks(scratch, [
    { title: 'A rather long task title that should wrap or truncate nicely on a small phone screen', status: 'In progress', priority: 1, assignees: ['alex', 'sam', 'jordan'], due: dayISO(0) },
    { title: 'Short one', status: 'To do', due: dayISO(-2) },
  ]);
  const screens: [string, string][] = [
    ['home', `/w/${scratch.slug}/home`],
    ['inbox', `/w/${scratch.slug}/inbox`],
    ['everything', `/w/${scratch.slug}/everything`],
    ['list', listUrl(scratch)],
    ['space', `/w/${scratch.slug}/n/${scratch.spaceId}`],
    ['trash', `/w/${scratch.slug}/trash`],
    ['settings', `/w/${scratch.slug}/settings`],
    ['settings-members', `/w/${scratch.slug}/settings/members`],
    ['settings-profile', `/w/${scratch.slug}/settings/profile`],
  ];
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const [name, url] of screens) {
      await page.goto(url);
      await expect(page.getByRole('button', { name: 'Open sidebar' })).toBeVisible();
      await settle(page);
      await expectNoSideScroll(page, `${name} (${scheme})`);
      await shot(page, `${name}-${scheme}`);
    }
    // The board (horizontal scrolling stays inside the board) and the drawer.
    await page.goto(listUrl(scratch));
    await page.getByRole('tab', { name: 'Board' }).click();
    await expect(page.getByText('Short one')).toBeVisible();
    await settle(page);
    await expectNoSideScroll(page, `board (${scheme})`);
    await shot(page, `board-${scheme}`);

    await page.getByRole('button', { name: 'Open sidebar' }).click();
    await expect(drawer(page)).toBeVisible();
    await settle(page);
    await expectNoSideScroll(page, `drawer (${scheme})`);
    await shot(page, `drawer-${scheme}`);
    await page.keyboard.press('Escape');
  }
  expect(errors).toEqual([]);
});
