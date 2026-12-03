/**
 * List view and the view chrome around it (header, view tabs, toolbar) plus bulk actions.
 * Each test works in its own scratch space; nothing here touches the seed data.
 */
import { writeFileSync } from 'node:fs';

import type { Locator, Page } from '@playwright/test';

import { dayISO, db, seedTasks, taskRow, type Scratch } from './support/db';
import { expect, listUrl, test } from './support/test';

/** Screenshots for visual QA. QA_SHOTS mirrors them somewhere other runs do not wipe. */
async function shot(page: Page, name: string) {
  await page.waitForTimeout(150);
  const buf = await page.screenshot({ path: `test-results/qa-list-${name}.png` });
  if (process.env.QA_SHOTS) writeFileSync(`${process.env.QA_SHOTS}/qa-list-${name}.png`, buf);
}

const rowOf = (page: Page, title: string): Locator => page.getByRole('row').filter({ has: page.getByText(title, { exact: true }) });

async function groupHeader(page: Page, label: string): Promise<Locator> {
  return page.locator('.group\\/header').filter({ hasText: label });
}

/** Postgres returns +00:00 offsets; compare instants. */
const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);

async function addTaskInGroup(page: Page, group: string, text: string) {
  const header = await groupHeader(page, group);
  await header.hover();
  await header.getByRole('button', { name: 'Add task to group' }).click();
  const input = page.getByPlaceholder(/Task name/);
  await input.fill(text);
  await input.press('Enter');
}

async function setView(scratch: Scratch, config: Record<string, unknown>, type = 'list', name = 'List'): Promise<string> {
  const { data, error } = await db()
    .from('views')
    .insert({ workspace_id: scratch.workspaceId, node_id: scratch.listId, scope: 'node', type, name, config: { v: 1, ...config }, owner_id: null, rank: 'a0' })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

test('renders groups with counts, columns, nested subtasks and badges', async ({ page, scratch }) => {
  const [parent] = await seedTasks(scratch, [
    { title: 'Plan the launch', status: 'To do', priority: 1, assignees: ['alex', 'sam'], due: dayISO(1), estimate: 90 },
    { title: 'Write the brief', status: 'In progress', priority: 2, due: dayISO(-2) },
    { title: 'Ship v1', status: 'Done' },
  ]);
  await seedTasks(scratch, [
    { title: 'Book the venue', status: 'To do', parent: parent!, rank: 'a0' },
    { title: 'Order snacks', status: 'Done', parent: parent!, rank: 'a1' },
  ]);
  await page.goto(listUrl(scratch));
  const plan = rowOf(page, 'Plan the launch');
  await expect(plan).toBeVisible();

  // Groups by status, open statuses only, each with a count.
  await expect(page.locator('.group\\/header')).toHaveText([/To do\s*2/i, /In progress\s*1/i, /In review\s*0/i]);
  await expect(page.getByText('Ship v1')).toHaveCount(0);
  // Columns.
  await expect(page.getByRole('grid').getByText('Assignees', { exact: true })).toBeVisible();
  await expect(plan.getByRole('button', { name: /^Due date:/ })).toContainText('Tomorrow');
  await expect(plan.getByRole('button', { name: /^Priority:/ })).toContainText('Urgent');
  // Subtask badge counts every subtask, closed ones too.
  await expect(plan.getByTitle('2 subtasks')).toBeVisible();

  // Subtasks are collapsed until expanded.
  await expect(page.getByText('Book the venue')).toHaveCount(0);
  await plan.getByRole('button', { name: 'Show subtasks' }).click();
  await expect(rowOf(page, 'Book the venue')).toBeVisible();
  await shot(page, 'render-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'render-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await plan.getByRole('button', { name: 'Hide subtasks' }).click();
  await expect(page.getByText('Book the venue')).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(plan).toBeVisible();
  await shot(page, 'render-mobile');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'render-mobile-dark');
});

test('collapsed groups persist per view across reloads and view switches', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'Alpha', status: 'To do' },
    { title: 'Beta', status: 'In progress' },
  ]);
  await page.goto(listUrl(scratch));
  await expect(rowOf(page, 'Alpha')).toBeVisible();
  await (await groupHeader(page, 'To do')).getByRole('button', { name: 'Collapse group' }).click();
  await expect(page.getByText('Alpha')).toHaveCount(0);
  await expect(rowOf(page, 'Beta')).toBeVisible();
  await shot(page, 'collapsed-group');
  await page.reload();
  await expect(rowOf(page, 'Beta')).toBeVisible();
  await expect(page.getByText('Alpha')).toHaveCount(0);
  // Another view keeps its own collapsed state.
  await page.getByRole('tab', { name: 'Board' }).click();
  await expect(page.getByText('Alpha')).toBeVisible();
  await page.getByRole('tab', { name: 'List' }).click();
  await expect(rowOf(page, 'Beta')).toBeVisible();
  await expect(page.getByText('Alpha')).toHaveCount(0);
  await (await groupHeader(page, 'To do')).getByRole('button', { name: 'Expand group' }).click();
  await expect(rowOf(page, 'Alpha')).toBeVisible();
});

test('empty list and "no tasks match" states', async ({ page, scratch }) => {
  await setView(scratch, { groupBy: 'none', showSubtasks: 'nested' });
  await page.goto(listUrl(scratch));
  await expect(page.getByText('No tasks yet')).toBeVisible();
  await shot(page, 'empty');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'empty-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 375, height: 812 });
  await shot(page, 'empty-mobile');
  await page.setViewportSize({ width: 1360, height: 860 });
  const input = page.getByPlaceholder('Add your first task and press Enter');
  await input.fill('First thing');
  await input.press('Enter');
  await expect(rowOf(page, 'First thing')).toBeVisible();

  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByPlaceholder('Search tasks…').fill('zzz nothing');
  await expect(page.getByText('No tasks match the current search and filters.')).toBeVisible();
  await shot(page, 'no-match');
  await page.getByPlaceholder('Search tasks…').press('Escape');
  await expect(rowOf(page, 'First thing')).toBeVisible();
});

test('inline add parses plain English and lands in the right group and order', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'First', status: 'In progress', rank: 'a0' },
    { title: 'Second', status: 'In progress', rank: 'a1' },
  ]);
  await page.goto(listUrl(scratch));
  await expect(rowOf(page, 'Second')).toBeVisible();
  await addTaskInGroup(page, 'In progress', 'Call Sam tomorrow 3pm !urgent #ops ~1h');
  const row = rowOf(page, 'Call Sam');
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: /^Due date:/ })).toContainText(/Tomorrow/);
  await expect(row.getByRole('button', { name: /^Priority:/ })).toContainText('Urgent');
  // Last in its group, after the existing tasks.
  const titles = page.getByRole('row').locator('[data-row-title]');
  await expect(titles).toHaveText(['First', 'Second', 'Call Sam']);
  await shot(page, 'inline-add');

  const { data } = await db().from('tasks').select('*').eq('list_id', scratch.listId).eq('title', 'Call Sam').single();
  expect(data.status_id).toBe(scratch.statuses['In progress']);
  expect(data.priority).toBe(1);
  expect(data.estimate_min).toBe(60);
  expect(data.due_all_day).toBe(false);
  expect(data.due_at).not.toBeNull();
  expect(data.tag_ids).toHaveLength(1);
  const { data: tag } = await db().from('tags').select('name, space_id').eq('id', data.tag_ids[0]).single();
  expect(tag).toMatchObject({ name: 'ops', space_id: scratch.spaceId });
  const second = await db().from('tasks').select('rank').eq('list_id', scratch.listId).eq('title', 'Second').single();
  expect(data.rank > second.data!.rank).toBe(true);

  // The input stays open for the next task, which goes after the one just added.
  const input = page.getByPlaceholder(/Task name/);
  await expect(input).toBeFocused();
  await input.fill('And another');
  await input.press('Enter');
  await expect(titles).toHaveText(['First', 'Second', 'Call Sam', 'And another']);
  await input.press('Escape');
  await expect(input).toHaveCount(0);
});

test('a task added while sorted still goes last in manual order', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'Urgent, ranked last', status: 'To do', priority: 1, rank: 'a5' },
    { title: 'Low, ranked first', status: 'To do', priority: 4, rank: 'a1' },
  ]);
  await page.goto(listUrl(scratch));
  await expect(titlesIn(page)).toHaveText(['Low, ranked first', 'Urgent, ranked last']);
  await openTool(page, 'Sort', page.getByRole('button', { name: 'Add sort' }));
  await page.getByRole('button', { name: 'Add sort' }).click();
  await page.getByLabel('Sort 1 field').selectOption({ label: 'Priority' });
  await page.keyboard.press('Escape');
  await expect(titlesIn(page)).toHaveText(['Urgent, ranked last', 'Low, ranked first']);
  await addTaskInGroup(page, 'To do', 'Added while sorted');
  await expect(rowOf(page, 'Added while sorted')).toBeVisible();
  await page.getByPlaceholder(/Task name/).press('Escape');
  const { data } = await db().from('tasks').select('title, rank').eq('list_id', scratch.listId);
  const added = data!.find((t) => t.title === 'Added while sorted')!;
  expect(added.rank > 'a5').toBe(true);
  // Back to manual order: it is at the bottom.
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(titlesIn(page)).toHaveText(['Low, ranked first', 'Urgent, ranked last', 'Added while sorted']);
});

test('a rename in progress stays with its task when rows arrive above it', async ({ page, scratch }) => {
  const [b, c] = await seedTasks(scratch, [
    { title: 'Bravo', status: 'To do', rank: 'b0' },
    { title: 'Charlie', status: 'To do', rank: 'c0' },
  ]);
  await page.goto(listUrl(scratch));
  await rowOf(page, 'Bravo').locator('[data-row-title]').dblclick();
  const editor = page.getByRole('grid').getByRole('textbox');
  await editor.fill('Bravo renamed');
  // Someone else adds a task above while the rename is open.
  await seedTasks(scratch, [{ title: 'Alpha arrives', status: 'To do', rank: 'a0' }]);
  await expect(rowOf(page, 'Alpha arrives')).toBeVisible();
  await expect(editor).toHaveValue('Bravo renamed');
  await expect(rowOf(page, 'Alpha arrives')).not.toContainText('Bravo');
  await editor.press('Enter');
  await expect.poll(async () => (await taskRow(b!)).title).toBe('Bravo renamed');
  expect((await taskRow(c!)).title).toBe('Charlie');
  const { data } = await db().from('tasks').select('title').eq('list_id', scratch.listId).order('rank');
  expect(data!.map((t) => t.title)).toEqual(['Alpha arrives', 'Bravo renamed', 'Charlie']);
});

test('add a subtask from a row', async ({ page, scratch }) => {
  const [parent] = await seedTasks(scratch, [{ title: 'Parent task', status: 'To do' }]);
  await page.goto(listUrl(scratch));
  const row = rowOf(page, 'Parent task');
  await row.hover();
  await row.getByRole('button', { name: 'Add subtask' }).click();
  const input = page.getByPlaceholder('Subtask name');
  await input.fill('Child one');
  await input.press('Enter');
  await input.fill('Child two');
  await input.press('Enter');
  await input.press('Escape');
  await expect(rowOf(page, 'Child one')).toBeVisible();
  await expect(page.getByRole('row').locator('[data-row-title]')).toHaveText(['Parent task', 'Child one', 'Child two']);
  await shot(page, 'subtasks');
  await expect.poll(async () => (await db().from('tasks').select('title').eq('parent_id', parent!).order('rank')).data?.map((t) => t.title)).toEqual(['Child one', 'Child two']);
});

test('edit in place: status, rename, assignees, due date and priority', async ({ page, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Edit me', status: 'To do' }]);
  await page.goto(listUrl(scratch));
  let row = rowOf(page, 'Edit me');

  // Rename: Escape cancels without saving.
  await row.locator('[data-row-title]').dblclick();
  const editor = page.getByRole('grid').getByRole('row').getByRole('textbox');
  await editor.fill('Should not save');
  await editor.press('Escape');
  await expect(rowOf(page, 'Edit me')).toBeVisible();
  await page.waitForTimeout(400);
  expect((await taskRow(id!)).title).toBe('Edit me');
  expect(page.url()).not.toContain('task=');

  // Enter saves.
  await row.locator('[data-row-title]').dblclick();
  await editor.fill('Edited title');
  await editor.press('Enter');
  row = rowOf(page, 'Edited title');
  await expect(row).toBeVisible();
  await expect.poll(async () => (await taskRow(id!)).title).toBe('Edited title');
  expect(page.url()).not.toContain('task=');

  // Status from the row's icon.
  await row.getByRole('button', { name: /^Status:/ }).click();
  await page.getByRole('option', { name: 'In review' }).click();
  await expect.poll(async () => (await taskRow(id!)).status_id).toBe(scratch.statuses['In review']);
  row = rowOf(page, 'Edited title');

  // Assignees.
  await row.getByRole('button', { name: /^Assignees:/ }).click();
  await page.getByRole('option', { name: /Sam Lee/ }).click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await taskRow(id!)).assignee_ids).toEqual(['22222222-2222-4222-8222-222222222222']);

  // Due date.
  await row.getByRole('button', { name: /^Due date:/ }).click();
  await page.getByPlaceholder('Type a date: next fri 3pm').fill('tomorrow');
  await page.getByPlaceholder('Type a date: next fri 3pm').press('Enter');
  await expect(row.getByRole('button', { name: /^Due date:/ })).toContainText('Tomorrow');
  await expect.poll(async () => iso((await taskRow(id!)).due_at)).toBe(dayISO(1));

  // Priority.
  await row.getByRole('button', { name: /^Priority:/ }).click();
  await page.getByRole('option', { name: 'High' }).click();
  await expect.poll(async () => (await taskRow(id!)).priority).toBe(2);
  await shot(page, 'edited');
  expect(page.url()).not.toContain('task=');
});

const SAM = '22222222-2222-4222-8222-222222222222';

/** Click the newest toast's Undo. */
async function undo(page: Page) {
  await page.locator('[data-sonner-toast][data-front="true"]').getByRole('button', { name: 'Undo', exact: true }).click();
}

async function selectRows(page: Page, titles: string[]) {
  for (const t of titles) {
    const row = rowOf(page, t);
    await row.hover();
    await row.getByRole('button', { name: 'Select' }).click();
  }
}

test('selection: checkbox, Cmd/Ctrl-click and Shift-click range', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'One', status: 'To do' },
    { title: 'Two', status: 'To do' },
    { title: 'Three', status: 'To do' },
    { title: 'Four', status: 'In progress' },
    { title: 'Five', status: 'In progress' },
  ]);
  await page.goto(listUrl(scratch));
  await expect(rowOf(page, 'Five')).toBeVisible();
  const bar = page.getByText('selected', { exact: true });

  await selectRows(page, ['Two']);
  await expect(rowOf(page, 'Two')).toHaveAttribute('aria-selected', 'true');
  await expect(bar).toBeVisible();
  // Shift-click extends from the anchor across groups.
  await rowOf(page, 'Four').locator('[data-row-title]').click({ modifiers: ['Shift'] });
  for (const t of ['Two', 'Three', 'Four']) await expect(rowOf(page, t)).toHaveAttribute('aria-selected', 'true');
  await expect(rowOf(page, 'One')).toHaveAttribute('aria-selected', 'false');
  await expect(rowOf(page, 'Five')).toHaveAttribute('aria-selected', 'false');
  // Cmd/Ctrl-click toggles one row without opening it.
  await rowOf(page, 'Three').locator('[data-row-title]').click({ modifiers: ['ControlOrMeta'] });
  await expect(rowOf(page, 'Three')).toHaveAttribute('aria-selected', 'false');
  await rowOf(page, 'Five').locator('[data-row-title]').click({ modifiers: ['ControlOrMeta'] });
  await expect(rowOf(page, 'Five')).toHaveAttribute('aria-selected', 'true');
  await page.waitForTimeout(400);
  expect(page.url()).not.toContain('task=');
  await expect(page.locator('.shadow-lift').getByText('3')).toBeVisible();
  await shot(page, 'selection');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'selection-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 375, height: 812 });
  await shot(page, 'selection-mobile');
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await expect(bar).toHaveCount(0);
});

test('Shift-click selects only the rows you can see', async ({ page, scratch }) => {
  const [, parent] = await seedTasks(scratch, [
    { title: 'Start here', status: 'To do' },
    { title: 'Has a child', status: 'To do' },
    { title: 'After parent', status: 'To do' },
    { title: 'Tucked away', status: 'In progress' },
    { title: 'End here', status: 'In review' },
  ]);
  await seedTasks(scratch, [{ title: 'Hidden child', status: 'To do', parent: parent! }]);
  await page.goto(listUrl(scratch));
  await expect(rowOf(page, 'End here')).toBeVisible();
  await (await groupHeader(page, 'In progress')).getByRole('button', { name: 'Collapse group' }).click();
  await expect(page.getByText('Tucked away')).toHaveCount(0);

  // With nothing selected yet, Shift-click selects the row instead of opening it.
  await rowOf(page, 'Start here').locator('[data-row-title]').click({ modifiers: ['Shift'] });
  await expect(rowOf(page, 'Start here')).toHaveAttribute('aria-selected', 'true');
  await page.waitForTimeout(400);
  expect(page.url()).not.toContain('task=');

  // The range skips the collapsed group and the parent's folded subtask.
  await rowOf(page, 'End here').locator('[data-row-title]').click({ modifiers: ['Shift'] });
  const bar = page.locator('.shadow-lift');
  await expect(bar.locator('.bg-accent').first()).toHaveText('4');
  await rowOf(page, 'Has a child').getByRole('button', { name: 'Show subtasks' }).click();
  await expect(rowOf(page, 'Hidden child')).toHaveAttribute('aria-selected', 'false');
  await (await groupHeader(page, 'In progress')).getByRole('button', { name: 'Expand group' }).click();
  await expect(rowOf(page, 'Tucked away')).toHaveAttribute('aria-selected', 'false');
});

test('bulk bar: status, assign, due date, priority and tag, each undoable', async ({ page, scratch }) => {
  const ids = await seedTasks(scratch, [
    { title: 'Bulk A', status: 'To do', priority: 3 },
    { title: 'Bulk B', status: 'In progress', priority: 4, due: dayISO(5) },
    { title: 'Bulk C', status: 'To do' },
  ]);
  const [a, b] = ids as [string, string, string];
  await page.goto(listUrl(scratch));
  await expect(rowOf(page, 'Bulk B')).toBeVisible();
  await selectRows(page, ['Bulk A', 'Bulk B']);
  const bar = page.locator('.shadow-lift');

  // Status.
  await bar.getByRole('button', { name: 'Status' }).click();
  await page.getByRole('option', { name: 'In review' }).click();
  await expect.poll(async () => [(await taskRow(a)).status_id, (await taskRow(b)).status_id]).toEqual([scratch.statuses['In review'], scratch.statuses['In review']]);
  await expect(bar).toBeVisible();
  await undo(page);
  await expect.poll(async () => [(await taskRow(a)).status_id, (await taskRow(b)).status_id]).toEqual([scratch.statuses['To do'], scratch.statuses['In progress']]);

  // Assign.
  await bar.getByRole('button', { name: 'Assign' }).click();
  await page.getByRole('option', { name: /Sam Lee/ }).click();
  await expect.poll(async () => [(await taskRow(a)).assignee_ids, (await taskRow(b)).assignee_ids]).toEqual([[SAM], [SAM]]);
  await undo(page);
  await expect.poll(async () => [(await taskRow(a)).assignee_ids, (await taskRow(b)).assignee_ids]).toEqual([[], []]);

  // Due date.
  await bar.getByRole('button', { name: 'Due date' }).click();
  await page.getByRole('button', { name: /^Tomorrow/ }).click();
  await expect.poll(async () => [iso((await taskRow(a)).due_at), iso((await taskRow(b)).due_at)]).toEqual([dayISO(1), dayISO(1)]);
  await undo(page);
  await expect.poll(async () => [iso((await taskRow(a)).due_at), iso((await taskRow(b)).due_at)]).toEqual([null, dayISO(5)]);

  // Priority.
  await bar.getByRole('button', { name: 'Priority' }).click();
  await page.getByRole('option', { name: 'Urgent' }).click();
  await expect.poll(async () => [(await taskRow(a)).priority, (await taskRow(b)).priority]).toEqual([1, 1]);
  await undo(page);
  await expect.poll(async () => [(await taskRow(a)).priority, (await taskRow(b)).priority]).toEqual([3, 4]);

  // Tag (created on the fly).
  await bar.getByRole('button', { name: 'Tag' }).click();
  await page.getByPlaceholder('Search or create a tag…').fill('bulkish');
  await page.getByRole('option', { name: /Create/ }).click();
  await page.keyboard.press('Escape');
  await expect.poll(async () => [(await taskRow(a)).tag_ids.length, (await taskRow(b)).tag_ids.length]).toEqual([1, 1]);
  await undo(page);
  await expect.poll(async () => [(await taskRow(a)).tag_ids.length, (await taskRow(b)).tag_ids.length]).toEqual([0, 0]);
  await shot(page, 'bulk-bar');
});

test('bulk bar: move, archive and delete, each undoable', async ({ page, scratch }) => {
  const ids = await seedTasks(scratch, [
    { title: 'Mover A', status: 'To do' },
    { title: 'Mover B', status: 'To do' },
    { title: 'Stay', status: 'To do' },
  ]);
  const [a, b] = ids as [string, string, string];
  const { data: other } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name: `Other ${Math.random().toString(36).slice(2, 6)}`, rank: 'b0', created_by: '11111111-1111-4111-8111-111111111111' })
    .select('id, name')
    .single();
  await page.goto(listUrl(scratch));
  const bar = page.locator('.shadow-lift');

  // Move.
  await selectRows(page, ['Mover A', 'Mover B']);
  await bar.getByRole('button', { name: 'Move' }).click();
  await page.getByPlaceholder('Search lists…').fill(other!.name);
  await page.getByRole('option', { name: new RegExp(other!.name) }).click();
  await expect(page.getByText('Mover A')).toHaveCount(0);
  await expect.poll(async () => [(await taskRow(a)).list_id, (await taskRow(b)).list_id]).toEqual([other!.id, other!.id]);
  await undo(page);
  await expect(rowOf(page, 'Mover A')).toBeVisible();
  await expect.poll(async () => [(await taskRow(a)).list_id, (await taskRow(b)).list_id]).toEqual([scratch.listId, scratch.listId]);

  // Archive.
  await selectRows(page, ['Mover A', 'Mover B']);
  await bar.getByRole('button', { name: 'Archive' }).click();
  await expect(page.getByText('Mover A')).toHaveCount(0);
  await expect.poll(async () => (await taskRow(a)).archived_at).not.toBeNull();
  await undo(page);
  await expect(rowOf(page, 'Mover A')).toBeVisible();
  await expect.poll(async () => [(await taskRow(a)).archived_at, (await taskRow(b)).archived_at]).toEqual([null, null]);

  // Delete.
  await selectRows(page, ['Mover A', 'Mover B']);
  await bar.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Mover A')).toHaveCount(0);
  await expect.poll(async () => (await taskRow(a)).deleted_at).not.toBeNull();
  await undo(page);
  await expect(rowOf(page, 'Mover A')).toBeVisible();
  await expect(rowOf(page, 'Mover B')).toBeVisible();
  await expect.poll(async () => [(await taskRow(a)).deleted_at, (await taskRow(b)).deleted_at]).toEqual([null, null]);
  await expect(rowOf(page, 'Stay')).toBeVisible();
});

test('row menu actions do not open the task panel', async ({ page, scratch, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const [id] = await seedTasks(scratch, [{ title: 'Menu task', status: 'To do', priority: 2 }]);
  const { data: other } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name: `Target ${Math.random().toString(36).slice(2, 6)}`, rank: 'b0', created_by: '11111111-1111-4111-8111-111111111111' })
    .select('id, name')
    .single();
  await page.goto(listUrl(scratch));
  const menu = async (title: string) => {
    const row = rowOf(page, title);
    await row.hover();
    await row.getByRole('button', { name: 'Task actions' }).click();
  };
  const noPanel = async () => {
    await page.waitForTimeout(400);
    expect(page.url()).not.toContain('task=');
  };

  await menu('Menu task');
  await shot(page, 'row-menu');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'row-menu-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('menuitem', { name: 'Copy link' }).click();
  await expect(page.getByText('Link copied')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/w/${scratch.slug}/t/${scratch.prefix}-\\d+$`));
  await noPanel();

  await menu('Menu task');
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(rowOf(page, 'Menu task (copy)')).toBeVisible();
  await noPanel();
  await expect(page.getByRole('row').locator('[data-row-title]')).toHaveText(['Menu task', 'Menu task (copy)']);

  await menu('Menu task (copy)');
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(page.getByText('Menu task (copy)')).toHaveCount(0);
  await noPanel();

  await menu('Menu task');
  await page.getByRole('menuitem', { name: 'Move to…' }).click();
  await page.getByPlaceholder('Search lists…').fill(other!.name);
  await shot(page, 'row-move');
  await page.getByRole('option', { name: new RegExp(other!.name) }).click();
  await expect(page.getByText('Menu task', { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await taskRow(id!)).list_id).toBe(other!.id);
  await noPanel();
  await undo(page);
  await expect(rowOf(page, 'Menu task')).toBeVisible();

  await menu('Menu task');
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByText('Menu task', { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await taskRow(id!)).deleted_at).not.toBeNull();
  await noPanel();
  await undo(page);
  await expect(rowOf(page, 'Menu task')).toBeVisible();

  // Open does open it.
  await menu('Menu task');
  await page.getByRole('menuitem', { name: 'Open', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`task=${id}`));
});

const titlesIn = (page: Page) => page.getByRole('row').locator('[data-row-title]');

/** Open a toolbar popover. Retried: a hot reload from someone else's edit can swallow a click. */
async function openTool(page: Page, name: string | RegExp, ready: Locator) {
  await expect(async () => {
    if (!(await ready.isVisible())) await page.getByRole('button', { name, exact: typeof name === 'string' }).click();
    await expect(ready).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
}

test('toolbar: search and filters (a rule, an OR group, relative dates, people with Me)', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'Alpha report', status: 'To do', assignees: ['alex'], due: dayISO(0) },
    { title: 'Beta notes', status: 'To do', assignees: ['alex', 'sam'], due: dayISO(1) },
    { title: 'Gamma plan', status: 'To do', assignees: ['alex'], due: dayISO(-3) },
    { title: 'Delta', status: 'To do', assignees: ['sam'], due: dayISO(-3) },
    { title: 'Epsilon', status: 'To do' },
  ]);
  await page.goto(listUrl(scratch));
  await expect(titlesIn(page)).toHaveCount(5);

  // Search matches titles.
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByPlaceholder('Search tasks…').fill('report');
  await expect(titlesIn(page)).toHaveText(['Alpha report']);
  await page.getByRole('button', { name: 'Close search' }).click();
  await expect(titlesIn(page)).toHaveCount(5);

  // Assignees include Me.
  await openTool(page, 'Filter', page.getByRole('button', { name: 'Add filter' }));
  await page.getByRole('button', { name: 'Add filter' }).click();
  await page.getByLabel('Filter field').selectOption({ label: 'Assignees' });
  await expect(page.getByLabel('Filter operator')).toHaveValue('has_any');
  await page.getByRole('button', { name: 'Select…' }).click();
  await page.getByRole('dialog').last().getByRole('button', { name: /\bMe$/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Add group' })).toBeVisible();
  await expect(titlesIn(page)).toHaveText(['Alpha report', 'Beta notes', 'Gamma plan']);

  // ...and (due is overdue OR due is tomorrow).
  await page.getByRole('button', { name: 'Add group' }).click();
  const group = page.locator('.bg-subtle').filter({ has: page.getByRole('button', { name: 'Remove group' }) });
  await group.getByLabel('Filter field').selectOption({ label: 'Due date' });
  await group.getByLabel('Filter operator').selectOption({ label: 'is overdue' });
  await group.getByRole('button', { name: 'Add filter' }).click();
  await group.getByLabel('Filter field').nth(1).selectOption({ label: 'Due date' });
  await group.getByLabel('Filter operator').nth(1).selectOption({ label: 'is tomorrow' });
  await expect(group.getByLabel('Match')).toHaveValue('or');
  await shot(page, 'filter-builder');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'filter-builder-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 375, height: 812 });
  await shot(page, 'filter-builder-mobile');
  await page.setViewportSize({ width: 1360, height: 860 });
  await page.keyboard.press('Escape');
  await expect(titlesIn(page)).toHaveText(['Beta notes', 'Gamma plan']);
  await expect(page.getByRole('button', { name: 'Filter' })).toContainText('3');

  // Unsaved: Reset discards.
  await expect(page.getByRole('button', { name: 'Save view' })).toBeVisible();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(titlesIn(page)).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Save view' })).toHaveCount(0);
});

test('a search stays with its list instead of following you to the next one', async ({ page, scratch }) => {
  await seedTasks(scratch, [{ title: 'Here only', status: 'To do' }]);
  const name = `Next ${Math.random().toString(36).slice(2, 6)}`;
  const { data: other } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name, rank: 'b0', created_by: '11111111-1111-4111-8111-111111111111' })
    .select('id')
    .single();
  await db().from('tasks').insert({ list_id: other!.id, title: 'Someplace else', rank: 'a0', created_by: '11111111-1111-4111-8111-111111111111' });
  await page.goto(listUrl(scratch));
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByPlaceholder('Search tasks…').fill('only');
  await expect(titlesIn(page)).toHaveText(['Here only']);
  await page.locator('aside').getByRole('link', { name, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(other!.id));
  await expect(titlesIn(page)).toHaveText(['Someplace else']);
  await expect(page.getByPlaceholder('Search tasks…')).toHaveCount(0);
});

test('toolbar: two-level sort with empty values last', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'P1 in two days', status: 'To do', priority: 1, due: dayISO(2) },
    { title: 'P1 tomorrow', status: 'To do', priority: 1, due: dayISO(1) },
    { title: 'P1 no date', status: 'To do', priority: 1 },
    { title: 'No priority', status: 'To do', due: dayISO(-1) },
    { title: 'P3 today', status: 'To do', priority: 3, due: dayISO(0) },
  ]);
  await page.goto(listUrl(scratch));
  await expect(titlesIn(page)).toHaveCount(5);
  await openTool(page, 'Sort', page.getByRole('button', { name: 'Add sort' }));
  await page.getByRole('button', { name: 'Add sort' }).click();
  await page.getByLabel('Sort 1 field').selectOption({ label: 'Priority' });
  await page.getByRole('button', { name: 'Add sort' }).click();
  await page.getByLabel('Sort 2 field').selectOption({ label: 'Due date' });
  await shot(page, 'sort');
  await expect(titlesIn(page)).toHaveText(['P1 tomorrow', 'P1 in two days', 'P1 no date', 'P3 today', 'No priority']);
  // Descending keeps empty values last.
  await page.getByRole('button', { name: 'Ascending' }).first().click();
  await expect(titlesIn(page)).toHaveText(['P3 today', 'P1 tomorrow', 'P1 in two days', 'P1 no date', 'No priority']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Sort' })).toContainText('2');
});

test('toolbar: group by assignee, priority and a custom dropdown', async ({ page, scratch }) => {
  const { data: field } = await db()
    .from('custom_fields')
    .insert({
      workspace_id: scratch.workspaceId,
      scope_id: scratch.listId,
      type: 'dropdown',
      name: 'Stage',
      config: { options: [{ id: 'o-design', label: 'Design', color: '#8b5cf6' }, { id: 'o-build', label: 'Build', color: '#10b981' }] },
      created_by: '11111111-1111-4111-8111-111111111111',
    })
    .select('id')
    .single();
  const [one] = await seedTasks(scratch, [
    { title: 'Both of us', status: 'To do', assignees: ['alex', 'sam'], priority: 1, custom: { [field!.id]: 'o-build' } },
    { title: 'Just Sam', status: 'To do', assignees: ['sam'], priority: 3, custom: { [field!.id]: 'o-design' } },
    { title: 'Nobody', status: 'To do' },
  ]);
  await page.goto(listUrl(scratch));
  await expect(titlesIn(page)).toHaveCount(3);
  const groupBy = async (name: string) => {
    await openTool(page, /^Group/, page.getByRole('dialog').getByText('Group by', { exact: true }));
    await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
    await page.keyboard.press('Escape');
  };
  const headers = page.locator('.group\\/header');

  await groupBy('Assignees');
  await expect(headers).toHaveText([/Alex Rivera\s*1/, /Sam Lee\s*2/, /Unassigned\s*1/]);
  await shot(page, 'group-assignee');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'group-assignee-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  await groupBy('Priority');
  await expect(headers).toHaveText([/Urgent\s*1/, /Normal\s*1/, /No priority\s*1/]);

  await groupBy('Stage');
  await expect(headers).toHaveText([/Design\s*1/, /Build\s*1/, /No Stage\s*1/]);
  await shot(page, 'group-dropdown');
  // A task added in a group takes that group's value.
  await addTaskInGroup(page, 'Design', 'Sketch it');
  await expect(headers.first()).toHaveText(/Design\s*2/);
  await expect.poll(async () => (await db().from('tasks').select('custom').eq('list_id', scratch.listId).eq('title', 'Sketch it').single()).data?.custom).toEqual({ [field!.id]: 'o-design' });
  void one;
});

test('toolbar: fields, options, Me mode, and Save view persists', async ({ page, scratch }) => {
  const [parent] = await seedTasks(scratch, [
    { title: 'Mine', status: 'To do', assignees: ['alex'] },
    { title: 'Theirs', status: 'To do', assignees: ['sam'] },
    { title: 'Finished', status: 'Done', assignees: ['alex'] },
  ]);
  await seedTasks(scratch, [{ title: 'Sub of mine', status: 'To do', parent: parent!, assignees: ['alex'], rank: 'a0m' }]);
  await page.goto(listUrl(scratch));
  await expect(titlesIn(page)).toHaveText(['Mine', 'Theirs']);

  // Fields: hide Priority, show Tags.
  await openTool(page, 'Fields', page.getByRole('dialog').getByText('Fields shown', { exact: true }));
  await page.getByRole('dialog').getByRole('button', { name: 'Priority' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Tags' }).click();
  await shot(page, 'fields');
  await page.keyboard.press('Escape');
  const head = page.getByRole('grid').locator('.sticky.top-0');
  await expect(head).toContainText('Tags');
  await expect(head).not.toContainText('Priority');

  // Options: subtasks as tasks, hidden, and closed tasks.
  await openTool(page, 'Options', page.getByRole('switch', { name: 'Show closed' }));
  await page.getByRole('radio', { name: 'As tasks' }).or(page.getByRole('button', { name: 'As tasks' })).click();
  await expect(titlesIn(page)).toHaveText(['Mine', 'Sub of mine', 'Theirs']);
  await page.getByRole('radio', { name: 'Hidden' }).or(page.getByRole('button', { name: 'Hidden' })).click();
  await expect(titlesIn(page)).toHaveText(['Mine', 'Theirs']);
  await expect(rowOf(page, 'Mine').getByRole('button', { name: 'Show subtasks' })).toBeHidden();
  await page.getByRole('switch', { name: 'Show closed' }).click();
  await shot(page, 'options');
  await page.keyboard.press('Escape');
  await expect(rowOf(page, 'Finished')).toBeVisible();

  // Me mode.
  await page.getByRole('button', { name: 'Me', exact: true }).click();
  await expect(titlesIn(page)).toHaveText(['Mine', 'Finished']);

  // Save view: survives a reload.
  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(page.getByText('View saved')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save view' })).toHaveCount(0);
  await page.reload();
  await expect(titlesIn(page)).toHaveText(['Mine', 'Finished']);
  await expect(page.getByRole('grid').locator('.sticky.top-0')).toContainText('Tags');
  const { data: views } = await db().from('views').select('type, config').eq('node_id', scratch.listId);
  const list = views!.find((v) => v.type === 'list')!;
  expect(list.config).toMatchObject({ meMode: true, showClosed: true, showSubtasks: 'hidden' });
});

test('view tabs: add each type, rename, duplicate, make private, delete', async ({ page, scratch }) => {
  await seedTasks(scratch, [{ title: 'Tabbed', status: 'To do', due: dayISO(1) }]);
  await page.goto(listUrl(scratch));
  await expect(rowOf(page, 'Tabbed')).toBeVisible();
  const tabs = page.getByRole('tablist').getByRole('tab');
  // The built-in Overview tab always comes first and is never stored as a view.
  await expect(tabs).toHaveText(['Overview', 'List', 'Board']);

  for (const type of ['Table', 'Calendar', 'Gantt', 'Workload', 'List', 'Board']) {
    await page.getByRole('button', { name: 'View', exact: true }).click();
    if (type === 'Table') await shot(page, 'add-view-menu');
    await page.getByRole('menuitem', { name: new RegExp(`^${type}`) }).click();
    await expect(page.getByRole('tab', { selected: true })).toHaveText(type);
  }
  await expect(tabs).toHaveText(['Overview', 'List', 'Board', 'Table', 'Calendar', 'Gantt', 'Workload', 'List', 'Board']);
  await expect.poll(async () => (await db().from('views').select('id').eq('node_id', scratch.listId)).data?.length).toBe(8);
  await shot(page, 'tabs-many');

  // Rename the active (second) list view by double-click.
  await page.getByRole('tab', { selected: true }).click();
  await tabs.nth(7).dblclick();
  await page.getByRole('tablist').getByRole('textbox').fill('My list');
  await page.getByRole('tablist').getByRole('textbox').press('Enter');
  await expect(tabs.nth(7)).toHaveText('My list');

  // Duplicate, make private, delete through the view menu.
  await tabs.nth(7).click();
  await page.getByRole('button', { name: 'View options' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(page.getByRole('tab', { selected: true })).toHaveText('My list copy');
  await page.getByRole('button', { name: 'View options' }).click();
  await shot(page, 'view-menu');
  await page.getByRole('menuitem', { name: 'Make private' }).click();
  await expect.poll(async () => (await db().from('views').select('is_private').eq('node_id', scratch.listId).eq('name', 'My list copy').single()).data?.is_private).toBe(true);
  await expect(page.getByRole('tab', { selected: true }).locator('svg')).toHaveCount(2);
  await page.getByRole('button', { name: 'View options' }).click();
  await page.getByRole('menuitem', { name: 'Delete view' }).click();
  await expect(tabs.filter({ hasText: 'My list copy' })).toHaveCount(0);
  await expect.poll(async () => (await db().from('views').select('id').eq('node_id', scratch.listId)).data?.length).toBe(8);
  await expect(page.getByRole('tab', { selected: true })).toHaveText('List');
  await page.setViewportSize({ width: 375, height: 812 });
  await shot(page, 'tabs-mobile');
});

test('toolbar buttons light up only for changes from the view type defaults', async ({ page, scratch }) => {
  await seedTasks(scratch, [{ title: 'Plain', status: 'To do' }]);
  await page.goto(listUrl(scratch));
  const options = page.getByRole('button', { name: 'Options', exact: true });
  await expect(rowOf(page, 'Plain')).toBeVisible();
  await expect(options).not.toHaveAttribute('data-active');
  // Board hides subtasks by default; that is not a change worth flagging.
  await page.getByRole('tab', { name: 'Board' }).click();
  await expect(page.getByRole('button', { name: /^Columns/ })).toBeVisible();
  await expect(options).not.toHaveAttribute('data-active');
  await options.click();
  await page.getByRole('switch', { name: 'Show closed' }).click();
  await page.keyboard.press('Escape');
  await expect(options).toHaveAttribute('data-active', 'true');
});

test('rename a default view from its menu', async ({ page, scratch }) => {
  await page.goto(listUrl(scratch));
  await page.getByRole('button', { name: 'View options' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('tablist').getByRole('textbox').fill('Backlog');
  await page.getByRole('tablist').getByRole('textbox').press('Enter');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Backlog');
  await expect(page.getByRole('tablist').getByRole('tab')).toHaveText(['Overview', 'Backlog', 'Board']);
  // Escape cancels a rename.
  await page.getByRole('tab', { selected: true }).dblclick();
  await page.getByRole('tablist').getByRole('textbox').fill('Nope');
  await page.getByRole('tablist').getByRole('textbox').press('Escape');
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Backlog');
  await page.waitForTimeout(300);
  expect((await db().from('views').select('name').eq('node_id', scratch.listId).order('rank')).data?.map((v) => v.name)).toEqual(['Backlog', 'Board']);
});

test('each view keeps its own config and collapsed groups', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'Mine', status: 'To do', assignees: ['alex'] },
    { title: 'Theirs', status: 'In progress', assignees: ['sam'] },
  ]);
  await page.goto(listUrl(scratch));
  // A second list view.
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: /^List/ }).click();
  await expect(page.getByRole('tablist').getByRole('tab')).toHaveCount(4); // Overview, List, Board, List
  // Both list tabs are called "List": wait for the new one to be selected, or "Me" lands on the first.
  await expect(page.getByRole('tablist').getByRole('tab').nth(3)).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: 'Me', exact: true }).click();
  await expect(titlesIn(page)).toHaveText(['Mine']);
  await (await groupHeader(page, 'In progress')).getByRole('button', { name: 'Collapse group' }).click();

  // The first list view is untouched.
  await page.getByRole('tablist').getByRole('tab').nth(1).click();
  await expect(titlesIn(page)).toHaveText(['Mine', 'Theirs']);
  await expect((await groupHeader(page, 'In progress')).getByRole('button', { name: 'Collapse group' })).toBeVisible();
  await (await groupHeader(page, 'To do')).getByRole('button', { name: 'Collapse group' }).click();
  await expect(titlesIn(page)).toHaveText(['Theirs']);

  // And back: Me mode and its own collapsed group.
  await page.getByRole('tablist').getByRole('tab').nth(3).click();
  await expect(titlesIn(page)).toHaveText(['Mine']);
  await expect((await groupHeader(page, 'In progress')).getByRole('button', { name: 'Expand group' })).toBeVisible();
  await page.reload();
  await expect(titlesIn(page)).toHaveText(['Mine']);
  await expect(page.getByRole('button', { name: 'Save view' })).toBeVisible();
});

test('saving a default view keeps its collapsed groups', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'Open one', status: 'To do' },
    { title: 'Busy one', status: 'In progress' },
  ]);
  await page.goto(listUrl(scratch));
  await (await groupHeader(page, 'To do')).getByRole('button', { name: 'Collapse group' }).click();
  await page.getByRole('button', { name: 'Me', exact: true }).click();
  await page.getByRole('button', { name: 'Me', exact: true }).click();
  await openTool(page, 'Sort', page.getByRole('button', { name: 'Add sort' }));
  await page.getByRole('button', { name: 'Add sort' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(page).toHaveURL(/\/n\/[^/]+\/[0-9a-f-]{36}/);
  await expect(rowOf(page, 'Busy one')).toBeVisible();
  await expect(page.getByText('Open one')).toHaveCount(0);
});

async function drag(page: Page, from: Locator, to: Locator, where: 'top' | 'bottom' | 'center' = 'center') {
  await from.hover();
  const box = (await to.boundingBox())!;
  const y = where === 'top' ? 4 : where === 'bottom' ? box.height - 4 : box.height / 2;
  await from.dragTo(to, { targetPosition: { x: Math.min(200, box.width / 2), y } });
}

const handle = (page: Page, title: string) => rowOf(page, title).locator('.cursor-grab');

test('drag to reorder within a group; the order survives a reload', async ({ page, scratch }) => {
  const [a, b, c] = await seedTasks(scratch, [
    { title: 'Row A', status: 'To do' },
    { title: 'Row B', status: 'To do' },
    { title: 'Row C', status: 'To do' },
  ]);
  await page.goto(listUrl(scratch));
  await expect(titlesIn(page)).toHaveText(['Row A', 'Row B', 'Row C']);
  await drag(page, handle(page, 'Row C'), rowOf(page, 'Row A'), 'top');
  await expect(titlesIn(page)).toHaveText(['Row C', 'Row A', 'Row B']);
  await expect.poll(async () => {
    const [ra, rb, rc] = await Promise.all([taskRow(a!), taskRow(b!), taskRow(c!)]);
    return rc.rank < ra.rank && ra.rank < rb.rank;
  }).toBe(true);
  await drag(page, handle(page, 'Row C'), rowOf(page, 'Row B'), 'bottom');
  await expect(titlesIn(page)).toHaveText(['Row A', 'Row B', 'Row C']);
  await drag(page, handle(page, 'Row A'), rowOf(page, 'Row B'), 'bottom');
  await expect(titlesIn(page)).toHaveText(['Row B', 'Row A', 'Row C']);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(titlesIn(page)).toHaveText(['Row B', 'Row A', 'Row C']);
});

test('drag to another status group changes the status, and Undo puts it back', async ({ page, scratch }) => {
  const [a] = await seedTasks(scratch, [
    { title: 'Mover', status: 'To do' },
    { title: 'Worker', status: 'In progress' },
  ]);
  await page.goto(listUrl(scratch));
  await drag(page, handle(page, 'Mover'), rowOf(page, 'Worker'), 'bottom');
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['In progress']);
  await expect(page.locator('.group\\/header')).toHaveText([/To do\s*0/i, /In progress\s*2/i, /In review\s*0/i]);
  await expect(titlesIn(page)).toHaveText(['Worker', 'Mover']);
  // Onto an empty group's header.
  await drag(page, handle(page, 'Mover'), await groupHeader(page, 'In review'));
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['In review']);
  await undo(page);
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['In progress']);
});

test('a parent dropped among its own subtasks stays where it was', async ({ page, scratch }) => {
  const [top] = await seedTasks(scratch, [{ title: 'Top', status: 'To do', rank: 'a0' }]);
  const [mid] = await seedTasks(scratch, [{ title: 'Middle', status: 'To do', parent: top!, rank: 'a0' }]);
  await seedTasks(scratch, [{ title: 'Bottom', status: 'To do', parent: mid!, rank: 'a0' }]);
  await page.goto(listUrl(scratch));
  await rowOf(page, 'Top').getByRole('button', { name: 'Show subtasks' }).click();
  await rowOf(page, 'Middle').getByRole('button', { name: 'Show subtasks' }).click();
  await expect(titlesIn(page)).toHaveText(['Top', 'Middle', 'Bottom']);
  const before = await taskRow(top!);
  await drag(page, handle(page, 'Top'), rowOf(page, 'Bottom'), 'bottom');
  await page.waitForTimeout(800);
  await expect(page.getByText(/cannot become a subtask/)).toHaveCount(0);
  const after = await taskRow(top!);
  expect([after.parent_id, after.rank]).toEqual([null, before.rank]);
  await expect(titlesIn(page)).toHaveText(['Top', 'Middle', 'Bottom']);
});

test('drag a row onto a list in the sidebar moves it there', async ({ page, scratch }) => {
  const [a] = await seedTasks(scratch, [{ title: 'Traveller', status: 'To do' }]);
  const name = `Dest ${Math.random().toString(36).slice(2, 6)}`;
  const { data: other } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name, rank: 'b0', created_by: '11111111-1111-4111-8111-111111111111' })
    .select('id')
    .single();
  await page.goto(listUrl(scratch));
  const target = page.getByRole('navigation').getByText(name, { exact: true }).or(page.locator('aside').getByText(name, { exact: true })).first();
  await target.scrollIntoViewIfNeeded();
  await drag(page, handle(page, 'Traveller'), target);
  await expect(page.getByText('Traveller')).toHaveCount(0);
  await expect.poll(async () => (await taskRow(a!)).list_id).toBe(other!.id);
});

test('keyboard: j/k and arrows move, x selects, Escape clears, Enter opens', async ({ page, scratch }) => {
  const [first, second] = await seedTasks(scratch, [
    { title: 'Key one', status: 'To do' },
    { title: 'Key two', status: 'To do' },
    { title: 'Key three', status: 'In progress' },
  ]);
  await seedTasks(scratch, [{ title: 'Key child', status: 'To do', parent: first! }]);
  await page.goto(listUrl(scratch));
  await expect(titlesIn(page)).toHaveText(['Key one', 'Key two', 'Key three']);
  await page.getByRole('grid').focus();
  await page.keyboard.press('j');
  await page.keyboard.press('j');
  await page.keyboard.press('x');
  await expect(rowOf(page, 'Key two')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('x');
  await expect(rowOf(page, 'Key three')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('k');
  await page.keyboard.press('ArrowUp');
  // ArrowRight expands a parent, ArrowLeft collapses it.
  await page.keyboard.press('ArrowRight');
  await expect(rowOf(page, 'Key child')).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText('Key child')).toHaveCount(0);
  await shot(page, 'keyboard');
  await page.keyboard.press('Escape');
  await expect(page.locator('[role=row][aria-selected=true]')).toHaveCount(0);
  await page.keyboard.press('j');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`task=${second}`));
});

test('Everything shows tasks across lists', async ({ page, scratch }) => {
  const tag = Math.random().toString(36).slice(2, 7);
  await seedTasks(scratch, [{ title: `Everywhere ${tag} one`, status: 'To do' }]);
  const { data: other } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name: `Second ${tag}`, rank: 'b0', created_by: '11111111-1111-4111-8111-111111111111' })
    .select('id')
    .single();
  await db().from('tasks').insert({ list_id: other!.id, title: `Everywhere ${tag} two`, rank: 'a0', created_by: '11111111-1111-4111-8111-111111111111' });
  await page.goto(`/w/${scratch.slug}/everything`);
  await expect(page.getByRole('heading', { name: 'Everything' })).toBeVisible();
  await shot(page, 'everything');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'everything-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByPlaceholder('Search tasks…').fill(`Everywhere ${tag}`);
  await expect(titlesIn(page)).toHaveCount(2);
  await expect(titlesIn(page).filter({ hasText: `Everywhere ${tag} one` })).toBeVisible();
  await expect(titlesIn(page).filter({ hasText: `Everywhere ${tag} two` })).toBeVisible();
  // Group by list to see where each lives: only the lists with matching tasks get a section.
  await openTool(page, /^Group/, page.getByRole('dialog').getByText('Group by', { exact: true }));
  await page.getByRole('dialog').getByRole('button', { name: 'List', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.group\\/header')).toHaveText([new RegExp(`^List Everything shows`), new RegExp(`^Second ${tag}`)]);
  await shot(page, 'everything-by-list');
});

test('a wide list scrolls sideways with names, sections and add rows pinned', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'A long task title that keeps going so the name column has to truncate it nicely', status: 'To do', assignees: ['alex', 'sam', 'jordan'], due: dayISO(3), priority: 2, estimate: 150 },
    { title: 'Short one', status: 'In progress', priority: 4, due: dayISO(-5) },
  ]);
  await page.goto(listUrl(scratch));
  await expect(rowOf(page, 'Short one')).toBeVisible();
  await openTool(page, 'Fields', page.getByRole('dialog').getByText('Fields shown', { exact: true }));
  for (const f of ['Tags', 'Start date', 'Time estimate', 'Date created', 'Created by', 'Date updated']) await page.getByRole('dialog').getByRole('button', { name: f, exact: true }).click();
  await page.keyboard.press('Escape');
  const grid = page.getByRole('grid');
  await expect.poll(() => grid.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(200);
  await shot(page, 'wide');
  await grid.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  const left = (await grid.boundingBox())!.x;
  const pill = (await (await groupHeader(page, 'In progress')).getByText('In progress').boundingBox())!;
  expect(pill.x).toBeGreaterThanOrEqual(left);
  expect(pill.x).toBeLessThan(left + 120);
  const add = (await grid.getByRole('button', { name: 'Add task', exact: true }).first().boundingBox())!;
  expect(add.x).toBeGreaterThanOrEqual(left);
  expect(add.x).toBeLessThan(left + 120);
  await expect(rowOf(page, 'Short one').locator('[data-row-title]')).toBeInViewport();
  await shot(page, 'wide-scrolled');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'wide-scrolled-dark');
  // The inline add field spans what is on screen, not the whole scroll width.
  await (await groupHeader(page, 'In progress')).hover();
  await (await groupHeader(page, 'In progress')).getByRole('button', { name: 'Add task to group' }).click();
  const input = (await page.getByPlaceholder(/Task name/).boundingBox())!;
  expect(input.x).toBeGreaterThanOrEqual(left);
  expect(input.x + input.width).toBeLessThanOrEqual(left + (await grid.evaluate((el) => el.clientWidth)));
});

test('phone width: readable rows, compact chips, scrolling toolbar', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'A fairly long task name that should truncate on a phone screen', status: 'To do', assignees: ['sam'], due: dayISO(1), priority: 1 },
    { title: 'Short', status: 'In progress', due: dayISO(-1) },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(listUrl(scratch));
  const row = rowOf(page, 'Short');
  await expect(row).toBeVisible();
  // Nothing scrolls sideways: the list fits the screen and the chips are on screen.
  const grid = page.getByRole('grid');
  expect(await grid.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const chip = row.getByRole('button', { name: /^Due date:/ }).first();
  await expect(chip).toBeVisible();
  const box = (await chip.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // The toolbar scrolls horizontally rather than wrapping or overflowing the page.
  const toolbar = page.getByRole('button', { name: 'Filter' }).locator('xpath=..');
  expect(await toolbar.evaluate((el) => getComputedStyle(el).overflowX)).toBe('auto');
  // The breadcrumb keeps its place beside a long title instead of sliding under it.
  const crumb = (await page.locator('header svg.lucide-chevron-right').first().boundingBox())!;
  const title = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
  expect(crumb.x + crumb.width).toBeLessThanOrEqual(title.x + 1);
  await shot(page, 'mobile');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'mobile-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  // Selecting on a phone shows a bar that fits, with every action reachable by name.
  await row.getByRole('button', { name: 'Select' }).click();
  const bar = page.locator('.shadow-lift');
  for (const name of ['Status', 'Assign', 'Due date', 'Priority', 'Tag', 'Move', 'Archive', 'Delete', 'Clear selection']) await expect(bar.getByRole('button', { name })).toBeInViewport();
  await shot(page, 'mobile-selection');
  await bar.getByRole('button', { name: 'Due date' }).click();
  await expect(page.getByRole('button', { name: /^Tomorrow/ })).toBeInViewport();
  await shot(page, 'mobile-bulk-date');
});
