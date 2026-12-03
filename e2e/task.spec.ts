/**
 * The task panel and the full task page: opening and closing, every property, the description,
 * subtasks, checklists, dependencies, attachments, the activity feed and comments, and what a guest
 * with comment access sees. Each test works in its own scratch space (see support/test.ts).
 */
import { writeFile, mkdir } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';

import { expect, listUrl, pageAs, test } from './support/test';
import { db, scratchList, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS } from './support/env';

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const SHOTS = 'test-results';

async function shot(page: Page, name: string) {
  await page.waitForTimeout(250);
  const image = await page.screenshot({ path: `${SHOTS}/qa-task-${name}.png` });
  // Other runs clear test-results; QA_SHOTS_DIR keeps a copy for reviewing them afterwards.
  if (process.env.QA_SHOTS_DIR) await writeFile(`${process.env.QA_SHOTS_DIR}/qa-task-${name}.png`, image);
}

/** Opens the task in the side panel over its list and waits for it to paint. */
async function openPanel(page: Page, scratch: Scratch, id: string): Promise<Locator> {
  await page.goto(`${listUrl(scratch)}?task=${id}`);
  const panel = page.getByRole('dialog');
  // A cold dev-server load under a dozen parallel runs can take a while.
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toBeVisible({ timeout: 20_000 });
  // The description editor only mounts once the full record is in.
  await expect(panel.getByRole('textbox', { name: 'Task description' })).toBeVisible();
  return panel;
}

/** Today plus n days as the YYYY-MM-DD key Orbit stores all-day dates under (alex's zone is the machine's). */
function dayKey(offset: number): string {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + offset)).toISOString().slice(0, 10);
}
const dayISOFromKey = (key: string) => `${key}T00:00:00.000Z`;
/** "Fri, Oct 9" style, as the repeat preview prints a day. */
function formatDay(key: string): string {
  const d = new Date(`${key}T00:00:00Z`);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const prop = (panel: Locator, label: string) => panel.getByRole('group', { name: label, exact: true });

async function pickOption(page: Page, name: string | RegExp) {
  await page.getByRole('option', { name }).first().click();
}

async function seedOne(scratch: Scratch, title: string, extra: Parameters<typeof seedTasks>[1][number] = { title }) {
  const [id] = await seedTasks(scratch, [{ status: 'To do', ...extra, title }]);
  return id!;
}

async function comments(taskId: string) {
  const { data, error } = await db().from('comments').select('*').eq('task_id', taskId).order('created_at');
  if (error) throw error;
  return data as { id: string; body_text: string; parent_id: string | null; assignee_id: string | null; resolved_at: string | null; deleted_at: string | null; mentions: string[]; edited_at: string | null }[];
}

/** A list inside the seeded Marketing space (where Casey is a guest with comment access). */
async function marketingList(label: string): Promise<{ listId: string; spaceId: string; cleanup: () => Promise<void> }> {
  const { data: space, error } = await db().from('nodes').select('id, workspace_id').eq('kind', 'space').eq('name', 'Marketing').single();
  if (error) throw error;
  const { data: list, error: e2 } = await db()
    .from('nodes')
    .insert({ workspace_id: space.workspace_id, parent_id: space.id, kind: 'list', name: `E2E ${label} ${Math.random().toString(36).slice(2, 6)}`, rank: 'z' + Date.now().toString(36), created_by: USERS.alex.id })
    .select('id')
    .single();
  if (e2) throw e2;
  return { listId: list.id, spaceId: space.id, cleanup: async () => void (await db().from('nodes').delete().eq('id', list.id)) };
}

// The dev server is shared and now and then restarts under parallel runs; wait for it rather than
// failing on a refused connection.
test.beforeEach(async ({ request }) => {
  await expect
    .poll(async () => (await request.get('/', { timeout: 5000 }).catch(() => null))?.ok() ?? false, { timeout: 60_000, intervals: [1000] })
    .toBe(true);
});

// ---------------------------------------------------------------------------------------------
// Known bugs (regressions)
// ---------------------------------------------------------------------------------------------

test('a sent comment empties the composer and leaves no draft behind', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Composer clears');
  const panel = await openPanel(page, scratch, id);
  const composer = panel.getByRole('textbox', { name: 'Comment' });
  await composer.click();
  await page.keyboard.type('First thought');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect(panel.getByRole('article', { name: 'Comment by You' })).toContainText('First thought');
  // Stays empty once the server has answered (it used to come back after the insert finished).
  await expect.poll(async () => (await comments(id)).length).toBe(1);
  await page.waitForTimeout(500);
  await expect(composer).toHaveText('');
  await expect(panel.getByRole('button', { name: 'Send comment' })).toBeDisabled();

  // The Send button path, then reopening the task: no stale draft comes back.
  await composer.click();
  await page.keyboard.type('Second thought');
  await panel.getByRole('button', { name: 'Send comment' }).click();
  await expect.poll(async () => (await comments(id)).map((c) => c.body_text)).toEqual(['First thought', 'Second thought']);
  await page.waitForTimeout(300);
  await expect(composer).toHaveText('');
  await page.reload();
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Comment' })).toHaveText('');
});

test('the mention list opens above the caret instead of covering the composer toolbar', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Mention placement');
  const panel = await openPanel(page, scratch, id);
  const composer = panel.getByRole('textbox', { name: 'Comment' });
  await composer.click();
  const list = page.getByRole('listbox', { name: 'Mention someone' });
  const toolbar = panel.getByRole('toolbar', { name: 'Formatting' });
  // One match (a short list that would fit below) and every match (one that would not).
  for (const query of ['@sa', ' @']) {
    await page.keyboard.type(query);
    await expect(list).toBeVisible();
    await page.waitForTimeout(150);
    const lb = (await list.boundingBox())!;
    const cb = (await composer.boundingBox())!;
    const tb = (await toolbar.boundingBox())!;
    expect(lb.y + lb.height).toBeLessThanOrEqual(cb.y + 1);
    expect(lb.y + lb.height).toBeLessThan(tb.y);
    expect(lb.y).toBeGreaterThanOrEqual(0);
  }
  await shot(page, 'mention-above');
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  // Escape closed the list, not the task.
  await expect(panel).toBeVisible();

  // On a phone (here in the dark) the list stays on screen and above the composer too.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 375, height: 812 });
  await composer.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' @jo');
  await expect(list).toBeVisible();
  await page.waitForTimeout(150);
  const lb = (await list.boundingBox())!;
  const cb = (await composer.boundingBox())!;
  expect(lb.x).toBeGreaterThanOrEqual(0);
  expect(lb.x + lb.width).toBeLessThanOrEqual(375);
  expect(lb.y + lb.height).toBeLessThanOrEqual(cb.y + 1);
  await shot(page, 'mention-above-375-dark');
  await page.keyboard.press('Enter');
  await expect(composer.locator('.mention')).toHaveText('@Jordan Patel');
});

test('the description editor keeps its mention list below the caret when there is room', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Description mention');
  const panel = await openPanel(page, scratch, id);
  const description = panel.getByRole('textbox', { name: 'Task description' });
  await description.click();
  await page.keyboard.type('Ask @sa');
  const list = page.getByRole('listbox', { name: 'Mention someone' });
  await expect(list).toBeVisible();
  await page.waitForTimeout(150);
  const lb = (await list.boundingBox())!;
  const db_ = (await description.boundingBox())!;
  expect(lb.y).toBeGreaterThan(db_.y);
  await page.keyboard.press('Enter');
  await expect(description.locator('.mention')).toHaveText('@Sam Lee');
});

// ---------------------------------------------------------------------------------------------
// Opening, closing, full page
// ---------------------------------------------------------------------------------------------

test('opens from a list row, closes with Escape and the overlay, and opens as a full page', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Open me');
  const { number } = await taskRow(id);
  await page.goto(listUrl(scratch));
  await page.getByRole('row').filter({ hasText: 'Open me' }).getByText('Open me', { exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]task=${id}`));
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue('Open me');
  await expect(panel.getByRole('button', { name: `Task ${scratch.prefix}-${number}. Copy ID` })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(page).not.toHaveURL(/task=/);

  // Back reopens it (the panel lives in the URL).
  await page.goBack();
  await expect(panel).toBeVisible();

  // A click on the dimmed page beside the sheet closes it.
  await page.mouse.click(120, 500);
  await expect(panel).toBeHidden();

  // Escape inside the title cancels the edit but keeps the task open.
  await page.goto(`${listUrl(scratch)}?task=${id}`);
  await panel.getByRole('textbox', { name: 'Task title' }).click();
  await page.keyboard.press('Escape');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  // Full page and back.
  await page.goto(`${listUrl(scratch)}?task=${id}`);
  await panel.getByRole('button', { name: 'Open full page' }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${scratch.slug}/t/${scratch.prefix}-${number}$`));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Task title' })).toHaveValue('Open me');
  await expect(page).toHaveTitle(new RegExp(`${scratch.prefix}-${number} Open me`));
  await page.goBack();
  await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Task title' })).toHaveValue('Open me');

  // A direct link works too, and an unknown number says so.
  await page.goto(`/w/${scratch.slug}/t/${scratch.prefix}-${number}`);
  await expect(page.getByRole('textbox', { name: 'Task title' })).toHaveValue('Open me');
  await page.goto(`/w/${scratch.slug}/t/${scratch.prefix}-999999`);
  await expect(page.getByText('This task was deleted or you no longer have access')).toBeVisible();
});

test('on the full page a subtask opens over it, its parent link comes back, and links copy', async ({ page, scratch, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const id = await seedOne(scratch, 'Page parent');
  const [sub] = await seedTasks(scratch, [{ title: 'Page child', status: 'To do', parent: id, rank: 'b0' }]);
  const { number } = await taskRow(id);
  await page.goto(`/w/${scratch.slug}/t/${scratch.prefix}-${number}`);
  await expect(page.getByRole('textbox', { name: 'Task title' })).toHaveValue('Page parent');
  await page.getByRole('region', { name: 'Subtasks' }).getByRole('button', { name: /Page child/ }).click();
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue('Page child');
  await expect(page).toHaveURL(new RegExp(`task=${sub}`));
  // "Subtask of" names the page's own task: the panel gives way to the page instead of repeating it.
  await panel.getByRole('button', { name: /Subtask of.*Page parent/ }).click();
  await expect(panel).toBeHidden();
  await expect(page).not.toHaveURL(/task=/);
  await expect(page.getByRole('textbox', { name: 'Task title' })).toHaveValue('Page parent');

  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByText('Link copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/w/${scratch.slug}/t/${scratch.prefix}-${number}$`));
  await page.getByRole('button', { name: `Task ${scratch.prefix}-${number}. Copy ID` }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`${scratch.prefix}-${number}`);

  // Mark complete works the same on the page.
  await page.getByRole('button', { name: 'Mark complete' }).click();
  await expect.poll(async () => (await taskRow(id)).status_id).toBe(scratch.statuses['Done']);
});

test('title rename, status pill and Mark complete', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Rename me');
  const panel = await openPanel(page, scratch, id);
  const title = panel.getByRole('textbox', { name: 'Task title' });
  await title.fill('Renamed   task');
  await title.press('Enter');
  await expect.poll(async () => (await taskRow(id)).title).toBe('Renamed task');
  await expect(title).toHaveValue('Renamed task');
  await expect(page.getByRole('row').filter({ hasText: 'Renamed task' })).toBeVisible();

  // Escape abandons an edit.
  await title.fill('Not this');
  await title.press('Escape');
  await expect(title).toHaveValue('Renamed task');
  expect((await taskRow(id)).title).toBe('Renamed task');

  await panel.getByRole('button', { name: /^Status: To do/ }).click();
  await pickOption(page, 'In progress');
  await expect.poll(async () => (await taskRow(id)).status_id).toBe(scratch.statuses['In progress']);
  await expect(panel.getByRole('button', { name: /^Status: In progress/ })).toBeVisible();

  await panel.getByRole('button', { name: 'Mark complete' }).click();
  await expect.poll(async () => (await taskRow(id)).status_id).toBe(scratch.statuses['Done']);
  await expect(panel.getByRole('button', { name: 'Completed' })).toHaveAttribute('aria-pressed', 'true');
  await expect(prop(panel, 'Completed')).toBeVisible();
  await shot(page, 'panel-completed');

  // And back to the first open status.
  await panel.getByRole('button', { name: 'Completed' }).click();
  await expect.poll(async () => (await taskRow(id)).status_id).toBe(scratch.statuses['To do']);
});

test('the More menu: duplicate, make a subtask and back, archive, move and delete', async ({ page, scratch }) => {
  const tag = Math.random().toString(36).slice(2, 6);
  const [id, parent] = await seedTasks(scratch, [
    { title: `Menu task ${tag}`, status: 'In progress', priority: 2 },
    { title: `Menu parent ${tag}`, status: 'To do' },
  ]);
  const { data: other, error } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name: `Menu target ${tag}`, rank: 'b0', created_by: USERS.alex.id })
    .select('id, name')
    .single();
  if (error) throw error;
  const panel = await openPanel(page, scratch, id!);
  const more = async (item: string) => {
    await panel.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };

  await more('Duplicate');
  const copies = async () => (await db().from('tasks').select('id, title, priority, status_id').eq('title', `Menu task ${tag} (copy)`)).data ?? [];
  await expect.poll(async () => (await copies()).length).toBe(1);
  expect((await copies())[0]).toMatchObject({ priority: 2, status_id: scratch.statuses['In progress'] });
  await expect(page.getByRole('row').filter({ hasText: `Menu task ${tag} (copy)` })).toBeVisible();

  await more('Make subtask of…');
  await page.getByPlaceholder('Make it a subtask of…').fill(`Menu parent ${tag}`);
  await page.getByRole('option', { name: new RegExp(`Menu parent ${tag}`) }).click();
  await expect.poll(async () => (await taskRow(id!)).parent_id).toBe(parent);
  await expect(panel.getByRole('button', { name: new RegExp(`Subtask of.*Menu parent ${tag}`) })).toBeVisible();
  await more('Convert to top-level task');
  await expect.poll(async () => (await taskRow(id!)).parent_id).toBeNull();

  await more('Archive');
  await expect.poll(async () => (await taskRow(id!)).archived_at).not.toBeNull();
  const banner = panel.getByRole('status').filter({ hasText: 'This task is archived' });
  await expect(banner).toBeVisible();
  await shot(page, 'panel-archived');
  await banner.getByRole('button', { name: 'Unarchive' }).click();
  await expect.poll(async () => (await taskRow(id!)).archived_at).toBeNull();
  await expect(banner).toBeHidden();

  await more('Move to list…');
  await page.getByPlaceholder('Search lists…').fill(other.name);
  await page.getByRole('option', { name: new RegExp(other.name) }).click();
  await expect.poll(async () => (await taskRow(id!)).list_id).toBe(other.id);
  await expect(panel.getByRole('navigation', { name: 'Task location' })).toContainText(other.name);

  // Delete closes the panel and offers Undo.
  await more('Delete');
  await expect(panel).toBeHidden();
  await expect.poll(async () => (await taskRow(id!)).deleted_at).not.toBeNull();
  await page.locator('[data-sonner-toast]').filter({ hasText: 'Task moved to Trash' }).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await taskRow(id!)).deleted_at).toBeNull();
});

// ---------------------------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------------------------

test('every property row edits the task', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Property task');
  const { data: group, error } = await db().from('list_groups').insert({ workspace_id: scratch.workspaceId, list_id: scratch.listId, name: 'Phase one', color: '#10b981' }).select('id').single();
  if (error) throw error;
  const { data: other, error: e2 } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name: `Second list ${Date.now().toString(36)}`, rank: 'b0', created_by: USERS.alex.id })
    .select('id, name')
    .single();
  if (e2) throw e2;
  const panel = await openPanel(page, scratch, id);

  // Assignees: several people, then one removed.
  await prop(panel, 'Assignees').getByRole('button').click();
  await pickOption(page, /Sam Lee/);
  await pickOption(page, /Jordan Patel/);
  await page.keyboard.press('Escape');
  await expect.poll(async () => [...(await taskRow(id)).assignee_ids].sort()).toEqual([USERS.sam.id, USERS.jordan.id].sort());
  await expect(panel).toBeVisible();
  await prop(panel, 'Assignees').getByRole('button').click();
  await pickOption(page, /Jordan Patel/);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await taskRow(id)).assignee_ids).toEqual([USERS.sam.id]);
  await expect(prop(panel, 'Assignees')).toContainText('Sam Lee');

  // Dates: a quick pick, then typed text.
  await prop(panel, 'Due date').getByRole('button').first().click();
  await page.getByRole('button', { name: /^Tomorrow/ }).click();
  await expect.poll(async () => (await taskRow(id)).due_at?.slice(0, 10)).toBe(dayKey(1));
  await expect(prop(panel, 'Due date')).toContainText('Tomorrow');
  await prop(panel, 'Start date').getByRole('button').first().click();
  await page.getByPlaceholder('Type a date: next fri 3pm').fill('today');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await taskRow(id)).start_at?.slice(0, 10)).toBe(dayKey(0));
  await expect(prop(panel, 'Start date')).toContainText('Today');

  // Priority.
  await prop(panel, 'Priority').getByRole('button').click();
  await pickOption(page, 'High');
  await expect.poll(async () => (await taskRow(id)).priority).toBe(2);
  await expect(prop(panel, 'Priority')).toContainText('High');

  // Tags, created on the spot.
  const tagName = `qa-${Math.random().toString(36).slice(2, 6)}`;
  await prop(panel, 'Tags').getByRole('button').click();
  await page.getByPlaceholder('Search or create a tag…').fill(tagName);
  await pickOption(page, `Create “${tagName}”`);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await taskRow(id)).tag_ids.length).toBe(1);
  await expect(prop(panel, 'Tags')).toContainText(tagName);

  // Estimate and points.
  await prop(panel, 'Time estimate').getByRole('button').click();
  await prop(panel, 'Time estimate').getByRole('textbox').fill('1h30m');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await taskRow(id)).estimate_min).toBe(90);
  await expect(prop(panel, 'Time estimate')).toContainText('1h 30m');
  await prop(panel, 'Sprint points').getByRole('button').click();
  await prop(panel, 'Sprint points').getByRole('textbox').fill('5');
  await page.keyboard.press('Enter');
  await expect.poll(async () => Number((await taskRow(id)).points)).toBe(5);

  // Group (the list has one).
  await prop(panel, 'Group').getByRole('button').click();
  await pickOption(page, 'Phase one');
  await expect.poll(async () => (await taskRow(id)).group_id).toBe(group.id);
  await expect(prop(panel, 'Group')).toContainText('Phase one');
  await shot(page, 'panel-properties');

  // Move to another list: the panel stays on the task.
  await prop(panel, 'List').getByRole('button').click();
  await page.getByPlaceholder('Search lists…').fill(other.name);
  await pickOption(page, new RegExp(other.name));
  await expect.poll(async () => (await taskRow(id)).list_id).toBe(other.id);
  await expect(prop(panel, 'List')).toContainText(other.name);
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue('Property task');

  // Hide empty fields keeps only what has a value.
  await panel.getByRole('switch', { name: 'Hide empty fields' }).click();
  await expect(prop(panel, 'Repeat')).toBeHidden();
  await expect(prop(panel, 'Priority')).toBeVisible();
  await panel.getByRole('button', { name: /^Show \d+ hidden$/ }).click();
  await expect(prop(panel, 'Repeat')).toBeVisible();

  // A date can be cleared again.
  await prop(panel, 'Due date').getByRole('button').first().click();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect.poll(async () => (await taskRow(id)).due_at).toBeNull();
});

async function addCustomField(page: Page, panel: Locator, type: string, name: string) {
  await panel.getByRole('button', { name: 'Add field' }).click();
  const dialog = page.getByRole('dialog', { name: 'New custom field' });
  await dialog.getByRole('button', { name: type, exact: true }).click();
  await dialog.getByPlaceholder(type).fill(name);
  await dialog.getByRole('button', { name: 'Create field' }).click();
  await expect(dialog).toBeHidden();
  const { data: field } = await db().from('custom_fields').select('id').eq('name', name).single();
  return field!.id as string;
}

test('a custom field added from the panel can be filled in', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Custom field task');
  const panel = await openPanel(page, scratch, id);
  const name = `Vendor ${Math.random().toString(36).slice(2, 5)}`;
  const fieldId = await addCustomField(page, panel, 'Text', name);
  const row = prop(panel, name);
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: new RegExp(`^${name}: empty`) }).click();
  await row.getByRole('textbox').fill('Acme Supplies');
  await page.keyboard.press('Enter');
  await expect.poll(async () => ((await taskRow(id)).custom as Record<string, unknown>)[fieldId]).toBe('Acme Supplies');
  await expect(row).toContainText('Acme Supplies');
  // Its label opens the field's settings.
  await row.getByRole('button', { name, exact: true }).click();
  await expect(page.getByRole('dialog', { name: `Edit “${name}”` })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: `Edit “${name}”` })).toBeHidden();
  await expect(panel).toBeVisible();
});

// FieldCell (src/features/fields/FieldCell.tsx, not this area) matches the built-in "Task ID"
// field (type 'number') before custom fields, so a custom Number field shows the task's ID and
// cannot be edited. See sharedChangesNeeded in the task-area report.
test('a custom Number field is editable in the panel', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Number field task');
  const panel = await openPanel(page, scratch, id);
  const name = `Budget ${Math.random().toString(36).slice(2, 5)}`;
  const fieldId = await addCustomField(page, panel, 'Number', name);
  const row = prop(panel, name);
  await row.getByRole('button', { name: new RegExp(`^${name}: empty`) }).click();
  await row.getByRole('textbox').fill('42');
  await page.keyboard.press('Enter');
  await expect.poll(async () => ((await taskRow(id)).custom as Record<string, unknown>)[fieldId]).toBe(42);
});

test('watchers: follow and unfollow, as the creator and as another member', async ({ page, browser, scratch }) => {
  const id = await seedOne(scratch, 'Watch me');
  const panel = await openPanel(page, scratch, id);
  const watchers = prop(panel, 'Watchers');
  // The creator follows their own task.
  await expect.poll(async () => (await taskRow(id)).watcher_ids).toContain(USERS.alex.id);
  await watchers.getByRole('button', { name: 'Unfollow' }).click();
  await expect.poll(async () => (await taskRow(id)).watcher_ids).not.toContain(USERS.alex.id);
  await expect(watchers.getByRole('button', { name: 'Follow' })).toHaveAttribute('aria-pressed', 'false');
  await watchers.getByRole('button', { name: 'Follow' }).click();
  await expect.poll(async () => (await taskRow(id)).watcher_ids).toContain(USERS.alex.id);

  // Adding someone else through the picker.
  await watchers.getByRole('button', { name: /^Watchers: \d+\. Edit$/ }).click();
  await pickOption(page, /Jordan Patel/);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await taskRow(id)).watcher_ids).toContain(USERS.jordan.id);

  const sam = await pageAs(browser, 'sam');
  const samPanel = await openPanel(sam, scratch, id);
  await prop(samPanel, 'Watchers').getByRole('button', { name: 'Follow' }).click();
  await expect.poll(async () => (await taskRow(id)).watcher_ids).toContain(USERS.sam.id);
  await expect(prop(samPanel, 'Watchers').getByRole('button', { name: 'Unfollow' })).toBeVisible();
  await prop(samPanel, 'Watchers').getByRole('button', { name: 'Unfollow' }).click();
  await expect.poll(async () => (await taskRow(id)).watcher_ids).not.toContain(USERS.sam.id);
  // Jordan's follow survived both of Sam's changes.
  expect((await taskRow(id)).watcher_ids).toContain(USERS.jordan.id);
  await sam.context().close();
});

// ---------------------------------------------------------------------------------------------
// Repeat
// ---------------------------------------------------------------------------------------------

test('repeat presets and a custom rule, with the dates they will produce', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Repeat me', { title: 'Repeat me', due: dayISOFromKey(dayKey(0)) });
  const panel = await openPanel(page, scratch, id);
  await prop(panel, 'Repeat').getByRole('button', { name: 'Set up repeat' }).click();
  const editor = page.getByRole('dialog').filter({ hasText: 'Create the next task' });
  await expect(editor).toBeVisible();

  await editor.getByRole('radio', { name: 'Daily' }).check();
  await expect(editor.getByText(/^Next: /)).toContainText(formatDay(dayKey(1)));
  await shot(page, 'repeat-daily');

  await editor.getByRole('radio', { name: 'Custom…' }).check();
  await editor.getByRole('spinbutton', { name: 'Interval' }).fill('2');
  await editor.getByRole('combobox', { name: 'Unit' }).selectOption('week');
  // Mondays and Thursdays.
  for (const day of ['Monday', 'Thursday']) {
    const b = editor.getByRole('button', { name: day, exact: true });
    if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
  }
  for (const day of ['Tuesday', 'Wednesday', 'Friday', 'Saturday', 'Sunday']) {
    const b = editor.getByRole('button', { name: day, exact: true });
    if ((await b.getAttribute('aria-pressed')) === 'true') await b.click();
  }
  await expect(editor.getByText(/every 2 weeks/i).first()).toBeVisible();
  await expect(editor.getByText(/^Next: /)).toBeVisible();
  // Ends after 3 times.
  await editor.getByRole('button', { name: 'After' }).click();
  await editor.getByRole('spinbutton', { name: 'Number of times' }).fill('3');
  await expect(editor.getByText(/^Next: /)).toHaveText(/^Next: [^·]+ · [^·]+$/);
  await shot(page, 'repeat-custom');
  await editor.getByRole('button', { name: 'Repeat', exact: true }).click();
  await expect.poll(async () => (await taskRow(id)).recurrence).toMatchObject({ freq: 'week', interval: 2, weekdays: [1, 4], count: 3, mode: 'on_complete' });
  await expect(prop(panel, 'Repeat')).toContainText(/every 2 weeks/i);

  // Monthly on the last day, then removed.
  await prop(panel, 'Repeat').getByRole('button').click();
  await editor.getByRole('combobox', { name: 'Unit' }).selectOption('month');
  await editor.getByRole('radio', { name: 'On the last day' }).check();
  await editor.getByRole('button', { name: 'Never' }).click();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await taskRow(id)).recurrence).toMatchObject({ freq: 'month', monthday: -1 });
  await prop(panel, 'Repeat').getByRole('button').click();
  await editor.getByRole('button', { name: 'Remove' }).click();
  await expect.poll(async () => (await taskRow(id)).recurrence).toBeNull();
  await expect(prop(panel, 'Repeat')).toContainText('Doesn’t repeat');

  // On a phone, in the dark: the whole editor fits on screen and its buttons stay reachable.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 375, height: 812 });
  await prop(panel, 'Repeat').getByRole('button').click();
  await editor.getByRole('radio', { name: 'Custom…' }).check();
  await editor.getByRole('combobox', { name: 'Unit' }).selectOption('week');
  const box = (await editor.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await editor.getByRole('button', { name: 'Repeat', exact: true }).scrollIntoViewIfNeeded();
  await expect(editor.getByRole('button', { name: 'Repeat', exact: true })).toBeInViewport();
  await shot(page, 'repeat-custom-375-dark');
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
});

test('completing a recurring task creates the next occurrence', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Water the plants', { title: 'Water the plants', due: dayISOFromKey(dayKey(0)) });
  // No Realtime for this page: the next occurrence must show up without it.
  await page.routeWebSocket(/\/realtime\//, () => undefined);
  const panel = await openPanel(page, scratch, id);
  await prop(panel, 'Repeat').getByRole('button', { name: 'Set up repeat' }).click();
  const editor = page.getByRole('dialog').filter({ hasText: 'Create the next task' });
  await editor.getByRole('radio', { name: 'Daily' }).check();
  await editor.getByRole('button', { name: 'Repeat', exact: true }).click();
  await expect.poll(async () => (await taskRow(id)).recurrence).toMatchObject({ freq: 'day', interval: 1 });
  await expect(panel.getByText('Daily').first()).toBeVisible();

  await panel.getByRole('button', { name: 'Mark complete' }).click();
  await expect(page.getByText(/Completed\. The next one is due Tomorrow/)).toBeVisible();
  await expect.poll(async () => (await taskRow(id)).status_id).toBe(scratch.statuses['Done']);
  const next = async () => {
    const { data } = await db().from('tasks').select('id, due_at, status_id, recurrence').eq('list_id', scratch.listId).eq('title', 'Water the plants').neq('id', id);
    return data ?? [];
  };
  await expect.poll(async () => (await next()).length).toBe(1);
  const [spawned] = await next();
  expect(spawned!.due_at!.slice(0, 10)).toBe(dayKey(1));
  expect(spawned!.recurrence).toMatchObject({ freq: 'day' });
  // The list shows the next one straight away (fetched after completing, not left to Realtime).
  await expect(page.getByRole('row').filter({ hasText: 'Water the plants' }).first()).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Description
// ---------------------------------------------------------------------------------------------

const paragraph = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

test('description autosaves, survives a reload and follows a remote edit', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Describe me');
  const panel = await openPanel(page, scratch, id);
  const editor = panel.getByRole('textbox', { name: 'Task description' });
  await editor.click();
  await page.keyboard.type('Steps to reproduce');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- first bullet');
  // Saved without leaving the editor (800ms after typing stops).
  await expect.poll(async () => (await taskRow(id)).description_text, { timeout: 5000 }).toContain('first bullet');
  await expect(panel.getByText('Saved')).toBeVisible();
  await expect(editor.locator('ul li')).toHaveText('first bullet');

  await page.reload();
  const again = page.getByRole('dialog').getByRole('textbox', { name: 'Task description' });
  await expect(again).toContainText('Steps to reproduce');
  await expect(again.locator('ul li')).toHaveText('first bullet');

  // Someone else edits it while this panel is open but not being typed in.
  await page.getByRole('dialog').getByRole('textbox', { name: 'Task title' }).click();
  const { error } = await db().from('tasks').update({ description: paragraph('Rewritten elsewhere'), description_text: 'Rewritten elsewhere' }).eq('id', id);
  if (error) throw error;
  // Over Realtime, which a busy shared stack can slow down.
  await expect(again).toHaveText('Rewritten elsewhere', { timeout: 20_000 });

  // But not while I am typing: my text wins and is saved.
  await again.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' and refined here');
  await db().from('tasks').update({ description: paragraph('Clobber attempt'), description_text: 'Clobber attempt' }).eq('id', id);
  await page.waitForTimeout(600);
  await expect(again).toContainText('and refined here');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect.poll(async () => (await taskRow(id)).description_text).toBe('Rewritten elsewhere and refined here');
});

test('clicking into a description and away saves nothing', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Just looking');
  const listDoc = { type: 'doc', content: [paragraph('Steps').content[0], { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('one').content[0]] }] }] };
  await db().from('tasks').update({ description: listDoc, description_text: 'Steps one' }).eq('id', id);
  const before = (await taskRow(id)).version;
  const panel = await openPanel(page, scratch, id);
  const editor = panel.getByRole('textbox', { name: 'Task description' });
  await editor.getByText('one').click();
  await panel.getByRole('textbox', { name: 'Task title' }).click();
  await page.waitForTimeout(1500);
  // It used to append an empty paragraph after the list, save it and log "updated the description".
  expect((await taskRow(id)).version).toBe(before);
  await expect(panel.getByRole('log', { name: 'Activity feed' })).not.toContainText(/You\b[^·]*description/);
});

// ---------------------------------------------------------------------------------------------
// Subtasks
// ---------------------------------------------------------------------------------------------

test('subtasks: add several, complete one, open one and go back up', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Parent task');
  const panel = await openPanel(page, scratch, id);
  await panel.getByRole('button', { name: 'Break this task into smaller steps' }).click();
  const input = panel.getByPlaceholder('Subtask name, then Enter (Esc to finish)');
  await input.fill('Draft the copy');
  await input.press('Enter');
  await input.fill('Review the copy');
  await input.press('Enter');
  await input.press('Escape');
  const subtasks = async () => {
    const { data } = await db().from('tasks').select('id, title, status_id').eq('parent_id', id).order('rank');
    return data ?? [];
  };
  await expect.poll(async () => (await subtasks()).map((s) => s.title)).toEqual(['Draft the copy', 'Review the copy']);
  const section = panel.getByRole('region', { name: 'Subtasks' });
  await expect(section.getByRole('progressbar', { name: 'Subtasks done' })).toHaveAttribute('aria-valuetext', '0 of 2 done');
  await expect(page.getByRole('row').filter({ hasText: 'Draft the copy' })).toHaveCount(0);

  const first = section.getByRole('listitem').filter({ hasText: 'Draft the copy' });
  await first.getByRole('button', { name: /^Status: To do/ }).click();
  await pickOption(page, 'Done');
  await expect.poll(async () => (await subtasks())[0]!.status_id).toBe(scratch.statuses['Done']);
  await expect(section.getByRole('progressbar', { name: 'Subtasks done' })).toHaveAttribute('aria-valuetext', '1 of 2 done');
  await shot(page, 'panel-subtasks');

  const [, second] = await subtasks();
  await section.getByRole('button', { name: /Review the copy/ }).click();
  await expect(page).toHaveURL(new RegExp(`task=${second!.id}`));
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue('Review the copy');
  await panel.getByRole('button', { name: /Subtask of.*Parent task/ }).click();
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue('Parent task');
});

// ---------------------------------------------------------------------------------------------
// Checklists
// ---------------------------------------------------------------------------------------------

test('checklists: add, rename, check, assign, edit and delete with progress', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Checklist task');
  const panel = await openPanel(page, scratch, id);
  const section = panel.getByRole('region', { name: 'Checklists' });
  await section.getByRole('button', { name: 'Add a checklist to track the steps' }).click();
  const add = section.getByRole('textbox', { name: 'Add a checklist item' });
  await expect(add).toBeFocused();
  for (const item of ['Book the venue', 'Send invites', 'Order food']) {
    await add.fill(item);
    await add.press('Enter');
  }
  const items = async () => {
    const { data } = await db().from('checklist_items').select('id, title, done, assignee_id, checklist_id').eq('task_id', id).order('rank');
    return data ?? [];
  };
  await expect.poll(async () => (await items()).map((i) => i.title)).toEqual(['Book the venue', 'Send invites', 'Order food']);
  const list = section.getByRole('list', { name: 'Checklist' });
  await expect(list.getByRole('listitem')).toHaveCount(3);

  // Rename the checklist.
  await section.getByRole('button', { name: 'Checklist', exact: true }).click();
  await section.getByRole('textbox', { name: 'Checklist name' }).fill('Party prep');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await db().from('checklists').select('name').eq('task_id', id).single()).data?.name).toBe('Party prep');
  const block = section.getByRole('group', { name: 'Party prep' });

  // Tick one off.
  await block.getByRole('checkbox', { name: 'Book the venue' }).click();
  await expect(block.getByRole('progressbar', { name: 'Party prep progress' })).toHaveAttribute('aria-valuetext', '1 of 3 done');
  await expect.poll(async () => (await items())[0]!.done).toBe(true);

  // Give one an owner.
  const invites = block.getByRole('listitem').filter({ hasText: 'Send invites' });
  await invites.hover();
  await invites.getByRole('button', { name: 'Assign item' }).click();
  await pickOption(page, /Sam Lee/);
  await expect.poll(async () => (await items())[1]!.assignee_id).toBe(USERS.sam.id);
  await expect(invites.getByRole('button', { name: 'Assigned to Sam Lee. Change' })).toBeVisible();

  // Edit an item's text.
  await block.getByRole('button', { name: 'Edit “Order food”' }).click();
  await block.getByRole('textbox', { name: 'Item title' }).fill('Order pizza');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await items())[2]!.title).toBe('Order pizza');
  await shot(page, 'panel-checklist');

  // Delete an item, then the whole checklist.
  const pizza = block.getByRole('listitem').filter({ hasText: 'Order pizza' });
  await pizza.hover();
  await pizza.getByRole('button', { name: 'Delete item' }).click();
  await expect.poll(async () => (await items()).length).toBe(2);
  await expect(block.getByRole('progressbar', { name: 'Party prep progress' })).toHaveAttribute('aria-valuetext', '1 of 2 done');
  await block.getByRole('button', { name: 'Party prep actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete checklist' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete checklist' }).or(page.getByRole('dialog', { name: 'Delete this checklist?' }).getByRole('button', { name: 'Delete checklist' })).click();
  await expect.poll(async () => (await db().from('checklists').select('id').eq('task_id', id)).data?.length).toBe(0);
  await expect(section.getByRole('button', { name: 'Add a checklist to track the steps' })).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Dependencies and links
// ---------------------------------------------------------------------------------------------

test('dependencies: waiting on, blocking and linked, then removed', async ({ page, scratch }) => {
  const tag = Math.random().toString(36).slice(2, 7);
  const [id, blocker, waiter, related] = await seedTasks(scratch, [
    { title: `Main ${tag}`, status: 'To do' },
    { title: `Blocker ${tag}`, status: 'To do' },
    { title: `Waiter ${tag}`, status: 'To do' },
    { title: `Related ${tag}`, status: 'Done' },
  ]);
  const panel = await openPanel(page, scratch, id!);
  const section = panel.getByRole('region', { name: 'Dependencies & links' });
  const relations = async () => {
    const { data } = await db().from('task_relations').select('id, from_task_id, to_task_id, kind').or(`from_task_id.eq.${id},to_task_id.eq.${id}`);
    return data ?? [];
  };

  const choose = async (placeholder: string, title: string) => {
    const search = page.getByPlaceholder(placeholder);
    await search.fill(title);
    await page.getByRole('option', { name: new RegExp(title) }).click();
  };

  await section.getByRole('button', { name: 'Waiting on' }).click();
  await choose('Which task must finish first?', `Blocker ${tag}`);
  await expect.poll(relations).toEqual([expect.objectContaining({ from_task_id: blocker, to_task_id: id, kind: 'blocks' })]);
  await expect(section.getByRole('list', { name: 'Waiting on' })).toContainText(`Blocker ${tag}`);
  await expect(section.getByText('Blocked by 1 open task')).toBeVisible();

  await section.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Blocking…' }).click();
  await choose('Which task waits on this one?', `Waiter ${tag}`);
  await expect.poll(async () => (await relations()).length).toBe(2);
  await expect(section.getByRole('list', { name: 'Blocking' })).toContainText(`Waiter ${tag}`);

  await section.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Link a task…' }).click();
  await choose('Link a task…', `Related ${tag}`);
  await expect.poll(async () => (await relations()).length).toBe(3);
  await expect(section.getByRole('list', { name: 'Linked' })).toContainText(`Related ${tag}`);
  expect(await relations()).toContainEqual(expect.objectContaining({ from_task_id: id, to_task_id: waiter, kind: 'blocks' }));
  expect(await relations()).toContainEqual(expect.objectContaining({ from_task_id: id, to_task_id: related, kind: 'relates' }));
  await shot(page, 'panel-dependencies');

  // The other end sees it the other way round.
  await section.getByRole('button', { name: new RegExp(`^To do: .*Blocker ${tag}`) }).click();
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue(`Blocker ${tag}`);
  await expect(panel.getByRole('region', { name: 'Dependencies & links' }).getByRole('list', { name: 'Blocking' })).toContainText(`Main ${tag}`);
  await page.goBack();
  await expect(panel.getByRole('textbox', { name: 'Task title' })).toHaveValue(`Main ${tag}`);

  // Remove each.
  for (const [group, title, what] of [
    ['Linked', `Related ${tag}`, 'links'],
    ['Waiting on', `Blocker ${tag}`, 'dependencies'],
    ['Blocking', `Waiter ${tag}`, 'dependencies'],
  ] as const) {
    const row = section.getByRole('list', { name: group }).getByRole('listitem').filter({ hasText: title });
    await row.hover();
    await row.getByRole('button', { name: `Remove “${title}” from ${what}` }).click();
  }
  await expect.poll(async () => (await relations()).length).toBe(0);
  await expect(section.getByText('No dependencies yet. Add one:')).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------------------------

async function attachmentFiles(page: Page) {
  const dir = test.info().outputPath('files');
  await mkdir(dir, { recursive: true });
  const txt = `${dir}/notes.txt`;
  await writeFile(txt, 'Meeting notes\nline two\n');
  // A real PNG: a corner of the page itself.
  const png = `${dir}/diagram.png`;
  await writeFile(png, await page.screenshot({ clip: { x: 0, y: 0, width: 120, height: 80 } }));
  return { txt, png };
}

async function attachmentRows(taskId: string) {
  const { data } = await db().from('attachments').select('id, name, storage_path, size').eq('task_id', taskId).order('name');
  return data ?? [];
}

test('attachments: upload shows a tile per file, delete removes one', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Attach here');
  const panel = await openPanel(page, scratch, id);
  const { txt, png } = await attachmentFiles(page);
  const section = panel.getByRole('region', { name: 'Attachments' });
  await section.locator('input[type=file]').setInputFiles([txt, png]);
  await expect.poll(async () => (await attachmentRows(id)).map((r) => r.name)).toEqual(['diagram.png', 'notes.txt']);
  const tiles = section.getByRole('listitem');
  await expect(tiles).toHaveCount(2);
  await expect(section.getByRole('heading', { name: /Attachments\s*2/ })).toBeVisible();
  await expect(tiles.filter({ hasText: 'notes.txt' })).toContainText(/\d+ B/);
  await tiles.first().scrollIntoViewIfNeeded();
  await shot(page, 'panel-attachments');

  const notes = tiles.filter({ hasText: 'notes.txt' });
  await notes.hover();
  await notes.getByRole('button', { name: 'Delete notes.txt' }).click();
  await page.getByRole('button', { name: 'Delete file' }).click();
  await expect.poll(async () => (await attachmentRows(id)).map((r) => r.name)).toEqual(['diagram.png']);
  await expect(tiles).toHaveCount(1);
});

// Regression: uploads used to delete the file they had just stored (the insert's empty answer was
// taken for a failure), so thumbnails, previews and downloads found nothing.
test('attachments: the stored file backs the thumbnail, preview and download', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Attach and open');
  const panel = await openPanel(page, scratch, id);
  const { txt, png } = await attachmentFiles(page);
  const section = panel.getByRole('region', { name: 'Attachments' });
  await section.locator('input[type=file]').setInputFiles([txt, png]);
  await expect.poll(async () => (await attachmentRows(id)).length).toBe(2);
  const folder = (await attachmentRows(id))[0]!.storage_path.split('/').slice(0, 2).join('/');
  await expect.poll(async () => (await db().storage.from('attachments').list(folder)).data?.length ?? 0).toBe(2);

  // Thumbnails load only once their tile scrolls into view, and the section sits below the fold.
  await section.getByRole('button', { name: 'Preview diagram.png' }).scrollIntoViewIfNeeded();
  const thumb = section.getByRole('button', { name: 'Preview diagram.png' }).locator('img');
  await expect.poll(async () => thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { timeout: 10_000 }).toBeGreaterThan(0);

  await section.getByRole('button', { name: 'Preview diagram.png' }).click();
  const preview = page.getByRole('dialog', { name: 'diagram.png' });
  await expect(preview.getByRole('img', { name: 'diagram.png' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();

  const notes = section.getByRole('listitem').filter({ hasText: 'notes.txt' });
  await notes.hover();
  const download = page.waitForEvent('download');
  await notes.getByRole('button', { name: 'Download notes.txt' }).click();
  expect((await download).suggestedFilename()).toBe('notes.txt');

  // Deleting a file removes what was stored too.
  await notes.hover();
  await notes.getByRole('button', { name: 'Delete notes.txt' }).click();
  await page.getByRole('button', { name: 'Delete file' }).click();
  await expect.poll(async () => (await db().storage.from('attachments').list(folder)).data?.length ?? 0).toBe(1);
});

// ---------------------------------------------------------------------------------------------
// Activity and comments
// ---------------------------------------------------------------------------------------------

test('the activity feed reads changes as sentences', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Track my changes');
  // Without Realtime: my own changes still reach the feed (it used to wait for the broadcast).
  await page.routeWebSocket(/\/realtime\//, () => undefined);
  const panel = await openPanel(page, scratch, id);
  await panel.getByRole('button', { name: /^Status: To do/ }).click();
  await pickOption(page, 'In progress');
  await prop(panel, 'Assignees').getByRole('button').click();
  await pickOption(page, /Sam Lee/);
  await page.keyboard.press('Escape');
  await prop(panel, 'Due date').getByRole('button').first().click();
  await page.getByRole('button', { name: /^Tomorrow/ }).click();
  await prop(panel, 'Priority').getByRole('button').click();
  await pickOption(page, 'Urgent');
  await expect.poll(async () => (await taskRow(id)).priority).toBe(1);

  const feed = panel.getByRole('log', { name: 'Activity feed' });
  await expect(feed).toContainText('created this task', { timeout: 10_000 });
  // One person's changes within a few minutes read as one line.
  await expect(feed).toContainText('changed status from To do to In progress', { timeout: 10_000 });
  await expect(feed).toContainText('assigned Sam Lee');
  await expect(feed).toContainText(`set the due date to ${formatDay(dayKey(1))}`);
  await expect(feed).toContainText(/set priority to Urgent/);
  // Raw ids and field keys never leak into the sentences.
  await expect(feed).not.toContainText(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  await expect(feed).not.toContainText(/due_at|status_id|assignee_ids/);
  await panel.getByRole('log', { name: 'Activity feed' }).scrollIntoViewIfNeeded();
  await shot(page, 'panel-activity');

  // The Comments tab shows only comments.
  await panel.getByRole('tab', { name: /Comments/ }).click();
  await expect(panel.getByText('No comments yet')).toBeVisible();
  await panel.getByRole('tab', { name: 'All' }).click();
  await expect(feed).toContainText('assigned Sam Lee');
});

test('comments: mention, reply, react, edit, assign, resolve and delete', async ({ page, scratch }) => {
  const id = await seedOne(scratch, 'Discuss me');
  const panel = await openPanel(page, scratch, id);
  const composer = panel.getByRole('textbox', { name: 'Comment' });

  // A comment that mentions Sam.
  await composer.click();
  await page.keyboard.type('Hey @sa');
  await expect(page.getByRole('option', { name: /Sam Lee/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await page.keyboard.type('please review');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(async () => (await comments(id)).length).toBe(1);
  const [root] = await comments(id);
  expect(root!.body_text).toBe('Hey @Sam Lee please review');
  expect(root!.mentions).toEqual([USERS.sam.id]);
  const card = panel.getByRole('article', { name: 'Comment by You' }).first();
  await expect(card.locator('.mention')).toHaveText('@Sam Lee');

  // Sam is notified.
  await expect
    .poll(async () => (await db().from('notifications').select('kind, actor_id').eq('user_id', USERS.sam.id).eq('task_id', id)).data)
    .toContainEqual(expect.objectContaining({ kind: 'mention', actor_id: USERS.alex.id }));

  // A reply in the thread.
  await card.hover();
  await card.getByRole('button', { name: 'Reply' }).click();
  const reply = panel.getByRole('textbox', { name: 'Reply' });
  await expect(reply).toBeFocused();
  await page.keyboard.type('Looking now');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(async () => (await comments(id)).find((c) => c.parent_id === root!.id)?.body_text).toBe('Looking now');
  // The reply box stays open (and empty) for a follow-up until it is cancelled.
  await expect(reply).toHaveText('');
  await panel.getByRole('button', { name: 'Cancel' }).click();
  await expect(reply).toBeHidden();
  await expect(panel.getByRole('article', { name: 'Comment by You' })).toHaveCount(2);

  // A reaction, then taken back.
  await card.hover();
  await card.getByRole('button', { name: 'Add reaction' }).first().click();
  await page.getByRole('button', { name: 'React with thumbs up' }).click();
  const chip = card.getByRole('button', { name: /^👍 1/ });
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await db().from('comment_reactions').select('emoji').eq('comment_id', root!.id)).data?.length).toBe(1);
  await chip.click();
  await expect(chip).toBeHidden();
  await expect.poll(async () => (await db().from('comment_reactions').select('emoji').eq('comment_id', root!.id)).data?.length).toBe(0);

  // Edit.
  await card.hover();
  await card.getByRole('button', { name: 'More comment actions' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const edit = panel.getByRole('textbox', { name: 'Edit comment' });
  await expect(edit).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Please review the second draft');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(async () => (await comments(id))[0]!.body_text).toBe('Please review the second draft');
  expect((await comments(id))[0]!.edited_at).not.toBeNull();
  await expect(card).toContainText('· edited');
  // Escape abandons an edit (and leaves the task open).
  await card.hover();
  await card.getByRole('button', { name: 'More comment actions' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await expect(edit).toBeFocused();
  await page.keyboard.type(' not this');
  await page.keyboard.press('Escape');
  await expect(edit).toBeHidden();
  await expect(panel).toBeVisible();
  await expect(card).toContainText('Please review the second draft');
  await expect(card).not.toContainText('not this');

  // Assign it to Sam, then resolve and reopen.
  await card.hover();
  await card.getByRole('button', { name: 'Assign comment' }).click();
  await pickOption(page, /Sam Lee/);
  await expect(card).toContainText('Assigned to Sam Lee');
  await expect.poll(async () => (await comments(id))[0]!.assignee_id).toBe(USERS.sam.id);
  await card.getByRole('button', { name: 'Resolve' }).click();
  await expect(card).toContainText('Resolved by you');
  await expect.poll(async () => (await comments(id))[0]!.resolved_at).not.toBeNull();
  await shot(page, 'panel-comments');
  await card.getByRole('button', { name: 'Reopen' }).click();
  await expect.poll(async () => (await comments(id))[0]!.resolved_at).toBeNull();

  // A new comment assigned from the composer.
  await composer.click();
  await page.keyboard.type('Ship it on Friday');
  await panel.getByRole('button', { name: 'Assign to…' }).click();
  await pickOption(page, /Jordan Patel/);
  await expect(panel.getByRole('button', { name: 'Assigned to Jordan Patel; change' })).toBeVisible();
  await panel.getByRole('button', { name: 'Send comment' }).click();
  await expect.poll(async () => (await comments(id)).find((c) => c.body_text === 'Ship it on Friday')?.assignee_id).toBe(USERS.jordan.id);
  await expect(panel.getByRole('button', { name: 'Assign to…' })).toBeVisible();

  // Deleting the first comment keeps its reply under a placeholder.
  await card.hover();
  await card.getByRole('button', { name: 'More comment actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(async () => (await comments(id))[0]!.deleted_at).not.toBeNull();
  await expect(panel.getByText('This comment was deleted')).toBeVisible();
  await expect(panel.getByText('Looking now')).toBeVisible();
  await expect(panel.getByRole('tab', { name: /Comments\s*2/ })).toBeVisible();
});

test('a comment from Sam shows his name and Alex can react but not edit it', async ({ page, browser, scratch }) => {
  const id = await seedOne(scratch, 'Two people talk');
  const sam = await pageAs(browser, 'sam');
  const samPanel = await openPanel(sam, scratch, id);
  await samPanel.getByRole('textbox', { name: 'Comment' }).click();
  await sam.keyboard.type('From Sam, with @al');
  await sam.keyboard.press('Enter');
  await sam.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(async () => (await comments(id))[0]?.mentions).toEqual([USERS.alex.id]);
  await sam.context().close();

  const panel = await openPanel(page, scratch, id);
  const card = panel.getByRole('article', { name: 'Comment by Sam Lee' });
  await expect(card).toContainText('From Sam, with @Alex Rivera');
  await card.hover();
  await card.getByRole('button', { name: 'More comment actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Copy text' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Edit' })).toHaveCount(0);
  // Alex owns the workspace, so he may still delete it.
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Replying to someone starts with a mention of them.
  await card.hover();
  await card.getByRole('button', { name: 'Reply' }).click();
  await expect(panel.getByRole('textbox', { name: 'Reply' }).locator('.mention')).toHaveText('@Sam Lee');
  await expect(panel.getByRole('textbox', { name: 'Reply' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('textbox', { name: 'Reply' })).toBeHidden();
  await expect(panel).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// A guest with comment access
// ---------------------------------------------------------------------------------------------

test('Casey (guest, comment access on Marketing) can read, follow and comment but not edit', async ({ browser }) => {
  const m = await marketingList('guest view');
  try {
    const { data: status } = await db().from('statuses').select('id').eq('scope_id', m.spaceId).eq('name', 'Not started').single();
    const { data: task, error } = await db()
      .from('tasks')
      .insert({ list_id: m.listId, title: 'Plan the launch post', status_id: status!.id, rank: 'a0', created_by: USERS.alex.id, assignee_ids: [USERS.sam.id], description: paragraph('Draft and schedule it.'), description_text: 'Draft and schedule it.' })
      .select('id')
      .single();
    if (error) throw error;
    await db().from('checklists').insert({ task_id: task.id, name: 'Steps' });

    const page = await pageAs(browser, 'casey');
    await page.goto(`/w/acme-inc/n/${m.listId}?task=${task.id}`);
    const panel = page.getByRole('dialog');
    const title = panel.getByRole('textbox', { name: 'Task title' });
    await expect(title).toHaveValue('Plan the launch post');
    await expect(title).toHaveAttribute('readonly', '');
    await expect(panel.getByRole('button', { name: /^Status: Not started$/ })).toBeDisabled();
    await expect(panel.getByRole('button', { name: 'Mark complete' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'More actions' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Add field' })).toHaveCount(0);
    await expect(prop(panel, 'Assignees').getByRole('button')).toBeDisabled();
    await expect(prop(panel, 'Priority').getByRole('button')).toBeDisabled();
    await expect(prop(panel, 'Repeat').getByRole('button')).toBeDisabled();
    await expect(panel.getByRole('textbox', { name: 'Task description' })).toHaveCount(0);
    await expect(panel.getByText('Draft and schedule it.')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Add checklist' })).toHaveCount(0);
    await expect(panel.getByRole('group', { name: 'Steps' }).getByText('No items')).toBeVisible();
    await expect(panel.getByRole('region', { name: 'Subtasks' })).toHaveCount(0);
    await expect(panel.getByRole('region', { name: 'Attachments' })).toHaveCount(0);
    await expect(panel.getByRole('log', { name: 'Activity feed' })).toContainText('created this task');
    await shot(page, 'guest-panel');

    // Following needs only view access.
    await prop(panel, 'Watchers').getByRole('button', { name: 'Follow' }).click();
    await expect.poll(async () => (await taskRow(task.id)).watcher_ids).toContain(USERS.casey.id);
    await prop(panel, 'Watchers').getByRole('button', { name: 'Unfollow' }).click();
    await expect.poll(async () => (await taskRow(task.id)).watcher_ids).not.toContain(USERS.casey.id);

    // Commenting is allowed.
    const composer = panel.getByRole('textbox', { name: 'Comment' });
    await composer.click();
    await page.keyboard.type('Looks good from the agency side');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect.poll(async () => (await comments(task.id)).map((c) => c.body_text)).toEqual(['Looks good from the agency side']);
    await expect(composer).toHaveText('');
    const card = panel.getByRole('article', { name: 'Comment by You' });
    await card.hover();
    await card.getByRole('button', { name: 'More comment actions' }).click();
    await expect(page.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.context().close();
  } finally {
    await m.cleanup();
  }
});

// ---------------------------------------------------------------------------------------------
// Visual QA: the panel and the full page in light, dark and at phone width
// ---------------------------------------------------------------------------------------------

const richDescription = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Pull the launch numbers together for the board. Ask ' }, { type: 'mention', attrs: { id: USERS.sam.id, label: 'Sam Lee' } }, { type: 'text', text: ' for the funnel export.' }] },
    { type: 'bulletList', content: ['Signups by channel', 'Activation week over week', 'Churned accounts and why'].map((text) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })) },
  ],
};

/** A task with something in every section, written straight to the database. */
async function richTask(scratch: Scratch): Promise<{ id: string; number: number }> {
  const { data: tag } = await db().from('tags').insert({ workspace_id: scratch.workspaceId, space_id: scratch.spaceId, name: 'launch', color: '#8b5cf6' }).select('id').single();
  const [id] = await seedTasks(scratch, [
    { title: 'Prepare the quarterly launch report for the board meeting', status: 'In progress', priority: 2, assignees: ['alex', 'sam'], start: dayISOFromKey(dayKey(-2)), due: dayISOFromKey(dayKey(3)), estimate: 150 },
  ]);
  await db()
    .from('tasks')
    .update({ description: richDescription, description_text: 'Pull the launch numbers together for the board. Ask @Sam Lee for the funnel export. Signups by channel Activation week over week Churned accounts and why', tag_ids: [tag!.id], watcher_ids: [USERS.alex.id, USERS.sam.id] })
    .eq('id', id!);
  await seedTasks(scratch, [
    { title: 'Export the funnel numbers', status: 'Done', parent: id, assignees: ['sam'], rank: 'b0' },
    { title: 'Draft the summary slide', status: 'To do', parent: id, due: dayISOFromKey(dayKey(1)), rank: 'b1' },
  ]);
  const { data: checklist } = await db().from('checklists').insert({ task_id: id, name: 'Before sending' }).select('id').single();
  await db()
    .from('checklist_items')
    .insert(['Numbers double-checked', 'Legal reviewed the wording', 'Send to the board'].map((title, i) => ({ task_id: id, checklist_id: checklist!.id, title, done: i === 0, rank: `a${i}`, assignee_id: i === 1 ? USERS.jordan.id : null })));
  const { data: root } = await db()
    .from('comments')
    .insert({ task_id: id, created_by: USERS.sam.id, body: paragraph('The funnel export is in the shared drive. Numbers for September look a little low.'), body_text: 'The funnel export is in the shared drive. Numbers for September look a little low.', assignee_id: USERS.alex.id })
    .select('id')
    .single();
  await db().from('comments').insert({ task_id: id, parent_id: root!.id, created_by: USERS.alex.id, body: paragraph('Thanks, I will check against the billing data.'), body_text: 'Thanks, I will check against the billing data.' });
  await db().from('comment_reactions').insert({ comment_id: root!.id, user_id: USERS.alex.id, emoji: '👍' });
  return { id: id!, number: (await taskRow(id!)).number };
}

async function attachImage(page: Page, scratch: Scratch, taskId: string) {
  const png = await page.screenshot({ clip: { x: 260, y: 0, width: 640, height: 400 } });
  const path = `${scratch.workspaceId}/${taskId}/${Date.now()}-chart.png`;
  const { error } = await db().storage.from('attachments').upload(path, png, { contentType: 'image/png' });
  if (error) throw error;
  await db().from('attachments').insert({ task_id: taskId, name: 'chart.png', mime: 'image/png', size: png.length, storage_path: path, created_by: USERS.alex.id });
}

test('visual: the panel and the full page in light, dark and at 375px', async ({ page, scratch }) => {
  test.setTimeout(90_000);
  // ResizeObserver loop errors reach window.onerror without being exceptions the page can see.
  await page.addInitScript(() => {
    const w = window as unknown as { __errors: string[] };
    w.__errors = [];
    window.addEventListener('error', (e) => w.__errors.push(e.message));
  });
  const errors: string[] = [];
  const collect = async () => errors.push(...(await page.evaluate(() => (window as unknown as { __errors: string[] }).__errors.splice(0))));
  const { id, number } = await richTask(scratch);
  await page.goto(listUrl(scratch));
  await expect(page.getByRole('row').filter({ hasText: 'Prepare the quarterly launch report' })).toBeVisible();
  await attachImage(page, scratch, id);

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1360, height: 860 });
    const panel = await openPanel(page, scratch, id);
    await expect(panel.getByRole('region', { name: 'Subtasks' }).getByRole('listitem')).toHaveCount(2);
    await shot(page, `visual-panel-${scheme}`);
    // Thumbnails load once their tile scrolls into view.
    await panel.getByRole('button', { name: 'Preview chart.png' }).scrollIntoViewIfNeeded();
    const thumb = panel.getByRole('button', { name: 'Preview chart.png' }).locator('img');
    await expect.poll(async () => thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { timeout: 10_000 }).toBeGreaterThan(0);
    await panel.getByRole('region', { name: 'Checklists' }).scrollIntoViewIfNeeded();
    await shot(page, `visual-panel-sections-${scheme}`);
    await panel.getByRole('log', { name: 'Activity feed' }).scrollIntoViewIfNeeded();
    await expect(panel.getByRole('article', { name: 'Comment by Sam Lee' })).toBeVisible();
    await panel.getByRole('textbox', { name: 'Comment' }).scrollIntoViewIfNeeded();
    await shot(page, `visual-panel-comments-${scheme}`);
    await panel.getByRole('button', { name: 'Preview chart.png' }).click();
    await expect(page.getByRole('dialog', { name: 'chart.png' }).getByRole('img', { name: 'chart.png' })).toBeVisible();
    await shot(page, `visual-image-preview-${scheme}`);
    await page.keyboard.press('Escape');

    await collect();
    await page.goto(`/w/${scratch.slug}/t/${scratch.prefix}-${number}`);
    await expect(page.getByRole('textbox', { name: 'Task description' })).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Details' })).toBeVisible();
    await shot(page, `visual-page-${scheme}`);
    await page.getByRole('log', { name: 'Activity feed' }).scrollIntoViewIfNeeded();
    await shot(page, `visual-page-bottom-${scheme}`);

    // Phone width: one column, nothing wider than the screen.
    await page.setViewportSize({ width: 375, height: 812 });
    await collect();
    await page.goto(`/w/${scratch.slug}/t/${scratch.prefix}-${number}`);
    await expect(page.getByRole('textbox', { name: 'Task description' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await shot(page, `visual-page-375-${scheme}`);
    await collect();
    const phonePanel = await openPanel(page, scratch, id);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    const box = (await phonePanel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
    await shot(page, `visual-panel-375-${scheme}`);
    await phonePanel.getByRole('region', { name: 'Subtasks' }).scrollIntoViewIfNeeded();
    await shot(page, `visual-panel-375-sections-${scheme}`);
    await phonePanel.getByRole('textbox', { name: 'Comment' }).scrollIntoViewIfNeeded();
    await shot(page, `visual-panel-375-comments-${scheme}`);
  }
  await collect();
  // Resizing used to refit the title inside its own ResizeObserver callback ("ResizeObserver loop
  // completed with undelivered notifications").
  expect(errors).toEqual([]);
});
