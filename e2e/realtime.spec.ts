/**
 * Live updates between people: what one person does in a list shows up for everyone else looking
 * at it within a few seconds, without a reload, and never for someone who cannot see that list.
 * Two signed-in browser contexts (Alex and Sam) share one scratch list per test.
 */
import { writeFileSync } from 'node:fs';

import type { Browser, Locator, Page } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';

import { db, scratchList, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS } from './support/env';
import { expect, listUrl, pageAs, test } from './support/test';

/** Live updates arrive in well under a second locally; this leaves room for a busy machine. */
const LIVE = { timeout: 6_000 };

async function shot(page: Page, name: string) {
  await page.waitForTimeout(150);
  const buf = await page.screenshot({ path: `test-results/qa-realtime-${name}.png` });
  if (process.env.QA_SHOTS) writeFileSync(`${process.env.QA_SHOTS}/qa-realtime-${name}.png`, buf);
}

/**
 * The app's own Supabase client, from inside the page: the dev server serves each module once per
 * URL, so importing it again hands back the instance the app uses.
 */
const APP_CLIENT = '/src/lib/supabase.ts';
type AppClient = { supabase: SupabaseClient };

const rowOf = (page: Page, title: string): Locator => page.getByRole('row').filter({ has: page.getByText(title, { exact: true }) });

/** A second list in the scratch space (a move target). */
async function siblingList(scratch: Scratch, name: string): Promise<string> {
  const { data, error } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name, rank: 'b0', created_by: USERS.alex.id })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

/** Opens the list and waits until its rows (and its live channel) are there. */
async function openList(page: Page, scratch: Scratch, firstTitle: string) {
  await page.goto(listUrl(scratch));
  await expect(rowOf(page, firstTitle)).toBeVisible();
}

/**
 * Waits until this page's Realtime channel for the list has joined. Updates sent before the join
 * are not replayed (the page loaded them already), so a test that acts the moment a page opens
 * must wait for this first.
 */
async function waitForChannel(page: Page, topic: string) {
  await expect.poll(() => channelJoined(page, topic), { timeout: 10_000 }).toBe(true);
}

function channelJoined(page: Page, topic: string): Promise<boolean> {
  return page.evaluate(
    async ({ t, mod }) => {
      const { supabase } = (await import(/* @vite-ignore */ mod)) as AppClient;
      return supabase.realtime.getChannels().some((c) => c.topic === `realtime:${t}` && c.state === 'joined');
    },
    { t: topic, mod: APP_CLIENT },
  );
}

async function openSam(browser: Browser, scratch: Scratch, firstTitle: string): Promise<Page> {
  const sam = await pageAs(browser, 'sam');
  await openList(sam, scratch, firstTitle);
  await waitForChannel(sam, `list:${scratch.listId}`);
  return sam;
}

test('task edits by one person appear for another without a reload', async ({ page, browser, scratch }) => {
  const otherList = await siblingList(scratch, `Elsewhere ${Date.now().toString(36)}`);
  await seedTasks(scratch, [
    { title: 'Alpha', status: 'To do' },
    { title: 'Bravo', status: 'To do' },
    { title: 'Charlie', status: 'To do' },
  ]);
  await openList(page, scratch, 'Alpha');
  await waitForChannel(page, `list:${scratch.listId}`);
  const sam = await openSam(browser, scratch, 'Alpha');

  // Presence: each sees the other in the header.
  await expect(page.getByTitle('Also viewing').getByLabel(USERS.sam.name)).toBeVisible(LIVE);
  await expect(sam.getByTitle('Also viewing').getByLabel(USERS.alex.name)).toBeVisible(LIVE);
  await shot(page, 'presence-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'presence-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Status change (Alex) → Sam.
  await rowOf(page, 'Alpha').getByRole('button', { name: /^Status:/ }).click();
  await page.getByRole('option', { name: 'In progress' }).click();
  await expect(rowOf(sam, 'Alpha').getByRole('button', { name: 'Status: In progress' })).toBeVisible(LIVE);

  // Status change the other way (Sam) → Alex.
  await rowOf(sam, 'Bravo').getByRole('button', { name: /^Status:/ }).click();
  await sam.getByRole('option', { name: 'In review' }).click();
  await expect(rowOf(page, 'Bravo').getByRole('button', { name: 'Status: In review' })).toBeVisible(LIVE);

  // New task (Alex) → Sam.
  await page.getByRole('button', { name: 'Add task' }).first().click();
  const input = page.getByPlaceholder(/Task name/);
  await input.fill('Delta from Alex');
  await input.press('Enter');
  await expect(rowOf(page, 'Delta from Alex')).toBeVisible();
  await expect(rowOf(sam, 'Delta from Alex')).toBeVisible(LIVE);

  // Rename in the task panel (Alex) → Sam's row.
  const charlie = (await db().from('tasks').select('id').eq('list_id', scratch.listId).eq('title', 'Charlie').single()).data!.id as string;
  await page.goto(`${listUrl(scratch)}?task=${charlie}`);
  const panel = page.getByRole('dialog');
  const title = panel.getByRole('textbox', { name: 'Task title' });
  await expect(title).toHaveValue('Charlie');
  await title.fill('Charlie renamed');
  await title.press('Enter');
  await expect.poll(async () => (await taskRow(charlie)).title).toBe('Charlie renamed');
  await expect(rowOf(sam, 'Charlie renamed')).toBeVisible(LIVE);
  await expect(sam.getByText('Charlie', { exact: true })).toHaveCount(0);

  // Move to another list (Alex, from the panel) → gone from Sam's list.
  await panel.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Move to list…' }).click();
  await page.getByPlaceholder('Search lists…').fill('Elsewhere');
  await page.getByRole('option', { name: /Elsewhere/ }).click();
  await expect.poll(async () => (await taskRow(charlie)).list_id).toBe(otherList);
  await expect(rowOf(sam, 'Charlie renamed')).toHaveCount(0, LIVE);
  await page.keyboard.press('Escape');

  // Delete (Alex) → gone for Sam; Undo brings it back for both.
  await page.goto(listUrl(scratch));
  await expect(rowOf(page, 'Alpha')).toBeVisible();
  await waitForChannel(page, `list:${scratch.listId}`);
  const alphaId = (await db().from('tasks').select('id').eq('list_id', scratch.listId).eq('title', 'Alpha').single()).data!.id as string;
  await page.goto(`${listUrl(scratch)}?task=${alphaId}`);
  await panel.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect.poll(async () => (await taskRow(alphaId)).deleted_at).not.toBeNull();
  await expect(rowOf(sam, 'Alpha')).toHaveCount(0, LIVE);
  await page.locator('[data-sonner-toast]').filter({ hasText: 'Task moved to Trash' }).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await taskRow(alphaId)).deleted_at).toBeNull();
  await expect(rowOf(page, 'Alpha')).toBeVisible(LIVE);
  await expect(rowOf(sam, 'Alpha')).toBeVisible(LIVE);
  await shot(sam, 'sam-after-edits');

  await sam.context().close();
});

test('comments and checklist ticks show up in an open task panel', async ({ page, browser, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Plan the offsite', status: 'To do' }]);
  const { data: checklist, error } = await db().from('checklists').insert({ task_id: id, name: 'Steps', rank: 'a0' }).select('id').single();
  if (error) throw error;
  const { error: e2 } = await db()
    .from('checklist_items')
    .insert(['Book the venue', 'Send invites'].map((t, i) => ({ task_id: id, checklist_id: checklist.id, title: t, rank: `a${i}` })));
  if (e2) throw e2;

  // Both have the task open.
  await page.goto(`${listUrl(scratch)}?task=${id}`);
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue('Plan the offsite');
  const sam = await pageAs(browser, 'sam');
  await sam.goto(`${listUrl(scratch)}?task=${id}`);
  const samPanel = sam.getByRole('dialog');
  await expect(samPanel.getByRole('textbox', { name: 'Task title' })).toHaveValue('Plan the offsite');
  await waitForChannel(sam, `task:${id}`);
  await waitForChannel(page, `task:${id}`);

  // Presence in the panel header.
  await expect(panel.getByRole('group', { name: `Also viewing: ${USERS.sam.name}` })).toBeVisible(LIVE);
  await expect(samPanel.getByRole('group', { name: `Also viewing: ${USERS.alex.name}` })).toBeVisible(LIVE);

  // A comment from Alex appears in Sam's panel.
  const composer = panel.getByRole('textbox', { name: 'Comment' });
  await composer.click();
  await page.keyboard.type('Venue shortlist is in the doc');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(panel.getByText('Venue shortlist is in the doc').first()).toBeVisible();
  await expect(samPanel.getByText('Venue shortlist is in the doc').first()).toBeVisible(LIVE);

  // A checklist tick from Sam appears in Alex's panel.
  const samSteps = samPanel.getByRole('region', { name: 'Checklists' }).getByRole('group', { name: 'Steps' });
  await samSteps.getByRole('checkbox', { name: 'Book the venue' }).click();
  await expect.poll(async () => (await db().from('checklist_items').select('done').eq('checklist_id', checklist.id).eq('title', 'Book the venue').single()).data?.done).toBe(true);
  const steps = panel.getByRole('region', { name: 'Checklists' }).getByRole('group', { name: 'Steps' });
  await expect(steps.getByRole('checkbox', { name: 'Book the venue' })).toBeChecked(LIVE);
  await expect(steps.getByRole('progressbar', { name: 'Steps progress' })).toHaveAttribute('aria-valuetext', '1 of 2 done', LIVE);
  // The task's own counters arrive over the list channel: the row behind the panel shows them.
  await expect(rowOf(page, 'Plan the offsite')).toContainText('1/2', LIVE);
  await expect(rowOf(sam, 'Plan the offsite')).toContainText('1/2', LIVE);
  await shot(page, 'panel-live-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'panel-live-dark');
  await page.setViewportSize({ width: 375, height: 812 });
  await shot(page, 'panel-live-375-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await shot(page, 'panel-live-375');
  await sam.context().close();
});

test('a list that reconnects catches up on what it missed', async ({ page, browser, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Offline task', status: 'To do' }]);
  await openList(page, scratch, 'Offline task');
  const sam = await openSam(browser, scratch, 'Offline task');

  // Sam's socket drops; Alex changes the task meanwhile; Sam's socket comes back.
  await sam.evaluate(async (mod) => {
    const { supabase } = (await import(/* @vite-ignore */ mod)) as AppClient;
    void supabase.realtime.disconnect();
  }, APP_CLIENT);
  await rowOf(page, 'Offline task').getByRole('button', { name: /^Status:/ }).click();
  await page.getByRole('option', { name: 'In review' }).click();
  await expect.poll(async () => (await taskRow(id!)).status_id).toBe(scratch.statuses['In review']);
  await page.waitForTimeout(500);
  await expect(rowOf(sam, 'Offline task').getByRole('button', { name: 'Status: To do' })).toBeVisible();
  await sam.evaluate(async (mod) => {
    const { supabase } = (await import(/* @vite-ignore */ mod)) as AppClient;
    supabase.realtime.connect();
  }, APP_CLIENT);
  // Rejoining the channel refetches the list, since Broadcast does not replay what was missed.
  await expect(rowOf(sam, 'Offline task').getByRole('button', { name: 'Status: In review' })).toBeVisible({ timeout: 15_000 });

  // And live updates flow again afterwards.
  await rowOf(page, 'Offline task').getByRole('button', { name: /^Status:/ }).click();
  await page.getByRole('option', { name: 'In progress' }).click();
  await expect(rowOf(sam, 'Offline task').getByRole('button', { name: 'Status: In progress' })).toBeVisible(LIVE);
  await sam.context().close();
});

test('a list opened again after its channel closed catches up on what changed meanwhile', async ({ page, scratch }) => {
  test.setTimeout(60_000);
  const otherName = `Elsewhere ${Date.now().toString(36)}`;
  await siblingList(scratch, otherName);
  const [id] = await seedTasks(scratch, [{ title: 'Revisit me', status: 'To do' }]);
  await openList(page, scratch, 'Revisit me');
  await waitForChannel(page, `list:${scratch.listId}`);

  // Off to another list, in the app (the cached rows stay), for longer than the channel lingers.
  const sidebar = page.getByRole('navigation', { name: 'Workspace' });
  await sidebar.getByRole('link', { name: otherName }).click();
  await expect(page.getByRole('heading', { name: otherName })).toBeVisible();
  await expect.poll(() => channelJoined(page, `list:${scratch.listId}`), { timeout: 25_000, intervals: [1_000] }).toBe(false);

  // Someone changes the task while nobody here is listening.
  const { error } = await db().from('tasks').update({ title: 'Revisit me (renamed elsewhere)' }).eq('id', id!);
  if (error) throw error;

  // Back (in the app): the cached rows show at once, and the channel's first join refetches.
  await page.goBack();
  await expect(rowOf(page, 'Revisit me (renamed elsewhere)')).toBeVisible(LIVE);
});

test('a guest gets no updates for a list they cannot see', async ({ page, browser, scratch }) => {
  // A second space shared with Casey (a guest), next to the scratch one Casey has no access to.
  const shared = await scratchList('realtime guest shared');
  try {
    const { error } = await db().from('access_grants').insert({ workspace_id: scratch.workspaceId, node_id: shared.spaceId, user_id: USERS.casey.id, perm: 1 });
    if (error) throw error;
    const [hiddenId] = await seedTasks(scratch, [{ title: 'Secret roadmap', status: 'To do' }]);
    const [sharedId] = await seedTasks(shared, [{ title: 'Shared plan', status: 'To do' }]);

    const casey = await pageAs(browser, 'casey');
    const frames: string[] = [];
    casey.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(typeof f.payload === 'string' ? f.payload : f.payload.toString())));

    // Casey can open the shared list and gets its live updates.
    await casey.goto(listUrl(shared));
    await expect(rowOf(casey, 'Shared plan')).toBeVisible();
    await waitForChannel(casey, `list:${shared.listId}`);

    // Casey cannot even join the hidden list's channel (asked for directly, past the UI).
    const joined = await casey.evaluate(async ({ topic, mod }) => {
      const { supabase } = (await import(/* @vite-ignore */ mod)) as AppClient;
      const channel = supabase.channel(topic, { config: { private: true } });
      const status = await new Promise<string>((resolve) => {
        channel.subscribe((s) => {
          if (s !== 'CLOSED') resolve(s);
        });
        setTimeout(() => resolve('NO ANSWER'), 8000);
      });
      void supabase.removeChannel(channel);
      return status;
    }, { topic: `list:${scratch.listId}`, mod: APP_CLIENT });
    expect(joined).not.toBe('SUBSCRIBED');

    // Alex edits both lists: Casey sees the shared change and never receives the hidden one.
    await openList(page, scratch, 'Secret roadmap');
    await rowOf(page, 'Secret roadmap').getByRole('button', { name: /^Status:/ }).click();
    await page.getByRole('option', { name: 'In progress' }).click();
    await expect.poll(async () => (await taskRow(hiddenId!)).status_id).toBe(scratch.statuses['In progress']);
    await page.goto(listUrl(shared));
    await rowOf(page, 'Shared plan').getByRole('button', { name: /^Status:/ }).click();
    await page.getByRole('option', { name: 'In progress' }).click();
    // Casey can only view, so rows show the status without a picker: read it off the group counts.
    await expect(casey.locator('.group\\/header').filter({ hasText: /In progress/i })).toContainText('1', LIVE);
    await expect(casey.locator('.group\\/header').filter({ hasText: /To do/i })).toContainText('0');
    await casey.waitForTimeout(500);
    expect(frames.some((f) => f.includes(sharedId!))).toBe(true);
    expect(frames.some((f) => f.includes(hiddenId!) || f.includes('Secret roadmap'))).toBe(false);
    await shot(casey, 'guest-shared-list');
    await casey.context().close();
  } finally {
    await shared.cleanup();
  }
});
