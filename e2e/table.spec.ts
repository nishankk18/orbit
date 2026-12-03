/**
 * Table view, end to end: columns from built-ins and custom fields, creating every field type
 * from the "+" column and editing its cells, read-only computed cells, column layout saved to the
 * view, header menus, footer calculations, adding and selecting rows, keyboard navigation, and a
 * 2,000-task table. Screenshots land in test-results/qa-table-*.png for visual review.
 */
import type { Locator, Page } from '@playwright/test';

import { db, dayISO, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS } from './support/env';
import { expect, test } from './support/test';

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/** A saved Table view on the scratch list (created through the service role), opened in the page. */
async function openTable(page: Page, scratch: Scratch, config: Record<string, unknown> = {}): Promise<string> {
  const { data, error } = await db()
    .from('views')
    .insert({
      workspace_id: scratch.workspaceId,
      node_id: scratch.listId,
      type: 'table',
      name: 'Table',
      config: { v: 1, groupBy: 'none', showSubtasks: 'separate', ...config },
      owner_id: USERS.alex.id,
      rank: 'a0',
    })
    .select('id')
    .single();
  if (error) throw error;
  await page.goto(`/w/${scratch.slug}/n/${scratch.listId}/${data.id}`);
  await expect(page.getByRole('grid')).toBeVisible();
  return data.id as string;
}

async function viewConfig(viewId: string): Promise<Record<string, unknown>> {
  const { data, error } = await db().from('views').select('config').eq('id', viewId).single();
  if (error) throw error;
  return data.config as Record<string, unknown>;
}

/** A custom field on the scratch list, made through the service role. */
async function makeField(scratch: Scratch, type: string, name: string, config: Record<string, unknown> = {}, rank = 'a0'): Promise<string> {
  const { data, error } = await db()
    .from('custom_fields')
    .insert({ workspace_id: scratch.workspaceId, scope_id: scratch.listId, type, name, config, rank, created_by: USERS.alex.id })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

async function fieldId(scratch: Scratch, name: string): Promise<string> {
  const { data, error } = await db().from('custom_fields').select('id').eq('scope_id', scratch.listId).eq('name', name).single();
  if (error) throw error;
  return data.id as string;
}

async function customValue(taskId: string, field: string): Promise<unknown> {
  return ((await taskRow(taskId)).custom as Record<string, unknown>)[field] ?? null;
}

const grid = (page: Page) => page.getByRole('grid');
const row = (page: Page, title: string) => grid(page).getByRole('row').filter({ has: page.getByRole('button', { name: title, exact: true }) });
const header = (page: Page, name: string) => grid(page).getByRole('columnheader').filter({ hasText: new RegExp(`^${name}$`) });

/** Header texts in order (Name first), skipping the trailing "+" column. */
async function headerNames(page: Page): Promise<string[]> {
  const texts = await grid(page).getByRole('columnheader').allInnerTexts();
  return texts.map((t) => t.replace('#', '').trim()).filter(Boolean);
}

/** The cell under a column for a task, found through the header's column index. */
async function cell(page: Page, title: string, column: string): Promise<Locator> {
  const index = await header(page, column).getAttribute('aria-colindex');
  return row(page, title).locator(`[role="gridcell"][aria-colindex="${index}"]`);
}

/** "+" column → New field… → type, name (and any type settings) → Create field. */
async function createField(page: Page, typeLabel: string, name: string, configure?: (dialog: Locator) => Promise<void>) {
  await grid(page).getByRole('button', { name: 'Add column' }).click();
  await page.getByRole('button', { name: 'New field…' }).click();
  const dialog = page.getByRole('dialog', { name: 'New custom field' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: typeLabel, exact: true }).click();
  await dialog.getByRole('textbox').first().fill(name);
  if (configure) await configure(dialog);
  await dialog.getByRole('button', { name: 'Create field' }).click();
  await expect(dialog).toBeHidden();
  await expect(header(page, name)).toBeVisible();
}

/** Click a text-like cell, type a value and press Enter. */
async function typeInCell(page: Page, title: string, field: string, value: string) {
  await row(page, title).getByRole('button', { name: new RegExp(`^${field}:`) }).click();
  const input = row(page, title).getByRole('textbox');
  await expect(input).toBeFocused();
  await input.fill(value);
  await input.press('Enter');
  await expect(input).toBeHidden();
}

/**
 * Click an item in an open submenu the way a mouse gets there: Radix keeps a submenu open only
 * while the pointer heads towards it, and one that flipped to the left of its menu closes on a
 * single-step jump across.
 */
async function clickInSubmenu(page: Page, item: Locator) {
  await expect(item).toBeVisible();
  const box = (await item.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
  await item.click();
}

/** Wait for focus to come back into the grid (a closing menu or picker hands it back a frame later). */
async function focusBackInGrid(page: Page) {
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="grid"]') !== null)).toBe(true);
}

async function nextFrame(page: Page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** QA screenshots; QA_SHOTS points them somewhere other runs will not clean up. */
async function shoot(page: Page, name: string) {
  // Let menus and dialogs finish popping in, and colours finish their transition after a theme
  // switch (a frame first, so the switch has started them; endless spinners aside).
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.all(finite.map((a) => a.finished.catch(() => undefined)));
  });
  await page.screenshot({ path: `${process.env.QA_SHOTS ?? 'test-results'}/qa-table-${name}.png` });
}

async function shootThemes(page: Page, name: string) {
  await page.emulateMedia({ colorScheme: 'light' });
  await shoot(page, `${name}-light`);
  await page.emulateMedia({ colorScheme: 'dark' });
  await shoot(page, `${name}-dark`);
  await page.emulateMedia({ colorScheme: 'light' });
}

// ---------------------------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------------------------

test('default columns: everyday built-ins, then custom fields in scope', async ({ page, scratch }) => {
  await makeField(scratch, 'currency', 'Budget', { currency: 'USD', decimals: 0 }, 'a0');
  await makeField(scratch, 'dropdown', 'Effort', { options: [{ id: 's', label: 'Small', color: '#22c55e' }, { id: 'l', label: 'Large', color: '#ef4444' }] }, 'a1');
  const budget = await fieldId(scratch, 'Budget');
  const effort = await fieldId(scratch, 'Effort');
  await seedTasks(scratch, [
    { title: 'Alpha', status: 'To do', priority: 2, assignees: ['alex'], due: dayISO(1), custom: { [budget]: 1200, [effort]: 's' } },
    { title: 'Beta', status: 'In progress', priority: 1, custom: { [budget]: 800, [effort]: 'l' } },
  ]);
  await openTable(page, scratch);

  expect(await headerNames(page)).toEqual(['Name', 'Status', 'Assignees', 'Due date', 'Priority', 'Tags', 'Budget', 'Effort']);
  await expect(await cell(page, 'Alpha', 'Budget')).toHaveText('$1,200');
  await expect(await cell(page, 'Beta', 'Effort')).toHaveText('Large');
  await expect(await cell(page, 'Alpha', 'Due date')).toHaveText('Tomorrow');
  await expect(await cell(page, 'Alpha', 'Priority')).toHaveText('High');
  // Built-in cells and a numeric custom field get a grand total in the pinned footer.
  await expect(grid(page).getByRole('button', { name: /^Budget: Sum \$2,000/ })).toBeVisible();
  await expect(grid(page).getByText('2 tasks')).toBeVisible();
  await shootThemes(page, 'default');

  // Short columns show their whole name; the menu button floats over the end only on hover.
  const assignees = header(page, 'Assignees');
  const label = assignees.locator('[title="Assignees"] span');
  expect(await label.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const menu = grid(page).getByRole('button', { name: 'Assignees column options' });
  await expect(menu).toHaveCSS('opacity', '0');
  await assignees.hover();
  await expect(menu).toHaveCSS('opacity', '1');
  await shootThemes(page, 'header-hover');
});

// ---------------------------------------------------------------------------------------------
// Every field type, created from the "+" column and edited in place
// ---------------------------------------------------------------------------------------------

test('text-like fields: create from the + column, edit in the cell, values persist', async ({ page, scratch }) => {
  test.setTimeout(120_000);
  const [alpha] = await seedTasks(scratch, [{ title: 'Alpha', status: 'To do' }, { title: 'Beta', status: 'To do' }]);
  await openTable(page, scratch);

  await createField(page, 'Text', 'Notes');
  await createField(page, 'Long text', 'Details');
  await createField(page, 'Money', 'Budget', async (d) => {
    await d.locator('select').nth(1).selectOption('EUR');
  });
  await createField(page, 'Percent', 'Share');
  await createField(page, 'Progress', 'Done %');
  await createField(page, 'Website', 'Site');
  await createField(page, 'Email', 'Contact');
  await createField(page, 'Phone', 'Phone');
  await createField(page, 'Location', 'Where');
  await shoot(page, 'fields-created');

  await typeInCell(page, 'Alpha', 'Notes', 'Call the vendor');
  await typeInCell(page, 'Alpha', 'Budget', '1234.5');
  await typeInCell(page, 'Alpha', 'Share', '12.5');
  await typeInCell(page, 'Alpha', 'Done %', '65');
  await typeInCell(page, 'Alpha', 'Site', 'example.com/docs');
  await typeInCell(page, 'Alpha', 'Contact', 'vendor@example.com');
  await typeInCell(page, 'Alpha', 'Phone', '+1 555 0100');
  await typeInCell(page, 'Alpha', 'Where', '1 Main St, Springfield');
  // Long text edits in a popover and saves when it closes.
  await row(page, 'Alpha').getByRole('button', { name: /^Details:/ }).click();
  await page.getByRole('dialog').locator('textarea').fill('Line one\nLine two');
  await page.keyboard.press('Escape');

  const names = ['Notes', 'Details', 'Budget', 'Share', 'Done %', 'Site', 'Contact', 'Phone', 'Where'];
  const ids = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await fieldId(scratch, n)] as const)));
  await expect.poll(() => customValue(alpha!, ids.Details!)).toBe('Line one\nLine two');
  await expect.poll(() => customValue(alpha!, ids.Where!)).toEqual({ address: '1 Main St, Springfield' });
  const custom = (await taskRow(alpha!)).custom as Record<string, unknown>;
  expect(custom[ids.Notes!]).toBe('Call the vendor');
  expect(custom[ids.Budget!]).toBe(1234.5);
  expect(custom[ids.Share!]).toBe(12.5);
  expect(custom[ids['Done %']!]).toBe(65);
  expect(custom[ids.Site!]).toBe('example.com/docs');
  expect(custom[ids.Contact!]).toBe('vendor@example.com');
  expect(custom[ids.Phone!]).toBe('+1 555 0100');

  // Rendered values survive a reload (read back from the database).
  await page.reload();
  await expect(await cell(page, 'Alpha', 'Notes')).toHaveText('Call the vendor');
  await expect(await cell(page, 'Alpha', 'Details')).toHaveText('Line one Line two');
  await expect(await cell(page, 'Alpha', 'Budget')).toHaveText('€1,234.50');
  await expect(await cell(page, 'Alpha', 'Share')).toHaveText('12.5%');
  await expect(await cell(page, 'Alpha', 'Done %')).toHaveText('65%');
  await expect(await cell(page, 'Alpha', 'Site')).toContainText('example.com/docs');
  // The open-link button only shows on hover.
  await (await cell(page, 'Alpha', 'Site')).hover();
  await expect((await cell(page, 'Alpha', 'Site')).getByRole('link', { name: 'Open' })).toHaveAttribute('href', 'https://example.com/docs');
  await expect(await cell(page, 'Alpha', 'Contact')).toContainText('vendor@example.com');
  await (await cell(page, 'Alpha', 'Contact')).hover();
  await expect((await cell(page, 'Alpha', 'Contact')).getByRole('link', { name: 'Open' })).toHaveAttribute('href', 'mailto:vendor@example.com');
  await expect(await cell(page, 'Alpha', 'Phone')).toContainText('+1 555 0100');
  await expect(await cell(page, 'Alpha', 'Where')).toHaveText('1 Main St, Springfield');
  // Money, percent and progress are numeric, so the footer totals them.
  await expect(grid(page).getByRole('button', { name: /^Budget: Sum €1,234\.50/ })).toBeVisible();
  await expect(grid(page).getByRole('button', { name: /^Share: Avg 12\.5%/ })).toBeVisible();

  // Clearing a value removes it; Escape abandons an edit.
  await typeInCell(page, 'Alpha', 'Notes', '');
  await expect.poll(() => customValue(alpha!, ids.Notes!)).toBeNull();
  await row(page, 'Alpha').getByRole('button', { name: /^Share:/ }).click();
  await row(page, 'Alpha').getByRole('textbox').fill('99');
  await row(page, 'Alpha').getByRole('textbox').press('Escape');
  await expect(await cell(page, 'Alpha', 'Share')).toHaveText('12.5%');
  expect(await customValue(alpha!, ids.Share!)).toBe(12.5);
  await shootThemes(page, 'text-fields');
});

// FIXME(src/features/fields/FieldCell.tsx): a custom Number field hits the built-in `case 'number'`
// (the task ID, ACM-123) in FieldCellInner's first switch, so its cells show the task ID and are
// read-only. That switch must only handle built-ins (e.g. `if (!field.custom) switch …`).
test('number field: create from the + column and edit the cell', async ({ page, scratch }) => {
  const [alpha] = await seedTasks(scratch, [{ title: 'Alpha', status: 'To do' }, { title: 'Beta', status: 'To do' }]);
  await openTable(page, scratch);
  await createField(page, 'Number', 'Count', async (d) => {
    await d.locator('select').nth(1).selectOption('0');
  });
  const id = await fieldId(scratch, 'Count');
  await typeInCell(page, 'Alpha', 'Count', '42');
  await typeInCell(page, 'Beta', 'Count', '8');
  await expect.poll(() => customValue(alpha!, id)).toBe(42);
  await expect(await cell(page, 'Alpha', 'Count')).toHaveText('42');
  await expect(grid(page).getByRole('button', { name: /^Count: Sum 50/ })).toBeVisible();
});

test('picker fields: dropdown, labels, date, people and checkbox', async ({ page, scratch }) => {
  test.setTimeout(120_000);
  const [alpha] = await seedTasks(scratch, [{ title: 'Alpha', status: 'To do' }, { title: 'Beta', status: 'To do' }]);
  await openTable(page, scratch);

  await createField(page, 'Dropdown', 'Stage', async (d) => {
    // Rename the default options (after the name and description boxes).
    await d.getByRole('textbox').nth(2).fill('Planned');
    await d.getByRole('textbox').nth(3).fill('Shipped');
  });
  await createField(page, 'Labels', 'Channels');
  await createField(page, 'Date', 'Launch');
  await createField(page, 'People', 'Reviewers');
  await createField(page, 'Checkbox', 'Approved');
  const names = ['Stage', 'Channels', 'Launch', 'Reviewers', 'Approved'];
  const ids = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await fieldId(scratch, n)] as const)));

  // Dropdown: one option, the picker closes itself.
  await row(page, 'Alpha').getByRole('button', { name: /^Stage:/ }).click();
  await page.getByRole('option', { name: 'Shipped' }).click();
  await expect(page.getByRole('option', { name: 'Shipped' })).toBeHidden();
  await expect.poll(() => customValue(alpha!, ids.Stage!)).toBe('o2');
  await expect(await cell(page, 'Alpha', 'Stage')).toHaveText('Shipped');

  // Labels: several options.
  await row(page, 'Alpha').getByRole('button', { name: /^Channels:/ }).click();
  await page.getByRole('option', { name: 'Option 1' }).click();
  await page.getByRole('option', { name: 'Option 2' }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => customValue(alpha!, ids.Channels!)).toEqual(['o1', 'o2']);
  await expect(await cell(page, 'Alpha', 'Channels')).toHaveText('Option 1Option 2');

  // Date: an all-day date, stored as UTC midnight.
  await row(page, 'Alpha').getByRole('button', { name: /^Launch:/ }).click();
  await page.getByRole('button', { name: /^Tomorrow/ }).click();
  await expect.poll(() => customValue(alpha!, ids.Launch!)).toEqual({ at: dayISO(1), allDay: true });
  await expect(await cell(page, 'Alpha', 'Launch')).toHaveText('Tomorrow');

  // People: several people.
  await row(page, 'Alpha').getByRole('button', { name: /^Reviewers:/ }).click();
  await page.getByRole('option', { name: /Sam Lee/ }).click();
  await page.getByRole('option', { name: /Jordan Patel/ }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => customValue(alpha!, ids.Reviewers!)).toEqual([USERS.sam.id, USERS.jordan.id]);

  // Checkbox toggles on and off with a click.
  await row(page, 'Alpha').getByRole('button', { name: /^Approved:/ }).click();
  await expect.poll(() => customValue(alpha!, ids.Approved!)).toBe(true);

  await page.reload();
  await expect(await cell(page, 'Alpha', 'Stage')).toHaveText('Shipped');
  await expect(await cell(page, 'Alpha', 'Channels')).toHaveText('Option 1Option 2');
  await expect(await cell(page, 'Alpha', 'Launch')).toHaveText('Tomorrow');
  await expect(row(page, 'Alpha').getByRole('button', { name: 'Reviewers: Sam Lee, Jordan Patel' })).toBeVisible();
  await expect(row(page, 'Alpha').getByRole('button', { name: 'Approved: Yes' })).toBeVisible();
  await shootThemes(page, 'picker-fields');

  await row(page, 'Alpha').getByRole('button', { name: /^Approved:/ }).click();
  await expect.poll(() => customValue(alpha!, ids.Approved!)).toBeNull();
});

// FIXME(src/features/fields/FieldCell.tsx): the Rating case wraps its star buttons in a disabled
// Shell <button>, so clicks on the stars never arrive (and buttons nest). It needs a plain <span>
// wrapper instead of `<Shell editable={false}>`.
test('rating field: click a star to rate', async ({ page, scratch }) => {
  const [alpha] = await seedTasks(scratch, [{ title: 'Alpha', status: 'To do' }]);
  await openTable(page, scratch);
  await createField(page, 'Rating', 'Impact');
  const id = await fieldId(scratch, 'Impact');
  await row(page, 'Alpha').getByRole('button', { name: '4 stars' }).click();
  await expect.poll(() => customValue(alpha!, id)).toBe(4);
  await expect(grid(page).getByRole('button', { name: /^Impact: Avg 4/ })).toBeVisible();
  // Clicking the same star again clears the rating.
  await row(page, 'Alpha').getByRole('button', { name: '4 stars' }).click();
  await expect.poll(() => customValue(alpha!, id)).toBeNull();
});

test('formula, relationship and rollup: computed cells are read-only and follow their inputs', async ({ page, scratch }) => {
  test.setTimeout(120_000);
  // Unique names: formulas and rollups pick fields by name from the whole workspace.
  const tag = Math.random().toString(36).slice(2, 7);
  const [alpha, beta] = await seedTasks(scratch, [{ title: `Alpha ${tag}`, status: 'To do' }, { title: `Beta ${tag}`, status: 'To do' }]);
  await openTable(page, scratch);
  const A = `Alpha ${tag}`;
  const B = `Beta ${tag}`;
  const budget = `Budget ${tag}`;
  const link = `Depends ${tag}`;

  await createField(page, 'Money', budget);
  await createField(page, 'Formula', 'Double', async (d) => {
    await d.getByPlaceholder(/Budget/).fill(`{${budget}} * 2`);
    await expect(d.getByText(/Put field names in/)).toBeVisible();
  });
  await createField(page, 'Relationship', link);
  await createField(page, 'Rollup', 'Linked budget', async (d) => {
    await d.locator('select').nth(1).selectOption({ label: link });
    await d.locator('select').nth(2).selectOption('sum');
    await d.locator('select').nth(3).selectOption({ label: budget });
  });
  const linkId = await fieldId(scratch, link);

  await typeInCell(page, A, budget, '100');
  await typeInCell(page, B, budget, '250');
  await expect(await cell(page, A, 'Double')).toHaveText('200');
  await expect(await cell(page, B, 'Double')).toHaveText('500');

  // Computed cells cannot be edited.
  await expect(await cell(page, A, 'Double')).toHaveAttribute('aria-readonly', 'true');
  await expect(await cell(page, A, 'Linked budget')).toHaveAttribute('aria-readonly', 'true');
  await expect((await cell(page, A, 'Double')).getByRole('button')).toBeDisabled();

  // Link Alpha to Beta through the relationship cell's task search.
  await row(page, A).getByRole('button', { name: new RegExp(`^${link}:`) }).click();
  await page.getByPlaceholder('Search tasks…').fill(B);
  await page.getByRole('option', { name: new RegExp(B) }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => customValue(alpha!, linkId)).toEqual([beta]);
  await expect(await cell(page, A, link)).toHaveText(B);
  await expect(await cell(page, A, 'Linked budget')).toHaveText('250');

  // Editing the linked task's budget flows through the rollup and the formula.
  await typeInCell(page, B, budget, '300');
  await expect(await cell(page, B, 'Double')).toHaveText('600');
  await expect(await cell(page, A, 'Linked budget')).toHaveText('300');
  await shootThemes(page, 'computed-fields');
});

// FIXME(src/features/fields/FieldEditorDialog.tsx): toStoredExpression gets every field in the
// workspace in creation order, so {Budget} binds to the Marketing space's Budget field rather than
// this list's. refFields should list the fields that apply to the chosen scope first.
test('a formula can refer to a field by a name another space also uses', async ({ page, scratch }) => {
  // The seed's Marketing space has a "Budget" field too; {Budget} here must mean this list's.
  const [alpha] = await seedTasks(scratch, [{ title: 'Alpha', status: 'To do' }]);
  await openTable(page, scratch);
  await createField(page, 'Money', 'Budget');
  await createField(page, 'Formula', 'Double', async (d) => {
    await d.getByPlaceholder(/Budget/).fill('{Budget} * 2');
  });
  await typeInCell(page, 'Alpha', 'Budget', '100');
  await expect(await cell(page, 'Alpha', 'Double')).toHaveText('200');
  void alpha;
});

// ---------------------------------------------------------------------------------------------
// Column layout, saved with the view
// ---------------------------------------------------------------------------------------------

async function width(locator: Locator): Promise<number> {
  return Math.round((await locator.boundingBox())!.width);
}

type ColumnSetting = { field: string; width?: number; hidden?: boolean };

test('resize and reorder columns, then Save view keeps the layout', async ({ page, scratch }) => {
  await seedTasks(scratch, [{ title: 'Alpha', status: 'To do', priority: 2 }, { title: 'Beta', status: 'In progress', priority: 3 }]);
  const viewId = await openTable(page, scratch);
  const priority = header(page, 'Priority');
  const before = await width(priority);

  // Drag the Priority column's right edge 60px wider.
  const handle = grid(page).getByRole('separator', { name: 'Resize Priority column' });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(box.x + box.width / 2 + i * 10, box.y + box.height / 2);
  await page.mouse.up();
  await expect.poll(() => width(priority)).toBe(before + 60);
  // Body cells follow the header.
  expect(await width(await cell(page, 'Alpha', 'Priority'))).toBe(before + 60);

  // Arrow keys on a focused handle nudge the width by 16px.
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => width(priority)).toBe(before + 44);

  // Drag the Tags header onto the left edge of Status.
  const tags = header(page, 'Tags');
  const status = header(page, 'Status');
  await tags.getByText('Tags').dragTo(status, { targetPosition: { x: 4, y: 18 } });
  await expect.poll(() => headerNames(page)).toEqual(['Name', 'Tags', 'Status', 'Assignees', 'Due date', 'Priority']);
  await shoot(page, 'layout-dirty');

  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(page.getByRole('button', { name: 'Save view' })).toBeHidden();
  await expect
    .poll(async () => (await viewConfig(viewId)).columns as ColumnSetting[])
    .toEqual([{ field: 'tags' }, { field: 'status' }, { field: 'assignees' }, { field: 'due_at' }, { field: 'priority', width: before + 44 }]);

  // Reloaded from the saved view.
  await page.reload();
  await expect(header(page, 'Priority')).toBeVisible();
  expect(await headerNames(page)).toEqual(['Name', 'Tags', 'Status', 'Assignees', 'Due date', 'Priority']);
  expect(await width(header(page, 'Priority'))).toBe(before + 44);

  // Double-click the handle to go back to the default width.
  await grid(page).getByRole('separator', { name: 'Resize Priority column' }).dblclick();
  await expect.poll(() => width(header(page, 'Priority'))).toBe(before);

  // The Name column resizes too.
  const name = grid(page).getByRole('columnheader').first();
  const nameBefore = await width(name);
  await grid(page).getByRole('separator', { name: 'Resize Name column' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => width(name)).toBe(nameBefore + 16);
});

test('header menu: sort, group, calculate, move, edit field and hide', async ({ page, scratch }) => {
  await makeField(scratch, 'currency', 'Budget', { currency: 'USD', decimals: 0 });
  const budget = await fieldId(scratch, 'Budget');
  await seedTasks(scratch, [
    { title: 'Alpha', status: 'To do', priority: 3, custom: { [budget]: 300 } },
    { title: 'Beta', status: 'In progress', priority: 1, custom: { [budget]: 100 } },
    { title: 'Gamma', status: 'To do', priority: 2, custom: { [budget]: 200 } },
  ]);
  await openTable(page, scratch);
  const titles = async () => (await grid(page).getByRole('row').locator('[role="rowheader"] button[title]:not([aria-label])').allInnerTexts()).map((t) => t.trim());
  expect(await titles()).toEqual(['Alpha', 'Beta', 'Gamma']);

  // Sort by Budget from the column menu, both ways, then clear.
  await grid(page).getByRole('button', { name: 'Budget column options' }).click();
  await shoot(page, 'header-menu');
  await page.getByRole('menuitem', { name: 'Sort ascending' }).click();
  await expect.poll(titles).toEqual(['Beta', 'Gamma', 'Alpha']);
  await expect(header(page, 'Budget')).toHaveAttribute('aria-sort', 'ascending');
  // Clicking the label opens the same menu.
  await header(page, 'Budget').getByText('Budget').click();
  await page.getByRole('menuitem', { name: 'Sort descending' }).click();
  await expect.poll(titles).toEqual(['Alpha', 'Gamma', 'Beta']);
  // A second click on the label (straight after choosing, too) closes the menu, never reopens it.
  await header(page, 'Budget').getByText('Budget').click();
  await expect(page.getByRole('menu')).toBeVisible();
  // (CSS, not roles: an open menu hides the rest of the page from the accessibility tree.)
  await page.locator('[role="columnheader"] [title="Budget"]').click({ force: true });
  await expect(page.getByRole('menu')).toBeHidden();
  await grid(page).getByRole('button', { name: 'Budget column options' }).click();
  await page.getByRole('menuitem', { name: 'Clear sort' }).click();
  await expect.poll(titles).toEqual(['Alpha', 'Beta', 'Gamma']);
  await expect(header(page, 'Budget')).not.toHaveAttribute('aria-sort', /./);

  // Sort by name from the Name column.
  await grid(page).getByRole('button', { name: 'Name column options' }).click();
  await page.getByRole('menuitem', { name: 'Sort Z → A' }).click();
  await expect.poll(titles).toEqual(['Gamma', 'Beta', 'Alpha']);
  await grid(page).getByRole('button', { name: 'Name column options' }).click();
  await page.getByRole('menuitem', { name: 'Clear sort' }).click();

  // Group by Status, then remove the grouping.
  await grid(page).getByRole('button', { name: 'Status column options' }).click();
  await page.getByRole('menuitem', { name: 'Group by this field' }).click();
  await expect(grid(page).getByRole('button', { name: 'Collapse To do' })).toBeVisible();
  await expect(grid(page).getByRole('button', { name: 'Collapse In progress' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Group: Status' })).toBeVisible();
  await grid(page).getByRole('button', { name: 'Status column options' }).click();
  await page.getByRole('menuitem', { name: 'Remove grouping' }).click();
  await expect(grid(page).getByRole('button', { name: 'Collapse To do' })).toBeHidden();

  // Footer calculation from the header menu.
  await grid(page).getByRole('button', { name: 'Budget column options' }).click();
  await page.getByRole('menuitem', { name: 'Calculate' }).click();
  await clickInSubmenu(page, page.getByRole('menuitemcheckbox', { name: 'Average' }));
  await expect(grid(page).getByRole('button', { name: 'Budget: Avg $200. Change calculation' })).toBeVisible();

  // Move left / right.
  await grid(page).getByRole('button', { name: 'Budget column options' }).click();
  await page.getByRole('menuitem', { name: 'Move left' }).click();
  await expect.poll(() => headerNames(page)).toEqual(['Name', 'Status', 'Assignees', 'Due date', 'Priority', 'Budget', 'Tags']);
  await grid(page).getByRole('button', { name: 'Status column options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Move left' })).toBeHidden();
  await page.getByRole('menuitem', { name: 'Move right' }).click();
  await expect.poll(() => headerNames(page)).toEqual(['Name', 'Assignees', 'Status', 'Due date', 'Priority', 'Budget', 'Tags']);

  // Edit the field: rename it.
  await grid(page).getByRole('button', { name: 'Budget column options' }).click();
  await page.getByRole('menuitem', { name: 'Edit field' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit “Budget”' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox').first()).toBeFocused();
  await dialog.getByRole('textbox').first().fill('Spend');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(header(page, 'Spend')).toBeVisible();
  // Built-in fields have nothing to edit.
  await grid(page).getByRole('button', { name: 'Priority column options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Edit field' })).toBeHidden();
  await page.keyboard.press('Escape');

  // Hide a column, then bring it back from the "+" column.
  await grid(page).getByRole('button', { name: 'Tags column options' }).click();
  await page.getByRole('menuitem', { name: 'Hide column' }).click();
  await expect(header(page, 'Tags')).toBeHidden();
  await grid(page).getByRole('button', { name: 'Add column' }).click();
  await shoot(page, 'add-column');
  await page.getByPlaceholder('Add a column…').fill('tag');
  await page.getByRole('option', { name: 'Tags' }).click();
  await expect(header(page, 'Tags')).toBeVisible();
  expect((await headerNames(page)).at(-1)).toBe('Tags');
});

// ---------------------------------------------------------------------------------------------
// Footers
// ---------------------------------------------------------------------------------------------

test('footer: sums per group and a grand total, with a calculation picker', async ({ page, scratch }) => {
  await makeField(scratch, 'currency', 'Budget', { currency: 'USD', decimals: 0 });
  const budget = await fieldId(scratch, 'Budget');
  await seedTasks(scratch, [
    { title: 'Alpha', status: 'To do', estimate: 60, custom: { [budget]: 100 } },
    { title: 'Beta', status: 'To do', estimate: 30, custom: { [budget]: 200 } },
    { title: 'Gamma', status: 'In progress', estimate: 90, custom: { [budget]: 50 } },
    { title: 'Delta', status: 'In progress' },
  ]);
  await openTable(page, scratch, { groupBy: 'status', columns: [{ field: 'status' }, { field: budget }, { field: 'estimate' }] });

  const sums = grid(page).getByRole('button', { name: /^Budget: Sum/ });
  // One per group, then the pinned grand total.
  await expect(sums).toHaveCount(3);
  await expect(sums.nth(0)).toHaveAccessibleName('Budget: Sum $300. Change calculation');
  await expect(sums.nth(1)).toHaveAccessibleName('Budget: Sum $50. Change calculation');
  await expect(sums.nth(2)).toHaveAccessibleName('Budget: Sum $350. Change calculation');
  await expect(grid(page).getByRole('button', { name: 'Time estimate: Sum 3h. Change calculation' })).toBeVisible();
  await expect(grid(page).getByText('4 tasks')).toBeVisible();
  await shootThemes(page, 'footer-groups');

  // Change the calculation from the footer: it applies to every group and the total.
  await sums.nth(2).click();
  await page.getByRole('menuitemcheckbox', { name: 'Maximum' }).click();
  await expect(grid(page).getByRole('button', { name: /^Budget: Max/ })).toHaveCount(3);
  await expect(grid(page).getByRole('button', { name: 'Budget: Max $350. Change calculation' })).toBeHidden();
  await expect(grid(page).getByRole('button', { name: 'Budget: Max $200. Change calculation' })).toHaveCount(2);
  await grid(page).getByRole('button', { name: /^Budget: Max \$200/ }).last().click();
  await page.getByRole('menuitemcheckbox', { name: 'Count (filled)' }).click();
  await expect(grid(page).getByRole('button', { name: 'Budget: Count 3. Change calculation' })).toBeVisible();

  // A collapsed group hides its rows and its subtotal; the grand total stays.
  await grid(page).getByRole('button', { name: 'Collapse To do' }).click();
  await expect(row(page, 'Alpha')).toBeHidden();
  await expect(grid(page).getByRole('button', { name: /^Budget: Count/ })).toHaveCount(2);

  // Edits update the totals.
  await typeInCell(page, 'Delta', 'Budget', '25');
  await expect(grid(page).getByRole('button', { name: 'Budget: Count 4. Change calculation' })).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------

test('add rows inline, into the right group', async ({ page, scratch }) => {
  await seedTasks(scratch, [{ title: 'Alpha', status: 'To do' }]);
  await openTable(page, scratch);
  await grid(page).getByRole('button', { name: 'Add task' }).click();
  const input = grid(page).getByPlaceholder('Task name, then Enter');
  await expect(input).toBeFocused();
  await shoot(page, 'add-row');
  await input.fill('Second task');
  await input.press('Enter');
  await expect(row(page, 'Second task')).toBeVisible();
  // The input stays open for the next one, and the new rows keep their order.
  await expect(input).toBeFocused();
  await input.fill('Third task');
  await input.press('Enter');
  await expect(row(page, 'Third task')).toBeVisible();
  await input.press('Escape');
  await expect(input).toBeHidden();
  const { data } = await db().from('tasks').select('title, rank').eq('list_id', scratch.listId).is('deleted_at', null).order('rank');
  expect(data!.map((t) => t.title)).toEqual(['Alpha', 'Second task', 'Third task']);

  // Grouped by status, a task added under a group takes that status.
  await grid(page).getByRole('button', { name: 'Status column options' }).click();
  await page.getByRole('menuitem', { name: 'Group by this field' }).click();
  const inProgress = grid(page).getByRole('row').filter({ has: page.getByRole('button', { name: 'Collapse In progress' }) });
  await inProgress.hover();
  await inProgress.getByRole('button', { name: 'Add task to In progress' }).click();
  await grid(page).getByPlaceholder('Task name, then Enter').fill('Started task');
  await grid(page).getByPlaceholder('Task name, then Enter').press('Enter');
  await expect(row(page, 'Started task')).toBeVisible();
  const { data: started } = await db().from('tasks').select('status_id').eq('list_id', scratch.listId).eq('title', 'Started task').single();
  expect(started!.status_id).toBe(scratch.statuses['In progress']);
});

test('select all, select some, and clear', async ({ page, scratch }) => {
  await seedTasks(scratch, [{ title: 'Alpha', status: 'To do' }, { title: 'Beta', status: 'To do' }, { title: 'Gamma', status: 'To do' }]);
  await openTable(page, scratch);
  const all = grid(page).getByRole('checkbox', { name: 'Select all tasks' });
  await all.click();
  await expect(grid(page).getByRole('row', { selected: true })).toHaveCount(3);
  await expect(grid(page).getByRole('checkbox', { name: 'Deselect all tasks' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText(/^3\s*selected$/)).toBeVisible();
  await shootThemes(page, 'selected');
  await grid(page).getByRole('checkbox', { name: 'Deselect all tasks' }).click();
  await expect(grid(page).getByRole('row', { selected: true })).toHaveCount(0);

  // One row selected: the header box shows a mixed state, and selects the rest.
  await row(page, 'Beta').getByRole('checkbox', { name: 'Select Beta' }).click();
  await expect(all).toHaveAttribute('aria-checked', 'mixed');
  // Shift-click selects the range from the last one.
  await row(page, 'Gamma').hover();
  await row(page, 'Gamma').getByRole('checkbox', { name: 'Select Gamma' }).click({ modifiers: ['Shift'] });
  await expect(grid(page).getByRole('row', { selected: true })).toHaveCount(2);
  await all.click();
  await expect(grid(page).getByRole('row', { selected: true })).toHaveCount(3);

  // Escape in the grid clears the selection; Cmd/Ctrl+A selects everything.
  await grid(page).focus();
  await page.keyboard.press('Escape');
  await expect(grid(page).getByRole('row', { selected: true })).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+a');
  await expect(grid(page).getByRole('row', { selected: true })).toHaveCount(3);
});

test('empty table: add the first task from the empty state', async ({ page, scratch }) => {
  const { data, error } = await db()
    .from('views')
    .insert({ workspace_id: scratch.workspaceId, node_id: scratch.listId, type: 'table', name: 'Table', config: { v: 1, groupBy: 'none' }, owner_id: USERS.alex.id, rank: 'a0' })
    .select('id')
    .single();
  if (error) throw error;
  await page.goto(`/w/${scratch.slug}/n/${scratch.listId}/${data.id}`);
  await expect(page.getByText('No tasks yet')).toBeVisible();
  await shootThemes(page, 'empty');
  const input = page.getByPlaceholder('Add your first task and press Enter');
  await input.fill('First task');
  await input.press('Enter');
  await expect(row(page, 'First task')).toBeVisible();
  await expect(grid(page).getByText('1 task', { exact: true })).toBeVisible();
});

test('subtasks nest under their parent; rows drag to reorder; double-click renames', async ({ page, scratch }) => {
  const [alpha, , gamma] = await seedTasks(scratch, [{ title: 'Alpha', status: 'To do' }, { title: 'Beta', status: 'To do' }, { title: 'Gamma', status: 'In progress' }]);
  await seedTasks(scratch, [
    { title: 'Alpha child 1', status: 'To do', parent: alpha, rank: 'b0' },
    { title: 'Alpha child 2', status: 'To do', parent: alpha, rank: 'b1' },
  ]);
  await openTable(page, scratch, { showSubtasks: 'nested' });
  const titles = async () => (await grid(page).locator('[role="rowheader"] button[title]:not([aria-label])').allInnerTexts()).map((t) => t.trim());
  expect(await titles()).toEqual(['Alpha', 'Beta', 'Gamma']);
  await expect(row(page, 'Alpha').getByTitle('2 subtasks')).toBeVisible();

  // Open the parent; its subtasks show indented under it.
  await row(page, 'Alpha').getByRole('button', { name: 'Show subtasks' }).click();
  expect(await titles()).toEqual(['Alpha', 'Alpha child 1', 'Alpha child 2', 'Beta', 'Gamma']);
  const parentX = (await row(page, 'Alpha').getByRole('button', { name: 'Alpha', exact: true }).boundingBox())!.x;
  const childX = (await row(page, 'Alpha child 1').getByRole('button', { name: 'Alpha child 1', exact: true }).boundingBox())!.x;
  expect(childX - parentX).toBe(20);

  // Add a subtask from the row's "+".
  await row(page, 'Beta').hover();
  await row(page, 'Beta').getByRole('button', { name: 'Add subtask' }).click();
  const sub = grid(page).getByPlaceholder('Subtask of “Beta”');
  await expect(sub).toBeFocused();
  await sub.fill('Beta child');
  await sub.press('Enter');
  await expect(row(page, 'Beta child')).toBeVisible();
  await sub.press('Escape');
  expect(await titles()).toEqual(['Alpha', 'Alpha child 1', 'Alpha child 2', 'Beta', 'Beta child', 'Gamma']);
  await shootThemes(page, 'subtasks');

  // Drag Gamma by its row number onto the top edge of Beta: it lands between Alpha and Beta.
  await grid(page).getByRole('button', { name: 'Open Gamma' }).dragTo(row(page, 'Beta'), { targetPosition: { x: 400, y: 4 } });
  await expect.poll(titles).toEqual(['Alpha', 'Alpha child 1', 'Alpha child 2', 'Gamma', 'Beta', 'Beta child']);
  const { data } = await db().from('tasks').select('title').eq('list_id', scratch.listId).is('parent_id', null).order('rank');
  expect(data!.map((t) => t.title)).toEqual(['Alpha', 'Gamma', 'Beta']);

  // Double-click a name to rename it in place (a single click would open the task).
  await row(page, 'Gamma').getByRole('button', { name: 'Gamma', exact: true }).dblclick();
  const rename = grid(page).getByRole('textbox', { name: 'Task name' });
  await expect(rename).toBeFocused();
  await rename.fill('Gamma renamed');
  await rename.press('Enter');
  await expect.poll(async () => (await taskRow(gamma!)).title).toBe('Gamma renamed');
  expect(new URL(page.url()).searchParams.get('task')).toBeNull();
});

test('keyboard: arrows move the cell, Enter edits, Escape cancels, Tab leaves the grid', async ({ page, scratch }) => {
  await makeField(scratch, 'text', 'Notes');
  const notes = await fieldId(scratch, 'Notes');
  const [alpha, beta] = await seedTasks(scratch, [{ title: 'Alpha', status: 'To do' }, { title: 'Beta', status: 'To do' }]);
  await openTable(page, scratch, { columns: [{ field: 'status' }, { field: notes }, { field: 'priority' }] });
  const g = grid(page);
  const active = async () => {
    const id = await g.getAttribute('aria-activedescendant');
    if (!id) return null;
    const el = page.locator(`[id="${id}"]`);
    return { col: Number(await el.getAttribute('aria-colindex')), row: await el.locator('xpath=ancestor::*[@role="row"][1]').getAttribute('aria-rowindex') };
  };

  await g.focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(active).toEqual({ col: 1, row: '2' });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect.poll(active).toEqual({ col: 3, row: '2' });
  await shoot(page, 'keyboard-active');

  // Enter edits the text cell; Enter saves and the grid keeps the keyboard.
  await page.keyboard.press('Enter');
  const input = row(page, 'Alpha').getByRole('textbox');
  await expect(input).toBeFocused();
  // The editor selects its text a frame after it opens (FieldCell's InlineEdit); keys typed in
  // that frame would be replaced, so let it settle first.
  await nextFrame(page);
  await page.keyboard.type('Typed from the keyboard');
  await page.keyboard.press('Enter');
  await expect.poll(() => customValue(alpha!, notes)).toBe('Typed from the keyboard');
  await expect(g).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect.poll(active).toEqual({ col: 3, row: '3' });

  // Escape abandons an edit.
  await page.keyboard.press('Enter');
  await nextFrame(page);
  await page.keyboard.type('Never saved');
  await page.keyboard.press('Escape');
  await expect(row(page, 'Beta').getByRole('textbox')).toBeHidden();
  await expect(g).toBeFocused();
  expect(await customValue(beta!, notes)).toBeNull();

  // Enter on a picker cell opens the picker; choosing closes it and arrows carry on.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: 'Urgent' }).click();
  await expect(page.getByRole('option', { name: 'Urgent' })).toBeHidden();
  // Focus comes back into the grid (to the cell's button) once the picker has gone.
  await focusBackInGrid(page);
  await expect.poll(async () => (await taskRow(beta!)).priority).toBe(1);
  await page.keyboard.press('ArrowUp');
  await expect.poll(active).toEqual({ col: 4, row: '2' });

  // Home / End jump along the row; j / k move like arrows.
  await page.keyboard.press('Home');
  await expect.poll(active).toEqual({ col: 1, row: '2' });
  await page.keyboard.press('End');
  await expect.poll(active).toEqual({ col: 4, row: '2' });
  await page.keyboard.press('j');
  await expect.poll(active).toEqual({ col: 4, row: '3' });

  // Enter on the name renames the task.
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  const rename = page.getByRole('textbox', { name: 'Task name' });
  await expect(rename).toBeFocused();
  await rename.fill('Beta renamed');
  await rename.press('Enter');
  await expect.poll(async () => (await taskRow(beta!)).title).toBe('Beta renamed');

  // X selects the active row (and again deselects it).
  await expect(g).toBeFocused();
  await page.keyboard.press('x');
  await expect(row(page, 'Beta renamed')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('x');
  await expect(row(page, 'Beta renamed')).toHaveAttribute('aria-selected', 'false');

  // Escape clears the cell cursor; Tab moves focus out of the grid.
  await page.keyboard.press('Escape');
  await expect.poll(active).toBeNull();
  await g.focus();
  await page.keyboard.press('Tab');
  await expect(g).not.toBeFocused();
  const inGrid = () => page.evaluate(() => !!document.activeElement?.closest('[role="grid"]'));
  expect(await inGrid()).toBe(false);
  // Nothing follows the table, so that wrapped round to the top of the page; Shift+Tab back round
  // the end of the page comes into the grid itself, never into one of its buttons.
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Shift+Tab');
    if (await inGrid()) break;
  }
  await expect(g).toBeFocused();

  // Up from the first row reaches the column headers, where Enter opens the column's menu.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await expect.poll(active).toEqual({ col: 2, row: '1' });
  await expect(g.getByRole('columnheader', { name: /^Status/ })).toHaveAttribute('id', (await g.getAttribute('aria-activedescendant'))!);
  await shoot(page, 'keyboard-header');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Sort ascending' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  // Focus goes back to the column's menu button; arrows carry on along the header, out to the "+".
  await focusBackInGrid(page);
  await page.keyboard.press('End');
  await expect.poll(active).toEqual({ col: 5, row: '1' });
  await page.keyboard.press('Enter');
  await expect(page.getByPlaceholder('Add a column…')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('Add a column…')).toBeHidden();
  await focusBackInGrid(page);
  // Down again lands on the last real column of the first row.
  await page.keyboard.press('ArrowDown');
  await expect.poll(active).toEqual({ col: 4, row: '2' });
  await expect(g).toBeFocused();
  // From a button inside the grid, Shift+Tab leaves it as well.
  await g.getByRole('button', { name: 'Notes column options' }).focus();
  await page.keyboard.press('Shift+Tab');
  expect(await inGrid()).toBe(false);
});

// ---------------------------------------------------------------------------------------------
// Scale
// ---------------------------------------------------------------------------------------------

// The jump budget assumes a developer laptop (~70ms per jump there). CI's 2-core runners share the
// CPU with the Supabase containers and serve the dev build: the same jumps took 400-500ms there.
// The rendered-row count below is the clock-free check that rows are virtualised; this budget
// catches jumps that render slowly or late. PERF_SLOWDOWN overrides the factor.
const SLOW = Number(process.env.PERF_SLOWDOWN ?? (process.env.CI ? 4 : 1));

test('2,000 tasks: rows are virtualised and scrolling renders quickly', async ({ page, scratch }) => {
  test.setTimeout(120_000);
  await makeField(scratch, 'number', 'Score', { decimals: 0 });
  const score = await fieldId(scratch, 'Score');
  const statuses = Object.values(scratch.statuses);
  const rows = Array.from({ length: 2000 }, (_, i) => ({
    list_id: scratch.listId,
    title: `Bulk task ${String(i + 1).padStart(4, '0')}`,
    status_id: statuses[i % 3],
    priority: i % 5,
    rank: `a${String(i).padStart(5, '0')}`,
    custom: { [score]: i % 10 },
    created_by: USERS.alex.id,
  }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db().from('tasks').insert(rows.slice(i, i + 500));
    if (error) throw error;
  }

  const started = Date.now();
  await openTable(page, scratch, { showClosed: true });
  await expect(row(page, 'Bulk task 0001')).toBeVisible({ timeout: 15_000 });
  const firstPaint = Date.now() - started;
  await expect(grid(page).getByText('2,000 tasks')).toBeVisible();
  // Only the rows in view (plus overscan) are in the DOM.
  const rendered = await grid(page).getByRole('row').count();
  expect(rendered).toBeLessThan(80);
  await shoot(page, 'large');

  // Jump around the table: each position renders its rows within a frame or two.
  const g = grid(page);
  const timings: number[] = [];
  for (const target of [0.25, 0.5, 0.75, 1, 0.1]) {
    const ms = await g.evaluate(async (el, fraction) => {
      const t0 = performance.now();
      el.scrollTop = (el.scrollHeight - el.clientHeight) * fraction;
      // Wait until a rendered row sits under the middle of the viewport.
      for (;;) {
        await new Promise((r) => requestAnimationFrame(r));
        const box = el.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + 200, box.top + box.height / 2)?.closest('[role="row"]');
        if (hit && hit.querySelector('[role="rowheader"]')) return performance.now() - t0;
        if (performance.now() - t0 > 2000) return Infinity;
      }
    }, target);
    timings.push(ms);
  }
  await expect(row(page, 'Bulk task 0200')).toBeVisible();
  for (const ms of timings) expect(ms).toBeLessThan(250 * SLOW);

  // Smooth wheel scrolling: measure frame gaps while scrolling continuously.
  const frames = await g.evaluate(async (el) => {
    el.scrollTop = 0;
    const gaps: number[] = [];
    let last = performance.now();
    for (let i = 0; i < 90; i++) {
      el.scrollTop += 120;
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      gaps.push(now - last);
      last = now;
    }
    gaps.sort((a, b) => a - b);
    return { median: gaps[Math.floor(gaps.length / 2)]!, p95: gaps[Math.floor(gaps.length * 0.95)]!, max: gaps[gaps.length - 1]! };
  });
  console.log(`2,000 tasks: first paint ${firstPaint}ms, jump renders ${timings.map((t) => Math.round(t)).join('/')}ms, scroll frames median ${frames.median.toFixed(1)}ms p95 ${frames.p95.toFixed(1)}ms max ${frames.max.toFixed(1)}ms, ${rendered} rows in DOM`);
  // Most frames keep up with the display; the bounds leave room for a busy test machine and the
  // development build (a table that re-rendered every row per frame would blow well past them).
  expect(frames.median).toBeLessThan(34);
  expect(frames.p95).toBeLessThan(100);

  // The footer totals every task, not only the rendered ones: sum of i % 10 over 2,000 tasks.
  await expect(grid(page).getByRole('button', { name: 'Score: Sum 9000. Change calculation' })).toBeVisible();

  // Scrolled to the end, the last task is there and clear of the pinned footer.
  await g.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const last = row(page, 'Bulk task 2000');
  await expect(last).toBeVisible();
  const footer = grid(page).getByRole('row').filter({ hasText: '2,000 tasks' });
  expect((await last.boundingBox())!.y + 36).toBeLessThanOrEqual((await footer.boundingBox())!.y + 1);
  await shootThemes(page, 'large-bottom');

  // Keyboard paging works across the virtualised rows.
  await g.evaluate((el) => (el.scrollTop = 0));
  await g.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ControlOrMeta+ArrowDown');
  await expect(last).toBeVisible();
});

test('30 columns: only the columns in view render, headers stay aligned, keys reach the far ones', async ({ page, scratch }) => {
  const defs = Array.from({ length: 30 }, (_, i) => ({
    workspace_id: scratch.workspaceId,
    scope_id: scratch.listId,
    type: 'text',
    name: `Field ${String(i + 1).padStart(2, '0')}`,
    config: {},
    rank: `a${String(i).padStart(3, '0')}`,
    created_by: USERS.alex.id,
  }));
  const { data: made, error } = await db().from('custom_fields').insert(defs).select('id, name');
  if (error) throw error;
  const last = made!.find((f) => f.name === 'Field 30')!.id;
  const [alpha] = await seedTasks(scratch, [{ title: 'Alpha', status: 'To do', custom: Object.fromEntries(made!.map((f) => [f.id, `v ${f.name}`])) }, { title: 'Beta', status: 'To do' }]);
  await openTable(page, scratch);
  const g = grid(page);
  // 35 columns in all, but only those in view (plus a few either side) are in the DOM.
  expect(await g.getByRole('columnheader').count()).toBeLessThan(20);
  await expect(header(page, 'Field 30')).toHaveCount(0);

  // Scrolled sideways, each rendered cell sits exactly under its header.
  const aligned = async () =>
    g.evaluate((el) => {
      const heads = new Map([...el.querySelectorAll('[role="columnheader"][aria-colindex]')].map((h) => [h.getAttribute('aria-colindex'), h.getBoundingClientRect()]));
      const cells = [...el.querySelectorAll('[role="row"][aria-rowindex="2"] [role="gridcell"]')];
      return cells.length > 0 && cells.every((c) => {
        const h = heads.get(c.getAttribute('aria-colindex'));
        const r = c.getBoundingClientRect();
        return !!h && Math.round(h.x) === Math.round(r.x) && Math.round(h.width) === Math.round(r.width);
      });
    });
  await g.evaluate((el) => (el.scrollLeft = 2000));
  await expect(header(page, 'Field 14')).toBeVisible();
  expect(await aligned()).toBe(true);
  await shoot(page, 'wide-scrolled');

  // End jumps to the last column (rendering it), Enter edits it, Home comes back to the start.
  await g.evaluate((el) => (el.scrollLeft = 0));
  await g.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await expect(header(page, 'Field 30')).toBeInViewport();
  expect(await aligned()).toBe(true);
  await page.keyboard.press('Enter');
  const input = row(page, 'Alpha').getByRole('textbox');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('v Field 30');
  await nextFrame(page);
  await page.keyboard.type('edited far right');
  await page.keyboard.press('Enter');
  await expect.poll(() => customValue(alpha!, last)).toBe('edited far right');
  await page.keyboard.press('Home');
  await expect.poll(() => g.evaluate((el) => el.scrollLeft)).toBe(0);
  await expect(header(page, 'Status')).toBeInViewport();
});

// ---------------------------------------------------------------------------------------------
// Phone width
// ---------------------------------------------------------------------------------------------

test('375px wide: compact name column, horizontal scroll, menus and editing still work', async ({ page, scratch }) => {
  await makeField(scratch, 'currency', 'Budget', { currency: 'USD', decimals: 0 });
  await makeField(scratch, 'text', 'Notes', {}, 'a1');
  const budget = await fieldId(scratch, 'Budget');
  const [alpha] = await seedTasks(scratch, [
    { title: 'Alpha with a fairly long task name', status: 'To do', priority: 2, assignees: ['alex'], custom: { [budget]: 1200 } },
    { title: 'Beta', status: 'In progress', priority: 1, custom: { [budget]: 300 } },
    { title: 'Gamma', status: 'In review', due: dayISO(-1) },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await openTable(page, scratch, { groupBy: 'status' });
  const g = grid(page);
  await expect(row(page, 'Beta')).toBeVisible();
  // No page-level horizontal scroll: the grid scrolls inside itself.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  const nameW = await width(g.getByRole('columnheader').first());
  expect(nameW).toBeLessThanOrEqual(220);
  await shootThemes(page, 'phone');

  // Scroll sideways: the name column stays put.
  await g.evaluate((el) => (el.scrollLeft = 600));
  await expect(g.getByRole('columnheader').first()).toBeInViewport();
  const nameBox = (await row(page, 'Beta').getByRole('rowheader').boundingBox())!;
  expect(nameBox.x).toBeGreaterThanOrEqual(0);
  expect(nameBox.x).toBeLessThan(5);
  await shootThemes(page, 'phone-scrolled');

  // Column menu on a touch-sized screen.
  await g.evaluate((el) => (el.scrollLeft = 0));
  await g.getByRole('button', { name: 'Status column options' }).click();
  await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 });
  await shootThemes(page, 'phone-menu');
  await page.keyboard.press('Escape');

  // Edit a text cell.
  const notes = await fieldId(scratch, 'Notes');
  await row(page, 'Alpha with a fairly long task name').getByRole('button', { name: /^Notes:/ }).scrollIntoViewIfNeeded();
  await typeInCell(page, 'Alpha with a fairly long task name', 'Notes', 'From my phone');
  await expect.poll(() => customValue(alpha!, notes)).toBe('From my phone');

  // The field dialog fits the screen.
  await g.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  await g.getByRole('button', { name: 'Add column' }).click();
  await page.getByRole('button', { name: 'New field…' }).click();
  const dialog = page.getByRole('dialog', { name: 'New custom field' });
  await expect(dialog).toBeVisible();
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(375);
  await shootThemes(page, 'phone-field-dialog');
});
