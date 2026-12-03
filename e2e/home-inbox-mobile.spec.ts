/**
 * Home and Inbox on a phone (run with --project=mobile: a touch screen, so `pointer: coarse` and
 * no hover). Row actions must be reachable by tapping, and nothing may need a mouse.
 */
import { devices, type Browser, type Page } from '@playwright/test';

import { expect, test } from './support/test';
import { dayISO, db, seedTasks, taskRow, type Scratch } from './support/db';
import { authFile, USERS, type UserKey } from './support/env';

async function shot(page: Page, name: string) {
  const path = `test-results/qa-home-inbox-mobile-${name}.png`;
  // Theme switches animate colours for a moment; let them settle first.
  await page.waitForTimeout(350);
  await page.screenshot({ path });
  const keep = process.env.QA_SHOTS_DIR;
  if (keep) await page.screenshot({ path: `${keep}/mobile-${name}.png` });
}

const tag = () => Math.random().toString(36).slice(2, 6).toUpperCase();

/** A second signed-in phone (the fixture's `page` is Alex's). */
async function phoneAs(browser: Browser, user: UserKey): Promise<Page> {
  const { defaultBrowserType: _ignored, ...phone } = devices['Pixel 7'];
  const context = await browser.newContext({ ...phone, storageState: authFile(user) });
  return context.newPage();
}

// Touch only: the desktop project picks this file up too.
test.skip(({ isMobile }) => !isMobile, 'Run with --project=mobile');

async function notificationFor(user: UserKey, taskId: string, kind: string) {
  let found: { id: number; read_at: string | null; snoozed_until: string | null } | undefined;
  await expect
    .poll(async () => {
      const { data } = await db().from('notifications').select('id, kind, read_at, snoozed_until').eq('user_id', USERS[user].id).eq('task_id', taskId);
      return (found = (data ?? []).find((n) => n.kind === kind));
    })
    .toBeTruthy();
  return found!;
}

const homeRow = (page: Page, key: string, title: string) => page.locator(`#home-section-${key} [role="listitem"]`).filter({ hasText: title });

test('Home on a phone: tap to complete and to reschedule', async ({ page, scratch }) => {
  const t = tag();
  const [late, done] = await seedTasks(scratch, [
    { title: `Phone late ${t}`, status: 'To do', assignees: ['alex'], due: dayISO(-1) },
    { title: `Phone done ${t}`, status: 'To do', assignees: ['alex'], due: dayISO(-1) },
  ]);
  await page.goto(`/w/${scratch.slug}/home`);
  const row = homeRow(page, 'overdue', `Phone late ${t}`);
  await expect(row).toBeVisible();
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await shot(page, 'home');

  // With no hover, Mark complete is on show and takes a tap.
  const complete = homeRow(page, 'overdue', `Phone done ${t}`).getByRole('button', { name: 'Mark complete', exact: true });
  await expect(complete).toBeVisible();
  expect(await complete.evaluate((el) => getComputedStyle(el.parentElement!).opacity)).toBe('1');
  await complete.tap();
  await expect(homeRow(page, 'overdue', `Phone done ${t}`)).toHaveCount(0);
  await expect.poll(async () => (await taskRow(done!)).status_category).toBe('done');

  // The date chip opens the picker; Tomorrow moves the task to Next 7 days.
  await row.getByRole('button', { name: /^Due .*Change due date$/ }).tap();
  const picker = page.getByRole('dialog').filter({ hasText: 'Due date' });
  await expect(picker).toBeVisible();
  const box = (await picker.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await shot(page, 'home-date-picker');
  // Phones show the presets as chips, without the weekday hint.
  await picker.getByRole('button', { name: /^Tomorrow/ }).tap();
  await expect(homeRow(page, 'next7', `Phone late ${t}`)).toBeVisible();
  await expect.poll(async () => (await taskRow(late!)).due_at).toMatch(new RegExp(`^${dayISO(1).slice(0, 10)}`));

  // A tap on the row opens the task.
  await homeRow(page, 'next7', `Phone late ${t}`).locator('[data-main]').tap();
  await expect(page.getByRole('dialog', { name: `Phone late ${t}` })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'home-task-dark');
});

async function seedForSam(scratch: Scratch, title: string): Promise<string> {
  const [id] = await seedTasks(scratch, [{ title, status: 'To do', assignees: ['sam'] }]);
  await notificationFor('sam', id!, 'assigned');
  return id!;
}

test('Inbox on a phone: the actions menu reads, snoozes and clears; a tap opens', async ({ browser, scratch }) => {
  const t = tag();
  const snoozeId = await seedForSam(scratch, `Phone snooze ${t}`);
  const openId = await seedForSam(scratch, `Phone open ${t}`);
  const sam = await phoneAs(browser, 'sam');
  try {
    await sam.goto(`/w/${scratch.slug}/inbox`);
    await sam.getByRole('tab', { name: /^All/ }).tap();
    const row = (title: string) => sam.locator('#inbox-panel [role="listitem"]').filter({ hasText: title });
    await expect(row(`Phone snooze ${t}`)).toBeVisible();
    expect(await sam.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(sam.viewportSize()!.width);
    // The time sits under the sentence; the hover actions are not there to be found.
    await expect(row(`Phone snooze ${t}`).getByRole('button', { name: 'Snooze', exact: true })).toBeHidden();
    await shot(sam, 'inbox');

    await row(`Phone snooze ${t}`).getByRole('button', { name: 'Notification actions' }).tap();
    const menu = sam.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: /In 1 hour/ })).toBeVisible();
    await shot(sam, 'inbox-menu');
    await menu.getByRole('menuitem', { name: /In 1 hour/ }).tap();
    await expect(row(`Phone snooze ${t}`)).toHaveCount(0);
    await expect.poll(async () => (await notificationFor('sam', snoozeId, 'assigned')).snoozed_until).not.toBeNull();

    await row(`Phone open ${t}`).locator('[data-main]').tap();
    await expect(sam.getByRole('dialog', { name: `Phone open ${t}` })).toBeVisible();
    await expect.poll(async () => (await notificationFor('sam', openId, 'assigned')).read_at).not.toBeNull();
    await sam.emulateMedia({ colorScheme: 'dark' });
    await shot(sam, 'inbox-task-dark');
  } finally {
    await sam.context().close();
  }
});
