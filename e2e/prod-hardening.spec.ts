/**
 * Client error reporting in a real browser: uncaught errors and unhandled rejections reach
 * POST /api/errors with the route path, release and no personal data. The Worker is not running
 * during e2e, so the endpoint is mocked here; worker/errors.test.ts covers the Worker side.
 */
import { expect, test } from './support/test';

type Report = { kind: string; message: string; stack: string; path: string; release: string };

test('uncaught errors and rejections are reported without personal data', async ({ page }) => {
  const reports: Report[] = [];
  await page.route('**/api/errors', async (route) => {
    reports.push(route.request().postDataJSON() as Report);
    await route.fulfill({ status: 204 });
  });

  const token = 'a3f1c9e07b2d4c6e8f0a1b2c3d4e5f60718293a4b5c6d7e8';
  await page.goto(`/invite/${token}?email=sam@example.com`);
  await expect(page.locator('#root')).not.toBeEmpty();

  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('Smoke failure for sam@example.com');
    });
    const reject = () => void Promise.reject(new TypeError('Smoke rejection'));
    (window as unknown as { smokeReject: () => void }).smokeReject = reject;
    reject();
  });
  await expect.poll(() => reports.length).toBe(2);

  const byKind = Object.fromEntries(reports.map((r) => [r.kind, r]));
  expect(byKind.error).toMatchObject({ message: 'Error: Smoke failure for [email]', path: '/invite/:id', release: 'dev' });
  expect(byKind.unhandledrejection).toMatchObject({ message: 'TypeError: Smoke rejection', path: '/invite/:id' });
  expect(JSON.stringify(reports)).not.toMatch(/sam@example\.com|a3f1c9e0/);

  // The same error from the same place is not sent twice.
  await page.evaluate(() => (window as unknown as { smokeReject: () => void }).smokeReject());
  await page.waitForTimeout(300);
  expect(reports).toHaveLength(2);
});
