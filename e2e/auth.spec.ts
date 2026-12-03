/**
 * Sign-in, sign-out, magic links (through Mailpit), the ?next redirect and its open-redirect
 * guard, and onboarding a brand-new user with every workspace template.
 *
 * Only Alex signs in here (a sign-in adds a session and leaves the saved ones alone). Anything
 * that signs out, or needs a user without a workspace, uses a disposable user made through the
 * service role and deleted afterwards, so the shared demo sessions are never revoked.
 */
import { test as base, expect, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

import { db } from './support/db';
import { PASSWORD, USERS } from './support/env';

const MAILPIT = 'http://127.0.0.1:54324';

type Fresh = { id: string; email: string; name: string };

const test = base.extend<{ fresh: Fresh }>({
  // A brand-new user (no workspace) removed after the test with everything they created.
  // Playwright reads fixture dependencies from this pattern, so it has to be a (here empty) object.
  // oxlint-disable-next-line no-empty-pattern
  fresh: async ({}, use) => {
    const tag = Math.random().toString(36).slice(2, 8);
    const email = `e2e-auth-${tag}@orbit.test`;
    const name = `Robin ${tag}`;
    const { data, error } = await db().auth.admin.createUser({ email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: name } });
    if (error) throw error;
    const id = data.user.id;
    await use({ id, email, name });
    await db().from('workspaces').delete().eq('created_by', id);
    await db().auth.admin.deleteUser(id);
  },
});

// Other runs clean test-results while this one is going: QA_SHOTS keeps a copy somewhere stable.
async function shot(page: Page, name: string) {
  const buffer = await page.screenshot({ path: `test-results/qa-auth-${name}.png` });
  if (process.env.QA_SHOTS) await writeFile(`${process.env.QA_SHOTS}/qa-auth-${name}.png`, buffer);
}

async function signInWithPassword(page: Page, email: string, password = PASSWORD) {
  await page.getByRole('button', { name: /password instead/i }).click();
  await page.getByPlaceholder('you@company.com').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

type MailpitSummary = { ID: string; To: { Address: string }[]; Subject: string };

/** The newest Mailpit message sent to an address (waits for it to arrive). */
async function latestMailTo(address: string): Promise<{ ID: string; Text: string; HTML: string }> {
  let id: string | null = null;
  await expect
    .poll(
      async () => {
        const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`);
        const body = (await res.json()) as { messages: MailpitSummary[] };
        id = body.messages[0]?.ID ?? null;
        return id;
      },
      { timeout: 15_000 },
    )
    .not.toBeNull();
  const res = await fetch(`${MAILPIT}/api/v1/message/${id}`);
  return (await res.json()) as { ID: string; Text: string; HTML: string };
}

test.describe('sign in', () => {
  test('signed-out visitors are sent to sign in and come back to the page they asked for', async ({ page }) => {
    await page.goto('/w/acme-inc/inbox');
    await expect(page).toHaveURL(/\/signin\?next=%2Fw%2Facme-inc%2Finbox/);
    await expect(page.getByRole('heading', { name: 'Sign in to Orbit' })).toBeVisible();
    await shot(page, 'signin-light');
    await signInWithPassword(page, USERS.alex.email);
    await page.waitForURL('**/w/acme-inc/inbox');
    await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
  });

  test('a wrong password explains itself and keeps the form', async ({ page }) => {
    await page.goto('/signin');
    await signInWithPassword(page, USERS.alex.email, 'not-the-password');
    await expect(page.getByRole('alert').filter({ hasText: 'Wrong email or password' })).toBeVisible();
    await expect(page).toHaveURL(/\/signin/);
    await expect(page.getByPlaceholder('you@company.com')).toHaveValue(USERS.alex.email);
    await shot(page, 'wrong-password');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(250);
    await shot(page, 'wrong-password-dark');
  });

  test('the next parameter never leaves the site', async ({ browser }) => {
    const context = await browser.newContext({ storageState: 'e2e/.auth/alex.json' });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    for (const evil of ['//evil.com', '/\\evil.com', '/%5Cevil.com', 'https://evil.com', '/\t/evil.com', 'javascript:alert(1)']) {
      await page.goto(`/signin?next=${encodeURIComponent(evil)}`);
      // Most land on home via "/"; "/%5Cevil.com" is a harmless same-site path that shows the 404 page.
      await page.waitForURL((url) => url.pathname !== '/signin' && url.pathname !== '/');
      expect(new URL(page.url()).host, `next=${evil}`).toBe('127.0.0.1:5173');
      if (evil !== '/%5Cevil.com') await page.waitForURL(/\/w\/[^/]+\/home/);
      else await expect(page.getByText('Page not found')).toBeVisible();
    }
    // A same-site path is honoured.
    await page.goto(`/signin?next=${encodeURIComponent('/w/acme-inc/trash')}`);
    await page.waitForURL('**/w/acme-inc/trash');
    expect(errors).toEqual([]);
    await context.close();
  });

  test('a magic link signs a new user in and lands on the requested page', async ({ page, fresh }) => {
    await page.goto(`/signin?next=${encodeURIComponent('/onboarding')}`);
    await page.getByPlaceholder('you@company.com').fill(fresh.email);
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    await expect(page.getByText(fresh.email)).toBeVisible();
    await shot(page, 'check-email');

    const mail = await latestMailTo(fresh.email);
    const link = /href="([^"]+)"/.exec(mail.HTML)?.[1]?.replace(/&amp;/g, '&') ?? /(http\S+verify\S+)/.exec(mail.Text)?.[1];
    expect(link, 'sign-in link in the email').toBeTruthy();
    await page.goto(link!);
    await page.waitForURL('**/onboarding');
    await expect(page.getByRole('heading', { name: `Welcome, ${fresh.name.split(' ')[0]}` })).toBeVisible();
  });

  test('signing out ends the session and protects the app again', async ({ page, fresh }) => {
    // Give the disposable user a workspace so sign-in lands in the app.
    await page.goto('/signin');
    await signInWithPassword(page, fresh.email);
    await page.waitForURL('**/onboarding');
    await page.getByPlaceholder('Acme Inc').fill(`Sign out ${fresh.name}`);
    await page.getByRole('button', { name: /Start from scratch/ }).click();
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await page.getByRole('button', { name: 'Skip for now' }).click();
    await page.waitForURL(/\/w\/[^/]+\/home/);
    const home = page.url();

    await page.getByRole('button', { name: 'Account' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.waitForURL('**/signin');
    await expect(page.getByRole('heading', { name: 'Sign in to Orbit' })).toBeVisible();
    await page.goto(home);
    await expect(page).toHaveURL(/\/signin\?next=/);
  });
});

// ---------------------------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------------------------

type Expect = { space: string; lists: string[]; fields: string[]; statuses?: string[]; tasks: number; groups?: string[] };

const TEMPLATES: { button: RegExp; expect: Expect }[] = [
  { button: /Project management/, expect: { space: 'Projects', lists: ['Roadmap', 'Bugs'], fields: ['Effort', 'Impact'], tasks: 5 } },
  {
    button: /Software development/,
    expect: { space: 'Engineering', lists: ['Sprint 1', 'Backlog'], fields: ['Type', 'Component', 'Pull request'], statuses: ['Backlog', 'Ready', 'In progress', 'Code review', 'QA', 'Done'], tasks: 5 },
  },
  {
    button: /Marketing/,
    expect: { space: 'Marketing', lists: ['Campaigns', 'Content calendar'], fields: ['Budget', 'Progress', 'Channel'], statuses: ['Not started', 'Working on it', 'Stuck', 'Done'], tasks: 4, groups: ['This month', 'Next month'] },
  },
  {
    button: /Sales CRM/,
    expect: {
      space: 'Sales',
      lists: ['Pipeline'],
      fields: ['Company', 'Deal value', 'Probability', 'Contact email', 'Phone', 'Weighted value'],
      statuses: ['Lead', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost'],
      tasks: 4,
    },
  },
  { button: /Start from scratch/, expect: { space: 'Team Space', lists: ['Getting started'], fields: [], statuses: ['To do', 'In progress', 'In review', 'Done'], tasks: 0 } },
];

test.describe('onboarding', () => {
  for (const tpl of TEMPLATES) {
    test(`a new user creates a workspace from the ${tpl.expect.space} template`, async ({ page, fresh }) => {
      await page.goto('/signin');
      await signInWithPassword(page, fresh.email);
      await page.waitForURL('**/onboarding');
      await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
      const create = page.getByRole('button', { name: 'Create workspace' });
      await expect(create).toBeDisabled();
      await page.getByPlaceholder('Acme Inc').fill(`${tpl.expect.space} Co ${fresh.name}`);
      await page.getByRole('button', { name: tpl.button }).click();
      if (tpl.expect.space === 'Projects') await shot(page, 'onboarding-light');
      await create.click();
      await expect(page.getByRole('heading', { name: 'Invite your team' })).toBeVisible();

      const { data: ws } = await db().from('workspaces').select('id, slug').eq('created_by', fresh.id).single();
      const { data: nodes } = await db().from('nodes').select('id, kind, name, parent_id').eq('workspace_id', ws!.id);
      const spaces = (nodes ?? []).filter((n) => n.kind === 'space');
      expect(spaces.map((s) => s.name)).toEqual([tpl.expect.space]);
      const lists = (nodes ?? []).filter((n) => n.kind === 'list');
      expect(lists.map((l) => l.name).sort()).toEqual([...tpl.expect.lists].sort());
      expect(lists.every((l) => l.parent_id === spaces[0]!.id)).toBe(true);
      const { data: fields } = await db().from('custom_fields').select('name').eq('workspace_id', ws!.id);
      expect((fields ?? []).map((f) => f.name).sort()).toEqual([...tpl.expect.fields].sort());
      if (tpl.expect.statuses) {
        const { data: statuses } = await db().from('statuses').select('name').eq('scope_id', spaces[0]!.id);
        expect((statuses ?? []).map((s) => s.name).sort()).toEqual([...tpl.expect.statuses].sort());
      }
      const { data: tasks } = await db().from('tasks').select('title, status_id, custom, group_id').eq('workspace_id', ws!.id);
      expect(tasks ?? []).toHaveLength(tpl.expect.tasks);
      // Every example task has a status from the template's workflow.
      expect((tasks ?? []).every((t) => !!t.status_id)).toBe(true);
      if (tpl.expect.groups) {
        const { data: groups } = await db().from('list_groups').select('name').eq('workspace_id', ws!.id);
        expect((groups ?? []).map((g) => g.name).sort()).toEqual([...tpl.expect.groups].sort());
        expect((tasks ?? []).filter((t) => t.group_id).length).toBe(3);
      }

      await page.getByRole('button', { name: 'Skip for now' }).click();
      await page.waitForURL(`**/w/${ws!.slug}/home`);
      const nav = page.getByRole('navigation', { name: 'Workspace' });
      await expect(nav.getByRole('link', { name: tpl.expect.space, exact: true })).toBeVisible();
      for (const l of tpl.expect.lists) await expect(nav.getByRole('link', { name: l, exact: true })).toBeVisible();
      if (tpl.expect.tasks) {
        await nav.getByRole('link', { name: tpl.expect.lists[0]!, exact: true }).click();
        await expect(page.getByRole('row').nth(1)).toBeVisible();
        await shot(page, `template-${tpl.expect.space.toLowerCase().replace(/\s+/g, '-')}`);
      }
    });
  }

  test('the invite step creates invites and shows their links', async ({ page, fresh }) => {
    await page.goto('/signin');
    await signInWithPassword(page, fresh.email);
    await page.waitForURL('**/onboarding');
    await page.getByPlaceholder('Acme Inc').fill(`Invites ${fresh.name}`);
    await page.getByRole('button', { name: /Start from scratch/ }).click();
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await expect(page.getByRole('heading', { name: 'Invite your team' })).toBeVisible();

    const teammate = `teammate-${fresh.id.slice(0, 6)}@orbit.test`;
    await page.getByPlaceholder('teammate@company.com').fill(teammate);
    await page.getByRole('button', { name: 'Add another' }).click();
    await page.getByPlaceholder('teammate@company.com').nth(1).fill('not-an-email');
    await shot(page, 'invite-step');
    // The browser's own email validation stops an obviously bad address before anything is sent.
    await page.getByPlaceholder('teammate@company.com').nth(1).fill('');
    await page.getByRole('button', { name: 'Send invites' }).click();
    await expect(page.getByText('Invites created.')).toBeVisible();
    await expect(page.getByText(teammate)).toBeVisible();
    await expect(page.getByRole('button', { name: /\/invite\// })).toBeVisible();
    await shot(page, 'invite-links');

    const { data: ws } = await db().from('workspaces').select('id, slug').eq('created_by', fresh.id).single();
    const { data: invites } = await db().from('invites').select('email, role').eq('workspace_id', ws!.id);
    expect(invites).toEqual([{ email: teammate, role: 'member' }]);
    await page.getByRole('button', { name: 'Go to my workspace' }).click();
    await page.waitForURL(`**/w/${ws!.slug}/home`);
  });

  test('onboarding screens look right in dark mode and on a phone', async ({ page, fresh }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/signin');
    await shot(page, 'signin-mobile-dark');
    await signInWithPassword(page, fresh.email);
    await page.waitForURL('**/onboarding');
    await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
    await shot(page, 'onboarding-mobile-dark');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.setViewportSize({ width: 1360, height: 860 });
    await shot(page, 'onboarding-dark');
  });
});
