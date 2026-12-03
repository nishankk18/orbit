/**
 * Security end to end: what each role can reach through the app, the API, search, realtime and
 * storage; content that moves or is deleted taking its access rules along; stored links that
 * must never run script; invite links that must not work for the wrong person; and the /api
 * Worker checking who is asking against the real database. The database rules themselves are
 * unit-tested in supabase/tests/database (security.test.sql, hardening.test.sql).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { acmeWorkspace, db, scratchList, seedTasks, type Scratch } from './support/db';
import { authFile, localSupabase, USERS, type UserKey } from './support/env';
import { expect, listUrl, pageAs, test } from './support/test';
import type { Page } from '@playwright/test';

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

async function shot(page: Page, name: string) {
  await page.waitForTimeout(150);
  const buf = await page.screenshot({ path: `test-results/qa-security-${name}.png` });
  // Every Playwright run empties test-results; QA_SHOTS keeps a copy somewhere that survives.
  if (process.env.QA_SHOTS) writeFileSync(`${process.env.QA_SHOTS}/qa-security-${name}.png`, buf);
}

/** Light, dark, and phone width in both, then back to how the page was. */
async function shots(page: Page, name: string) {
  const size = page.viewportSize();
  await shot(page, name);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, `${name}-dark`);
  await page.setViewportSize({ width: 375, height: 812 });
  await shot(page, `${name}-375-dark`);
  await page.emulateMedia({ colorScheme: 'light' });
  await shot(page, `${name}-375`);
  if (size) await page.setViewportSize(size);
}

const rand = () => Math.random().toString(36).slice(2, 8);

/**
 * The access token of a demo user's saved session (e2e/.auth), so API checks run as that person
 * exactly like the SPA does, without signing in again (sign-ins are rate limited per IP).
 */
function tokenOf(user: UserKey): string {
  const state = JSON.parse(readFileSync(authFile(user), 'utf8')) as { origins: { localStorage: { name: string; value: string }[] }[] };
  const item = state.origins.flatMap((o) => o.localStorage).find((i) => i.name.endsWith('-auth-token'));
  if (!item) throw new Error(`No saved session for ${user}`);
  return (JSON.parse(item.value) as { access_token: string }).access_token;
}

function apiAs(user: UserKey): SupabaseClient {
  const { url, anonKey } = localSupabase();
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${tokenOf(user)}` } },
  });
}

function anonApi(): SupabaseClient {
  const { url, anonKey } = localSupabase();
  return createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** How joining a private realtime topic ends for someone: SUBSCRIBED, CHANNEL_ERROR, ... */
async function joinTopic(user: UserKey, topic: string, onBroadcast?: (event: string) => void): Promise<{ status: string; leave: () => Promise<void> }> {
  const client = apiAs(user);
  await client.realtime.setAuth(tokenOf(user));
  const channel = client.channel(topic, { config: { private: true } });
  if (onBroadcast) channel.on('broadcast', { event: '*' }, (m) => onBroadcast(m.event));
  const status = await new Promise<string>((done) => {
    const timer = setTimeout(() => done('TIMED_OUT'), 12_000);
    channel.subscribe((s) => {
      if (s === 'SUBSCRIBED' || s === 'CHANNEL_ERROR' || s === 'TIMED_OUT' || s === 'CLOSED') {
        clearTimeout(timer);
        done(s);
      }
    });
  });
  return {
    status,
    leave: async () => {
      await client.removeChannel(channel);
      client.realtime.disconnect();
    },
  };
}

const doc = (text: string, href?: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text, ...(href ? { marks: [{ type: 'link', attrs: { href } }] } : {}) }] }],
});

async function insertComment(taskId: string, by: UserKey, text: string, opts: { mentions?: UserKey[]; href?: string } = {}): Promise<string> {
  const { data, error } = await db()
    .from('comments')
    .insert({ task_id: taskId, created_by: USERS[by].id, body: doc(text, opts.href), body_text: text, mentions: (opts.mentions ?? []).map((u) => USERS[u].id) })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

async function openTask(page: Page, title: string) {
  await page.getByRole('row').filter({ has: page.getByText(title, { exact: true }) }).getByText(title, { exact: true }).click();
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('textbox', { name: /title/i }).first()).toHaveValue(title);
  return panel;
}

/** Everything a test made outside its scratch space, removed afterwards even when it fails. */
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

async function privateScratch(label: string): Promise<Scratch> {
  const s = await scratchList(label, { private: true });
  cleanups.push(s.cleanup);
  return s;
}

// ---------------------------------------------------------------------------------------------
// Who sees what
// ---------------------------------------------------------------------------------------------

test.describe('Security: private lists', () => {
  test('a member without access and a guest reach nothing of a private list: page, API, search, files, realtime', async ({ browser }) => {
    test.setTimeout(90_000);
    const priv = await privateScratch('sec private');
    const title = `Quarterly salary review ${rand()}`;
    const [taskId] = await seedTasks(priv, [{ title, status: 'In progress' }]);
    await insertComment(taskId!, 'alex', 'Bands go up 4% this year');
    const path = `${priv.workspaceId}/${taskId}/${rand()}-bands.txt`;
    const up = await db().storage.from('attachments').upload(path, new Blob(['confidential']), { contentType: 'text/plain' });
    expect(up.error).toBeNull();
    cleanups.push(() => db().storage.from('attachments').remove([path]));
    await db().from('attachments').insert({ task_id: taskId, name: 'bands.txt', mime: 'text/plain', size: 12, storage_path: path, created_by: USERS.alex.id });

    // Alex made it, so Alex sees it.
    const alex = apiAs('alex');
    expect((await alex.from('tasks').select('id').eq('id', taskId!)).data).toHaveLength(1);
    expect((await alex.storage.from('attachments').createSignedUrl(path, 60)).error).toBeNull();

    for (const who of ['jordan', 'casey'] as const) {
      const api = apiAs(who);
      expect((await api.from('nodes').select('id').in('id', [priv.spaceId, priv.listId])).data, `${who}: nodes`).toEqual([]);
      expect((await api.from('tasks').select('id').eq('id', taskId!)).data, `${who}: task`).toEqual([]);
      expect((await api.from('comments').select('id').eq('task_id', taskId!)).data, `${who}: comments`).toEqual([]);
      expect((await api.from('attachments').select('id').eq('task_id', taskId!)).data, `${who}: attachments`).toEqual([]);
      expect((await api.from('events').select('id').eq('task_id', taskId!)).data, `${who}: activity`).toEqual([]);
      expect((await api.from('statuses').select('id').eq('scope_id', priv.spaceId)).data, `${who}: statuses`).toEqual([]);
      const found = (await api.rpc('search_workspace', { p_workspace: priv.workspaceId, p_query: title })).data as { id: string }[];
      expect(found.map((r) => r.id), `${who}: search`).not.toContain(taskId);
      const signed = await api.storage.from('attachments').createSignedUrl(path, 60);
      expect(signed.error, `${who}: file`).not.toBeNull();
      const write = await api.rpc('update_tasks', { p_ids: [taskId], p_patch: { title: 'Mine now' } });
      expect(write.error?.code, `${who}: write`).toBe('42501');
      const watch = await api.rpc('set_watching', { p_task: taskId, p_on: true });
      expect(watch.error?.code, `${who}: follow`).toBe('42501');
    }

    // Realtime: Alex joins the list's channel and hears changes; Jordan and Casey are turned away.
    const heard: string[] = [];
    const alexTopic = await joinTopic('alex', `list:${priv.listId}`, (e) => heard.push(e));
    expect(alexTopic.status).toBe('SUBSCRIBED');
    for (const who of ['jordan', 'casey'] as const) {
      const t = await joinTopic(who, `list:${priv.listId}`);
      expect(t.status, `${who}: realtime`).toBe('CHANNEL_ERROR');
      await t.leave();
    }
    // Change the task until the broadcast arrives (the shared realtime server can lag under load).
    let priority = 0;
    await expect
      .poll(
        async () => {
          await db().from('tasks').update({ priority: (priority++ % 4) + 1 }).eq('id', taskId!);
          return heard.includes('tasks');
        },
        { timeout: 25_000, intervals: [1_000, 2_000, 3_000] },
      )
      .toBe(true);
    await alexTopic.leave();

    // The page: a link to the list or the task shows nothing of it.
    const acme = await acmeWorkspace();
    const number = (await db().from('tasks').select('number').eq('id', taskId!).single()).data!.number as number;
    const jordan = await pageAs(browser, 'jordan');
    await jordan.goto(listUrl(priv));
    await expect(jordan.getByText('This item is not available')).toBeVisible();
    await expect(jordan.getByText('It was deleted, or you do not have access to it.')).toBeVisible();
    await expect(jordan.getByText(title)).toHaveCount(0);
    await shots(jordan, 'private-list-member');
    await jordan.goto(`/w/${acme.slug}/t/${acme.prefix}-${number}`);
    await expect(jordan.getByText(title)).toHaveCount(0);
    await expect(jordan.getByText(/no longer have access|do not have access|not found/i).first()).toBeVisible();
    await shot(jordan, 'private-task-member');
    await jordan.context().close();

    const casey = await pageAs(browser, 'casey');
    await casey.goto(listUrl(priv));
    await expect(casey.getByText('It was deleted, or you do not have access to it.')).toBeVisible();
    await expect(casey.getByText(title)).toHaveCount(0);
    await shot(casey, 'private-list-guest');
    await casey.context().close();
  });

  test('a guest reads only what was shared with them, and cannot share more or join other channels', async () => {
    const acme = await acmeWorkspace();
    const casey = apiAs('casey');
    // Casey is a guest with a grant on Marketing: every node they can see is under one of their grants.
    const { data: visible } = await casey.from('nodes').select('id').eq('workspace_id', acme.id);
    const { data: grants } = await db().from('access_grants').select('node_id').eq('user_id', USERS.casey.id);
    const granted = new Set((grants ?? []).map((g) => g.node_id as string));
    const { data: tree } = await db().from('nodes').select('id, ancestor_ids').in('id', (visible ?? []).map((n) => n.id));
    expect(tree?.length).toBeGreaterThan(0);
    for (const n of tree ?? []) expect([...(n.ancestor_ids as string[]), n.id].some((id) => granted.has(id)), `node ${n.id}`).toBe(true);
    const { data: spaces } = await casey.from('nodes').select('name').is('parent_id', null).eq('workspace_id', acme.id);
    expect((spaces ?? []).map((s) => s.name)).toContain('Marketing');
    expect((spaces ?? []).map((s) => s.name)).not.toContain('Leadership');
    const { data: product } = await db().from('nodes').select('id').eq('workspace_id', acme.id).eq('name', 'Product').is('parent_id', null).order('created_at').limit(1).single();
    // Granting themselves access, or inviting, is refused.
    const grant = await casey.from('access_grants').insert({ node_id: product!.id, user_id: USERS.casey.id, perm: 3 });
    expect(grant.error?.code).toBe('42501');
    const invite = await casey.rpc('create_invite', { p_workspace: acme.id, p_email: `e2e-sec-${rand()}@orbit.test`, p_role: 'member' });
    expect(invite.error?.code).toBe('42501');
    const promote = await casey.rpc('set_member_role', { p_workspace: acme.id, p_user: USERS.casey.id, p_role: 'member' });
    expect(promote.error?.code).toBe('42501');
    // A member cannot make themselves admin either.
    const jordanPromote = await apiAs('jordan').rpc('set_member_role', { p_workspace: acme.id, p_user: USERS.jordan.id, p_role: 'admin' });
    expect(jordanPromote.error?.code).toBe('42501');
    // Realtime: the guest's own topics yes, the space they are not in no.
    const own = await joinTopic('casey', `user:${USERS.casey.id}`);
    expect(own.status).toBe('SUBSCRIBED');
    await own.leave();
    const other = await joinTopic('casey', `user:${USERS.alex.id}`);
    expect(other.status).toBe('CHANNEL_ERROR');
    await other.leave();
    const productTopic = await joinTopic('casey', `list:${product!.id}`);
    expect(productTopic.status).toBe('CHANNEL_ERROR');
    await productTopic.leave();
  });
});

// ---------------------------------------------------------------------------------------------
// Content that moves or is deleted
// ---------------------------------------------------------------------------------------------

test.describe('Security: comments follow their task', () => {
  test('moving a task into a private list takes its comments and activity along', async ({ page, scratch }) => {
    test.setTimeout(90_000);
    const priv = await privateScratch('sec move');
    const title = `Offer for the new lead ${rand()}`;
    const [taskId] = await seedTasks(scratch, [{ title, status: 'To do' }]);

    // Alex comments in the public list; Jordan (a member) can read it there.
    await page.goto(listUrl(scratch));
    const panel = await openTask(page, title);
    const composer = panel.getByRole('textbox', { name: 'Comment' });
    await composer.click();
    await page.keyboard.type('Start at 180k, room to 195k');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(panel.getByText('Start at 180k, room to 195k').first()).toBeVisible();
    const jordan = apiAs('jordan');
    await expect.poll(async () => (await jordan.from('comments').select('body_text').eq('task_id', taskId!)).data?.length).toBe(1);
    expect((await jordan.from('events').select('id').eq('task_id', taskId!)).data?.length).toBeGreaterThan(0);

    // Alex moves it to the private list from the task panel.
    const { data: privList } = await db().from('nodes').select('name').eq('id', priv.listId).single();
    await panel.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Move to list…' }).click();
    await page.getByPlaceholder('Search lists…').fill(privList!.name as string);
    await page.getByRole('option', { name: new RegExp(privList!.name as string) }).click();
    await expect.poll(async () => (await db().from('tasks').select('list_id').eq('id', taskId!).single()).data?.list_id).toBe(priv.listId);

    // Jordan no longer reads the task, its comment or its history; the comment is filed with the task.
    await expect.poll(async () => (await jordan.from('comments').select('id').eq('task_id', taskId!)).data?.length).toBe(0);
    expect((await jordan.from('events').select('id').eq('task_id', taskId!)).data).toEqual([]);
    expect((await jordan.from('tasks').select('id').eq('id', taskId!)).data).toEqual([]);
    const { data: stored } = await db().from('comments').select('list_id').eq('task_id', taskId!);
    expect(stored?.map((c) => c.list_id)).toEqual([priv.listId]);

    // Alex still has the whole conversation in the private list.
    await page.goto(listUrl(priv));
    const moved = await openTask(page, title);
    await expect(moved.getByText('Start at 180k, room to 195k').first()).toBeVisible();
    await moved.getByText('Start at 180k, room to 195k').first().scrollIntoViewIfNeeded();
    await shots(page, 'moved-task-private');
  });

  test('a deleted comment is gone for everyone, and only its author or full access can delete it', async ({ page, browser, scratch }) => {
    test.setTimeout(90_000);
    const title = `Vendor shortlist ${rand()}`;
    const [taskId] = await seedTasks(scratch, [{ title, status: 'To do' }]);
    const commentId = await insertComment(taskId!, 'alex', 'Acme Corp quoted 12k, Globex 9k', { mentions: ['jordan'] });

    // Jordan was mentioned, so their inbox quotes it.
    const jordan = apiAs('jordan');
    const excerpt = async () =>
      ((await jordan.from('notifications').select('data').eq('comment_id', commentId)).data ?? []).map((n) => (n.data as { changes?: { excerpt?: string } }).changes?.excerpt ?? null);
    await expect.poll(excerpt).toEqual(['Acme Corp quoted 12k, Globex 9k']);

    // Sam can edit the list but not delete (or rewrite) Alex's comment, through the API or the UI.
    const sam = apiAs('sam');
    const samDelete = await sam.from('comments').update({ deleted_at: new Date().toISOString() }).eq('id', commentId).select('id');
    expect(samDelete.error?.code).toBe('42501');
    const samEdit = await sam.from('comments').update({ body_text: 'Globex only' }).eq('id', commentId).select('id');
    expect(samEdit.error?.code).toBe('42501');
    const samPage = await pageAs(browser, 'sam');
    await samPage.goto(listUrl(scratch));
    const samPanel = await openTask(samPage, title);
    const samCard = samPanel.getByRole('article', { name: /Comment by/ }).first();
    await expect(samCard).toContainText('Acme Corp quoted 12k');
    await samCard.hover();
    const more = samCard.getByRole('button', { name: 'More comment actions' });
    if (await more.count()) {
      await more.click();
      await expect(samPage.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
      await samPage.keyboard.press('Escape');
    }
    await samPage.context().close();

    // Alex deletes it in the panel.
    await page.goto(listUrl(scratch));
    const panel = await openTask(page, title);
    const card = panel.getByRole('article', { name: /Comment by/ }).first();
    await card.hover();
    await card.getByRole('button', { name: 'More comment actions' }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    // Without replies a deleted comment leaves no placeholder behind.
    await expect(panel.getByText('Acme Corp quoted 12k, Globex 9k')).toHaveCount(0);

    // The text is gone from the row, the activity and the inbox, for everyone.
    await expect.poll(async () => (await db().from('comments').select('body_text, deleted_at').eq('id', commentId).single()).data).toMatchObject({ body_text: '' });
    expect((await jordan.from('comments').select('body_text, mentions').eq('id', commentId).single()).data).toEqual({ body_text: '', mentions: [] });
    await expect.poll(excerpt).toEqual([null]);
    const { data: events } = await db().from('events').select('changes').eq('entity_id', commentId);
    expect(events?.every((e) => !('excerpt' in (e.changes as object)))).toBe(true);
    // And it cannot be brought back from the API.
    const restore = await apiAs('alex').from('comments').update({ deleted_at: null }).eq('id', commentId).select('id');
    expect(restore.error?.code).toBe('22023');
  });
});

test.describe('Security: structure keeps its integrity', () => {
  test('nothing can be put into a list that is in Trash', async ({ scratch }) => {
    const [taskId] = await seedTasks(scratch, [{ title: 'Keeps living' }]);
    const { data: other } = await db()
      .from('nodes')
      .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name: `Bin ${rand()}`, rank: 'b0', created_by: USERS.alex.id })
      .select('id')
      .single();
    const sam = apiAs('sam');
    const trashed = await sam.rpc('trash_nodes', { p_ids: [other!.id] });
    expect(trashed.error).toBeNull();
    const move = await sam.rpc('update_tasks', { p_ids: [taskId], p_patch: { list_id: other!.id } });
    expect(move.error?.message).toMatch(/in Trash/);
    const create = await sam.from('tasks').insert({ list_id: other!.id, title: 'Ghost' }).select('id');
    expect(create.error?.message).toMatch(/in Trash/);
    // Restoring brings it back, and then it takes tasks again.
    expect((await sam.rpc('restore_batch', { p_batch: trashed.data })).error).toBeNull();
    expect((await sam.rpc('update_tasks', { p_ids: [taskId], p_patch: { list_id: other!.id } })).error).toBeNull();
  });

  test('a list moved to another space shows that space\'s statuses', async ({ page, scratch }) => {
    await seedTasks(scratch, [
      { title: 'Halfway there', status: 'In progress' },
      { title: 'All wrapped up', status: 'Done' },
    ]);
    const { data: space } = await db()
      .from('nodes')
      .insert({ workspace_id: scratch.workspaceId, kind: 'space', name: `E2E Sec target ${rand()}`, rank: 'z' + Date.now().toString(36), created_by: USERS.alex.id })
      .select('id')
      .single();
    cleanups.push(() => db().from('nodes').delete().eq('id', space!.id));
    const { data: target } = await db().from('statuses').select('id, name').eq('scope_id', space!.id);
    const byName = Object.fromEntries((target ?? []).map((s) => [s.name, s.id]));

    // Sam (a member) moves the list; its tasks take the new space's statuses of the same name.
    const move = await apiAs('sam').from('nodes').update({ parent_id: space!.id }).eq('id', scratch.listId).select('id');
    expect(move.error).toBeNull();
    const { data: tasks } = await db().from('tasks').select('title, status_id').eq('list_id', scratch.listId).order('title');
    expect(tasks).toEqual([
      { title: 'All wrapped up', status_id: byName['Done'] },
      { title: 'Halfway there', status_id: byName['In progress'] },
    ]);
    // Nobody hears about it: nothing changed for them.
    const { data: activity } = await db().from('events').select('id').eq('list_id', scratch.listId).eq('verb', 'updated');
    expect(activity).toEqual([]);

    await page.goto(listUrl(scratch));
    const row = page.getByRole('row').filter({ hasText: 'Halfway there' });
    await expect(row.getByRole('button', { name: /^Status:/ })).toHaveAttribute('aria-label', 'Status: In progress');
    await shot(page, 'moved-list-statuses');
  });
});

// ---------------------------------------------------------------------------------------------
// Stored content that must not run script
// ---------------------------------------------------------------------------------------------

test.describe('Security: stored links', () => {
  test('javascript: and data: links in fields, descriptions and comments never become live links', async ({ page, scratch }) => {
    const dialogs: string[] = [];
    page.on('dialog', (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    const { data: field } = await db()
      .from('custom_fields')
      .insert({ workspace_id: scratch.workspaceId, scope_id: scratch.spaceId, type: 'url', name: 'Website', config: {}, rank: 'a0' })
      .select('id')
      .single();
    const [taskId] = await seedTasks(scratch, [{ title: 'Suspicious links', custom: { [field!.id]: 'javascript:alert(document.domain)' } }]);
    await db()
      .from('tasks')
      .update({
        description: {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'script link', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'data link', marks: [{ type: 'link', attrs: { href: 'data:text/html,<script>alert(2)</script>' } }] }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'fine link', marks: [{ type: 'link', attrs: { href: 'https://example.com/ok' } }] }] },
          ],
        },
        description_text: 'script link data link fine link',
      })
      .eq('id', taskId!);
    await insertComment(taskId!, 'sam', 'see this', { href: 'JaVaScRiPt:alert(3)' });

    await page.goto(listUrl(scratch));
    const panel = await openTask(page, 'Suspicious links');
    await expect(panel.getByText('fine link')).toBeVisible();
    await expect(panel.getByText('see this')).toBeVisible();
    await expect(page.locator('a[href^="javascript:" i], a[href^="data:" i], a[href^="vbscript:" i]')).toHaveCount(0);
    // The URL field links out over https, never to the script it holds.
    const hrefs = await panel.locator('a[aria-label="Open"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
    for (const href of hrefs) expect(href).toMatch(/^https:\/\//);
    await panel.getByText('script link').click();
    await panel.getByText('see this').click();
    await page.waitForTimeout(300);
    expect(dialogs).toEqual([]);
    await shot(page, 'stored-links');
  });
});

// ---------------------------------------------------------------------------------------------
// Invite links
// ---------------------------------------------------------------------------------------------

/** A workspace of Alex's own, removed afterwards. */
async function tempWorkspace(label: string): Promise<{ id: string; slug: string }> {
  const { data, error } = await apiAs('alex').rpc('create_workspace', { p_name: `E2E ${label} ${rand()}` });
  if (error) throw error;
  const r = data as { workspace_id: string; slug: string };
  cleanups.push(() => db().from('workspaces').delete().eq('id', r.workspace_id));
  return { id: r.workspace_id, slug: r.slug };
}

async function createInvite(ws: string, email: string, role = 'member'): Promise<string> {
  const { data, error } = await apiAs('alex').rpc('create_invite', { p_workspace: ws, p_email: email, p_role: role });
  if (error) throw error;
  return (data as { token: string }).token;
}

test.describe('Security: invite links', () => {
  test('unknown, someone else\'s, expired and oversized invite links do not let anyone in', async ({ browser }) => {
    test.setTimeout(90_000);
    const ws = await tempWorkspace('sec invite');
    const email = `e2e-sec-${rand()}@orbit.test`;
    const token = await createInvite(ws.id, email);

    // Signed out: an unknown token says so.
    const visitor = await browser.newContext({ viewport: { width: 1360, height: 860 }, storageState: { cookies: [], origins: [] } });
    const anon = await visitor.newPage();
    await anon.goto(`/invite/${'0'.repeat(48)}`);
    await expect(anon.getByText('This invite link does not work')).toBeVisible();
    await shots(anon, 'invite-unknown');
    // A huge "token" is no different.
    await anon.goto(`/invite/${'x'.repeat(4000)}`);
    await expect(anon.getByText('This invite link does not work')).toBeVisible();
    expect((await anonApi().rpc('invite_preview', { p_token: 'x'.repeat(200_000) })).data).toBeNull();
    // A real one asks the visitor to sign in as the invited address.
    await anon.goto(`/invite/${token}`);
    await expect(anon.getByText(email)).toBeVisible();
    await shots(anon, 'invite-signed-out');
    await visitor.close();

    // Sam is signed in as someone else: the page says so, and the API refuses.
    const sam = await pageAs(browser, 'sam');
    await sam.goto(`/invite/${token}`);
    await expect(sam.getByText(`This invite is for ${email}, but you are signed in as ${USERS.sam.email}.`)).toBeVisible();
    await expect(sam.getByRole('button', { name: 'Sign out and switch account' })).toBeVisible();
    await shots(sam, 'invite-wrong-account');
    const accept = await apiAs('sam').rpc('accept_invite', { p_token: token });
    expect(accept.error?.code).toBe('42501');
    expect((await db().from('workspace_members').select('user_id').eq('workspace_id', ws.id).eq('user_id', USERS.sam.id)).data).toEqual([]);

    // Expired: the page says so and the API refuses.
    await db().from('invites').update({ expires_at: new Date(Date.now() - 86_400_000).toISOString() }).eq('workspace_id', ws.id).eq('email', email);
    await sam.reload();
    await expect(sam.getByText(/This invite has expired/)).toBeVisible();
    await shots(sam, 'invite-expired');
    await sam.context().close();
    expect((await apiAs('sam').rpc('accept_invite', { p_token: token })).error?.code).toBe('22023');
  });
});

// ---------------------------------------------------------------------------------------------
// The /api Worker, run with wrangler against the local database
// ---------------------------------------------------------------------------------------------

test.describe('Security: the API worker', () => {
  let worker: ChildProcess | null = null;
  let base = '';
  let dir = '';

  test.beforeAll(async () => {
    test.setTimeout(90_000);
    // A config of our own: the repo's points its assets at dist/, which only exists after a build.
    dir = mkdtempSync(join(tmpdir(), 'orbit-worker-'));
    mkdirSync(join(dir, 'assets'));
    const port = 18_000 + Math.floor(Math.random() * 1000);
    const { url, anonKey } = localSupabase();
    writeFileSync(
      join(dir, 'wrangler.json'),
      JSON.stringify({
        name: 'orbit-e2e',
        compatibility_date: '2026-10-01',
        compatibility_flags: ['nodejs_compat'],
        main: resolve('worker/index.ts'),
        assets: { directory: join(dir, 'assets'), binding: 'ASSETS', run_worker_first: ['/api/*'] },
        vars: { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: anonKey, APP_ORIGIN: 'http://127.0.0.1:5173', EMAIL_FROM: 'Orbit <invites@orbit.test>' },
        send_email: [{ name: 'EMAIL' }],
        ratelimits: [{ name: 'INVITE_EMAIL_LIMITER', namespace_id: '4201', simple: { limit: 30, period: 60 } }],
      }),
    );
    worker = spawn(resolve('node_modules/.bin/wrangler'), ['dev', '-c', join(dir, 'wrangler.json'), '--port', String(port), '--ip', '127.0.0.1', '--show-interactive-dev-session=false'], {
      cwd: dir,
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    });
    base = `http://127.0.0.1:${port}`;
    const until = Date.now() + 60_000;
    while (Date.now() < until) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) return;
      } catch {
        // Not listening yet.
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('wrangler dev did not start');
  });

  test.afterAll(() => {
    if (worker?.pid) {
      try {
        process.kill(-worker.pid, 'SIGTERM');
      } catch {
        worker.kill('SIGTERM');
      }
    }
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const post = (body: unknown, user?: UserKey | 'bogus', raw?: string) =>
    fetch(`${base}/api/invites/email`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(user ? { authorization: `Bearer ${user === 'bogus' ? 'not-a-session' : tokenOf(user)}` } : {}),
      },
      body: raw ?? JSON.stringify(body),
    });

  test('health answers, and the invite route checks method, session, body and rights', async () => {
    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: 'ok' });
    expect(health.headers.get('x-content-type-options')).toBe('nosniff');

    const acme = await acmeWorkspace();
    const req = { workspaceId: acme.id, email: 'someone@orbit.test', token: 'a'.repeat(48) };
    const get = await fetch(`${base}/api/invites/email`);
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toContain('POST');
    expect((await fetch(`${base}/api/nope`)).status).toBe(404);

    const noSession = await post(req);
    expect(noSession.status).toBe(401);
    expect(await noSession.json()).toMatchObject({ code: 'unauthorized' });
    expect((await post(req, 'bogus')).status).toBe(401);

    // Signed in, but the request itself is wrong.
    expect((await post(req, 'alex', '{not json')).status).toBe(400);
    expect((await post(req, 'alex', JSON.stringify({ ...req, pad: 'x'.repeat(20_000) }))).status).toBe(413);
    expect((await post({ ...req, email: 'a@b.c\r\nBcc: x@evil.test' }, 'alex')).status).toBe(400);
    expect((await post({ ...req, token: '../../etc/passwd' }, 'alex')).status).toBe(400);

    // Sam is a member of Acme, not an admin.
    const sam = await post(req, 'sam');
    expect(sam.status).toBe(403);
    expect(await sam.json()).toMatchObject({ code: 'forbidden' });
  });

  test('it emails only the invite the token belongs to, while it is valid', async () => {
    const ws = await tempWorkspace('sec worker');
    const email = `e2e-sec-${rand()}@orbit.test`;
    const other = `e2e-sec-${rand()}@orbit.test`;
    const token = await createInvite(ws.id, email);
    const otherToken = await createInvite(ws.id, other);

    // Another invite's token is not a way to mail this address a link.
    const mismatched = await post({ workspaceId: ws.id, email, token: otherToken }, 'alex');
    expect(mismatched.status).toBe(404);
    // Sam is not even in this workspace.
    expect((await post({ workspaceId: ws.id, email, token }, 'sam')).status).toBe(403);

    const sent = await post({ workspaceId: ws.id, email, token }, 'alex');
    expect(sent.status).toBe(200);
    expect(await sent.json()).toMatchObject({ sent: true });

    await db().from('invites').update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq('workspace_id', ws.id).eq('email', email);
    const expired = await post({ workspaceId: ws.id, email, token }, 'alex');
    expect(expired.status).toBe(410);
    expect(await expired.json()).toMatchObject({ code: 'expired' });
  });
});
