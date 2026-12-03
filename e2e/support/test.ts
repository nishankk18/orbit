/** Playwright test with Orbit helpers: signed-in pages per demo user and a disposable list. */
import { test as base, expect, type Browser, type Page } from '@playwright/test';

import { scratchList, type Scratch } from './db';
import { authFile, type UserKey } from './env';

export async function pageAs(browser: Browser, user: UserKey): Promise<Page> {
  const context = await browser.newContext({ storageState: authFile(user), viewport: { width: 1360, height: 860 } });
  return context.newPage();
}

type Fixtures = { scratch: Scratch };

export const test = base.extend<Fixtures>({
  storageState: authFile('alex'),
  // Playwright requires the fixture's first argument to be a destructuring pattern.
  // eslint-disable-next-line no-empty-pattern
  scratch: async ({}, use, info) => {
    const s = await scratchList(info.title.slice(0, 40));
    await use(s);
    await s.cleanup();
  },
});

export { expect };

export const listUrl = (s: Scratch) => `/w/${s.slug}/n/${s.listId}`;
