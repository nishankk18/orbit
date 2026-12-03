/**
 * Command palette (⌘K), quick add ("c") and the global keyboard shortcuts, end to end.
 */
import type { Locator, Page } from '@playwright/test';

import { expect, listUrl, pageAs, test } from './support/test';
import { db, seedTasks, taskRow, type Scratch } from './support/db';
import { USERS } from './support/env';

// Other areas' runs clear test-results/ when they start, so a run can point QA_SHOTS elsewhere.
const SHOTS = process.env.QA_SHOTS ?? 'test-results';
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/qa-command-${name}.png`, animations: 'disabled' });

/** The demo users' profile zone; dates typed in quick add are read in it, not the browser's. */
const VIEWER_TZ = 'America/New_York';

const uniq = () => Math.random().toString(36).slice(2, 7);
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' });
const paletteInput = (page: Page) => palette(page).getByRole('combobox');
const option = (page: Page, name: string | RegExp) => palette(page).getByRole('option', { name });
const group = (page: Page, name: string) => palette(page).getByRole('group', { name });

async function openPalette(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette(page)).toBeVisible();
  await expect(paletteInput(page)).toBeFocused();
}

/** Run a palette action by typing part of its name, once it is the highlighted result. */
async function runAction(page: Page, query: string, label: string | RegExp) {
  await openPalette(page);
  await paletteInput(page).fill(query);
  await expect(option(page, label).first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeHidden();
}

const quickAdd = (page: Page) => page.getByRole('dialog', { name: 'New task' });
const titleField = (page: Page) => quickAdd(page).getByRole('textbox', { name: 'Task name' });
const listButton = (page: Page) => quickAdd(page).getByRole('button', { name: /^List: / });

/** Wait for the app shell: shortcuts are bound once it renders. */
async function ready(page: Page) {
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
}

/** Blur whatever has focus so single-key shortcuts apply. */
async function idle(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
}

async function addList(scratch: Scratch, name: string): Promise<string> {
  const { data, error } = await db()
    .from('nodes')
    .insert({ workspace_id: scratch.workspaceId, parent_id: scratch.spaceId, kind: 'list', name, rank: 'b0', created_by: USERS.alex.id })
    .select('id')
    .single();
  if (error) throw error;
  return data.id as string;
}

async function tasksIn(listId: string) {
  const { data, error } = await db().from('tasks').select('*').eq('list_id', listId).is('deleted_at', null).order('created_at');
  if (error) throw error;
  return data;
}

async function taskTitled(listId: string, title: string) {
  const rows = await tasksIn(listId);
  return rows.find((t) => t.title === title);
}

function zoned(iso: string, tz: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** Today plus `offset` days as a YYYY-MM-DD key in a zone. */
function dayKeyIn(tz: string, offset: number): string {
  const today = zoned(new Date().toISOString(), tz).day;
  const [y, m, d] = today.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + offset)).toISOString().slice(0, 10);
}

/** The next Monday on or after today in a zone (where "every monday" first falls due). */
function nextMondayIn(tz: string): string {
  for (let i = 0; i < 7; i++) {
    const key = dayKeyIn(tz, i);
    if (new Date(`${key}T00:00:00Z`).getUTCDay() === 1) return key;
  }
  throw new Error('unreachable');
}

/** The list toolbar's search field: a plain text input on the page. */
async function openListSearch(page: Page): Promise<Locator> {
  await page.getByRole('main').getByRole('button', { name: 'Search', exact: true }).click();
  const input = page.getByPlaceholder('Search tasks…');
  await expect(input).toBeFocused();
  return input;
}

/** Press "c" with nothing focused and wait for quick add to take the typing. */
async function openQuickAdd(page: Page) {
  await idle(page);
  await page.keyboard.press('c');
  await expect(quickAdd(page)).toBeVisible();
  await expect(titleField(page)).toBeFocused();
}

function chip(page: Page, name: RegExp): Locator {
  return quickAdd(page).getByRole('list', { name: 'Task details' }).getByRole('button', { name });
}

// ---------------------------------------------------------------------------------------------
// Command palette
// ---------------------------------------------------------------------------------------------

test.describe('command palette', () => {
  test('opens with Cmd/Ctrl+K from anywhere, even while typing in a field', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    await openPalette(page);
    // The same keys close it again.
    await page.keyboard.press('ControlOrMeta+k');
    await expect(palette(page)).toBeHidden();

    // From inside a text field: the half-typed text stays where it was.
    const input = await openListSearch(page);
    await input.fill('half typed');
    await openPalette(page);
    await expect(paletteInput(page)).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(palette(page)).toBeHidden();
    await expect(input).toHaveValue('half typed');

    // From the Home page and from Settings too.
    for (const section of ['home', 'settings']) {
      await page.goto(`/w/${scratch.slug}/${section}`);
      await ready(page);
      await openPalette(page);
      await page.keyboard.press('Escape');
    }

    // The sidebar's search button opens it as well.
    await page.getByRole('navigation', { name: 'Workspace' }).getByRole('button', { name: /Search/ }).first().click();
    await expect(palette(page)).toBeVisible();
  });

  test('finds a task by title, Enter opens its panel, and it is listed under Recent tasks', async ({ page, scratch }) => {
    const tag = uniq();
    const title = `Calibrate telescope ${tag}`;
    const [id] = await seedTasks(scratch, [{ title, status: 'To do' }]);
    const { number } = await taskRow(id!);
    await page.goto(`/w/${scratch.slug}/home`);
    await ready(page);

    await openPalette(page);
    await page.keyboard.type(`telescope ${tag}`);
    const hit = option(page, new RegExp(`${scratch.prefix}-${number} ${esc(title)}`));
    await expect(group(page, 'Tasks').getByRole('option')).toHaveCount(1);
    await expect(hit).toBeVisible();
    await expect(hit).toContainText(`${scratch.prefix}-${number}`);
    await expect(hit).toHaveAttribute('aria-selected', 'true');
    // Offered as a new task too.
    await expect(option(page, `Create task “telescope ${tag}”`)).toBeVisible();
    await shot(page, 'palette-task-results');

    await page.keyboard.press('Enter');
    await expect(palette(page)).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`[?&]task=${id}`));
    const panel = page.getByRole('dialog', { name: title });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('textbox', { name: /title/i }).first()).toHaveValue(title);

    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await openPalette(page);
    const recent = group(page, 'Recent tasks');
    await expect(recent.getByRole('option').first()).toHaveAccessibleName(new RegExp(esc(title)));
    await expect(recent.getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
    await shot(page, 'palette-recent');
    // Enter on a recent task opens it again.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: title })).toBeVisible();

    // Recents survive a reload, when the task is no longer in any cache.
    await page.goto(`/w/${scratch.slug}/inbox`);
    await ready(page);
    await openPalette(page);
    await expect(group(page, 'Recent tasks').getByRole('option').first()).toHaveAccessibleName(new RegExp(esc(title)));
  });

  test('arrow keys move the highlight and Enter runs the highlighted entry', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    await openPalette(page);
    await paletteInput(page).fill('>go to');
    const options = palette(page).getByRole('option');
    await expect(options.first()).toHaveAccessibleName(/^Go to Home/);
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(options.nth(1)).toHaveAccessibleName(/^Go to Inbox/);
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/w/${scratch.slug}/inbox`));
  });

  test('offers only what the role allows, and finds only tasks the person can see', async ({ browser, scratch }) => {
    const tag = uniq();
    await seedTasks(scratch, [{ title: `Owner only plan ${tag}` }]);

    const sam = await pageAs(browser, 'sam');
    await sam.goto(`/w/${scratch.slug}/home`);
    await ready(sam);
    await openPalette(sam);
    await expect(option(sam, /^New space/)).toBeVisible();
    await expect(option(sam, /^Invite people/)).toHaveCount(0);
    await paletteInput(sam).fill(`owner only plan ${tag}`);
    await expect(group(sam, 'Tasks').getByRole('option')).toHaveCount(1);
    await sam.context().close();

    // Casey is a guest on Marketing only.
    const casey = await pageAs(browser, 'casey');
    await casey.goto(`/w/${scratch.slug}/home`);
    await ready(casey);
    await openPalette(casey);
    await expect(option(casey, /^Go to Home/)).toBeVisible();
    await expect(option(casey, /^New space/)).toHaveCount(0);
    await expect(option(casey, /^Invite people/)).toHaveCount(0);
    await paletteInput(casey).fill(`owner only plan ${tag}`);
    await expect(group(casey, 'Tasks')).toContainText(`No tasks match “owner only plan ${tag}”`);
    await expect(group(casey, 'Tasks').getByRole('option')).toHaveCount(0);
    await casey.context().close();
  });

  test('finds a task by its reference (ACM-12, acm-12, #12, 12)', async ({ page, scratch }) => {
    const tag = uniq();
    const title = `Reference lookup ${tag}`;
    const [id] = await seedTasks(scratch, [{ title }]);
    const { number } = await taskRow(id!);
    await page.goto(listUrl(scratch));
    await ready(page);
    await openPalette(page);
    for (const query of [`${scratch.prefix}-${number}`, `${scratch.prefix.toLowerCase()}-${number}`, `#${number}`, `${number}`]) {
      await paletteInput(page).fill(query);
      // A reference puts tasks first, and the exact number first among them.
      const first = palette(page).getByRole('option').first();
      await expect(first).toHaveAccessibleName(new RegExp(`^${scratch.prefix}-${number} ${esc(title)}`));
      await expect(first).toHaveAttribute('aria-selected', 'true');
    }
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: title })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]task=${id}`));
  });

  test('Enter pressed straight after typing waits for the task search instead of creating a task', async ({ page, scratch }) => {
    const tag = uniq();
    const title = `Fast lookup ${tag}`;
    const [id] = await seedTasks(scratch, [{ title }]);
    const { number } = await taskRow(id!);
    await page.goto(listUrl(scratch));
    await ready(page);
    const panel = page.getByRole('dialog', { name: title });

    // By reference, the way people jump to a task they were told about.
    await openPalette(page);
    await page.keyboard.type(`${scratch.prefix}-${number}`);
    await page.keyboard.press('Enter');
    await expect(panel).toBeVisible();
    await expect(quickAdd(page)).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();

    // By title, when no place matches either.
    await openPalette(page);
    await page.keyboard.type(`lookup ${tag}`);
    await page.keyboard.press('Enter');
    await expect(panel).toBeVisible();
    await expect(quickAdd(page)).toBeHidden();
    await page.keyboard.press('Escape');

    // Nothing found: Enter then offers the new task, as it says.
    await openPalette(page);
    await page.keyboard.type(`no such task ${tag}`);
    await page.keyboard.press('Enter');
    await expect(quickAdd(page)).toBeVisible();
    await expect(titleField(page)).toHaveValue(`no such task ${tag}`);
  });

  test('over the task panel: switches tasks by title, and Escape closes only the palette', async ({ page, scratch }) => {
    const [one, two] = await seedTasks(scratch, [{ title: 'Panel task one' }, { title: 'Panel task two' }]);
    await page.goto(`${listUrl(scratch)}?task=${one}`);
    await expect(page.getByRole('dialog', { name: 'Panel task one' })).toBeVisible();

    await openPalette(page);
    // The scratch list's path holds the letters of "panel task two" in order, which must not put
    // it above the task with exactly that title.
    await page.keyboard.type('panel task two');
    const { data: list } = await db().from('nodes').select('name').eq('id', scratch.listId).single();
    await expect(group(page, 'Places').getByRole('option', { name: new RegExp(`^list ${esc(list!.name as string)}`) })).toBeVisible();
    const first = palette(page).getByRole('option').first();
    await expect(first).toHaveAccessibleName(/^[A-Z][A-Z0-9]*-\d+ Panel task two/);
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await shot(page, 'palette-over-panel');
    await page.keyboard.press('Enter');
    const panel = page.getByRole('dialog', { name: 'Panel task two' });
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/n/${scratch.listId}\\?task=${two}$`));

    await openPalette(page);
    await page.keyboard.type('x');
    await expect(paletteInput(page)).toHaveValue('x');
    await page.keyboard.press('Escape');
    await expect(palette(page)).toBeHidden();
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`\\?task=${two}$`));
  });

  test('finds lists and spaces and goes to them', async ({ page, scratch }) => {
    const tag = uniq();
    const listName = `Orchid pipeline ${tag}`;
    const listId = await addList(scratch, listName);
    const { data: space } = await db().from('nodes').select('name').eq('id', scratch.spaceId).single();
    await page.goto(`/w/${scratch.slug}/home`);
    await ready(page);

    await openPalette(page);
    await page.keyboard.type(`orchid ${tag}`);
    const place = option(page, new RegExp(`^list ${esc(listName)}`));
    await expect(group(page, 'Places').getByRole('option')).toHaveCount(1);
    await expect(place).toHaveAttribute('aria-selected', 'true');
    await expect(place).toContainText(space!.name as string);
    await shot(page, 'palette-places');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/n/${listId}`));

    await openPalette(page);
    await paletteInput(page).fill(space!.name as string);
    await expect(option(page, new RegExp(`^space ${esc(space!.name as string)}`))).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/n/${scratch.spaceId}`));
  });

  test('">" narrows to actions', async ({ page, scratch }) => {
    const tag = uniq();
    await seedTasks(scratch, [{ title: `Trash compactor ${tag}` }]);
    await page.goto(listUrl(scratch));
    await ready(page);
    await openPalette(page);
    await page.keyboard.type('>');
    await expect(palette(page).getByText('Actions', { exact: true }).first()).toBeVisible();
    await expect(paletteInput(page)).toHaveAttribute('placeholder', 'Run an action…');
    await expect(group(page, 'Actions')).toBeVisible();
    await shot(page, 'palette-actions-mode');

    await page.keyboard.type('trash');
    await expect(group(page, 'Places')).toHaveCount(0);
    await expect(group(page, 'Tasks')).toHaveCount(0);
    await expect(option(page, /^Go to Trash/)).toHaveAttribute('aria-selected', 'true');

    // Theme choices only show up when searched for.
    await paletteInput(page).fill('>dark');
    await expect(option(page, /^Use dark theme/)).toBeVisible();
    await paletteInput(page).fill('>zzzz');
    await expect(palette(page).getByText('No action matches “zzzz”')).toBeVisible();
    await paletteInput(page).fill('>trash');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/w/${scratch.slug}/trash`));
  });

  test('navigation actions go to Home, Inbox, Everything, Trash and Settings', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    for (const [query, label, path] of [
      ['go to inbox', 'Go to Inbox', 'inbox'],
      ['go to home', 'Go to Home', 'home'],
      ['go to everything', 'Go to Everything', 'everything'],
      ['go to trash', 'Go to Trash', 'trash'],
      ['go to settings', 'Go to Settings', 'settings'],
    ] as const) {
      await runAction(page, query, new RegExp(`^${label}`));
      await expect(page).toHaveURL(new RegExp(`/w/${scratch.slug}/${path}`));
    }
  });

  test('create actions open quick add and the new list, folder and space dialogs', async ({ page, scratch }) => {
    const { data: space } = await db().from('nodes').select('name').eq('id', scratch.spaceId).single();
    const { data: list } = await db().from('nodes').select('name').eq('id', scratch.listId).single();
    await page.goto(listUrl(scratch));
    await ready(page);

    await runAction(page, 'create task', /^Create task/);
    await expect(quickAdd(page)).toBeVisible();
    await expect(listButton(page)).toHaveAccessibleName(new RegExp(`${esc(list!.name as string)}\\. Change list$`));
    await expect(titleField(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(quickAdd(page)).toBeHidden();

    await runAction(page, 'new list', new RegExp(`^New list in ${esc(space!.name as string)}`));
    await expect(page.getByRole('dialog', { name: 'New list' })).toBeVisible();
    await page.keyboard.press('Escape');

    await runAction(page, 'new folder', new RegExp(`^New folder in ${esc(space!.name as string)}`));
    await expect(page.getByRole('dialog', { name: 'New folder' })).toBeVisible();
    await page.keyboard.press('Escape');

    await runAction(page, 'new space', /^New space/);
    await expect(page.getByRole('dialog', { name: 'New space' })).toBeVisible();
    await page.keyboard.press('Escape');

    // A query that matches nothing still offers to create a task with it as the name.
    await openPalette(page);
    await paletteInput(page).fill(`Nothing like this ${uniq()}`);
    const create = option(page, /^Create task “Nothing like this/);
    await create.click();
    await expect(quickAdd(page)).toBeVisible();
    await expect(titleField(page)).toHaveValue(/^Nothing like this /);
  });

  test('theme, keyboard shortcuts and invite actions', async ({ page, scratch }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(listUrl(scratch));
    await ready(page);
    const html = page.locator('html');
    await expect(html).not.toHaveClass(/\bdark\b/);

    await openPalette(page);
    await paletteInput(page).fill('toggle theme');
    await expect(option(page, /^Toggle theme/)).toContainText('System (light)');
    await page.keyboard.press('Enter');
    await expect(html).toHaveClass(/\bdark\b/);
    await openPalette(page);
    await paletteInput(page).fill('toggle theme');
    await expect(option(page, /^Toggle theme/)).toContainText('Dark');
    await page.keyboard.press('Enter');
    await expect(html).not.toHaveClass(/\bdark\b/);

    await runAction(page, 'keyboard', /^Keyboard shortcuts/);
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');

    await runAction(page, 'invite', /^Invite people/);
    await expect(page).toHaveURL(new RegExp(`/w/${scratch.slug}/settings/members\\?invite`));
    await expect(page.getByRole('dialog', { name: 'Invite people' })).toBeVisible();
  });
});

// ---------------------------------------------------------------------------------------------
// Quick add
// ---------------------------------------------------------------------------------------------

test.describe('quick add', () => {
  // A browser zone far from the profile's proves dates are read in the viewer's (profile) zone.
  test.use({ timezoneId: 'Asia/Tokyo' });

  test('"c" on a list page targets that list; details are highlighted, chipped and saved', async ({ page, scratch }) => {
    const tag = uniq();
    const { data: list } = await db().from('nodes').select('name').eq('id', scratch.listId).single();
    await page.goto(listUrl(scratch));
    await ready(page);
    await openQuickAdd(page);
    await expect(listButton(page)).toHaveAccessibleName(new RegExp(`${esc(list!.name as string)}\\. Change list$`));
    await expect(titleField(page)).toBeFocused();
    await expect(titleField(page)).toHaveValue('');

    const text = `Prepare launch brief tomorrow 3pm !high @sam #launch-${tag} ~2h every monday`;
    await page.keyboard.type(text);
    const marks = quickAdd(page).locator('mark');
    await expect(marks).toHaveText(['tomorrow 3pm', '!high', '@sam', `#launch-${tag}`, '~2h', 'every monday']);
    await expect(chip(page, /^Due date: Tomorrow, 3pm\./)).toBeVisible();
    await expect(chip(page, /^Priority: High/)).toBeVisible();
    await expect(chip(page, /^Assignee: Sam Lee/)).toBeVisible();
    await expect(chip(page, new RegExp(`^Tag: launch-${tag}, new tag`))).toBeVisible();
    await expect(chip(page, /^Estimate: 2h/)).toBeVisible();
    await expect(chip(page, /^Repeats: Every week on Mon/)).toBeVisible();
    await shot(page, 'quickadd-chips');

    await page.keyboard.press('Enter');
    await expect(quickAdd(page)).toBeHidden();
    await expect(page.getByText(/^Created ACM-\d+$|^Created [A-Z][A-Z0-9]*-\d+$/)).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Prepare launch brief' })).toBeVisible();

    let row: Awaited<ReturnType<typeof taskTitled>>;
    await expect.poll(async () => (row = await taskTitled(scratch.listId, 'Prepare launch brief'))?.id).toBeTruthy();
    const due = zoned(row!.due_at as string, VIEWER_TZ);
    expect(due).toEqual({ day: dayKeyIn(VIEWER_TZ, 1), time: '15:00' });
    expect(row!.due_all_day).toBe(false);
    expect(row!.priority).toBe(2);
    expect(row!.assignee_ids).toEqual([USERS.sam.id]);
    expect(row!.estimate_min).toBe(120);
    expect(row!.recurrence).toEqual({ freq: 'week', interval: 1, weekdays: [1], mode: 'on_complete', tz: VIEWER_TZ });
    const { data: tags } = await db().from('tags').select('id, name').eq('space_id', scratch.spaceId);
    expect(tags).toHaveLength(1);
    expect(tags![0]!.name).toBe(`launch-${tag}`);
    expect(row!.tag_ids).toEqual([tags![0]!.id]);
  });

  test('a repeat with no date starts on its first occurrence', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    await openQuickAdd(page);
    await page.keyboard.type('Water the plants every monday');
    await expect(chip(page, /^Repeats: Every week on Mon/)).toContainText('from');
    await page.keyboard.press('Enter');
    let row: Awaited<ReturnType<typeof taskTitled>>;
    await expect.poll(async () => (row = await taskTitled(scratch.listId, 'Water the plants'))?.id).toBeTruthy();
    expect(row!.due_all_day).toBe(true);
    expect((row!.due_at as string).slice(0, 10)).toBe(nextMondayIn(VIEWER_TZ));
  });

  test('clicking a chip keeps that text in the title; the dashed chip brings it back', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    await openQuickAdd(page);
    await page.keyboard.type('Plan the friday standup !low');
    await expect(quickAdd(page).locator('mark')).toHaveText(['friday', '!low']);
    await chip(page, /^Due date: /).click();
    await expect(quickAdd(page).locator('mark')).toHaveText(['!low']);
    await expect(titleField(page)).toBeFocused();
    const restore = quickAdd(page).getByRole('button', { name: 'Use “friday” as the due date again' });
    await expect(restore).toBeVisible();
    await shot(page, 'quickadd-ignored-chip');
    await restore.click();
    await expect(quickAdd(page).locator('mark')).toHaveText(['friday', '!low']);
    await chip(page, /^Due date: /).click();

    await page.keyboard.press('Enter');
    let row: Awaited<ReturnType<typeof taskTitled>>;
    await expect.poll(async () => (row = await taskTitled(scratch.listId, 'Plan the friday standup'))?.id).toBeTruthy();
    expect(row!.due_at).toBeNull();
    expect(row!.priority).toBe(4);
  });

  test('the list chooser picks another list', async ({ page, scratch }) => {
    const tag = uniq();
    const other = `Backlog ${tag}`;
    const otherId = await addList(scratch, other);
    await page.goto(listUrl(scratch));
    await ready(page);
    await openQuickAdd(page);
    await listButton(page).click();
    const search = page.getByPlaceholder('Search lists…');
    await expect(search).toBeFocused();
    await search.fill(other);
    await shot(page, 'quickadd-list-chooser');
    await page.keyboard.press('Enter');
    await expect(listButton(page)).toHaveAccessibleName(new RegExp(`${esc(other)}\\. Change list$`));
    await expect(titleField(page)).toBeFocused();
    await page.keyboard.type('Groom the backlog');
    await page.keyboard.press('Enter');
    await expect(quickAdd(page)).toBeHidden();
    await expect.poll(async () => (await taskTitled(otherId, 'Groom the backlog'))?.id).toBeTruthy();
    expect(await taskTitled(scratch.listId, 'Groom the backlog')).toBeUndefined();
  });

  test('Shift+Enter creates the task and opens it', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    await openQuickAdd(page);
    await page.keyboard.type('Draft the agenda');
    await page.keyboard.press('Shift+Enter');
    await expect(quickAdd(page)).toBeHidden();
    const panel = page.getByRole('dialog', { name: 'Draft the agenda' });
    await expect(panel).toBeVisible();
    let row: Awaited<ReturnType<typeof taskTitled>>;
    await expect.poll(async () => (row = await taskTitled(scratch.listId, 'Draft the agenda'))?.id).toBeTruthy();
    await expect(page).toHaveURL(new RegExp(`[?&]task=${row!.id}`));
  });

  test('"Create more" keeps the dialog open for the next task', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    await openQuickAdd(page);
    const more = quickAdd(page).getByRole('switch', { name: 'Create more' });
    await expect(more).toHaveAttribute('aria-checked', 'false');
    await more.click();
    await expect(more).toHaveAttribute('aria-checked', 'true');
    await titleField(page).click();
    for (const title of ['First of many', 'Second of many #batch-x', 'Third of many #batch-x']) {
      await page.keyboard.type(title);
      await page.keyboard.press('Enter');
      await expect(titleField(page)).toHaveValue('');
      await expect(titleField(page)).toBeFocused();
    }
    await expect(quickAdd(page)).toBeVisible();
    // In the order typed, though the second waited for its new tag and the third did not have to.
    const byRank = async () => (await tasksIn(scratch.listId)).sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
    await expect.poll(async () => (await byRank()).map((t) => t.title)).toEqual(['First of many', 'Second of many', 'Third of many']);
    // The tag typed twice in a row is created once.
    const { data: tags } = await db().from('tags').select('id, name').eq('space_id', scratch.spaceId);
    expect(tags!.map((t) => t.name)).toEqual(['batch-x']);
    const rows = await byRank();
    expect(rows[1]!.tag_ids).toEqual([tags![0]!.id]);
    expect(rows[2]!.tag_ids).toEqual([tags![0]!.id]);

    // Turn it back off (the choice is remembered); Escape closes.
    await more.click();
    await page.keyboard.press('Escape');
    await expect(quickAdd(page)).toBeHidden();
    await expect(page.getByRole('row').filter({ hasText: / of many/ })).toHaveText([/First of many/, /Second of many/, /Third of many/]);
  });

  test('from Home, "New task" keeps me as assignee alongside anyone typed', async ({ page, scratch }) => {
    const { data: list } = await db().from('nodes').select('name').eq('id', scratch.listId).single();
    await page.goto(`/w/${scratch.slug}/home`);
    await ready(page);
    await page.getByRole('main').getByRole('button', { name: 'New task' }).click();
    await expect(quickAdd(page)).toBeVisible();
    await listButton(page).click();
    await page.getByPlaceholder('Search lists…').fill(list!.name as string);
    await page.keyboard.press('Enter');
    await expect(titleField(page)).toBeFocused();
    await page.keyboard.type('Pair on the budget @sam');
    // Set by Home, so shown but not a chip to undo.
    const details = quickAdd(page).getByRole('list', { name: 'Task details' });
    await expect(details.getByRole('listitem').first()).toContainText(USERS.alex.name);
    await expect(chip(page, /^Assignee: Sam Lee/)).toBeVisible();
    await shot(page, 'quickadd-home-fixed');
    await page.keyboard.press('Enter');
    let row: Awaited<ReturnType<typeof taskTitled>>;
    await expect.poll(async () => (row = await taskTitled(scratch.listId, 'Pair on the budget'))?.id).toBeTruthy();
    expect(row!.assignee_ids).toEqual([USERS.alex.id, USERS.sam.id]);
  });

  test('a list the person can only view takes no tasks: it says so', async ({ browser }) => {
    // Casey is a guest who can view Marketing's lists.
    const { data: ws } = await db().from('workspaces').select('id').eq('slug', 'acme-inc').single();
    const { data: campaigns } = await db().from('nodes').select('id').eq('workspace_id', ws!.id).eq('kind', 'list').eq('name', 'Campaigns').single();
    const casey = await pageAs(browser, 'casey');
    await casey.goto(`/w/acme-inc/n/${campaigns!.id}`);
    await ready(casey);
    await openQuickAdd(casey);
    await casey.keyboard.type('Guest idea');
    await expect(quickAdd(casey).getByRole('status')).toContainText('You can view “Campaigns” but not add tasks to it. Choose another list.');
    await expect(quickAdd(casey).getByRole('button', { name: /Create task/ })).toBeDisabled();
    await casey.keyboard.press('Enter');
    await expect(quickAdd(casey)).toBeVisible();
    const { count } = await db().from('tasks').select('id', { count: 'exact', head: true }).eq('list_id', campaigns!.id).eq('title', 'Guest idea');
    expect(count).toBe(0);
    await casey.context().close();
  });

  test('details alone are not a name: it asks for one instead of creating', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    await openQuickAdd(page);
    await page.keyboard.type('tomorrow !high');
    await expect(quickAdd(page).getByRole('button', { name: /Create task/ })).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(quickAdd(page).getByRole('status')).toContainText('Add a name for the task');
    await expect(quickAdd(page)).toBeVisible();
    expect(await tasksIn(scratch.listId)).toHaveLength(0);
  });

  test('keeps an unfinished draft, remembers the last list, and the toast opens the new task', async ({ page, scratch }) => {
    const { data: list } = await db().from('nodes').select('name').eq('id', scratch.listId).single();
    await page.goto(listUrl(scratch));
    await ready(page);
    await openQuickAdd(page);
    await page.keyboard.type('Half a thought');
    await page.keyboard.press('Escape');
    await expect(quickAdd(page)).toBeHidden();
    await openQuickAdd(page);
    await expect(titleField(page)).toHaveValue('Half a thought');
    await page.keyboard.type(' finished');
    await page.keyboard.press('Enter');
    await expect(quickAdd(page)).toBeHidden();

    // Away from any list, quick add starts on the list used last.
    await page.goto(`/w/${scratch.slug}/home`);
    await ready(page);
    const toast = page.getByText(/^Created [A-Z][A-Z0-9]*-\d+$/);
    await openQuickAdd(page);
    await expect(titleField(page)).toHaveValue('');
    await expect(listButton(page)).toHaveAccessibleName(new RegExp(`${esc(list!.name as string)}\\. Change list$`));
    await page.keyboard.type('From home');
    await page.keyboard.press('Enter');
    await expect(toast).toBeVisible();
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'From home' })).toBeVisible();
    expect((await tasksIn(scratch.listId)).map((t) => t.title)).toEqual(['Half a thought finished', 'From home']);
  });
});

// ---------------------------------------------------------------------------------------------
// Keyboard shortcuts
// ---------------------------------------------------------------------------------------------

test.describe('keyboard shortcuts', () => {
  test('g h / g i / g e / g t / g s navigate', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    for (const [key, path] of [
      ['h', 'home'],
      ['i', 'inbox'],
      ['e', 'everything'],
      ['t', 'trash'],
      ['s', 'settings'],
    ] as const) {
      await idle(page);
      await page.keyboard.press('g');
      await page.keyboard.press(key);
      await expect(page).toHaveURL(new RegExp(`/w/${scratch.slug}/${path}`));
      await ready(page);
    }
  });

  test('[ toggles the sidebar', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    const nav = page.getByRole('navigation', { name: 'Workspace' });
    await expect(nav).toBeVisible();
    await idle(page);
    await page.keyboard.press('[');
    await expect(nav).toBeHidden();
    await page.keyboard.press('[');
    await expect(nav).toBeVisible();
  });

  test('? opens the shortcuts dialog with every group', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    await idle(page);
    await page.keyboard.press('Shift+?');
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['Global', 'Navigation', 'Lists and boards', 'Tables', 'Calendar', 'Task panel', 'Quick add']);
    await shot(page, 'shortcuts-dialog');
    const search = dialog.getByRole('searchbox', { name: 'Search shortcuts' });
    await expect(search).toBeFocused();
    await search.fill('today');
    await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['Calendar']);
    await expect(dialog.getByRole('listitem')).toHaveCount(1);
    await search.fill('nothing like this');
    await expect(dialog.getByText('No shortcut matches “nothing like this”.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    // Cmd+K from the dialog swaps it for the palette.
    await idle(page);
    await page.keyboard.press('Shift+?');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(dialog).toBeHidden();
    await expect(palette(page)).toBeVisible();
  });

  test('Cmd/Ctrl+Z undoes the last bulk action', async ({ page, scratch }) => {
    const ids = await seedTasks(scratch, [{ title: 'Undo me one' }, { title: 'Undo me two' }, { title: 'Leave me be' }]);
    await page.goto(listUrl(scratch));
    for (const title of ['Undo me one', 'Undo me two']) {
      const row = page.getByRole('row').filter({ hasText: title });
      await row.hover();
      await row.getByRole('button', { name: 'Select', exact: true }).click();
    }
    await page.getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByRole('row').filter({ hasText: 'Undo me one' })).toBeHidden();
    await expect.poll(async () => (await taskRow(ids[0]!)).archived_at).not.toBeNull();
    await expect.poll(async () => (await taskRow(ids[1]!)).archived_at).not.toBeNull();

    await idle(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByRole('row').filter({ hasText: 'Undo me one' })).toBeVisible();
    await expect(page.getByRole('row').filter({ hasText: 'Undo me two' })).toBeVisible();
    await expect.poll(async () => (await taskRow(ids[0]!)).archived_at).toBeNull();
    await expect.poll(async () => (await taskRow(ids[1]!)).archived_at).toBeNull();
    expect((await taskRow(ids[2]!)).archived_at).toBeNull();
  });

  test('single-key shortcuts are ignored while typing', async ({ page, scratch }) => {
    await page.goto(listUrl(scratch));
    await ready(page);
    const url = page.url();
    const input = await openListSearch(page);
    await expect(input).toBeFocused();
    await page.keyboard.type('cg h[?gs');
    await expect(input).toHaveValue('cg h[?gs');
    await expect(quickAdd(page)).toBeHidden();
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
    expect(page.url()).toBe(url);

    // Cmd+Z in a field undoes typing there, not the last change in the app.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByText(/^Undid:/)).toHaveCount(0);
  });
});

// ---------------------------------------------------------------------------------------------
// Visual QA: light, dark, phone
// ---------------------------------------------------------------------------------------------

test.describe('visual', () => {
  for (const mode of ['light', 'dark', 'phone'] as const) {
    test(`palette, quick add and shortcuts look right (${mode})`, async ({ page, scratch }) => {
      if (mode === 'phone') await page.setViewportSize({ width: 375, height: 812 });
      await page.emulateMedia({ colorScheme: mode === 'dark' ? 'dark' : 'light' });
      const tag = uniq();
      await seedTasks(scratch, [
        { title: `Visual check task with a fairly long name that should truncate nicely ${tag}`, status: 'In progress' },
        { title: `Visual check second ${tag}`, status: 'Done' },
      ]);
      await page.goto(listUrl(scratch));
      await expect(page.getByText(/^Visual check task with/)).toBeVisible();

      await openPalette(page);
      await shot(page, `${mode}-palette-empty`);
      await page.keyboard.type(`visual check ${tag}`);
      await expect(group(page, 'Tasks').getByRole('option')).toHaveCount(2);
      await shot(page, `${mode}-palette-results`);
      await paletteInput(page).fill('>');
      await shot(page, `${mode}-palette-actions`);
      await page.keyboard.press('Escape');
      await expect(palette(page)).toBeHidden();

      await openQuickAdd(page);
      await shot(page, `${mode}-quickadd-empty`);
      await page.keyboard.type(`Prepare launch brief tomorrow 3pm !urgent @sam #design ~1h30m every other week`);
      await expect(chip(page, /^Estimate: 1h 30m/)).toBeVisible();
      await shot(page, `${mode}-quickadd-chips`);
      await page.keyboard.press('Escape');
      await expect(quickAdd(page)).toBeHidden();

      await idle(page);
      await page.keyboard.press('Shift+?');
      await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
      await shot(page, `${mode}-shortcuts`);
    });
  }
});
