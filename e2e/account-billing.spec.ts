/**
 * Account lifecycle and billing, end to end, with disposable users and workspaces only:
 * forgot password (through Mailpit) and changing it in the profile, Settings > Billing and the
 * Free member limit in the invite dialog, transferring ownership, exporting and deleting a
 * workspace, and deleting an account. The /api Worker is not running here, so its answers are
 * mocked with page.route (the handlers themselves are tested in worker/*.test.ts).
 */
import { readFile } from 'node:fs/promises';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect, test, type Browser, type Page } from '@playwright/test';

import { db } from './support/db';
import { localSupabase, PASSWORD } from './support/env';

const MAILPIT = 'http://127.0.0.1:54324';
const rand = () => Math.random().toString(36).slice(2, 7);

type TempUser = { id: string; email: string; name: string };

const cleanups: (() => PromiseLike<unknown>)[] = [];
test.afterEach(async () => {
  while (cleanups.length) {
    try {
      await cleanups.pop()!();
    } catch {
      // Best effort: a failed cleanup must not hide the test's own result.
    }
  }
});

async function tempUser(label: string): Promise<TempUser> {
  const email = `e2e-acct-${label}-${rand()}@orbit.test`;
  const name = `Acct ${label} ${rand()}`;
  const { data, error } = await db().auth.admin.createUser({ email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: name } });
  if (error) throw error;
  cleanups.push(() => db().auth.admin.deleteUser(data.user.id));
  return { id: data.user.id, email, name };
}

async function clientAs(email: string, password = PASSWORD): Promise<SupabaseClient> {
  const { url, anonKey } = localSupabase();
  const c = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return c;
}

type TempWorkspace = { id: string; slug: string; name: string; listId: string };

async function tempWorkspace(owner: TempUser, label: string): Promise<TempWorkspace> {
  const name = `E2E ${label} ${rand()}`;
  const { data, error } = await (await clientAs(owner.email)).rpc('create_workspace', { p_name: name });
  if (error) throw error;
  const r = data as { workspace_id: string; slug: string; list_id: string };
  // Registered before the users' cleanups run (LIFO), so the workspace goes first.
  cleanups.push(() => db().from('workspaces').delete().eq('id', r.workspace_id));
  return { id: r.workspace_id, slug: r.slug, name, listId: r.list_id };
}

async function addMember(ws: string, userId: string, role: 'admin' | 'member' | 'guest' = 'member') {
  const { error } = await db().from('workspace_members').insert({ workspace_id: ws, user_id: userId, role });
  if (error) throw error;
}

async function signIn(browser: Browser, email: string, next = '/', password = PASSWORD): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto(`/signin?next=${encodeURIComponent(next)}`);
  await page.getByRole('button', { name: /password instead/i }).click();
  await page.getByPlaceholder('you@company.com').fill(email);
  await page.locator('input[type=password]').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
  return page;
}

async function latestMailTo(address: string): Promise<{ Text: string }> {
  let id: string | null = null;
  await expect
    .poll(
      async () => {
        const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`);
        const body = (await res.json()) as { messages: { ID: string }[] };
        id = body.messages[0]?.ID ?? null;
        return id;
      },
      { timeout: 15_000 },
    )
    .not.toBeNull();
  return (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()) as { Text: string };
}

/** Light, dark and phone-width screenshots, for review. Other runs clear test-results: QA_SHOTS keeps them elsewhere. */
async function shots(page: Page, name: string) {
  const dir = process.env.QA_SHOTS ?? 'test-results';
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: `${dir}/qa-account-billing-${name}-light.png`, fullPage: true });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${dir}/qa-account-billing-${name}-dark.png`, fullPage: true });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: `${dir}/qa-account-billing-${name}-375.png`, fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });
  if (size) await page.setViewportSize(size);
}

test.describe('passwords', () => {
  test('forgot password emails a link that lets you choose a new one', async ({ browser }) => {
    const user = await tempUser('reset');
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    await page.goto('/signin');
    await page.getByRole('button', { name: /password instead/i }).click();
    await page.getByPlaceholder('you@company.com').fill(user.email);
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Work email' })).toHaveValue(user.email);
    await page.getByRole('button', { name: 'Email me a reset link' }).click();
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

    const mail = await latestMailTo(user.email);
    const link = /(http:\/\/127\.0\.0\.1:54321\/auth\/v1\/verify\?[^\s)\]]+)/.exec(mail.Text)?.[1];
    expect(link, 'the email has a reset link').toBeTruthy();
    await page.goto(link!.replace(/&amp;/g, '&'));
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    await page.getByLabel('New password', { exact: true }).fill('short');
    await page.getByLabel('Confirm new password').fill('short');
    await page.getByRole('button', { name: 'Save password' }).click();
    await expect(page.getByRole('alert')).toHaveText('Use at least 8 characters.');
    const fresh = `new-pass-${rand()}-ok`;
    await page.getByLabel('New password', { exact: true }).fill(fresh);
    await page.getByLabel('Confirm new password').fill(fresh);
    await page.getByRole('button', { name: 'Save password' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/reset-password'));
    await expect(clientAs(user.email, fresh)).resolves.toBeTruthy();
    await context.close();
  });

  test('a used or expired reset link explains itself', async ({ browser }) => {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const page = await context.newPage();
    await page.goto('/reset-password?error=access_denied&error_description=Email+link+is+invalid+or+has+expired');
    await expect(page.getByRole('alert')).toContainText('expired or was already used');
    await context.close();
  });

  test('a password can be set from My profile', async ({ browser }) => {
    const user = await tempUser('pw');
    const owner = await tempWorkspace(user, 'Pw');
    const page = await signIn(browser, user.email, `/w/${owner.slug}/settings/profile`);
    const fresh = `changed-${rand()}-pass`;
    await page.getByLabel('New password').fill(fresh);
    await page.getByLabel('Confirm password').fill(fresh);
    await page.getByRole('button', { name: 'Save password' }).click();
    await expect(page.getByText('Password saved')).toBeVisible();
    await expect(clientAs(user.email, fresh)).resolves.toBeTruthy();
  });
});

test.describe('billing', () => {
  test('Billing shows the Free plan and seats, and upgrading explains when billing is not set up', async ({ browser }) => {
    const owner = await tempUser('owner');
    const ws = await tempWorkspace(owner, 'Billing');
    const guest = await tempUser('guest');
    await addMember(ws.id, guest.id, 'guest');
    const page = await signIn(browser, owner.email, `/w/${ws.slug}/settings/billing`);
    await expect(page.getByRole('heading', { name: 'Billing' })).toBeVisible();
    await expect(page.getByText('1 of 5 used')).toBeVisible();
    await expect(page.getByText('1 guest · free')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Current plan' })).toBeVisible();
    await shots(page, 'billing');

    await page.route('**/api/billing/checkout', (route) =>
      route.fulfill({ json: { configured: false, message: 'Billing is not set up on this server yet, so plans cannot be changed here. Everything keeps working on your current plan.' } }),
    );
    await page.getByRole('button', { name: 'Upgrade to Pro' }).click();
    await expect(page.getByText('Billing is not set up on this server yet')).toBeVisible();

    // A configured server answers with Polar's checkout URL, and the browser goes there.
    await page.route('**/api/billing/checkout', (route) => route.fulfill({ json: { configured: true, url: `${new URL(page.url()).origin}/__polar_checkout` } }));
    await page.route('**/__polar_checkout', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Polar checkout</title>' }));
    await page.getByRole('button', { name: 'Upgrade to Business' }).click();
    await page.waitForURL('**/__polar_checkout');
  });

  test('a paid workspace shows its plan once the webhook has stored it', async ({ browser }) => {
    const owner = await tempUser('paid');
    const ws = await tempWorkspace(owner, 'Paid');
    const { error } = await db().rpc('billing_apply_subscription', {
      p_workspace: ws.id, p_plan: 'pro', p_status: 'active', p_subscription_id: `sub_${rand()}`, p_customer_id: 'cus_e2e',
      p_seats: 1, p_period_end: new Date(Date.now() + 30 * 864e5).toISOString(), p_cancel_at_period_end: false, p_modified_at: new Date().toISOString(),
    });
    expect(error).toBeNull();
    const page = await signIn(browser, owner.email, `/w/${ws.slug}/settings/billing?checkout=success`);
    await expect(page.getByText(`${ws.name} is now on Pro`)).toBeVisible();
    await expect(page.getByText(/^Renews /)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Manage billing' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Switch to Business' })).toBeVisible();
  });

  test('the invite dialog shows seats, and the Free limit is enforced with a clear error', async ({ browser }) => {
    const owner = await tempUser('limit');
    const ws = await tempWorkspace(owner, 'Limit');
    for (let i = 0; i < 3; i++) await addMember(ws.id, (await tempUser(`m${i}`)).id);
    const page = await signIn(browser, owner.email, `/w/${ws.slug}/settings/members`);
    await page.getByRole('button', { name: /Invite/ }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Invite people' });
    await dialog.getByLabel('Email addresses').fill(`e2e-acct-a-${rand()}@orbit.test, e2e-acct-b-${rand()}@orbit.test`);
    await expect(dialog.getByText('Only 1 member seat is left on the Free plan.')).toBeVisible();
    await dialog.getByLabel('Role').selectOption('guest');
    await expect(dialog.getByText('Guests are free.')).toBeVisible();
    await dialog.getByLabel('Role').selectOption('member');
    await dialog.getByRole('button', { name: 'Invite 2 people' }).click();
    await expect(page.getByRole('dialog', { name: 'Invite created' })).toBeVisible();
    await expect(page.getByText(/The Free plan includes up to 5 members/)).toBeVisible();
  });
});

test.describe('workspace lifecycle', () => {
  test('the owner transfers ownership, exports, and deletes a workspace', async ({ browser }) => {
    const owner = await tempUser('ws-owner');
    const next = await tempUser('ws-next');
    const ws = await tempWorkspace(owner, 'Lifecycle');
    await addMember(ws.id, next.id, 'member');
    await db().from('tasks').insert({ list_id: ws.listId, title: 'Export me', workspace_id: ws.id });

    const page = await signIn(browser, owner.email, `/w/${ws.slug}/settings/import`);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download JSON' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`^orbit-${ws.slug}-\\d{4}-\\d{2}-\\d{2}\\.json$`));
    const exported = JSON.parse(await readFile((await file.path())!, 'utf8')) as { format: string; tasks: { title: string }[]; members: unknown[] };
    expect(exported.format).toBe('orbit-workspace-export');
    expect(exported.tasks.map((t) => t.title)).toContain('Export me');
    expect(exported.members).toHaveLength(2);

    await page.goto(`/w/${ws.slug}/settings/general`);
    await page.getByRole('button', { name: 'Transfer ownership…' }).click();
    const transfer = page.getByRole('dialog', { name: 'Transfer ownership' });
    await transfer.getByLabel('New owner').selectOption(next.id);
    await transfer.getByRole('button', { name: 'Transfer ownership' }).click();
    await expect(page.getByText(`Ownership transferred to ${next.name}`)).toBeVisible();
    const { data: roles } = await db().from('workspace_members').select('user_id, role').eq('workspace_id', ws.id);
    expect(Object.fromEntries((roles ?? []).map((r) => [r.user_id, r.role]))).toEqual({ [owner.id]: 'admin', [next.id]: 'owner' });
    // No longer the owner: the owner-only rows are gone.
    await expect(page.getByRole('button', { name: 'Delete workspace…' })).toHaveCount(0);

    // A workspace of their own to delete.
    const doomed = await tempWorkspace(owner, 'Doomed');
    await page.goto(`/w/${doomed.slug}/settings/general`);
    await page.getByRole('button', { name: 'Delete workspace…' }).click();
    const del = page.getByRole('dialog', { name: `Delete ${doomed.name}?` });
    await expect(del.getByRole('button', { name: 'Delete workspace' })).toBeDisabled();
    await del.getByLabel(/to confirm/).fill(doomed.name);
    await shots(page, 'delete-workspace');
    await del.getByRole('button', { name: 'Delete workspace' }).click();
    await page.waitForURL((u) => !u.pathname.includes(doomed.slug));
    const { data: gone } = await db().from('workspace_deletions').select('workspace_id').eq('workspace_id', doomed.id);
    expect(gone).toHaveLength(1);
    const { count } = await db().from('workspace_members').select('*', { count: 'exact', head: true }).eq('workspace_id', doomed.id);
    expect(count).toBe(0);
  });
});

test.describe('deleting my account', () => {
  test('a sole owner with teammates is told to transfer first', async ({ browser }) => {
    const owner = await tempUser('solo-owner');
    const mate = await tempUser('mate');
    const ws = await tempWorkspace(owner, 'Team');
    await addMember(ws.id, mate.id);
    const page = await signIn(browser, owner.email, `/w/${ws.slug}/settings/profile`);
    await page.getByRole('button', { name: 'Delete my account…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete your account?' });
    await expect(dialog.getByText(`You are the only owner of ${ws.name}, which has other people in it.`)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Delete my account' })).toBeDisabled();
    await dialog.getByRole('link', { name: 'Transfer ownership or delete it' }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${ws.slug}/settings/general$`));
  });

  test('typing the email deletes the account and signs out', async ({ browser }) => {
    const user = await tempUser('leaver');
    const ws = await tempWorkspace(user, 'Alone');
    const page = await signIn(browser, user.email, `/w/${ws.slug}/settings/profile`);
    let sent: unknown = null;
    await page.route('**/api/account/delete', async (route) => {
      sent = route.request().postDataJSON();
      await route.fulfill({ json: { deleted: true, workspacesDeleted: 1 } });
    });
    await page.getByRole('button', { name: 'Delete my account…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete your account?' });
    await expect(dialog.getByText(`will be deleted too: ${ws.name}`)).toBeVisible();
    await dialog.getByLabel(/to confirm/).fill('wrong@orbit.test');
    await expect(dialog.getByRole('button', { name: 'Delete my account' })).toBeDisabled();
    await dialog.getByLabel(/to confirm/).fill(user.email.toUpperCase());
    await dialog.getByRole('button', { name: 'Delete my account' }).click();
    await page.waitForURL('**/signin');
    await expect(page.getByText('Your account was deleted.')).toBeVisible();
    expect(sent).toEqual({ email: user.email.toUpperCase() });
  });
});
