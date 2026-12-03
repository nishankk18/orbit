/**
 * Automated accessibility scan (axe-core, WCAG 2.1 A/AA) of the main screens in light and dark.
 * Fails on serious or critical violations; minor/moderate ones are printed but tolerated, since
 * they need a person to judge (see docs/TESTING.md). Keyboard-only and screen-reader passes are
 * manual (docs/UAT.md).
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { dayISO, seedTasks, type Scratch } from './support/db';
import { expect, listUrl, test } from './support/test';

async function scan(page: Page, name: string) {
  // Let entrance animations finish: mid-fade text reads as low contrast.
  await page.waitForTimeout(400);
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const blocking = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  const describe = (vs: typeof result.violations) =>
    vs.map((v) => `[${v.impact}] ${v.id}: ${v.help}\n${v.nodes.slice(0, 5).map((n) => `    ${n.html.slice(0, 160)} | ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`).join('\n')}`).join('\n');
  const minor = result.violations.filter((v) => !blocking.includes(v));
  if (minor.length) console.log(`a11y ${name} (non-blocking):\n${describe(minor)}`);
  if (blocking.length) console.log(`a11y ${name} (BLOCKING):\n${describe(blocking)}`);
  expect.soft(blocking.map((v) => `${v.id} (${v.nodes.length})`), `${name}: serious/critical violations, details above`).toEqual([]);
}

const view = (s: Scratch, type: string) => `${listUrl(s)}/default:${s.listId}:${type}`;

async function seed(scratch: Scratch) {
  await seedTasks(scratch, [
    { title: 'Draft the launch plan', status: 'In progress', priority: 2, assignees: ['alex'], start: dayISO(-1), due: dayISO(2), estimate: 120 },
    { title: 'Review the budget', status: 'To do', priority: 1, assignees: ['sam'], due: dayISO(4) },
    { title: 'Book the venue', status: 'Done', due: dayISO(-3) },
  ]);
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} mode`, () => {
    test.beforeEach(async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    });

    test.describe('signed out', () => {
      test.use({ storageState: { cookies: [], origins: [] } });
      test('sign in', async ({ page }) => {
        await page.goto('/signin');
        await expect(page.getByRole('button', { name: /password instead/i })).toBeVisible();
        await scan(page, `sign in (${scheme})`);
      });
    });

    test('home, inbox and settings', async ({ page, scratch }) => {
      await page.goto(`/w/${scratch.slug}/home`);
      await expect(page.getByRole('main')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await scan(page, `home (${scheme})`);
      await page.goto(`/w/${scratch.slug}/inbox`);
      await page.waitForLoadState('networkidle');
      await scan(page, `inbox (${scheme})`);
      await page.goto(`/w/${scratch.slug}/settings`);
      await page.waitForLoadState('networkidle');
      await scan(page, `settings (${scheme})`);
    });

    test('views and the task panel', async ({ page, scratch }) => {
      await seed(scratch);
      for (const type of ['list', 'board', 'table', 'calendar', 'gantt', 'workload']) {
        await page.goto(view(scratch, type));
        await expect(page.getByText('Draft the launch plan').first()).toBeVisible();
        await page.waitForLoadState('networkidle');
        await scan(page, `${type} (${scheme})`);
      }
      await page.goto(view(scratch, 'list'));
      await page.getByText('Draft the launch plan', { exact: true }).first().click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.waitForLoadState('networkidle');
      await scan(page, `task panel (${scheme})`);
    });
  });
}
