/**
 * Notification controls end to end: Settings > Notifications, muting from the node and task menus,
 * and the Inbox's Important tab with its quick actions. Sam is the person whose preferences change;
 * every test deletes Sam's preferences row afterwards so other specs see the defaults.
 */
import type { Locator, Page } from '@playwright/test';
import { expect, listUrl, pageAs, test } from './support/test';
import { db, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS, type UserKey } from './support/env';

const tag = () => Math.random().toString(36).slice(2, 6).toUpperCase();
const inboxRow = (page: Page, title: string) => page.locator('#inbox-panel [role="listitem"]').filter({ hasText: title });

async function prefs(scratch: Scratch) {
  const { data, error } = await db().from('notification_prefs').select('*').eq('user_id', USERS.sam.id).eq('workspace_id', scratch.workspaceId).maybeSingle();
  if (error) throw error;
  return data;
}

async function resetPrefs(scratch: Scratch) {
  await db().from('notification_prefs').delete().eq('user_id', USERS.sam.id).eq('workspace_id', scratch.workspaceId);
}

async function kinds(user: UserKey, taskId: string): Promise<string[]> {
  const { data, error } = await db().from('notifications').select('kind').eq('user_id', USERS[user].id).eq('task_id', taskId);
  if (error) throw error;
  return (data ?? []).map((n) => n.kind as string);
}

async function comment(scratch: Scratch, taskId: string, text: string, mentions: UserKey[] = []) {
  const { data, error } = await db()
    .from('comments')
    .insert({
      workspace_id: scratch.workspaceId,
      list_id: scratch.listId,
      task_id: taskId,
      body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
      body_text: text,
      mentions: mentions.map((u) => USERS[u].id),
      created_by: USERS.alex.id,
    })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

async function follow(taskId: string, user: UserKey) {
  const { error } = await db().from('tasks').update({ watcher_ids: [USERS[user].id] }).eq('id', taskId);
  if (error) throw error;
}

async function rowAction(row: Locator, label: string) {
  await row.hover();
  await row.getByRole('button', { name: label, exact: true }).click();
}

test('Settings > Notifications turns types and the digest on and off', async ({ browser, scratch }) => {
  const sam = await pageAs(browser, 'sam');
  try {
    await sam.goto(`/w/${scratch.slug}/settings/notifications`);
    await expect(sam.getByRole('heading', { name: 'Notifications', level: 2 })).toBeVisible();
    const status = sam.getByRole('switch', { name: 'Status changes' });
    await expect(status).toHaveAttribute('aria-checked', 'false');
    await expect(sam.getByRole('switch', { name: 'Mentions', exact: true })).toHaveAttribute('aria-checked', 'true');
    await status.click();
    await expect(status).toHaveAttribute('aria-checked', 'true');
    await expect.poll(async () => (await prefs(scratch))?.types).toMatchObject({ status: true });

    const digest = sam.getByRole('switch', { name: 'Daily digest' });
    await expect(digest).toHaveAttribute('aria-checked', 'true');
    await digest.click();
    await expect.poll(async () => (await prefs(scratch))?.digest).toBe(false);
    // Mentions in the digest follow the digest itself.
    await expect(sam.getByRole('switch', { name: 'Mentions in the digest' })).toHaveAttribute('aria-checked', 'false');

    // It sticks across a reload.
    await sam.reload();
    await expect(sam.getByRole('switch', { name: 'Status changes' })).toHaveAttribute('aria-checked', 'true');
    await expect(sam.getByRole('switch', { name: 'Daily digest' })).toHaveAttribute('aria-checked', 'false');
    await expect(sam.getByText('Nothing is muted.')).toBeVisible();

    // Asking for mentions in the digest while it is off turns the digest back on.
    await sam.getByRole('switch', { name: 'Mentions in the digest' }).click();
    await expect(sam.getByRole('switch', { name: 'Daily digest' })).toHaveAttribute('aria-checked', 'true');
    await expect.poll(async () => (await prefs(scratch))?.digest).toBe(true);
  } finally {
    await resetPrefs(scratch);
    await sam.context().close();
  }
});

test('muting a task quiets its comments but not mentions; muting a space shows in Settings', async ({ browser, scratch }) => {
  const t = tag();
  const title = `Mute me ${t}`;
  const [id] = await seedTasks(scratch, [{ title, status: 'To do' }]);
  await follow(id!, 'sam');
  const sam = await pageAs(browser, 'sam');
  try {
    await sam.goto(`${listUrl(scratch)}?task=${id}`);
    const panel = sam.getByRole('dialog', { name: title });
    await panel.getByRole('button', { name: 'More actions' }).click();
    await sam.getByRole('menuitem', { name: 'Mute notifications' }).click();
    await expect(sam.locator('[data-sonner-toast]').filter({ hasText: 'Notifications muted' })).toBeVisible();
    await expect.poll(async () => (await prefs(scratch))?.muted_task_ids).toContain(id);

    await comment(scratch, id!, `Quiet ${t}`);
    await comment(scratch, id!, `Loud @Sam ${t}`, ['sam']);
    // Fan-out runs in the comment's own transaction, so by now both have been decided.
    await expect.poll(() => kinds('sam', id!)).toEqual(['mention']);

    await panel.getByRole('button', { name: 'More actions' }).click();
    await sam.getByRole('menuitem', { name: 'Unmute notifications' }).click();
    await expect.poll(async () => (await prefs(scratch))?.muted_task_ids).toEqual([]);

    // The space's own menu in the sidebar (with the task panel closed).
    await sam.goto(listUrl(scratch));
    const row = sam.getByRole('navigation', { name: 'Workspace' }).locator(`[data-node="${scratch.spaceId}"]`);
    await row.hover();
    await row.getByRole('button', { name: 'More actions' }).click();
    await sam.getByRole('menuitem', { name: 'Mute notifications' }).click();
    await expect.poll(async () => (await prefs(scratch))?.muted_node_ids).toContain(scratch.spaceId);
    await comment(scratch, id!, `Muted space ${t}`);
    await comment(scratch, id!, `Muted space, mention @Sam ${t}`, ['sam']);
    await expect.poll(async () => (await kinds('sam', id!)).sort()).toEqual(['mention', 'mention']);

    await sam.goto(`/w/${scratch.slug}/settings/notifications`);
    const muted = sam.getByRole('listitem').filter({ hasText: /^E2E / });
    await expect(muted).toHaveCount(1);
    await muted.getByRole('button', { name: /^Unmute / }).click();
    await expect(sam.getByText('Nothing is muted.')).toBeVisible();
    await expect.poll(async () => (await prefs(scratch))?.muted_node_ids).toEqual([]);
  } finally {
    await resetPrefs(scratch);
    await sam.context().close();
  }
});

test('Inbox: Important first, All for the rest, and quick actions from the row', async ({ browser, scratch }) => {
  const t = tag();
  const titles = { assigned: `Assigned quick ${t}`, followed: `Followed quick ${t}` };
  const [assigned, followed] = await seedTasks(scratch, [
    { title: titles.assigned, status: 'To do', assignees: ['sam'] },
    { title: titles.followed, status: 'To do' },
  ]);
  await follow(followed!, 'sam');
  const parent = await comment(scratch, followed!, `Thoughts? ${t}`);
  await expect.poll(() => kinds('sam', followed!)).toEqual(['comment']);

  const sam = await pageAs(browser, 'sam');
  try {
    await sam.goto(`/w/${scratch.slug}/inbox`);
    await expect(sam.getByRole('tab', { name: 'Important' })).toHaveAttribute('aria-selected', 'true');
    await expect(inboxRow(sam, titles.assigned)).toBeVisible();
    await expect(inboxRow(sam, titles.followed)).toHaveCount(0);
    await sam.getByRole('tab', { name: /^All/ }).click();
    await expect(inboxRow(sam, titles.followed)).toBeVisible();

    // Mark the task done without opening it.
    await rowAction(inboxRow(sam, titles.assigned), 'Mark task done');
    await expect.poll(async () => (await taskRow(assigned!)).status_category).toBe('done');

    // Reply inline: the reply joins the comment's thread.
    await rowAction(inboxRow(sam, titles.followed), 'Reply');
    const box = sam.getByRole('textbox', { name: 'Reply' });
    await box.fill(`On it ${t}`);
    await box.press('Enter');
    await expect(sam.locator('[data-sonner-toast]').filter({ hasText: 'Reply sent' })).toBeVisible();
    await expect(box).toHaveCount(0);
    await expect
      .poll(async () => (await db().from('comments').select('parent_id, created_by').eq('task_id', followed!).eq('body_text', `On it ${t}`)).data)
      .toEqual([{ parent_id: parent, created_by: USERS.sam.id }]);
    // Alex wrote the comment Sam answered, so Alex hears about the reply.
    await expect.poll(() => kinds('alex', followed!)).toContain('reply');
  } finally {
    await sam.context().close();
  }
});

test('Inbox at phone width: quick actions sit in the row menu', async ({ browser, scratch }) => {
  const t = tag();
  const title = `Phone quick ${t}`;
  const [id] = await seedTasks(scratch, [{ title, status: 'To do', assignees: ['sam'] }]);
  const sam = await pageAs(browser, 'sam');
  try {
    await sam.setViewportSize({ width: 375, height: 760 });
    await sam.goto(`/w/${scratch.slug}/inbox`);
    const row = inboxRow(sam, title);
    await row.getByRole('button', { name: 'Notification actions' }).click();
    await sam.getByRole('menuitem', { name: 'Comment' }).click();
    const box = sam.getByRole('textbox', { name: 'Comment' });
    await box.fill(`From my phone ${t}`);
    await sam.getByRole('button', { name: 'Send' }).click();
    await expect.poll(async () => (await db().from('comments').select('id').eq('task_id', id!).eq('body_text', `From my phone ${t}`)).data?.length).toBe(1);
    expect(await sam.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  } finally {
    await sam.context().close();
  }
});
