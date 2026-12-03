/**
 * Orbit AI in the app: Summarize in the task panel, Status report from the list menu, Break into
 * subtasks and Plan with AI (creating the picked tasks, with Undo), and the message shown when AI
 * is not set up. The Worker does not run under e2e, so /api/ai/* is answered by page.route.
 */
import type { Page, Route } from '@playwright/test';

import { db, dayISO, seedTasks, type Scratch } from './support/db';
import { USERS } from './support/env';
import { expect, listUrl, pageAs, test } from './support/test';

type Sent = { path: string; body: Record<string, unknown> }[];

/** Answers /api/ai/<path> with the given JSON and records what the app sent. */
async function mockAi(page: Page, answers: Record<string, { status?: number; body: unknown }>): Promise<Sent> {
  const sent: Sent = [];
  await page.route('**/api/ai/**', async (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/ai/', '');
    sent.push({ path, body: route.request().postDataJSON() as Record<string, unknown> });
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    const answer = answers[path] ?? { status: 404, body: { error: 'Not found.', code: 'not_found' } };
    await route.fulfill({ status: answer.status ?? 200, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
  return sent;
}

async function openPanel(page: Page, scratch: Scratch, id: string) {
  await page.goto(`${listUrl(scratch)}?task=${id}`);
  const panel = page.getByRole('dialog').filter({ has: page.getByRole('textbox', { name: 'Task title' }) });
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toBeVisible({ timeout: 20_000 });
  return panel;
}

async function children(parentId: string) {
  const { data } = await db().from('tasks').select('title, due_at, description_text, deleted_at').eq('parent_id', parentId).order('rank');
  return data ?? [];
}

test('Summarize shows an AI summary above the activity, with copy', async ({ page, scratch, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const [id] = await seedTasks(scratch, [{ title: 'Launch pricing page', status: 'In progress' }]);
  const sent = await mockAi(page, { summarize: { body: { text: 'Pricing page is in progress.\n- Copy approved\n- Waiting on design' } } });
  const panel = await openPanel(page, scratch, id!);

  await panel.getByRole('button', { name: 'Summarize', exact: true }).click();
  const card = panel.getByRole('region', { name: 'AI summary' });
  await expect(card).toContainText('Pricing page is in progress.');
  await expect(card).toContainText('Waiting on design');
  expect(sent).toEqual([{ path: 'summarize', body: { task_id: id } }]);

  await card.getByRole('button', { name: 'Copy summary' }).click();
  await expect(page.getByText('Copied to clipboard')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Copy approved');

  await card.getByRole('button', { name: 'Dismiss summary' }).click();
  await expect(card).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Summarize', exact: true })).toBeVisible();
});

test('a friendly message when AI is not configured, and errors offer a retry', async ({ page, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Unconfigured' }]);
  await mockAi(page, { summarize: { status: 503, body: { error: 'AI is not configured', code: 'not_configured' } } });
  const panel = await openPanel(page, scratch, id!);
  await panel.getByRole('button', { name: 'Summarize', exact: true }).click();
  const card = panel.getByRole('region', { name: 'AI summary' });
  await expect(card).toContainText('Orbit AI is not set up on this server yet');
  await expect(card.getByRole('button', { name: 'Try again' })).toHaveCount(0);

  await page.unrouteAll();
  await mockAi(page, { summarize: { status: 429, body: { error: 'Your workspace has used all of today’s AI requests. They reset at midnight UTC.', code: 'rate_limited' } } });
  await card.getByRole('button', { name: 'Dismiss summary' }).click();
  await panel.getByRole('button', { name: 'Summarize', exact: true }).click();
  await expect(card).toContainText('reset at midnight UTC');
  await expect(card.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('Status report from the list menu opens a dialog with copy', async ({ page, scratch }) => {
  await seedTasks(scratch, [{ title: 'Something' }]);
  const sent = await mockAi(page, { summarize: { body: { text: 'Summary:\n- Two tasks moved to Done.' } } });
  await page.goto(listUrl(scratch));
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Status report…' }).click();
  const dialog = page.getByRole('dialog', { name: /Status report/ });
  await expect(dialog).toContainText('Two tasks moved to Done.');
  await expect(dialog.getByRole('button', { name: 'Copy' })).toBeEnabled();
  expect(sent).toEqual([{ path: 'summarize', body: { node_id: scratch.listId } }]);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('Break into subtasks creates the ticked suggestions, and Undo removes them', async ({ page, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Run the offsite' }]);
  await mockAi(page, {
    breakdown: {
      body: { items: [{ title: 'Book a venue', due_in_days: 3 }, { title: 'Send invites', notes: 'Include the agenda' }, { title: 'Order swag' }] },
    },
  });
  const panel = await openPanel(page, scratch, id!);
  await panel.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Break into subtasks…' }).click();

  const dialog = page.getByRole('dialog', { name: 'Break into subtasks' });
  await expect(dialog.getByRole('checkbox')).toHaveCount(3);
  await expect(dialog).toContainText('Due in 3 days');
  await dialog.getByRole('checkbox', { name: /Order swag/ }).uncheck();
  await dialog.getByRole('button', { name: 'Add 2 subtasks' }).click();
  await expect(dialog).toHaveCount(0);

  await expect(panel.getByText('Book a venue')).toBeVisible();
  // Undo while its toast is up (6s); trashed rows keep their fields, so they are checked after.
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect.poll(async () => (await children(id!)).map((t) => `${t.title}:${!!t.deleted_at}`)).toEqual(['Book a venue:true', 'Send invites:true']);
  const [venue, invites] = await children(id!);
  expect(venue!.due_at?.slice(0, 10)).toBe(dayISO(3).slice(0, 10));
  expect(invites!.description_text).toBe('Include the agenda');
});

test('Plan with AI fills an empty list', async ({ page, scratch }) => {
  const sent = await mockAi(page, { breakdown: { body: { items: [{ title: 'Draft the brief' }, { title: 'Pick a launch date', due_in_days: 7 }] } } });
  await page.goto(listUrl(scratch));
  await page.getByRole('button', { name: 'Plan with AI' }).click();
  const dialog = page.getByRole('dialog', { name: 'Plan with AI' });
  await expect(dialog.getByRole('button', { name: 'Suggest tasks' })).toBeDisabled();
  await dialog.getByRole('textbox', { name: 'Goal' }).fill('Launch the spring campaign');
  await dialog.getByRole('button', { name: 'Suggest tasks' }).click();
  await dialog.getByRole('button', { name: 'Add 2 tasks' }).click();
  await expect(dialog).toHaveCount(0);
  expect(sent).toEqual([{ path: 'breakdown', body: { goal: 'Launch the spring campaign', list_id: scratch.listId } }]);
  await expect(page.getByText('Draft the brief')).toBeVisible();
  await expect(page.getByText('Pick a launch date')).toBeVisible();
});

test('a task that is gone says so instead of "not set up"', async ({ page, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Soon gone' }]);
  await mockAi(page, { summarize: { status: 404, body: { error: 'This task was deleted or you no longer have access to it.', code: 'not_found' } } });
  const panel = await openPanel(page, scratch, id!);
  await panel.getByRole('button', { name: 'Summarize', exact: true }).click();
  const card = panel.getByRole('region', { name: 'AI summary' });
  await expect(card).toContainText('deleted or you no longer have access');
  await expect(card).not.toContainText('not set up');
});

test('Plan with AI keeps the goal editable to suggest again', async ({ page, scratch }) => {
  const sent = await mockAi(page, { breakdown: { body: { items: [{ title: 'Draft the brief' }] } } });
  await page.goto(listUrl(scratch));
  await page.getByRole('button', { name: 'Plan with AI' }).click();
  const dialog = page.getByRole('dialog', { name: 'Plan with AI' });
  const goal = dialog.getByRole('textbox', { name: 'Goal' });
  await goal.fill('Launch the campaign');
  await goal.press('ControlOrMeta+Enter');
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  await goal.fill('Launch the campaign in Europe');
  await dialog.getByRole('button', { name: 'Suggest again' }).click();
  await expect.poll(() => sent.map((s) => s.body.goal)).toEqual(['Launch the campaign', 'Launch the campaign in Europe']);
});

test('a guest who can comment can summarize but not break down or plan', async ({ browser, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Client review' }]);
  const { error } = await db().from('access_grants').insert({ workspace_id: scratch.workspaceId, node_id: scratch.spaceId, user_id: USERS.casey.id, perm: 2 });
  expect(error).toBeNull();
  const casey = await pageAs(browser, 'casey');
  await mockAi(casey, { summarize: { body: { text: 'Waiting on the client.' } } });
  const panel = await openPanel(casey, scratch, id!);
  await panel.getByRole('button', { name: 'Summarize', exact: true }).click();
  await expect(panel.getByRole('region', { name: 'AI summary' })).toContainText('Waiting on the client.');
  await expect(panel.getByRole('button', { name: 'More actions' })).toHaveCount(0);
  await casey.context().close();
});
