import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the local stack: `npm run db:reset` (seed data), then
 * `npm run test:e2e`. Playwright starts the Vite dev server itself if one is not running.
 */
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 860 } }, testIgnore: [/mobile\.spec\.ts/, /perf\.spec\.ts/] },
    // Last: seeding 10,000 tasks floods the local Realtime server, which then throttles broadcasts
    // for a while and would starve any live-update test that ran right after it.
    { name: 'perf', use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 860 } }, testMatch: /perf\.spec\.ts/, dependencies: ['desktop', 'mobile'] },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec\.ts/ },
  ],
  // PW_NO_WEBSERVER=1 when a dev server is already running for several test runs at once: a run
  // that started its own server would stop it at the end, under everyone else.
  webServer: process.env.PW_NO_WEBSERVER
    ? undefined
    : {
        command: 'npm run dev',
        url: 'http://127.0.0.1:5173',
        reuseExistingServer: true,
        timeout: 60_000,
      },
});
