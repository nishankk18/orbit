/**
 * Signs each demo user in once through the real sign-in form and saves the session for the tests.
 * Saved sessions younger than 12 hours are reused, so many test runs can start at the same time
 * without rewriting (or refreshing) each other's sessions. Delete e2e/.auth to force a fresh login.
 */
import { chromium, type FullConfig } from '@playwright/test';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';

import { authFile, PASSWORD, USERS, type UserKey } from './support/env';

async function fresh(path: string): Promise<boolean> {
  try {
    return Date.now() - (await stat(path)).mtimeMs < 12 * 3600_000;
  } catch {
    return false;
  }
}

export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use.baseURL ?? 'http://127.0.0.1:5173';
  await mkdir('e2e/.auth', { recursive: true });
  const missing: UserKey[] = [];
  for (const user of Object.keys(USERS) as UserKey[]) if (!(await fresh(authFile(user)))) missing.push(user);
  if (!missing.length) return;
  const browser = await chromium.launch();
  for (const user of missing) {
    const page = await browser.newPage({ baseURL });
    await page.goto('/signin');
    await page.getByRole('button', { name: /password instead/i }).click();
    await page.getByPlaceholder('you@company.com').fill(USERS[user].email);
    await page.locator('input[type=password]').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(/\/w\/[^/]+\/home/, { timeout: 20_000 });
    const state = await page.context().storageState();
    // Write then rename, so a concurrent reader never sees half a file.
    const tmp = `${authFile(user)}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(state));
    await rename(tmp, authFile(user));
    await page.close();
  }
  await browser.close();
}
