/**
 * Trash and Settings, end to end: deleting and restoring from the UI, who may delete forever,
 * workspace settings in a disposable workspace, members and invites with disposable users, the
 * profile of a disposable user, custom fields, tags, and CSV import/export into scratch lists.
 * Nothing here changes the seeded Acme Inc data or the demo users' profiles.
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Browser, Page } from '@playwright/test';
import Papa from 'papaparse';

import { db, seedTasks, taskRow, type Scratch } from './support/db';
import { localSupabase, PASSWORD, USERS } from './support/env';
import { expect, listUrl, pageAs, test } from './support/test';

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const rand = () => Math.random().toString(36).slice(2, 7);
/** A string as a literal inside a RegExp. */
const esc = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Screenshots for visual review: test-results is shared, so a copy can go somewhere private too. */
async function shot(page: Page, name: string) {
  const path = `test-results/qa-trash-settings-${name}.png`;
  await page.screenshot({ path });
  const copy = process.env.QA_COPY;
  if (copy) {
    await mkdir(copy, { recursive: true });
    await copyFile(path, `${copy}/${basename(path)}`).catch(() => undefined);
  }
}

/** Light, dark and phone-width screenshots of whatever the page shows now. */
async function shots(page: Page, name: string) {
  const size = page.viewportSize();
  // Buttons fade between colours: give them time to settle after a theme change.
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(300);
  await shot(page, `${name}-light`);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  await shot(page, `${name}-dark`);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.waitForTimeout(300);
  await shot(page, `${name}-375`);
  await page.emulateMedia({ colorScheme: 'light' });
  if (size) await page.setViewportSize(size);
}

/** A Supabase client signed in as someone, for setup the UI is not under test for. */
async function clientAs(email: string): Promise<SupabaseClient> {
  const { url, anonKey } = localSupabase();
  const c = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw error;
  return c;
}

type TempUser = { id: string; email: string; name: string };

/** A throwaway account (removed in cleanup) so no demo user's profile or membership changes. */
async function tempUser(label: string, name?: string): Promise<TempUser> {
  const email = `e2e-${label}-${rand()}@orbit.test`;
  const display = name ?? `Temp ${label} ${rand()}`;
  const { data, error } = await db().auth.admin.createUser({ email, password: PASSWORD, email_confirm: true, user_metadata: { full_name: display } });
  if (error) throw error;
  return { id: data.user.id, email, name: display };
}

type TempWorkspace = { id: string; slug: string; spaceId: string; listId: string; name: string };

/** A workspace of Alex's own, made the way onboarding makes one. */
async function tempWorkspace(label: string): Promise<TempWorkspace> {
  const alex = await clientAs(USERS.alex.email);
  const name = `E2E ${label} ${rand()}`;
  const { data, error } = await alex.rpc('create_workspace', { p_name: name });
  if (error) throw error;
  const r = data as { workspace_id: string; slug: string; space_id: string; list_id: string };
  return { id: r.workspace_id, slug: r.slug, spaceId: r.space_id, listId: r.list_id, name };
}

async function addMember(ws: string, userId: string, role: 'admin' | 'member' | 'guest' = 'member') {
  const { error } = await db().from('workspace_members').insert({ workspace_id: ws, user_id: userId, role });
  if (error) throw error;
}

/** Everything made by a test, removed afterwards even when the test fails. */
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
function track<T extends { id: string }>(thing: T, kind: 'user' | 'workspace'): T {
  cleanups.push(kind === 'user' ? () => db().auth.admin.deleteUser(thing.id) : () => db().from('workspaces').delete().eq('id', thing.id));
  return thing;
}

/** Sign a disposable user in through the real form, in a fresh browser context. */
async function signIn(browser: Browser, email: string, next = '/'): Promise<Page> {
  // Signed out: contexts would otherwise start with the project's saved session (Alex's).
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto(`/signin?next=${encodeURIComponent(next)}`);
  await page.getByRole('button', { name: /password instead/i }).click();
  await page.getByPlaceholder('you@company.com').fill(email);
  await page.locator('input[type=password]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  return page;
}

async function addList(scratch: Scratch, name: string): Promise<string> {
  const { data, error } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name, rank: 'b' + rand(), created_by: USERS.alex.id })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

// ---------------------------------------------------------------------------------------------
// Trash
// ---------------------------------------------------------------------------------------------

test.describe('Trash', () => {
  test('a task with subtasks and a list deleted from the UI show in Trash, restore and delete forever', async ({ page, scratch }) => {
    const tag = rand();
    const [parent] = await seedTasks(scratch, [{ title: `Parent ${tag}`, status: 'To do' }]);
    const subs = await seedTasks(scratch, [
      { title: `Child one ${tag}`, parent: parent! },
      { title: `Child two ${tag}`, parent: parent! },
    ]);
    const listB = await addList(scratch, `Doomed list ${tag}`);
    const [inB] = await seedTasks({ ...scratch, listId: listB }, [{ title: `Lives in B ${tag}` }]);

    // Visit Trash first and move on inside the app, so the later visit has a cached (and by then
    // outdated) copy of Trash to get past.
    await page.goto(`/w/${scratch.slug}/trash`);
    await expect(page.getByText('Items in Trash are deleted permanently')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Trash' })).toBeVisible();
    const listName = (await db().from('nodes').select('name').eq('id', scratch.listId).single()).data!.name as string;
    await page.getByRole('link', { name: listName, exact: true }).click();

    // Delete the parent task from its row menu: its subtasks go with it.
    const row = page.getByRole('row').filter({ hasText: `Parent ${tag}` });
    await row.hover();
    await row.getByRole('button', { name: 'Task actions' }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(row).toHaveCount(0);
    await expect.poll(async () => (await taskRow(parent!)).deleted_at).not.toBeNull();
    const batch = (await taskRow(parent!)).delete_batch as string;
    for (const id of subs) expect((await taskRow(id)).delete_batch).toBe(batch);

    // Delete list B from the sidebar.
    await page.getByRole('link', { name: `Doomed list ${tag}` }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }).click();
    await expect(page.getByRole('link', { name: `Doomed list ${tag}` })).toHaveCount(0);
    await expect.poll(async () => (await db().from('nodes').select('deleted_at').eq('id', listB).single()).data?.deleted_at).not.toBeNull();

    // Back to Trash through the app (no reload): both are there with who, when and where.
    await page.getByRole('link', { name: 'Trash', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search Trash' }).fill(tag);
    const items = page.getByRole('list', { name: 'Deleted items' }).locator(':scope > li');
    await expect(items).toHaveCount(2);
    const taskItem = items.filter({ hasText: `Parent ${tag}` });
    await expect(taskItem).toContainText(`in E2E`);
    await expect(taskItem).toContainText(`with 2 subtasks`);
    await expect(taskItem).toContainText('Deleted by you just now');
    await expect(taskItem).toContainText('30 days left');
    const listItem = items.filter({ hasText: `Doomed list ${tag}` });
    await expect(listItem).toContainText('with 1 task');
    await expect(listItem).toContainText('Deleted by you');
    await shots(page, 'trash-items');

    // Searching by where it was finds it too.
    await page.getByRole('searchbox', { name: 'Search Trash' }).fill(`zz-nothing-${tag}`);
    await expect(page.getByText('Nothing matches')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search Trash' }).fill(tag);

    // Restore the task batch: parent and subtasks come back.
    await taskItem.getByRole('button', { name: `Restore Parent ${tag}` }).click();
    await expect(page.getByText(`Restored “Parent ${tag}”`)).toBeVisible();
    await expect(taskItem).toHaveCount(0);
    for (const id of [parent!, ...subs]) await expect.poll(async () => (await taskRow(id)).deleted_at).toBeNull();
    expect((await taskRow(subs[0]!)).parent_id).toBe(parent);

    // Delete the list forever, after confirming.
    await listItem.getByRole('button', { name: `Delete forever: Doomed list ${tag}` }).click();
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    await expect(confirm).toContainText(`Delete “Doomed list ${tag}” forever?`);
    await expect(confirm).toContainText('along with 1 task');
    await shots(page, 'trash-confirm-purge');
    await confirm.getByRole('button', { name: 'Delete forever' }).click();
    await expect(listItem).toHaveCount(0);
    await expect.poll(async () => (await db().from('nodes').select('id').eq('id', listB)).data?.length).toBe(0);
    expect((await db().from('tasks').select('id').eq('id', inB!)).data).toHaveLength(0);

    // The restored task is back in its list.
    await page.goto(listUrl(scratch));
    await expect(page.getByRole('row').filter({ hasText: `Parent ${tag}` })).toBeVisible();
  });

  test('a task deleted moments after visiting Trash shows when coming back', async ({ page, scratch }) => {
    const tag = rand();
    await seedTasks(scratch, [{ title: `Quick delete ${tag}` }]);
    await page.goto(`/w/${scratch.slug}/trash`);
    await expect(page.getByText('Items in Trash are deleted permanently')).toBeVisible();
    const listName = (await db().from('nodes').select('name').eq('id', scratch.listId).single()).data!.name as string;
    await page.getByRole('link', { name: listName, exact: true }).click();
    const row = page.getByRole('row').filter({ hasText: `Quick delete ${tag}` });
    await row.hover();
    await row.getByRole('button', { name: 'Task actions' }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(row).toHaveCount(0);
    // Inside the app, well within the cache's freshness window.
    await page.getByRole('link', { name: 'Trash', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search Trash' }).fill(tag);
    await expect(page.getByRole('list', { name: 'Deleted items' }).getByText(`Quick delete ${tag}`)).toBeVisible();
  });

  test('a list deleted from the sidebar comes back with its tasks when restored', async ({ page, scratch }) => {
    const tag = rand();
    const listC = await addList(scratch, `Comeback list ${tag}`);
    const ids = await seedTasks({ ...scratch, listId: listC }, [{ title: `Inside C one ${tag}` }, { title: `Inside C two ${tag}` }, { title: `Deleted first ${tag}` }]);
    const early = ids.pop()!;
    await page.goto(`/w/${scratch.slug}/n/${listC}`);
    await expect(page.getByRole('row').filter({ hasText: `Inside C one ${tag}` })).toBeVisible();
    // One task goes to Trash on its own before its list does.
    const earlyRow = page.getByRole('row').filter({ hasText: `Deleted first ${tag}` });
    await earlyRow.hover();
    await earlyRow.getByRole('button', { name: 'Task actions' }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(earlyRow).toHaveCount(0);
    await expect.poll(async () => (await taskRow(early)).deleted_at).not.toBeNull();
    await page.getByRole('link', { name: `Comeback list ${tag}` }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Move to Trash' }).click();
    await expect(page.getByRole('link', { name: `Comeback list ${tag}` })).toHaveCount(0);
    await expect.poll(async () => (await db().from('nodes').select('deleted_at').eq('id', listC).single()).data?.deleted_at).not.toBeNull();
    // Its tasks went with it, in the same batch.
    const batch = (await db().from('nodes').select('delete_batch').eq('id', listC).single()).data!.delete_batch as string;
    for (const id of ids) expect((await taskRow(id)).delete_batch).toBe(batch);

    await page.getByRole('link', { name: 'Trash', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Search Trash' }).fill(tag);
    const items = page.getByRole('list', { name: 'Deleted items' }).locator(':scope > li');
    // One entry for the list (its tasks are counted, not listed) and one for the task deleted
    // before it, which cannot come back while its list is in Trash.
    await expect(items).toHaveCount(2);
    // The task's entry names the list too, so pick each by its own Restore button.
    const listItem = items.filter({ has: page.getByRole('button', { name: `Restore Comeback list ${tag}` }) });
    await expect(listItem).toContainText('with 2 tasks');
    const earlyItem = items.filter({ has: page.getByRole('button', { name: `Restore Deleted first ${tag}` }) });
    await expect(earlyItem).toContainText(`Its list “Comeback list ${tag}” is in Trash. Restore the list first.`);
    await expect(earlyItem.getByRole('button', { name: `Restore Deleted first ${tag}` })).toBeDisabled();
    await shots(page, 'trash-blocked');
    await listItem.getByRole('button', { name: `Restore Comeback list ${tag}` }).click();
    await expect(page.getByText(`Restored “Comeback list ${tag}”`)).toBeVisible();
    await expect(listItem).toHaveCount(0);
    await expect.poll(async () => (await db().from('nodes').select('deleted_at').eq('id', listC).single()).data?.deleted_at).toBeNull();
    for (const id of ids) await expect.poll(async () => (await taskRow(id)).deleted_at).toBeNull();
    // The task deleted on its own stays in Trash, and can now be restored too.
    expect((await taskRow(early)).deleted_at).not.toBeNull();
    await expect(earlyItem.getByRole('button', { name: `Restore Deleted first ${tag}` })).toBeEnabled();
    await earlyItem.getByRole('button', { name: `Restore Deleted first ${tag}` }).click();
    await expect(earlyItem).toHaveCount(0);
    await expect.poll(async () => (await taskRow(early)).deleted_at).toBeNull();

    // Back in the sidebar, with its tasks.
    await page.getByRole('link', { name: `Comeback list ${tag}` }).click();
    await expect(page.getByRole('row').filter({ hasText: `Inside C two ${tag}` })).toBeVisible();
  });

  test('members delete forever only what they deleted; admins anything', async ({ page, browser, scratch }) => {
    const tag = rand();
    const [mine, samsA, samsB] = await seedTasks(scratch, [{ title: `Alex deleted ${tag}` }, { title: `Sam deleted A ${tag}` }, { title: `Sam deleted B ${tag}` }]);
    const alex = await clientAs(USERS.alex.email);
    const sam = await clientAs(USERS.sam.email);
    const alexBatch = (await alex.rpc('trash_tasks', { p_ids: [mine] })).data as string;
    expect((await sam.rpc('trash_tasks', { p_ids: [samsA] })).error).toBeNull();
    expect((await sam.rpc('trash_tasks', { p_ids: [samsB] })).error).toBeNull();

    // The server refuses a member purging someone else's batch.
    const refused = await sam.rpc('purge_batch', { p_batch: alexBatch });
    expect(refused.error?.message).toMatch(/Only admins can permanently delete/);

    const samPage = await pageAs(browser, 'sam');
    await samPage.goto(`/w/${scratch.slug}/trash`);
    await samPage.getByRole('searchbox', { name: 'Search Trash' }).fill(tag);
    const samItems = samPage.getByRole('list', { name: 'Deleted items' }).locator(':scope > li');
    await expect(samItems).toHaveCount(3);
    const alexOnes = samItems.filter({ hasText: `Alex deleted ${tag}` });
    await expect(alexOnes).toContainText(`Deleted by ${USERS.alex.name}`);
    await expect(alexOnes.getByRole('button', { name: /Restore/ })).toBeEnabled();
    await expect(alexOnes.getByRole('button', { name: /Delete forever/ })).toHaveCount(0);
    const samsOwn = samItems.filter({ hasText: `Sam deleted A ${tag}` });
    await expect(samsOwn).toContainText('Deleted by you');
    await shots(samPage, 'trash-member');

    // Sam deletes his own forever.
    await samsOwn.getByRole('button', { name: /Delete forever/ }).click();
    await samPage.getByRole('button', { name: 'Delete forever', exact: true }).click();
    await expect(samsOwn).toHaveCount(0);
    await expect.poll(async () => (await db().from('tasks').select('id').eq('id', samsA!)).data?.length).toBe(0);
    await samPage.context().close();

    // Alex, an admin, may delete what Sam deleted.
    await page.goto(`/w/${scratch.slug}/trash`);
    await page.getByRole('searchbox', { name: 'Search Trash' }).fill(tag);
    const items = page.getByRole('list', { name: 'Deleted items' }).locator(':scope > li');
    await expect(items).toHaveCount(2);
    const samsOther = items.filter({ hasText: `Sam deleted B ${tag}` });
    await expect(samsOther).toContainText(`Deleted by ${USERS.sam.name}`);
    await samsOther.getByRole('button', { name: /Delete forever/ }).click();
    await page.getByRole('button', { name: 'Delete forever', exact: true }).click();
    await expect(samsOther).toHaveCount(0);
    await expect.poll(async () => (await db().from('tasks').select('id').eq('id', samsB!)).data?.length).toBe(0);
    await expect(items.filter({ hasText: `Alex deleted ${tag}` }).getByRole('button', { name: /Delete forever/ })).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------
// General
// ---------------------------------------------------------------------------------------------

test.describe('Settings: General', () => {
  test('rename, recolour and change the task prefix, with validation', async ({ page }) => {
    const ws = track(await tempWorkspace('general'), 'workspace');
    await page.goto(`/w/${ws.slug}/settings/general`);
    const name = page.getByLabel('Workspace name');
    await expect(name).toHaveValue(ws.name);
    const save = page.getByRole('button', { name: 'Save changes' });
    await expect(save).toBeDisabled();

    // An empty name cannot be saved.
    await name.fill('   ');
    await expect(page.getByText('Enter a name.')).toBeVisible();
    await expect(save).toBeDisabled();

    // The prefix is upper-cased and cleaned as it is typed, and must start with a letter.
    const prefix = page.getByLabel('Task ID prefix');
    await prefix.fill('9ab');
    await expect(prefix).toHaveValue('9AB');
    await expect(page.getByText('Start with a letter.')).toBeVisible();
    await prefix.fill('');
    await expect(page.getByText('Enter a prefix.')).toBeVisible();
    await prefix.fill('qa-test9');
    await expect(prefix).toHaveValue('QATEST');
    await expect(page.getByText('QATEST-123')).toBeVisible();
    await expect(page.getByText("Every task's ID changes to the new prefix.")).toBeVisible();

    // Discard puts both back.
    await page.getByRole('button', { name: 'Discard' }).click();
    await expect(name).toHaveValue(ws.name);
    await expect(prefix).not.toHaveValue('QATEST');

    const renamed = `Renamed ${rand()}`;
    await name.fill(renamed);
    await prefix.fill('qat');
    await shots(page, 'general-dirty');
    await save.click();
    await expect(page.getByText('Workspace updated')).toBeVisible();
    await expect.poll(async () => (await db().from('workspaces').select('name, task_prefix').eq('id', ws.id).single()).data).toEqual({ name: renamed, task_prefix: 'QAT' });
    await expect(page.locator('header', { hasText: 'Settings' }).getByText(renamed)).toBeVisible();
    await expect(save).toBeDisabled();

    // Colour saves on click.
    await page.getByRole('group', { name: 'Workspace colour' }).getByRole('button', { name: '#ec4899' }).click();
    await expect.poll(async () => (await db().from('workspaces').select('color').eq('id', ws.id).single()).data?.color).toBe('#ec4899');

    // The only owner cannot leave: the button says why instead.
    await expect(page.getByRole('button', { name: `Leave ${renamed}` })).toBeDisabled();
    await expect(page.getByText('You are the only owner. Make someone else an owner before you leave.')).toBeVisible();

    // Still there after a reload.
    await page.reload();
    await expect(name).toHaveValue(renamed);
    await expect(prefix).toHaveValue('QAT');
    await shots(page, 'general');
  });

  test('members see the settings read-only', async ({ browser }) => {
    const samPage = await pageAs(browser, 'sam');
    await samPage.goto('/w/acme-inc/settings/general');
    await expect(samPage.getByText('Only owners and admins can change these settings.')).toBeVisible();
    await expect(samPage.getByLabel('Workspace name')).toBeDisabled();
    await expect(samPage.getByLabel('Task ID prefix')).toBeDisabled();
    await expect(samPage.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
    await expect(samPage.getByRole('group', { name: 'Workspace colour' })).toHaveCount(0);
    await shots(samPage, 'general-member');
    await samPage.context().close();
  });
});

test.describe('Settings: as a guest', () => {
  test('a guest reads what they can see and is told why they cannot change it', async ({ browser }) => {
    const casey = await pageAs(browser, 'casey');
    await casey.goto('/w/acme-inc/settings/general');
    await expect(casey.getByText('Only owners and admins can change these settings.')).toBeVisible();
    await expect(casey.getByLabel('Workspace name')).toBeDisabled();

    await casey.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Members' }).last().click();
    await expect(casey.getByText('Everyone in this workspace. Only admins can invite people or change roles.')).toBeVisible();
    await expect(casey.getByRole('button', { name: 'Invite people' })).toHaveCount(0);
    await expect(casey.getByRole('combobox', { name: /^Role of / })).toHaveCount(0);
    // Casey can edit only her own capacity; the read-only ones still line up with it.
    const capacityX = async (email: string) => (await casey.getByRole('listitem').filter({ hasText: email }).getByText(/ a week$/).boundingBox())!.x;
    expect(await capacityX(USERS.alex.email)).toBe(await capacityX(USERS.casey.email));
    await shots(casey, 'members-guest');

    await casey.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Custom fields' }).last().click();
    await expect(casey.getByText('You can see the fields you have access to. Ask an admin to add or change them.')).toBeVisible();
    await expect(casey.getByRole('button', { name: 'New field' })).toHaveCount(0);

    await casey.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Tags' }).last().click();
    await expect(casey.getByText('You can see tags here. Ask someone who can edit a space to change its tags.')).toBeVisible();
    await expect(casey.getByRole('textbox', { name: /^New tag in / })).toHaveCount(0);
    await shots(casey, 'tags-guest');

    // Casey may only comment in Marketing, so there is nowhere to import into; export still works.
    await casey.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Import & export' }).last().click();
    await expect(casey.getByText('Importing needs edit access to a list. You can still export the lists you can see.')).toBeVisible();
    await expect(casey.getByRole('heading', { name: 'Export CSV' })).toBeVisible();
    await shots(casey, 'import-guest');
    await casey.context().close();
  });
});

test.describe('Settings: leaving', () => {
  test('a member leaves a workspace and loses access to it', async ({ browser }) => {
    const ws = track(await tempWorkspace('leave'), 'workspace');
    // A long name, so the button has to fit a phone screen too.
    await db().from('workspaces').update({ name: `${ws.name} with a rather long name for a phone` }).eq('id', ws.id);
    const longName = `${ws.name} with a rather long name for a phone`;
    const me = track(await tempUser('leaver'), 'user');
    await addMember(ws.id, me.id);
    const page = await signIn(browser, me.email, `/w/${ws.slug}/settings/general`);
    const leave = page.getByRole('button', { name: `Leave ${longName}` });
    await expect(leave).toBeEnabled();
    await page.setViewportSize({ width: 375, height: 812 });
    const panel = page.locator('section', { hasText: 'Danger zone' });
    const [b, p] = [await leave.boundingBox(), await panel.boundingBox()];
    expect(b!.x + b!.width).toBeLessThanOrEqual(p!.x + p!.width);
    await leave.scrollIntoViewIfNeeded();
    await shot(page, 'general-leave-375');
    await leave.click();
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    await expect(confirm).toContainText(`Leave ${longName}?`);
    await confirm.getByRole('button', { name: 'Leave workspace' }).click();
    await expect(page.getByText(`You left ${longName}`)).toBeVisible();
    await expect(page).not.toHaveURL(new RegExp(`/w/${ws.slug}`));
    await expect.poll(async () => (await db().from('workspace_members').select('user_id').eq('workspace_id', ws.id).eq('user_id', me.id)).data?.length).toBe(0);
    await page.context().close();
  });
});

// ---------------------------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------------------------

test.describe('Settings: Members', () => {
  test('change roles, edit capacity and remove someone, with clear errors', async ({ page }) => {
    const ws = track(await tempWorkspace('members'), 'workspace');
    const pat = track(await tempUser('pat', `Pat Temp ${rand()}`), 'user');
    const robin = track(await tempUser('robin', `Robin Temp ${rand()}`), 'user');
    await addMember(ws.id, pat.id);
    await addMember(ws.id, robin.id);

    await page.goto(`/w/${ws.slug}/settings/members`);
    await expect(page.getByText('3 members')).toBeVisible();

    // The only owner cannot be demoted: the badge says why.
    const me = page.getByRole('listitem').filter({ hasText: USERS.alex.email });
    await me.getByText(/^owner$/i).hover();
    await expect(page.getByRole('tooltip')).toContainText('A workspace needs at least one owner');

    // Member → admin, straight away.
    const role = page.getByLabel(`Role of ${pat.name}`);
    await role.selectOption('admin');
    await expect(page.getByText(`${pat.name} is now an admin`)).toBeVisible();
    await expect.poll(async () => (await db().from('workspace_members').select('role').eq('workspace_id', ws.id).eq('user_id', pat.id).single()).data?.role).toBe('admin');

    // → guest asks first.
    await role.selectOption('guest');
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'));
    await expect(confirm).toContainText(`Make ${pat.name} a guest?`);
    await confirm.getByRole('button', { name: 'Change to guest' }).click();
    await expect.poll(async () => (await db().from('workspace_members').select('role').eq('workspace_id', ws.id).eq('user_id', pat.id).single()).data?.role).toBe('guest');
    await expect(role).toHaveValue('guest');

    // A refusal from the server is shown and the role goes back.
    await page.route('**/rest/v1/rpc/set_member_role', (route) =>
      route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'Only admins can change roles.', details: null, hint: null }) }),
    );
    await role.selectOption('member');
    await expect(page.getByText('Only admins can change roles.')).toBeVisible();
    await expect(role).toHaveValue('guest');
    await page.unroute('**/rest/v1/rpc/set_member_role');
    await role.selectOption('member');
    await expect.poll(async () => (await db().from('workspace_members').select('role').eq('workspace_id', ws.id).eq('user_id', pat.id).single()).data?.role).toBe('member');

    // Capacity: hours per day, validated, saved as minutes.
    await page.getByRole('button', { name: new RegExp(`^Weekly capacity of ${pat.name}`) }).click();
    await page.getByLabel('Hours on Monday').fill('4');
    await page.getByLabel('Hours on Tuesday').fill('25');
    await expect(page.getByText('Use 0 to 24 hours a day.')).toBeVisible();
    const saveCap = page.getByRole('dialog').getByRole('button', { name: 'Save' }).or(page.getByRole('button', { name: 'Save', exact: true }));
    await expect(saveCap.first()).toBeDisabled();
    await page.getByLabel('Hours on Tuesday').fill('7.5');
    await page.getByLabel('Hours on Saturday').fill('2h');
    await expect(page.getByText('37.5h a week')).toBeVisible();
    await shots(page, 'members-capacity');
    await saveCap.first().click();
    await expect.poll(async () => (await db().from('workspace_members').select('capacity').eq('workspace_id', ws.id).eq('user_id', pat.id).single()).data?.capacity).toEqual({
      '1': 240, '2': 450, '3': 480, '4': 480, '5': 480, '6': 120, '7': 0,
    });
    await expect(page.getByRole('button', { name: new RegExp(`^Weekly capacity of ${pat.name}: 37.5h a week`) })).toBeVisible();

    // A refused capacity change puts the old hours back.
    await page.route('**/rest/v1/rpc/set_member_capacity', (route) =>
      route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: "Only admins can change someone else's capacity.", details: null, hint: null }) }),
    );
    await page.getByRole('button', { name: new RegExp(`^Weekly capacity of ${robin.name}`) }).click();
    await page.getByLabel('Hours on Monday').fill('1');
    await saveCap.first().click();
    await expect(page.getByText("Only admins can change someone else's capacity.")).toBeVisible();
    await expect(page.getByRole('button', { name: new RegExp(`^Weekly capacity of ${robin.name}: 40h a week`) })).toBeVisible();
    await page.unroute('**/rest/v1/rpc/set_member_capacity');

    // Remove Robin, after confirming.
    await page.getByRole('button', { name: `Remove ${robin.name} from the workspace` }).click();
    await expect(confirm).toContainText(`Remove ${robin.name}?`);
    await confirm.getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText(`Removed ${robin.name}`)).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: robin.email })).toHaveCount(0);
    await expect.poll(async () => (await db().from('workspace_members').select('user_id').eq('workspace_id', ws.id).eq('user_id', robin.id)).data?.length).toBe(0);
    await shots(page, 'members');
  });

  test('an admin who is not an owner is told why ownership is out of reach', async ({ browser }) => {
    const ws = track(await tempWorkspace('admin view'), 'workspace');
    const admin = track(await tempUser('admin'), 'user');
    await addMember(ws.id, admin.id, 'admin');
    const page = await signIn(browser, admin.email, `/w/${ws.slug}/settings/members`);
    await expect(page.getByText('2 members')).toBeVisible();
    const alexRow = page.getByRole('listitem').filter({ hasText: USERS.alex.email });
    await alexRow.getByText(/^owner$/i).hover();
    await expect(page.getByRole('tooltip')).toContainText('Only an owner can change ownership.');
    await expect(page.getByRole('button', { name: `Remove ${USERS.alex.name} from the workspace` })).toBeDisabled();
    // Their own role: owner is not on offer.
    const own = page.getByLabel(`Role of ${admin.name}`);
    await expect(own.locator('option[value=owner]')).toBeDisabled();
    await shots(page, 'members-admin');
    await page.context().close();
  });
});

// ---------------------------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------------------------

async function invitePreview(token: string) {
  const { url, anonKey } = localSupabase();
  const anon = createClient(url, anonKey, { auth: { persistSession: false } });
  const { data, error } = await anon.rpc('invite_preview', { p_token: token });
  if (error) throw error;
  return data as { email: string; role: string } | null;
}

const tokenOf = (link: string) => link.split('/invite/')[1]!;

test.describe('Settings: Invites', () => {
  test('invite someone, copy the link, and they join from it', async ({ page, browser }) => {
    const ws = track(await tempWorkspace('invite'), 'workspace');
    const invitee = track(await tempUser('invitee'), 'user');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`/w/${ws.slug}/settings/members`);
    await page.getByRole('button', { name: 'Invite people' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Invite people');

    // Bad and duplicate addresses are called out before sending.
    await dialog.getByLabel('Email addresses').fill(`not-an-email, ${USERS.alex.email}`);
    await expect(dialog.getByText('Fix or remove the address marked in red.')).toBeVisible();
    await expect(dialog.getByText(`${USERS.alex.email} is already in this workspace.`)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Invite', exact: true })).toBeDisabled();

    await dialog.getByLabel('Email addresses').fill(invitee.email.toUpperCase());
    await expect(dialog.getByLabel('Role')).toHaveValue('member');
    await shots(page, 'invite-dialog');
    await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
    await expect(dialog).toContainText('Invite created');
    const linkBox = dialog.getByRole('textbox', { name: `Copy invite link for ${invitee.email}` });
    const link = await linkBox.inputValue();
    expect(link).toMatch(new RegExp(`/invite/[0-9a-f]{48}$`));
    await dialog.getByRole('button', { name: `Copy invite link for ${invitee.email}` }).click();
    await expect(page.getByText('Invite link copied')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
    await shots(page, 'invite-created');
    await dialog.getByRole('button', { name: 'Done' }).click();

    // Reloaded, so the page's clock is newer than the invite: a fresh invite still reads 14 days.
    await page.reload();
    const pending = page.locator('section', { hasText: 'Pending invites' });
    await expect(pending).toContainText(invitee.email);
    await expect(pending).toContainText('Expires in 14 days');
    const row = (await db().from('invites').select('role, accepted_at').eq('workspace_id', ws.id).eq('email', invitee.email).single()).data;
    expect(row).toEqual({ role: 'member', accepted_at: null });

    // The invitee signs in from the link and lands in the workspace.
    const theirs = await signIn(browser, invitee.email, new URL(link).pathname);
    await expect(theirs.getByRole('heading', { name: `Join ${ws.name}` })).toBeVisible();
    await expect(theirs.getByText(`${USERS.alex.name} invited you to join as a member.`)).toBeVisible();
    await shots(theirs, 'invite-accept');
    await theirs.getByRole('button', { name: `Join ${ws.name}` }).click();
    await theirs.waitForURL(`**/w/${ws.slug}/home`);
    await expect(theirs.getByRole('button', { name: new RegExp(ws.name) }).first()).toBeVisible();
    const member = (await db().from('workspace_members').select('role').eq('workspace_id', ws.id).eq('user_id', invitee.id).single()).data;
    expect(member?.role).toBe('member');
    await theirs.context().close();

    // The pending invite is gone and they are listed as a member.
    await page.reload();
    await expect(page.getByRole('listitem').filter({ hasText: invitee.email })).toBeVisible();
    await expect(page.getByText('Pending invites')).toHaveCount(0);
  });

  test('a new link replaces the old one, and revoking removes the invite', async ({ page }) => {
    const ws = track(await tempWorkspace('relink'), 'workspace');
    const email = `e2e-later-${rand()}@orbit.test`;
    await page.goto(`/w/${ws.slug}/settings/members?invite=1`);
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Email addresses').fill(email);
    await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
    const first = await dialog.getByRole('textbox', { name: `Copy invite link for ${email}` }).inputValue();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(page).not.toHaveURL(/invite=1/);
    expect((await invitePreview(tokenOf(first)))?.email).toBe(email);

    await page.getByRole('button', { name: `New invite link for ${email}` }).click();
    const fresh = page.getByRole('dialog');
    await expect(fresh).toContainText('New invite link');
    await expect(fresh).toContainText('The previous link no longer works.');
    const second = await fresh.getByRole('textbox', { name: `Copy invite link for ${email}` }).inputValue();
    expect(second).not.toBe(first);
    await shots(page, 'invite-new-link');
    await fresh.getByRole('button', { name: 'Done' }).click();
    expect(await invitePreview(tokenOf(first))).toBeNull();
    expect((await invitePreview(tokenOf(second)))?.email).toBe(email);
    await shots(page, 'invites-pending');

    await page.getByRole('button', { name: `Revoke the invite for ${email}` }).click();
    await expect(page.getByText(`Revoked the invite for ${email}`)).toBeVisible();
    await expect(page.getByText('Pending invites')).toHaveCount(0);
    expect((await db().from('invites').select('id').eq('workspace_id', ws.id)).data).toHaveLength(0);
    expect(await invitePreview(tokenOf(second))).toBeNull();
  });

  test('a guest invite shares chosen items, with the chosen access', async ({ page, browser }) => {
    const ws = track(await tempWorkspace('guest'), 'workspace');
    const guest = track(await tempUser('guest'), 'user');
    await page.goto(`/w/${ws.slug}/settings/members`);
    await page.getByRole('button', { name: 'Invite people' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Email addresses').fill(guest.email);
    await dialog.getByLabel('Role').selectOption('guest');
    await expect(dialog.getByText('Pick at least one space, folder or list. Guests see nothing else.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Invite', exact: true })).toBeDisabled();
    await dialog.getByRole('option', { name: /Getting started/ }).click();
    await dialog.getByRole('group', { name: 'What guests can do' }).getByRole('button', { name: 'Can comment' }).click();
    await expect(dialog.getByText('1 item shared, with everything inside it.')).toBeVisible();
    await shots(page, 'invite-guest');
    await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
    const link = await dialog.getByRole('textbox', { name: `Copy invite link for ${guest.email}` }).inputValue();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('section', { hasText: 'Pending invites' })).toContainText('1 shared item');
    const inv = (await db().from('invites').select('role, grants').eq('workspace_id', ws.id).eq('email', guest.email).single()).data;
    expect(inv).toEqual({ role: 'guest', grants: [{ node_id: ws.listId, perm: 2 }] });

    const theirs = await signIn(browser, guest.email, new URL(link).pathname);
    await expect(theirs.getByText(`${USERS.alex.name} invited you to join as a guest.`)).toBeVisible();
    await theirs.getByRole('button', { name: `Join ${ws.name}` }).click();
    await theirs.waitForURL(`**/w/${ws.slug}/home`);
    // They see the shared list and nothing else.
    await expect(theirs.getByRole('link', { name: 'Getting started' })).toBeVisible();
    const grants = (await db().from('access_grants').select('node_id, perm').eq('workspace_id', ws.id).eq('user_id', guest.id)).data;
    expect(grants).toEqual([{ node_id: ws.listId, perm: 2 }]);
    expect((await db().from('workspace_members').select('role').eq('workspace_id', ws.id).eq('user_id', guest.id).single()).data?.role).toBe('guest');
    await theirs.context().close();
  });
});

// ---------------------------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------------------------

/** A 2×2 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR42mNk+M9Qz0AEYBxVSF+FAOMEBf9xKXfeAAAAAElFTkSuQmCC', 'base64');

test.describe('Settings: Profile', () => {
  test('name, photo, time zone (UTC sticks), week start and theme', async ({ browser }) => {
    const ws = track(await tempWorkspace('profile'), 'workspace');
    const me = track(await tempUser('profile'), 'user');
    await addMember(ws.id, me.id);
    const page = await signIn(browser, me.email, `/w/${ws.slug}/settings/profile`);
    const profile = async () => (await db().from('profiles').select('display_name, avatar_url, timezone, week_start').eq('id', me.id).single()).data!;
    const name = page.getByLabel('Name', { exact: true });
    await expect(name).toHaveValue(me.name);
    const save = page.getByRole('button', { name: 'Save changes' });

    // Name: required, trimmed.
    await name.fill('  ');
    await expect(page.getByText('Enter your name.')).toBeVisible();
    await expect(save).toBeDisabled();
    const newName = `Jamie Temp ${rand()}`;
    await name.fill(`  ${newName}  `);
    await save.click();
    await expect(page.getByText('Profile saved')).toBeVisible();
    await expect.poll(async () => (await profile()).display_name).toBe(newName);
    // Everywhere it shows, at once: the account menu in the sidebar too.
    await expect(page.getByRole('complementary').getByText(newName)).toBeVisible();

    // Photo: upload, then remove.
    await page.locator('input[type=file]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
    await expect(page.getByText('Photo updated')).toBeVisible();
    await expect.poll(async () => (await profile()).avatar_url).toMatch(new RegExp(`/storage/v1/object/public/avatars/${me.id}/\\d+\\.png$`));
    await expect(page.getByRole('button', { name: 'Change photo' })).toBeVisible();
    const url = (await profile()).avatar_url as string;
    expect((await fetch(url)).status).toBe(200);
    // Not an image: refused before uploading.
    await page.locator('input[type=file]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.getByText('Choose a PNG, JPEG, WebP or GIF image.')).toBeVisible();
    await shots(page, 'profile-photo');
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect.poll(async () => (await profile()).avatar_url).toBeNull();
    await expect(page.getByRole('button', { name: 'Upload photo' })).toBeVisible();

    // Time zone: pick one by searching, then UTC, which must survive a reload.
    await page.getByRole('button', { name: /^Time zone:/ }).click();
    await page.getByRole('combobox', { name: 'Search time zones' }).fill('berlin');
    await page.getByRole('option', { name: /^Europe \/ Berlin/ }).click();
    await expect(page.getByRole('button', { name: 'Time zone: Europe / Berlin' })).toBeVisible();
    await save.click();
    await expect.poll(async () => (await profile()).timezone).toBe('Europe/Berlin');
    await page.getByRole('button', { name: /^Time zone:/ }).click();
    await page.getByRole('combobox', { name: 'Search time zones' }).fill('utc');
    await shots(page, 'profile-timezone');
    await page.getByRole('option', { name: /^UTC\b/ }).first().click();
    await save.click();
    await expect.poll(async () => (await profile()).timezone).toBe('UTC');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Time zone: UTC' })).toBeVisible();
    await page.waitForTimeout(500);
    expect((await profile()).timezone).toBe('UTC');

    // Week start.
    await page.getByRole('group', { name: 'Week starts on' }).getByRole('button', { name: 'Sunday' }).click();
    await save.click();
    await expect.poll(async () => (await profile()).week_start).toBe(7);

    // Theme applies at once, on this device, and survives a reload.
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    await shot(page, 'profile-theme-dark');
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Light' }).click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'System' }).click();
    await shots(page, 'profile');
    await page.context().close();
  });
});

// ---------------------------------------------------------------------------------------------
// Custom fields and tags
// ---------------------------------------------------------------------------------------------

test.describe('Settings: Custom fields and Tags', () => {
  test('create, edit and delete a custom field', async ({ page }) => {
    const ws = track(await tempWorkspace('fields'), 'workspace');
    await page.goto(`/w/${ws.slug}/settings/fields`);
    await expect(page.getByText('No custom fields yet')).toBeVisible();
    await shots(page, 'fields-empty');
    await page.getByRole('button', { name: 'New field' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('New custom field');
    await dialog.getByRole('button', { name: 'Dropdown' }).click();
    await dialog.getByPlaceholder('Dropdown').fill('Severity');
    await expect(dialog.locator('input[value="Option 1"]')).toBeVisible();
    await dialog.locator('input[value="Option 1"]').fill('Blocker');
    await shots(page, 'fields-dialog');
    await dialog.getByRole('button', { name: 'Create field' }).click();
    await expect(dialog).toHaveCount(0);
    const field = async () => (await db().from('custom_fields').select('id, name, type, scope_id, config').eq('workspace_id', ws.id)).data ?? [];
    await expect.poll(async () => (await field()).map((f) => [f.name, f.type, f.scope_id])).toEqual([['Severity', 'dropdown', null]]);
    expect((await field())[0]!.config.options.map((o: { label: string }) => o.label)).toEqual(['Blocker', 'Option 2']);

    const group = page.getByRole('region', { name: 'Whole workspace' });
    await expect(group.getByRole('button', { name: 'Edit Severity (Dropdown)' })).toBeVisible();
    await group.getByRole('button', { name: 'Edit Severity (Dropdown)' }).click();
    await expect(dialog).toContainText('Edit “Severity”');
    await dialog.locator('input[value="Severity"]').fill('Severity level');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect.poll(async () => (await field())[0]?.name).toBe('Severity level');
    await expect(group.getByRole('button', { name: 'Edit Severity level (Dropdown)' })).toBeVisible();
    await shots(page, 'fields');

    await group.getByRole('button', { name: 'Edit Severity level (Dropdown)' }).click();
    await dialog.getByRole('button', { name: 'Delete field' }).click();
    await page.getByRole('alertdialog').or(page.getByRole('dialog').filter({ hasText: 'Delete “Severity level”?' })).getByRole('button', { name: 'Delete field' }).click();
    await expect.poll(async () => (await field()).length).toBe(0);
    await expect(page.getByText('No custom fields yet')).toBeVisible();
  });

  test('a member adds a field to a list they can edit, choosing where it applies', async ({ browser, scratch }) => {
    const listName = (await db().from('nodes').select('name').eq('id', scratch.listId).single()).data!.name as string;
    const fieldName = `Sam field ${rand()}`;
    cleanups.push(() => db().from('custom_fields').delete().eq('workspace_id', scratch.workspaceId).eq('name', fieldName));
    const sam = await pageAs(browser, 'sam');
    await sam.goto(`/w/${scratch.slug}/settings/fields`);
    // Members are not offered the whole workspace: they choose a place they can edit first.
    await sam.getByRole('button', { name: 'New field' }).first().click();
    await expect(sam.getByText('Where should the field apply?')).toBeVisible();
    await sam.getByRole('combobox', { name: 'Search spaces, folders and lists' }).fill(listName);
    await sam.getByRole('option', { name: new RegExp(esc(listName)) }).click();
    const dialog = sam.getByRole('dialog');
    await expect(dialog).toContainText('New custom field');
    await dialog.getByRole('button', { name: 'Text', exact: true }).click();
    await dialog.getByPlaceholder('Text', { exact: true }).fill(fieldName);
    await dialog.getByRole('button', { name: 'Create field' }).click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(async () => (await db().from('custom_fields').select('scope_id, type, created_by').eq('workspace_id', scratch.workspaceId).eq('name', fieldName)).data)
      .toEqual([{ scope_id: scratch.listId, type: 'text', created_by: USERS.sam.id }]);
    // Listed under its list, and Sam may edit it there.
    const group = sam.getByRole('region', { name: new RegExp(`/ ${esc(listName)}$`) });
    await expect(group.getByRole('button', { name: `Edit ${fieldName} (Text)` })).toBeVisible();
    await sam.context().close();
  });

  test('add, rename, recolour and delete tags', async ({ page }) => {
    const ws = track(await tempWorkspace('tags'), 'workspace');
    await page.goto(`/w/${ws.slug}/settings/tags`);
    const space = page.getByRole('region', { name: 'Tags in Team Space' });
    await expect(space).toContainText('No tags in this space yet.');
    const add = space.getByRole('textbox', { name: 'New tag in Team Space' });
    await add.fill('urgent');
    await space.getByRole('button', { name: 'Add' }).click();
    await add.fill('later');
    await add.press('Enter');
    const tags = async () => (await db().from('tags').select('name, color').eq('workspace_id', ws.id).order('name')).data ?? [];
    await expect.poll(async () => (await tags()).map((t) => t.name)).toEqual(['later', 'urgent']);
    await expect(space).toContainText('2 tags');

    // Names are unique in a space, whatever the case.
    await add.fill('URGENT');
    await add.press('Enter');
    await expect(page.getByText('This space already has a tag called “URGENT”.')).toBeVisible();
    await add.fill('');

    await space.getByRole('button', { name: 'Rename urgent' }).click();
    const rename = space.getByRole('textbox', { name: 'Rename urgent' });
    await rename.fill('blocker');
    await rename.press('Enter');
    await expect.poll(async () => (await tags()).map((t) => t.name)).toEqual(['blocker', 'later']);

    // Escape cancels a rename.
    await space.getByRole('button', { name: 'Rename later' }).click();
    await space.getByRole('textbox', { name: 'Rename later' }).fill('nope');
    await space.getByRole('textbox', { name: 'Rename later' }).press('Escape');
    await expect(space.getByRole('button', { name: 'Rename later' })).toBeVisible();

    await space.getByRole('button', { name: 'Colour of blocker' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '#14b8a6' }).or(page.getByRole('button', { name: '#14b8a6' })).first().click();
    await expect.poll(async () => (await tags()).find((t) => t.name === 'blocker')?.color).toBe('#14b8a6');
    await shots(page, 'tags');

    await space.getByRole('button', { name: 'Delete blocker' }).click();
    await page.getByRole('button', { name: 'Delete tag' }).click();
    await expect(page.getByText('Deleted “blocker”')).toBeVisible();
    await expect.poll(async () => (await tags()).map((t) => t.name)).toEqual(['later']);
    expect((await tags()).map((t) => t.name)).toEqual(['later']);
  });
});

// ---------------------------------------------------------------------------------------------
// Import and export
// ---------------------------------------------------------------------------------------------

/** The tricky spreadsheet: quotes, commas and new lines in cells, dates in several formats,
 * unknown statuses and people, tags (one in two cases), a dropdown custom field, bad cells. */
const TRICKY_CSV = [
  'Task name,Description,Status,Assignees,Due date,Start date,Priority,Tags,Time estimate,Sprint points,Severity',
  '"Quote ""this"" task","Line one\nLine two, with comma",In progress,sam@orbit.test,2026-11-05,2026-11-01,High,"csv-alpha, csv-beta",1h 30m,3,High',
  '"Comma, inside title",,Blocked,"Jordan Patel; alex@orbit.test",Nov 12 2026,,urgent,csv-alpha,2 hours,"5,5",low',
  "'=SUM(A1:A2),,Done,nobody@example.com,12/25/2026,12/20/2026,Low,,90,,Medium",
  ',orphan description,To do,,,,,,,,',
  'Timed due,,to do,Sam Lee,2026-12-01T10:00:00Z,,p4,CSV-ALPHA,,1,',
  'Bad values,,,,not a date,13/45/2026,whenever,,soon,lots,',
  '  Spaces   squeezed  ,,,,"Mon, Oct 12, 2026",,,,,,',
].join('\r\n');

type Imported = { title: string; status: string | null; assignees: string[]; due: string | null; start: string | null; priority: number; tags: string[]; estimate: number | null; points: number | null; severity: unknown; description: string };

async function importedTasks(scratch: Scratch, listId: string, fieldId: string): Promise<Imported[]> {
  const { data: tasks } = await db().from('tasks').select('*').eq('list_id', listId).is('deleted_at', null).order('rank');
  const { data: tags } = await db().from('tags').select('id, name').eq('space_id', scratch.spaceId);
  const statusName = new Map(Object.entries(scratch.statuses).map(([n, id]) => [id, n]));
  const tagName = new Map((tags ?? []).map((t) => [t.id as string, t.name as string]));
  const who = new Map(Object.values(USERS).map((u) => [u.id as string, u.email.split('@')[0]!]));
  const day = (v: string | null) => (v ? new Date(v).toISOString().slice(0, 10) : null);
  return (tasks ?? []).map((t) => ({
    title: t.title,
    status: statusName.get(t.status_id) ?? t.status_id,
    assignees: (t.assignee_ids as string[]).map((id) => who.get(id) ?? id),
    due: day(t.due_at),
    start: day(t.start_at),
    priority: t.priority,
    tags: (t.tag_ids as string[]).map((id) => tagName.get(id) ?? id).sort(),
    estimate: t.estimate_min,
    points: t.points == null ? null : Number(t.points),
    severity: (t.custom as Record<string, unknown>)[fieldId] ?? null,
    description: t.description_text,
  }));
}

/** Pick the list in the Import or the Export panel, whether or not one is chosen already. */
async function chooseList(page: Page, panel: 'Import CSV' | 'Export CSV', listName: string) {
  await page
    .locator('section', { hasText: panel })
    .getByRole('button', { name: /^(Choose a list.*…|List: .*\. Change)$/ })
    .click();
  await page.getByPlaceholder('Search lists…').fill(listName);
  await page.getByRole('option', { name: new RegExp(listName) }).first().click();
}

test.describe('Settings: Import & export', () => {
  test('a tricky CSV imports into a list with every value checked, and its export imports back the same', async ({ page, scratch }) => {
    // A dropdown field on the scratch space, so both of its lists have it.
    const { data: field, error } = await db()
      .from('custom_fields')
      .insert({
        workspace_id: scratch.workspaceId,
        scope_id: scratch.spaceId,
        type: 'dropdown',
        name: 'Severity',
        config: { options: [{ id: 'sev-high', label: 'High', color: '#ef4444' }, { id: 'sev-low', label: 'Low', color: '#64748b' }] },
        rank: 'a0',
        created_by: USERS.alex.id,
      })
      .select('id')
      .single();
    if (error) throw error;
    const listName = (await db().from('nodes').select('name').eq('id', scratch.listId).single()).data!.name as string;
    const dir = join(tmpdir(), `orbit-e2e-${rand()}`);
    await mkdir(dir, { recursive: true });
    const csvPath = join(dir, 'tricky.csv');
    await writeFile(csvPath, TRICKY_CSV);

    await page.goto(`/w/${scratch.slug}/settings/import`);
    await chooseList(page, 'Import CSV', listName);
    await page.locator('input[type=file]').setInputFiles(csvPath);
    await expect(page.getByText('7 rows · 11 columns')).toBeVisible();

    // Columns are matched by name, the custom field included.
    const expected: Record<string, string> = {
      'Task name': 'title', Description: 'description', Status: 'status', Assignees: 'assignees', 'Due date': 'due_at', 'Start date': 'start_at',
      Priority: 'priority', Tags: 'tags', 'Time estimate': 'estimate', 'Sprint points': 'points', Severity: `field:${field.id}`,
    };
    for (const [header, target] of Object.entries(expected)) await expect(page.getByLabel(`Import “${header}” as`)).toHaveValue(target);
    await expect(page.getByLabel('Date order')).toHaveValue('mdy');
    await expect(page.getByText('1 row will be skipped')).toBeVisible();
    // Blocked, nobody@example.com, Medium, and the five unreadable cells of "Bad values".
    await expect(page.getByText('8 cells will be left empty or adjusted')).toBeVisible();
    await page.getByText('8 cells will be left empty or adjusted').click();
    await expect(page.getByText('No status called “Blocked” in this list: used the default')).toBeVisible();
    await expect(page.getByText('“Medium” is not an option of Severity')).toBeVisible();
    await shots(page, 'import-preview');

    await page.getByRole('button', { name: 'Import 6 tasks' }).click();
    await expect(page.getByText(`6 tasks imported into ${listName}`)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('1 skipped · 8 cells left empty or adjusted')).toBeVisible();
    await expect(page.getByText('1 row skipped', { exact: true })).toBeVisible();
    // The list's long name must not push the button out of the panel on a phone.
    await page.setViewportSize({ width: 375, height: 812 });
    const open = page.getByRole('button', { name: `Open ${listName}` });
    const importPanel = page.locator('section', { hasText: 'Import CSV' });
    const [ob, ip] = [await open.boundingBox(), await importPanel.boundingBox()];
    expect(ob!.x + ob!.width).toBeLessThanOrEqual(ip!.x + ip!.width);
    await page.setViewportSize({ width: 1360, height: 860 });
    await shots(page, 'import-done');

    const imported = await importedTasks(scratch, scratch.listId, field.id);
    expect(imported).toEqual([
      { title: 'Quote "this" task', status: 'In progress', assignees: ['sam'], due: '2026-11-05', start: '2026-11-01', priority: 2, tags: ['csv-alpha', 'csv-beta'], estimate: 90, points: 3, severity: 'sev-high', description: 'Line one\nLine two, with comma' },
      { title: 'Comma, inside title', status: 'To do', assignees: ['jordan', 'alex'], due: '2026-11-12', start: null, priority: 1, tags: ['csv-alpha'], estimate: 120, points: 5.5, severity: 'sev-low', description: '' },
      { title: '=SUM(A1:A2)', status: 'Done', assignees: [], due: '2026-12-25', start: '2026-12-20', priority: 4, tags: [], estimate: 90, points: null, severity: null, description: '' },
      { title: 'Timed due', status: 'To do', assignees: ['sam'], due: '2026-12-01', start: null, priority: 4, tags: ['csv-alpha'], estimate: null, points: 1, severity: null, description: '' },
      { title: 'Bad values', status: 'To do', assignees: [], due: null, start: null, priority: 0, tags: [], estimate: null, points: null, severity: null, description: '' },
      { title: 'Spaces squeezed', status: 'To do', assignees: [], due: '2026-10-12', start: null, priority: 0, tags: [], estimate: null, points: null, severity: null, description: '' },
    ]);
    // All-day dates are stored as UTC midnight, flagged all-day.
    const first = (await db().from('tasks').select('due_at, due_all_day').eq('list_id', scratch.listId).eq('title', 'Quote "this" task').single()).data!;
    expect(new Date(first.due_at).toISOString()).toBe('2026-11-05T00:00:00.000Z');
    expect(first.due_all_day).toBe(true);
    // The two new tags were made once each in the space.
    expect(((await db().from('tags').select('name').eq('space_id', scratch.spaceId)).data ?? []).map((t) => t.name).sort()).toEqual(['csv-alpha', 'csv-beta']);

    // Export the list, then import the file into a second list: the same tasks come out.
    await page.getByRole('button', { name: 'Import another file' }).click();
    await chooseList(page, 'Export CSV', listName);
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV' }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(new RegExp(`^${esc(listName)}-\\d{4}-\\d{2}-\\d{2}\\.csv$`));
    const exportPath = join(dir, download.suggestedFilename());
    await download.saveAs(exportPath);
    const text = await readFile(exportPath, 'utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const rows = Papa.parse<string[]>(text.slice(1), { skipEmptyLines: true }).data;
    expect(rows[0]).toEqual(['Task ID', 'Task name', 'Status', 'Assignees', 'Start date', 'Due date', 'Priority', 'Tags', 'Time estimate', 'Sprint points', 'Parent task', 'Date created', 'Severity']);
    expect(rows).toHaveLength(7);
    const byTitle = new Map(rows.slice(1).map((r) => [r[1], r]));
    // Formula-looking cells are defused for spreadsheet apps, and read back as typed.
    expect(byTitle.get("'=SUM(A1:A2)")).toBeTruthy();
    expect(byTitle.get('Comma, inside title')!.slice(2, 10)).toEqual(['To do', 'Jordan Patel, Alex Rivera', '', '2026-11-12', 'Urgent', 'csv-alpha', '2h', '5.5']);
    expect(byTitle.get('Quote "this" task')![12]).toBe('High');
    await shots(page, 'export');

    const listB = await addList(scratch, `Reimport ${rand()}`);
    const listBName = (await db().from('nodes').select('name').eq('id', listB).single()).data!.name as string;
    await chooseList(page, 'Import CSV', listBName);
    await page.locator('input[type=file]').setInputFiles(exportPath);
    await expect(page.getByText('6 rows · 13 columns')).toBeVisible();
    await expect(page.getByLabel('Import “Task ID” as')).toHaveValue('ignore');
    await expect(page.getByLabel('Import “Severity” as')).toHaveValue(`field:${field.id}`);
    await page.getByRole('button', { name: 'Import 6 tasks' }).click();
    await expect(page.getByText(`6 tasks imported into ${listBName}`)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Every row came through.')).toBeVisible();
    const again = await importedTasks(scratch, listB, field.id);
    // Descriptions are not part of the export.
    expect(again).toEqual(imported.map((t) => ({ ...t, description: '' })));
  });
});
