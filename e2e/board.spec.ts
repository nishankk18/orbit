/**
 * Board view end to end: columns, cards, collapse, inline add, drag and drop (across columns, within
 * a column, several cards at once, other group-by fields), the hidden done column, the keyboard and
 * the card menu. Screenshots of each state in light, dark and at phone width land in test-results.
 */
import { mkdirSync, writeFileSync } from 'node:fs';

import { devices, type Locator, type Page } from '@playwright/test';

import { expect, listUrl, pageAs, test } from './support/test';
import { dayISO, db, seedTasks, taskRow } from './support/db';
import type { Scratch } from './support/db';
import { USERS } from './support/env';

const boardUrl = (s: Scratch) => `${listUrl(s)}/default:${s.listId}:board`;

/** A column by its label (the section is named "<label>, <n> tasks"). */
const column = (page: Page, label: string) => page.getByRole('region', { name: new RegExp(`^${label}, \\d+ tasks?(, collapsed)?$`) });
const card = (page: Page, id: string) => page.locator(`[data-card-id="${id}"]`);
const cardTitles = (col: Locator) => col.getByRole('listitem').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? '').replace(/, (selected|done)/g, '')));

/** How opaque a control inside a card renders (hover-only controls are in the DOM but transparent). */
const opacity = (l: Locator) =>
  l.evaluate((el) => {
    let o = 1;
    for (let e: Element | null = el; e && !e.matches('[data-card-id]'); e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
    return Math.round(o * 100) / 100;
  });

async function openBoard(page: Page, scratch: Scratch, first: string) {
  await page.goto(boardUrl(scratch));
  await expect(page.getByRole('region', { name: /board$/ })).toBeVisible();
  await expect(page.getByRole('listitem', { name: first })).toBeVisible();
}

/**
 * Save a screenshot for visual review (and a copy to QA_COPY_DIR, which other test runs do not
 * wipe). Written from memory: another run can empty test-results between a write and a copy.
 */
async function snap(page: Page, name: string) {
  const png = await page.screenshot();
  for (const dir of ['test-results', process.env.QA_COPY_DIR].filter((d): d is string => !!d)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/qa-board-${name}.png`, png);
  }
}

/** Light, dark and phone-width screenshots of the current state. */
async function shoot(page: Page, name: string, opts: { phone?: boolean } = {}) {
  const size = page.viewportSize()!;
  await page.mouse.move(0, size.height - 1);
  await page.waitForTimeout(200);
  await snap(page, `${name}-light`);
  // Wait out the cards' colour transition.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await snap(page, `${name}-dark`);
  if (opts.phone !== false) {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(400);
    await snap(page, `${name}-375-dark`);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForTimeout(400);
    await snap(page, `${name}-375`);
    await page.setViewportSize(size);
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(200);
}

/**
 * Drag with the mouse once both ends are on screen. locator.dragTo scrolls the target into view
 * between pressing and moving, which can leave a different card under the pointer.
 */
async function drag(page: Page, source: Locator, target: Locator, at?: 'top' | 'bottom', beforeDrop?: () => Promise<void>) {
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  const s = (await source.boundingBox())!;
  const t = (await target.boundingBox())!;
  if (s.x < 0 || s.x + s.width > page.viewportSize()!.width) throw new Error('drag: source and target do not fit on screen together');
  const tx = t.x + Math.min(40, t.width / 2);
  const ty = at === 'top' ? t.y + 6 : at === 'bottom' ? t.y + t.height - 6 : t.y + t.height / 2;
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width / 2 + 8, s.y + s.height / 2 + 8, { steps: 4 });
  await page.mouse.move(tx, ty, { steps: 12 });
  await page.mouse.move(tx, ty + 1);
  if (beforeDrop) await beforeDrop();
  await page.mouse.up();
}

test('columns per status, card fields and badges', async ({ page, scratch }) => {
  const [plan, , , done] = await seedTasks(scratch, [
    { title: 'Write the launch plan', status: 'To do', priority: 1, assignees: ['alex', 'sam'], due: dayISO(1) },
    { title: 'Draft pricing page copy with a much longer title that wraps over a few lines', status: 'To do', priority: 3 },
    { title: 'Fix login redirect', status: 'In progress', assignees: ['jordan'], due: dayISO(-2) },
    { title: 'Ship it', status: 'Done' },
    { title: 'Bare task', status: 'In progress' },
  ]);
  // Badges: a subtask, a comment and a checklist on the launch plan.
  await seedTasks(scratch, [{ title: 'Book the venue', status: 'To do', parent: plan, rank: 'b0' }]);
  const where = { workspace_id: scratch.workspaceId, list_id: scratch.listId, task_id: plan };
  const { error: e1 } = await db().from('comments').insert({ ...where, created_by: USERS.alex.id, body: { type: 'doc', content: [] }, body_text: 'Looks good' });
  expect(e1).toBeNull();
  const { data: cl, error: e2 } = await db().from('checklists').insert(where).select('id').single();
  expect(e2).toBeNull();
  const { error: e3 } = await db().from('checklist_items').insert([
    { ...where, checklist_id: cl!.id, title: 'One', done: true, rank: 'a0' },
    { ...where, checklist_id: cl!.id, title: 'Two', done: false, rank: 'a1' },
  ]);
  expect(e3).toBeNull();

  await openBoard(page, scratch, 'Write the launch plan');

  // Every status gets a column, empty ones included, in workflow order.
  const labels = await page.getByRole('region', { name: /board$/ }).locator('section').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(labels).toEqual(['To do, 2 tasks', 'In progress, 2 tasks', 'In review, 0 tasks', 'Done, 0 tasks']);
  await expect(column(page, 'In review').getByText('No tasks')).toBeVisible();

  // Subtasks are hidden on a board by default; the parent carries a badge instead.
  await expect(page.getByRole('listitem', { name: 'Book the venue' })).toHaveCount(0);
  const planCard = card(page, plan!);
  await expect(planCard.getByText('1 subtask')).toBeAttached();
  await expect(planCard.getByText('1 comment')).toBeAttached();
  await expect(planCard.getByText('Checklist: 1 of 2 done')).toBeAttached();
  await expect(planCard.getByText('Tomorrow')).toBeVisible();
  await expect(planCard.getByRole('button', { name: /^Priority/ }).or(planCard.locator('[aria-label*="Urgent"]')).first()).toBeAttached();

  // Done tasks are hidden, and the done column says so.
  await expect(card(page, done!)).toHaveCount(0);
  await expect(column(page, 'Done').getByText('Done tasks are hidden')).toBeVisible();

  // A card with nothing set shows its "set" buttons faintly instead of a blank band; on a card
  // with values they wait for the pointer.
  await page.mouse.move(0, 600);
  const bare = page.getByRole('listitem', { name: 'Bare task' });
  await expect.poll(() => opacity(bare.getByRole('button', { name: 'Assign' }))).toBe(0.5);
  await expect.poll(() => opacity(page.getByRole('listitem', { name: 'Fix login redirect' }).getByRole('button', { name: 'Set priority' }))).toBe(0);
  await bare.hover();
  await expect.poll(() => opacity(bare.getByRole('button', { name: 'Assign' }))).toBe(1);
  await shoot(page, 'columns');
});

test('collapse a column, and it stays collapsed after a reload', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'Alpha', status: 'To do' },
    { title: 'Beta', status: 'In progress' },
  ]);
  await openBoard(page, scratch, 'Alpha');
  await column(page, 'In progress').getByRole('button', { name: 'In progress column actions' }).click();
  await page.getByRole('menuitem', { name: 'Collapse column' }).click();
  const strip = page.getByRole('button', { name: 'Expand In progress' });
  await expect(strip).toBeVisible();
  await expect(strip).toBeFocused();
  await expect(page.getByRole('region', { name: 'In progress, 1 task, collapsed' })).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'Beta' })).toHaveCount(0);
  await shoot(page, 'collapsed');

  await page.reload();
  await expect(page.getByRole('listitem', { name: 'Alpha' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'In progress, 1 task, collapsed' })).toBeVisible();
  await page.getByRole('button', { name: 'Expand In progress' }).click();
  await expect(page.getByRole('listitem', { name: 'Beta' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('listitem', { name: 'Beta' })).toBeVisible();
});

test('inline add in a column gives the task that status', async ({ page, scratch }) => {
  await seedTasks(scratch, [{ title: 'Existing', status: 'To do' }]);
  await openBoard(page, scratch, 'Existing');
  const review = column(page, 'In review');
  await review.getByRole('button', { name: 'Add task to In review' }).click();
  const input = review.getByPlaceholder('Task name, then Enter');
  await expect(input).toBeFocused();
  await input.fill('Proofread the docs');
  await shoot(page, 'inline-add', { phone: false });
  await input.press('Enter');
  await expect(review.getByRole('listitem', { name: 'Proofread the docs' })).toBeVisible();
  // The input stays open for the next one.
  await expect(input).toBeFocused();
  await input.fill('Second review task');
  await input.press('Enter');
  await expect(review.getByRole('listitem', { name: 'Second review task' })).toBeVisible();
  await input.press('Escape');
  await expect(input).toHaveCount(0);
  expect(await cardTitles(review)).toEqual(['Proofread the docs', 'Second review task']);

  const { data } = await db().from('tasks').select('title, status_id').eq('list_id', scratch.listId).in('title', ['Proofread the docs', 'Second review task']);
  expect(data).toHaveLength(2);
  for (const t of data!) expect(t.status_id).toBe(scratch.statuses['In review']);
});

test('drag a card to another column, then undo', async ({ page, scratch }) => {
  const [a] = await seedTasks(scratch, [
    { title: 'Move me', status: 'To do' },
    { title: 'Stay here', status: 'To do' },
  ]);
  await openBoard(page, scratch, 'Move me');
  await drag(page, card(page, a!), column(page, 'In review'), undefined, async () => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(300);
    await snap(page, 'drag-over-column-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  });
  await expect(column(page, 'In review').getByRole('listitem', { name: 'Move me' })).toBeVisible();
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['In review']);
  await expect(page.getByText('Moved to In review')).toBeVisible();
  await shoot(page, 'after-drop', { phone: false });

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(column(page, 'To do').getByRole('listitem', { name: 'Move me' })).toBeVisible();
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['To do']);
  expect(await cardTitles(column(page, 'To do'))).toEqual(['Move me', 'Stay here']);
});

test('reorder within a column and the order persists', async ({ page, scratch }) => {
  const [one, two, three] = await seedTasks(scratch, [
    { title: 'One', status: 'To do' },
    { title: 'Two', status: 'To do' },
    { title: 'Three', status: 'To do' },
  ]);
  await openBoard(page, scratch, 'One');
  const todo = column(page, 'To do');
  // Onto the top half of "One": Three goes first.
  await drag(page, card(page, three!), card(page, one!), 'top', async () => {
    // Mid-drag: the dragged card is dimmed and a line shows where it will land.
    await expect(card(page, three!)).toHaveClass(/opacity-40/);
    await page.waitForTimeout(300);
    await snap(page, 'dragging-light');
  });
  await expect.poll(() => cardTitles(todo)).toEqual(['Three', 'One', 'Two']);
  await expect.poll(async () => {
    const rows = await Promise.all([one!, two!, three!].map(taskRow));
    return rows.sort((x, y) => (x.rank < y.rank ? -1 : 1)).map((r) => r.title);
  }).toEqual(['Three', 'One', 'Two']);
  // Onto the bottom half of "Two": One goes last.
  await drag(page, card(page, one!), card(page, two!), 'bottom');
  await expect.poll(() => cardTitles(todo)).toEqual(['Three', 'Two', 'One']);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.getByRole('listitem', { name: 'One' })).toBeVisible();
  expect(await cardTitles(column(page, 'To do'))).toEqual(['Three', 'Two', 'One']);
});

test('drag several selected cards at once', async ({ page, scratch }) => {
  const [a, b, c] = await seedTasks(scratch, [
    { title: 'First pick', status: 'To do' },
    { title: 'Not picked', status: 'To do' },
    { title: 'Second pick', status: 'In progress' },
  ]);
  await openBoard(page, scratch, 'First pick');
  await card(page, a!).click({ modifiers: ['ControlOrMeta'] });
  await card(page, c!).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByRole('listitem', { name: 'First pick, selected' })).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'Second pick, selected' })).toBeVisible();
  // Selecting never opens the panel.
  await expect(page).not.toHaveURL(/task=/);
  // The clicked card keeps focus, but its hover controls go once the pointer leaves.
  await page.mouse.move(700, 700);
  await expect(card(page, c!)).toBeFocused();
  await expect.poll(() => opacity(card(page, c!).getByRole('button', { name: 'Actions for Second pick' }))).toBe(0);
  await shoot(page, 'selected', { phone: false });

  await drag(page, card(page, a!), column(page, 'In review'));
  await expect.poll(async () => [(await taskRow(a!)).status_id, (await taskRow(c!)).status_id]).toEqual([scratch.statuses['In review'], scratch.statuses['In review']]);
  expect((await taskRow(b!)).status_id).toBe(scratch.statuses['To do']);
  await expect(page.getByText('Moved 2 tasks to In review', { exact: true })).toBeVisible();
  // Board order: the card from the first column comes first.
  expect(await cardTitles(column(page, 'In review'))).toEqual(['First pick', 'Second pick']);

  // One undo (here from the keyboard) puts both back where they came from.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => [(await taskRow(a!)).status_id, (await taskRow(c!)).status_id]).toEqual([scratch.statuses['To do'], scratch.statuses['In progress']]);
  await expect(column(page, 'To do').getByRole('listitem', { name: /^First pick/ })).toBeVisible();
  await expect(column(page, 'In progress').getByRole('listitem', { name: /^Second pick/ })).toBeVisible();
  await drag(page, card(page, a!), column(page, 'In review'));
  await expect(page.getByText('Moved 2 tasks to In review', { exact: true })).toBeVisible();

  // Shift-click selects a range in reading order; "Select all in column" takes a whole column.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listitem', { name: /selected/ })).toHaveCount(0);
  await column(page, 'In review').getByRole('button', { name: 'In review column actions' }).click();
  await page.getByRole('menuitem', { name: 'Select all in column' }).click();
  await expect(page.getByRole('listitem', { name: /, selected$/ })).toHaveCount(2);
  await expect(page.getByText('selected', { exact: true })).toBeVisible();
});

test('drop onto a card in another column lands next to it', async ({ page, scratch }) => {
  const [a, , c] = await seedTasks(scratch, [
    { title: 'Traveller', status: 'To do' },
    { title: 'Doing one', status: 'In progress' },
    { title: 'Doing two', status: 'In progress' },
  ]);
  await openBoard(page, scratch, 'Traveller');
  await drag(page, card(page, a!), card(page, c!), 'top');
  await expect.poll(() => cardTitles(column(page, 'In progress'))).toEqual(['Doing one', 'Traveller', 'Doing two']);
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['In progress']);
  await page.reload();
  await expect(page.getByRole('listitem', { name: 'Traveller' })).toBeVisible();
  expect(await cardTitles(column(page, 'In progress'))).toEqual(['Doing one', 'Traveller', 'Doing two']);
});

test('a board with no columns yet offers to add the first task', async ({ page, scratch }) => {
  await page.goto(boardUrl(scratch));
  // Status columns exist even for an empty list.
  await expect(column(page, 'To do')).toBeVisible();
  await expect(column(page, 'To do').getByText('No tasks')).toBeVisible();
  // Grouped by assignee there is nothing to make columns from.
  await columnsBy(page, 'Assignees');
  await expect(page.getByText('No tasks yet')).toBeVisible();
  await shoot(page, 'empty');
  const input = page.getByPlaceholder('Add your first task and press Enter');
  await input.fill('Very first task @sam');
  await input.press('Enter');
  await expect(column(page, USERS.sam.name).getByRole('listitem', { name: 'Very first task' })).toBeVisible();
});

/** Switch the board's columns to another field from the toolbar. */
async function columnsBy(page: Page, name: string) {
  await page.getByRole('button', { name: /^Columns: / }).click();
  await page.getByRole('dialog').getByRole('button', { name, exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: `Columns: ${name}` })).toBeVisible();
}

test('group by priority: columns for every priority, and a drop sets it', async ({ page, scratch }) => {
  const [a, b] = await seedTasks(scratch, [
    { title: 'Urgent thing', status: 'To do', priority: 1 },
    { title: 'Someday thing', status: 'In progress' },
  ]);
  // Five columns: wide enough to drag from the first to the last without scrolling.
  await page.setViewportSize({ width: 1720, height: 900 });
  await openBoard(page, scratch, 'Urgent thing');
  await columnsBy(page, 'Priority');
  const labels = await page.getByRole('region', { name: /board$/ }).locator('section').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(labels).toEqual(['Urgent, 1 task', 'High, 0 tasks', 'Normal, 0 tasks', 'Low, 0 tasks', 'No priority, 1 task']);
  // Cards show their status when the columns are not statuses.
  await expect(card(page, b!).getByRole('button', { name: 'Status: In progress' })).toBeVisible();
  await shoot(page, 'by-priority');

  await drag(page, card(page, b!), column(page, 'High'));
  await expect(column(page, 'High').getByRole('listitem', { name: 'Someday thing' })).toBeVisible();
  await expect.poll(async () => (await taskRow(b!)).priority).toBe(2);
  await drag(page, card(page, a!), column(page, 'No priority'));
  await expect.poll(async () => (await taskRow(a!)).priority).toBe(0);
  // Inline add in a priority column sets the priority.
  await column(page, 'Low').getByRole('button', { name: 'Add task to Low' }).click();
  await page.getByPlaceholder('Task name, then Enter').fill('Low key');
  await page.getByPlaceholder('Task name, then Enter').press('Enter');
  await expect(column(page, 'Low').getByRole('listitem', { name: 'Low key' })).toBeVisible();
  await expect.poll(async () => (await db().from('tasks').select('priority').eq('list_id', scratch.listId).eq('title', 'Low key').single()).data?.priority).toBe(4);
});

test('group by assignee: a drop reassigns the card', async ({ page, scratch }) => {
  const [a, b] = await seedTasks(scratch, [
    { title: 'Alex task', status: 'To do', assignees: ['alex'] },
    { title: 'Sam task', status: 'To do', assignees: ['sam'] },
    { title: 'Nobody task', status: 'To do' },
  ]);
  await openBoard(page, scratch, 'Alex task');
  await columnsBy(page, 'Assignees');
  await expect(column(page, USERS.alex.name)).toBeVisible();
  await expect(column(page, USERS.sam.name)).toBeVisible();
  await expect(column(page, 'Unassigned')).toBeVisible();
  await shoot(page, 'by-assignee', { phone: false });

  await drag(page, card(page, a!), column(page, USERS.sam.name));
  await expect.poll(async () => (await taskRow(a!)).assignee_ids).toEqual([USERS.sam.id]);
  await expect(column(page, USERS.sam.name).getByRole('listitem', { name: 'Alex task' })).toBeVisible();
  await drag(page, card(page, b!), column(page, 'Unassigned'));
  await expect.poll(async () => (await taskRow(b!)).assignee_ids).toEqual([]);

  // Adding in a person's column assigns the new task to them.
  const samCol = column(page, USERS.sam.name);
  await samCol.getByRole('button', { name: `Add task to ${USERS.sam.name}` }).click();
  await samCol.getByPlaceholder('Task name, then Enter').fill('For Sam');
  await samCol.getByPlaceholder('Task name, then Enter').press('Enter');
  await expect(samCol.getByRole('listitem', { name: 'For Sam' })).toBeVisible();
  await expect.poll(async () => (await db().from('tasks').select('assignee_ids').eq('list_id', scratch.listId).eq('title', 'For Sam').single()).data?.assignee_ids).toEqual([USERS.sam.id]);
});

test('group by due date: a drop into Today sets the date; Overdue and Later take none', async ({ page, scratch }) => {
  const [undated, late] = await seedTasks(scratch, [
    { title: 'Undated', status: 'To do' },
    { title: 'Running late', status: 'To do', due: dayISO(-2) },
    { title: 'Far off', status: 'To do', due: dayISO(40) },
  ]);
  await page.setViewportSize({ width: 1720, height: 900 });
  await openBoard(page, scratch, 'Undated');
  await columnsBy(page, 'Due date');
  const labels = await page.getByRole('region', { name: /board$/ }).locator('section').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(labels).toEqual(['Overdue, 1 task', 'Today, 0 tasks', 'Tomorrow, 0 tasks', 'Later, 1 task', 'No date, 1 task']);
  // A bucket that is a range is not a value to set.
  await expect(column(page, 'Overdue').getByRole('button', { name: /^Add task to/ })).toHaveCount(0);
  await expect(column(page, 'Later').getByRole('button', { name: /^Add task to/ })).toHaveCount(0);
  await shoot(page, 'by-due', { phone: false });

  await drag(page, card(page, undated!), column(page, 'Today'));
  await expect(column(page, 'Today').getByRole('listitem', { name: 'Undated' })).toBeVisible();
  await expect.poll(async () => (await taskRow(undated!)).due_at).toMatch(new RegExp(`^${dayISO(0).slice(0, 10)}`));
  // Dropping onto Later changes nothing.
  await drag(page, card(page, late!), column(page, 'Later'));
  await page.waitForTimeout(400);
  await expect(column(page, 'Overdue').getByRole('listitem', { name: 'Running late' })).toBeVisible();
  expect((await taskRow(late!)).due_at).toMatch(new RegExp(`^${dayISO(-2).slice(0, 10)}`));
});

test('subtasks shown as cards name their parent and keep it when moved', async ({ page, scratch }) => {
  const [parent] = await seedTasks(scratch, [{ title: 'Parent task', status: 'To do' }]);
  const [child] = await seedTasks(scratch, [{ title: 'Child task', status: 'To do', parent, rank: 'b0' }]);
  await openBoard(page, scratch, 'Parent task');
  await expect(page.getByRole('listitem', { name: 'Child task' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Options', exact: true }).click();
  await page.getByRole('dialog').getByText('As tasks').click();
  await page.keyboard.press('Escape');
  const c = card(page, child!);
  await expect(c).toBeVisible();
  await expect(c.getByText('Parent task')).toBeVisible();
  await shoot(page, 'subtasks', { phone: false });
  await drag(page, c, column(page, 'In progress'));
  await expect(column(page, 'In progress').getByRole('listitem', { name: 'Child task' })).toBeVisible();
  await expect.poll(async () => (await taskRow(child!)).status_id).toBe(scratch.statuses['In progress']);
  expect((await taskRow(child!)).parent_id).toBe(parent);
});

test('a space board: columns by list move a card between lists, status columns span them', async ({ page, scratch }) => {
  const { data: other, error } = await db().from('nodes').insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name: 'Second list', rank: 'b0', created_by: USERS.alex.id }).select('id').single();
  expect(error).toBeNull();
  await seedTasks(scratch, [{ title: 'In the first list', status: 'To do' }]);
  const { data: t } = await db().from('tasks').insert({ list_id: other!.id, title: 'In the second list', status_id: scratch.statuses['To do'], rank: 'a5', created_by: USERS.alex.id }).select('id').single();
  await page.goto(`/w/${scratch.slug}/n/${scratch.spaceId}/default:${scratch.spaceId}:board`);
  await expect(page.getByRole('listitem', { name: 'In the second list' })).toBeVisible();
  // Both lists' tasks share the status columns; adding goes to a list that has the status.
  expect(await cardTitles(column(page, 'To do'))).toEqual(['In the first list', 'In the second list']);
  await column(page, 'In review').getByRole('button', { name: 'Add task to In review' }).click();
  await page.getByPlaceholder('Task name, then Enter').fill('Added on the space');
  await page.getByPlaceholder('Task name, then Enter').press('Enter');
  await expect(column(page, 'In review').getByRole('listitem', { name: 'Added on the space' })).toBeVisible();
  await page.keyboard.press('Escape');

  await columnsBy(page, 'List');
  await expect(column(page, 'Second list')).toBeVisible();
  await shoot(page, 'by-list', { phone: false });
  const first = page.getByRole('region', { name: /board$/ }).locator('section').first();
  await drag(page, card(page, t!.id), first);
  await expect.poll(async () => (await taskRow(t!.id)).list_id).toBe(scratch.listId);
  await expect(first.getByRole('listitem', { name: 'In the second list' })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await taskRow(t!.id)).list_id).toBe(other!.id);
  await expect(column(page, 'Second list').getByRole('listitem', { name: 'In the second list' })).toBeVisible();
});

test('group by a dropdown field: a drop sets the option', async ({ page, scratch }) => {
  const options = [
    { id: 'opt-design', label: 'Design', color: '#8b5cf6' },
    { id: 'opt-build', label: 'Build', color: '#3b82f6' },
    { id: 'opt-launch', label: 'Launch', color: '#22c55e' },
    { id: 'opt-qa', label: 'Quality assurance and final sign-off before launch', color: '#f59e0b' },
  ];
  const { data: field, error } = await db()
    .from('custom_fields')
    .insert({ workspace_id: scratch.workspaceId, scope_id: scratch.spaceId, type: 'dropdown', name: 'Stage', config: { options } })
    .select('id')
    .single();
  expect(error).toBeNull();
  const [a] = await seedTasks(scratch, [
    { title: 'Wireframes', status: 'To do', custom: { [field!.id]: 'opt-design' } },
    { title: 'Unstaged', status: 'To do' },
  ]);
  await openBoard(page, scratch, 'Wireframes');
  await columnsBy(page, 'Stage');
  const labels = await page.getByRole('region', { name: /board$/ }).locator('section').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  expect(labels).toEqual(['Design, 1 task', 'Build, 0 tasks', 'Launch, 0 tasks', 'Quality assurance and final sign-off before launch, 0 tasks', 'No Stage, 1 task']);
  await shoot(page, 'by-dropdown', { phone: false });

  await drag(page, card(page, a!), column(page, 'Launch'));
  await expect.poll(async () => (await taskRow(a!)).custom[field!.id]).toBe('opt-launch');
  await expect(column(page, 'Launch').getByRole('listitem', { name: 'Wireframes' })).toBeVisible();
  // Undo puts the old option back.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await taskRow(a!)).custom[field!.id]).toBe('opt-design');
});

test('the done column is empty while done tasks are hidden, and "Show them" reveals them', async ({ page, scratch }) => {
  const [, done] = await seedTasks(scratch, [
    { title: 'Open task', status: 'To do' },
    { title: 'Finished task', status: 'Done' },
  ]);
  await openBoard(page, scratch, 'Open task');
  const doneCol = column(page, 'Done');
  await expect(doneCol.getByText('Done tasks are hidden')).toBeVisible();
  // A task added here would disappear at once, so the column does not offer it.
  await expect(doneCol.getByRole('button', { name: /Add task/ })).toHaveCount(0);
  await doneCol.getByRole('button', { name: 'Show them' }).click();
  await expect(card(page, done!)).toBeVisible();
  await expect(doneCol.getByRole('button', { name: 'Add task to Done' })).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'Finished task, done' })).toBeVisible();
  // The view now has unsaved changes.
  await expect(page.getByRole('button', { name: 'Save view' })).toBeVisible();
  await shoot(page, 'done-shown', { phone: false });

  // Dragging a card into the done column while done tasks are hidden takes it out of view.
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(card(page, done!)).toHaveCount(0);
});

test('keyboard: arrows move focus, Enter opens, X selects, Shift+arrow moves the card', async ({ page, scratch }) => {
  const [a, b, c] = await seedTasks(scratch, [
    { title: 'Top card', status: 'To do' },
    { title: 'Second card', status: 'To do' },
    { title: 'Doing card', status: 'In progress' },
  ]);
  await openBoard(page, scratch, 'Top card');
  // One tab stop for the whole board: the first card.
  await expect(card(page, a!)).toHaveAttribute('tabindex', '0');
  await expect(card(page, b!)).toHaveAttribute('tabindex', '-1');
  await card(page, a!).focus();
  await page.keyboard.press('ArrowDown');
  await expect(card(page, b!)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(card(page, c!)).toBeFocused();
  // Past the last card with something in it: nothing to go to, focus stays.
  await page.keyboard.press('ArrowRight');
  await expect(card(page, c!)).toBeFocused();
  await page.keyboard.press('h');
  await expect(card(page, a!)).toBeFocused();
  await page.keyboard.press('End');
  await expect(card(page, b!)).toBeFocused();

  // X toggles selection without opening anything.
  await page.keyboard.press('x');
  await expect(page.getByRole('listitem', { name: 'Second card, selected' })).toBeVisible();
  await page.keyboard.press('x');
  await expect(page.getByRole('listitem', { name: 'Second card' })).toBeVisible();

  // Shift+Right moves the card a column over and focus follows it.
  await page.keyboard.press('Shift+ArrowRight');
  await expect(column(page, 'In progress').getByRole('listitem', { name: 'Second card' })).toBeVisible();
  await expect(card(page, b!)).toBeFocused();
  await expect.poll(async () => (await taskRow(b!)).status_id).toBe(scratch.statuses['In progress']);
  // Shift+Up moves it above the card it now sits under.
  await page.keyboard.press('Shift+ArrowUp');
  await expect.poll(() => cardTitles(column(page, 'In progress'))).toEqual(['Second card', 'Doing card']);
  await expect(card(page, b!)).toBeFocused();
  await shoot(page, 'keyboard-focus', { phone: false });

  // Enter opens the task panel.
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`task=${b}`));
  await expect(page.getByRole('dialog').getByRole('textbox', { name: /title/i }).first()).toHaveValue('Second card');
});

test('clicking a card opens the panel; its menu and quick-set buttons do not', async ({ page, scratch }) => {
  const [a] = await seedTasks(scratch, [{ title: 'Menu card', status: 'To do' }]);
  await openBoard(page, scratch, 'Menu card');
  const c = card(page, a!);
  await c.hover();
  await page.waitForTimeout(200);
  await snap(page, 'hover-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await snap(page, 'hover-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  // Let the colours settle back and the menu finish opening before the screenshot.
  await page.waitForTimeout(400);
  await c.getByRole('button', { name: 'Actions for Menu card' }).click();
  await expect(page.getByRole('menuitem', { name: 'Open full page' })).toBeVisible();
  await page.waitForTimeout(300);
  await snap(page, 'card-menu-light');
  await expect(page).not.toHaveURL(/task=/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: 'Open full page' })).toHaveCount(0);
  await expect(page).not.toHaveURL(/task=/);

  // Quick-set priority from the card: sets it without opening the task.
  await c.hover();
  await c.getByRole('button', { name: 'Set priority' }).click();
  await page.getByRole('option', { name: 'High' }).click();
  await expect.poll(async () => (await taskRow(a!)).priority).toBe(2);
  await expect(page).not.toHaveURL(/task=/);

  // The card menu's "Open" does open it.
  await c.hover();
  await c.getByRole('button', { name: 'Actions for Menu card' }).click();
  await page.getByRole('menuitem', { name: 'Open', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`task=${a}`));
  await expect(page.getByRole('dialog').getByRole('textbox', { name: /title/i }).first()).toHaveValue('Menu card');
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/task=/);

  // A plain click on the card opens the panel.
  await c.click();
  await expect(page).toHaveURL(new RegExp(`task=${a}`));
  const panel = page.getByRole('dialog');
  await expect(panel.getByRole('textbox', { name: /title/i }).first()).toHaveValue('Menu card');
  await shoot(page, 'panel-open', { phone: false });
});

test('phone width: columns scroll sideways and snap to a column', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'Phone one', status: 'To do', priority: 2, assignees: ['alex'], due: dayISO(0) },
    { title: 'Phone two', status: 'In progress' },
    { title: 'Phone three', status: 'In review' },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await openBoard(page, scratch, 'Phone one');
  const board = page.getByRole('region', { name: /board$/ });
  const style = await board.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { snap: cs.scrollSnapType, overflowX: cs.overflowX, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, docWidth: document.documentElement.scrollWidth };
  });
  expect(style.snap).toBe('x mandatory');
  expect(style.overflowX).toBe('auto');
  expect(style.scrollWidth).toBeGreaterThan(style.clientWidth);
  // The page itself never scrolls sideways; only the board does.
  expect(style.docWidth).toBeLessThanOrEqual(375);

  // A swipe that stops part way settles on a column edge.
  await board.evaluate((el) => el.scrollBy({ left: 180, behavior: 'instant' }));
  await page.waitForTimeout(600);
  const settled = await board.evaluate((el) => {
    const pad = parseFloat(getComputedStyle(el).scrollPaddingLeft) || 0;
    const left = el.getBoundingClientRect().left + pad;
    return [...el.querySelectorAll('section')].map((s) => Math.round(s.getBoundingClientRect().left - left));
  });
  expect(settled).toContain(0);
  await expect(column(page, 'In progress')).toBeInViewport({ ratio: 0.9 });
  await snap(page, 'phone-snapped-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await snap(page, 'phone-snapped-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Tapping a card opens the task.
  await page.getByRole('listitem', { name: 'Phone two' }).click();
  await expect(page).toHaveURL(/task=/);
  await page.waitForTimeout(400);
  await snap(page, 'phone-panel');
});

test('rename a card in place with the pencil or F2, without opening it', async ({ page, scratch }) => {
  const [a] = await seedTasks(scratch, [{ title: 'Draft the onboarding email for new workspace owners', status: 'To do', priority: 2 }]);
  await openBoard(page, scratch, 'Draft the onboarding email for new workspace owners');
  const c = card(page, a!);
  await c.hover();
  await c.getByRole('button', { name: /^Rename / }).click();
  const box = c.getByRole('textbox', { name: 'Task name' });
  await expect(box).toBeFocused();
  await snap(page, 'rename-light');
  await box.fill('Draft the onboarding email');
  await box.press('Enter');
  await expect(page.getByRole('listitem', { name: 'Draft the onboarding email' })).toBeVisible();
  await expect.poll(async () => (await taskRow(a!)).title).toBe('Draft the onboarding email');
  await expect(page).not.toHaveURL(/task=/);
  // Focus is back on the card, so F2 renames again; Escape discards.
  await expect(c).toBeFocused();
  await page.keyboard.press('F2');
  await expect(box).toBeFocused();
  await box.fill('Something else');
  await box.press('Escape');
  await expect(c).toBeFocused();
  await page.waitForTimeout(300);
  expect((await taskRow(a!)).title).toBe('Draft the onboarding email');
});

test('a collapsed column still takes drops', async ({ page, scratch }) => {
  const [a] = await seedTasks(scratch, [{ title: 'Into the strip', status: 'To do' }]);
  await openBoard(page, scratch, 'Into the strip');
  await column(page, 'In review').getByRole('button', { name: 'In review column actions' }).click();
  await page.getByRole('menuitem', { name: 'Collapse column' }).click();
  const strip = page.getByRole('region', { name: /^In review, 0 tasks, collapsed$/ });
  await drag(page, card(page, a!), strip);
  await expect(page.getByRole('region', { name: 'In review, 1 task, collapsed' })).toBeVisible();
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['In review']);
});

test('dropping on the hidden done column completes the task and Undo brings it back', async ({ page, scratch }) => {
  const [a] = await seedTasks(scratch, [{ title: 'Finish me', status: 'In progress' }]);
  await openBoard(page, scratch, 'Finish me');
  await drag(page, card(page, a!), column(page, 'Done'));
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['Done']);
  // Done tasks are hidden on this board, so the card leaves the view.
  await expect(card(page, a!)).toHaveCount(0);
  await expect(column(page, 'Done').getByText('Done tasks are hidden')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(column(page, 'In progress').getByRole('listitem', { name: 'Finish me' })).toBeVisible();
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['In progress']);
});

test('a sorted board explains why it will not reorder, but still moves between columns', async ({ page, scratch }) => {
  const [a, b] = await seedTasks(scratch, [
    { title: 'Due later', status: 'To do', due: dayISO(5) },
    { title: 'Due sooner', status: 'To do', due: dayISO(1) },
  ]);
  await openBoard(page, scratch, 'Due later');
  await page.getByRole('button', { name: 'Sort' }).click();
  await page.getByRole('button', { name: 'Add sort' }).click();
  await page.keyboard.press('Escape');
  // Sorted by due date: the sooner one first, whatever the rank says.
  await expect.poll(() => cardTitles(column(page, 'To do'))).toEqual(['Due sooner', 'Due later']);
  const before = (await taskRow(a!)).rank;
  await drag(page, card(page, a!), card(page, b!), 'top');
  await expect(page.getByText('This board is sorted')).toBeVisible();
  expect(await cardTitles(column(page, 'To do'))).toEqual(['Due sooner', 'Due later']);
  expect((await taskRow(a!)).rank).toBe(before);

  await drag(page, card(page, a!), column(page, 'In progress'));
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['In progress']);
});

test('search that matches nothing keeps the columns and says so', async ({ page, scratch }) => {
  await seedTasks(scratch, [{ title: 'Findable', status: 'To do' }]);
  await openBoard(page, scratch, 'Findable');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByPlaceholder('Search tasks…').fill('zzzz nothing');
  await expect(page.getByText('No tasks match the current search and filters.')).toBeVisible();
  await expect(column(page, 'To do')).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'Findable' })).toHaveCount(0);
  await shoot(page, 'no-match', { phone: false });
  await page.getByPlaceholder('Search tasks…').fill('findable');
  await expect(page.getByRole('listitem', { name: 'Findable' })).toBeVisible();
  await expect(page.getByText('No tasks match the current search and filters.')).toHaveCount(0);
});

test('another person sees a card move live', async ({ page, browser, scratch }) => {
  const [a] = await seedTasks(scratch, [{ title: 'Live card', status: 'To do' }]);
  const sam = await pageAs(browser, 'sam');
  // Broadcasts are not replayed, so Sam has to be listening before Alex moves the card.
  const joined = new Promise<void>((resolve) => {
    sam.on('websocket', (ws) =>
      ws.on('framereceived', ({ payload }) => {
        if (String(payload).includes(`realtime:list:${scratch.listId}","phx_reply",{"status":"ok"`)) resolve();
      }),
    );
  });
  await openBoard(sam, scratch, 'Live card');
  await joined;
  await openBoard(page, scratch, 'Live card');
  await drag(page, card(page, a!), column(page, 'In progress'));
  await expect.poll(async () => (await taskRow(a!)).status_id).toBe(scratch.statuses['In progress']);
  await expect(column(sam, 'In progress').getByRole('listitem', { name: 'Live card' })).toBeVisible({ timeout: 15_000 });
  await sam.context().close();
});

test('a guest who can only comment cannot drag, add or rename', async ({ browser, scratch }) => {
  const [a] = await seedTasks(scratch, [{ title: 'Look but do not touch', status: 'To do' }]);
  const { error } = await db().from('access_grants').insert({ workspace_id: scratch.workspaceId, node_id: scratch.spaceId, user_id: USERS.casey.id, perm: 2 });
  expect(error).toBeNull();
  const casey = await pageAs(browser, 'casey');
  await openBoard(casey, scratch, 'Look but do not touch');
  await expect(casey.getByRole('button', { name: /^Add task to/ })).toHaveCount(0);
  const c = card(casey, a!);
  await c.hover();
  await expect(c.getByRole('button', { name: /^Rename/ })).toHaveCount(0);
  await expect(c).not.toHaveAttribute('draggable', 'true');
  // The keyboard says why instead of failing silently.
  await c.focus();
  await casey.keyboard.press('Shift+ArrowRight');
  await expect(casey.getByText('You can view this task but not move it')).toBeAttached();
  expect((await taskRow(a!)).status_id).toBe(scratch.statuses['To do']);
  // Opening still works.
  await c.click();
  await expect(casey).toHaveURL(new RegExp(`task=${a}`));
  await casey.context().close();
});

test('a long column is virtualised and End reaches its last card', async ({ page, scratch }) => {
  // Enough to overflow the column many times over. Kept modest: every task insert also bumps the
  // workspace's task counter, and that row change is broadcast to every open client.
  const rows = Array.from({ length: 90 }, (_, i) => ({
    list_id: scratch.listId,
    title: `Bulk card ${String(i + 1).padStart(3, '0')}`,
    status_id: scratch.statuses['To do'],
    rank: `r${String(i).padStart(4, '0')}`,
    created_by: USERS.alex.id,
  }));
  const { error } = await db().from('tasks').insert(rows);
  expect(error).toBeNull();
  await openBoard(page, scratch, 'Bulk card 001');
  await expect(page.getByRole('region', { name: 'To do, 90 tasks' })).toBeVisible();
  // Only the cards near the viewport are in the DOM.
  expect(await column(page, 'To do').getByRole('listitem').count()).toBeLessThan(35);
  await page.getByRole('listitem', { name: 'Bulk card 001' }).focus();
  await page.keyboard.press('End');
  const last = page.getByRole('listitem', { name: 'Bulk card 090' });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport();
  await page.keyboard.press('Home');
  await expect(page.getByRole('listitem', { name: 'Bulk card 001' })).toBeFocused();
  await snap(page, 'long-column-light');
});

const { defaultBrowserType: _browser, ...pixel } = devices['Pixel 7'];

test.describe('on a touch phone', () => {
  test.use(pixel);

  test('cards show their menu, hide the hover-only buttons, and a tap opens the task', async ({ page, scratch }) => {
    await seedTasks(scratch, [
      { title: 'Phone one', status: 'To do', priority: 2, assignees: ['alex'], due: dayISO(0) },
      { title: 'Bare phone card', status: 'To do' },
      { title: 'Phone two', status: 'In progress' },
    ]);
    await openBoard(page, scratch, 'Phone one');
    const bare = page.getByRole('listitem', { name: 'Bare phone card' });
    // No pointer to hover with: the menu is always there, the "set" buttons and rename never are,
    // and a card with nothing set is just its title.
    await expect(bare.getByRole('button', { name: 'Actions for Bare phone card' })).toBeVisible();
    await expect(bare.getByRole('button', { name: 'Assign' })).toBeHidden();
    await expect(bare.getByRole('button', { name: /^Rename/ })).toBeHidden();
    const pad = await bare.evaluate((el) => {
      const title = el.querySelector('.line-clamp-3')!.getBoundingClientRect();
      return Math.round(el.getBoundingClientRect().bottom - title.bottom);
    });
    expect(pad).toBeLessThanOrEqual(12);
    await page.waitForTimeout(300);
    await snap(page, 'touch-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForTimeout(400);
    await snap(page, 'touch-dark');
    await page.emulateMedia({ colorScheme: 'light' });

    // The board scrolls sideways and settles on a column.
    const board = page.getByRole('region', { name: /board$/ });
    await board.evaluate((el) => el.scrollBy({ left: 150, behavior: 'instant' }));
    await expect(column(page, 'In progress')).toBeInViewport({ ratio: 0.9 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);

    await page.getByRole('listitem', { name: 'Phone two' }).tap();
    await expect(page).toHaveURL(/task=/);
  });
});
