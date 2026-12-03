/**
 * The public site: signed-out visitors see the landing page at "/", every public page renders
 * without signing in, sign-in links to the legal pages, and signed-in people still land in their
 * workspace. Nothing here writes data.
 */
import { expect, test } from '@playwright/test';

import { authFile } from './support/env';

test.describe('signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('the landing page leads to sign-in and pricing', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('keeps up');
    await expect(page).toHaveTitle(/fair pricing/);
    await expect(page.getByRole('img', { name: /list view/ }).first()).toBeVisible();

    await page.getByRole('main').getByRole('link', { name: 'See pricing' }).click();
    await expect(page).toHaveURL(/\/pricing$/);
    await expect(page.locator('link[rel=canonical]')).toHaveAttribute('href', /\/pricing$/);

    await page.getByRole('main').getByRole('link', { name: 'Start free' }).first().click();
    await expect(page).toHaveURL(/\/signin$/);
  });

  test('pricing shows the plans and bills exactly per seat', async ({ page }) => {
    await page.goto('/pricing');
    for (const plan of ['Free', 'Pro', 'Business']) await expect(page.getByRole('heading', { name: plan, exact: true })).toBeVisible();
    await expect(page.getByText('$8', { exact: true })).toBeVisible();
    await expect(page.getByText('$14', { exact: true })).toBeVisible();

    const seats = page.getByLabel('What would my team pay?');
    await seats.fill('3');
    await expect(page.getByText('$24/mo')).toBeVisible();
    await expect(page.getByText('$42/mo')).toBeVisible();
    await seats.fill('7');
    await expect(page.getByText('Over 5 members')).toBeVisible();
    // Out-of-range input snaps to what the totals use, so the field never disagrees with them.
    await seats.fill('99999');
    await seats.blur();
    await expect(seats).toHaveValue('10000');
    await seats.fill('0');
    await seats.blur();
    await expect(seats).toHaveValue('1');
    await expect(page.getByText('$8/mo')).toBeVisible();
    // Billing only limits members on Free, so product features are listed under Free, not sold as Pro extras.
    await expect(page.getByRole('region', { name: 'Free' })).toContainText('Custom fields, formulas and rollups');

    await expect(page.getByRole('table')).toContainText('Exactly one seat per member');
    await page.getByText('Is there a minimum number of seats?').click();
    await expect(page.getByText('A team of 4 pays for 4 seats')).toBeVisible();
  });

  for (const [path, heading] of [
    ['/terms', 'Terms of service'],
    ['/privacy', 'Privacy policy'],
    ['/security', 'Security at Orbit'],
    ['/changelog', 'Changelog'],
  ] as const) {
    test(`${path} renders without signing in`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
    });
  }

  test('legal pages are marked for review, and sign-in links to them', async ({ page }) => {
    await page.goto('/terms');
    await expect(page.getByText('Template pending legal review.')).toBeVisible();
    await page.goto('/signin');
    await page.getByRole('link', { name: 'privacy policy' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
  });

  test('robots.txt and sitemap.xml are served', async ({ request }) => {
    const robots = await (await request.get('/robots.txt')).text();
    expect(robots).toContain('Sitemap:');
    // Public share and form links are private by obscurity: keep them out of search results.
    expect(robots).toContain('Disallow: /s/');
    expect(robots).toContain('Disallow: /f/');
    expect(await (await request.get('/sitemap.xml')).text()).toContain('/pricing</loc>');
  });
});

test.describe('signed in', () => {
  test.use({ storageState: authFile('alex') });

  test('"/" still opens the workspace, and public pages offer a way back', async ({ page }) => {
    await page.goto('/');
    await page.waitForURL(/\/w\/[^/]+\/home/);
    await page.goto('/pricing');
    await page.getByRole('link', { name: 'Open Orbit' }).click();
    await page.waitForURL(/\/w\/[^/]+\/home/);
  });
});

test('the landing page fits a 375px phone', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  for (const path of ['/', '/pricing', '/security']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  }
  await context.close();
});
