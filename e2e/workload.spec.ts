/**
 * Workload view end to end: a team's load against capacity, checked against numbers worked out by
 * hand, plus the metric, span and filter controls, the cell details with Reassign, and the
 * capacity editor (both writing to the database).
 */
import type { Locator, Page } from '@playwright/test';

import { db, type Scratch } from './support/db';
import { USERS } from './support/env';
import { expect, listUrl, pageAs, test } from './support/test';

// ---------------------------------------------------------------------------------------------
// Helpers. Day keys are in the demo users' zone (America/New_York, weeks start on Monday).
// ---------------------------------------------------------------------------------------------

const TZ = 'America/New_York';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DEFAULT_CAPACITY = { '1': 480, '2': 480, '3': 480, '4': 480, '5': 480, '6': 0, '7': 0 };

function todayKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
}
function mondayOf(key: string): string {
  const wd = new Date(`${key}T00:00:00Z`).getUTCDay();
  return addDays(key, -((wd + 6) % 7));
}
const parts = (key: string) => {
  const d = new Date(`${key}T00:00:00Z`);
  return { y: d.getUTCFullYear(), m: MONTHS[d.getUTCMonth()]!, d: d.getUTCDate(), wd: WEEKDAYS[d.getUTCDay()]! };
};
/** "Mon, Oct 5", the way cell labels name a day. */
function dayLabel(key: string): string {
  const p = parts(key);
  return `${p.wd}, ${p.m} ${p.d}`;
}
/** The toolbar's span label: "Oct 5 – 18, 2026", "Sep 28 – Oct 11, 2026", or across years. */
function spanLabel(from: string, to: string): string {
  const a = parts(from);
  const b = parts(to);
  if (a.y !== b.y) return `${a.m} ${a.d}, ${a.y} – ${b.m} ${b.d}, ${b.y}`;
  if (a.m === b.m) return `${a.m} ${a.d} – ${b.d}, ${b.y}`;
  return `${a.m} ${a.d} – ${b.m} ${b.d}, ${b.y}`;
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Seed = {
  title: string;
  assignees?: (keyof typeof USERS)[];
  /** All-day dates, as day keys. */
  start?: string | null;
  due?: string | null;
  /** A timed due date instead: an instant. */
  dueAt?: string;
  estimate?: number | null;
  points?: number | null;
  /** The title of an earlier task in the same seed. */
  parent?: string;
  status?: string;
};

/** Tasks straight into the scratch list (the shared seedTasks has no points); ids by title. */
async function seed(scratch: Scratch, tasks: Seed[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i]!;
    const { data, error } = await db()
      .from('tasks')
      .insert({
        list_id: scratch.listId,
        title: t.title,
        status_id: scratch.statuses[t.status ?? 'To do'],
        assignee_ids: (t.assignees ?? []).map((u) => USERS[u].id),
        start_at: t.start ? `${t.start}T00:00:00.000Z` : null,
        due_at: t.dueAt ?? (t.due ? `${t.due}T00:00:00.000Z` : null),
        due_all_day: !t.dueAt,
        estimate_min: t.estimate ?? null,
        points: t.points ?? null,
        parent_id: t.parent ? out[t.parent] : null,
        rank: `a${String.fromCharCode(48 + i)}`,
        created_by: USERS.alex.id,
      })
      .select('id')
      .single();
    if (error) throw error;
    out[t.title] = data.id;
  }
  return out;
}

/**
 * A week of work for Alex and Sam, starting on this week's Monday. Worked out by hand:
 *
 *   Hours        Mon  Tue  Wed  Thu  Fri  | next Mon | unscheduled
 *   Alex          8    8   10    3    3   |          | 5h (1 task)
 *   Sam           2    2    2    5    9   |    4     |
 *   Unassigned         3
 *
 *   Alex: two-day build 16h over Mon–Tue = 8/day; review 4h Wed; hotfix 6h Wed; shared launch
 *         prep 12h split with Sam = 6h each over Thu–Fri = 3/day. Total 32h of 80h (2 weeks).
 *   Sam:  research 10h over Mon–Fri = 2/day; shared prep 3/day Thu–Fri; Fri–next Mon task 8h over
 *         its two weekdays = 4 on Fri and next Mon (the weekend in between holds nothing).
 *         Total 24h of 80h.
 *
 *   Points       Mon  Tue  Wed  Thu  Fri  | next Mon     (capacity 2 points a working day)
 *   Alex          2    2    3    1    1
 *   Sam           1    1    1    2    3   |    1
 *
 *   Tasks        Mon  Tue  Wed  Thu  Fri  | next Mon     (capacity 3 tasks a working day)
 *   Alex          1    1    2   0.5  0.5
 *   Sam           1    1    1   1.5  2.5  |    1
 */
function weekOfWork(mon: string): Seed[] {
  return [
    { title: 'Alex two-day build', assignees: ['alex'], start: mon, due: addDays(mon, 1), estimate: 960, points: 4 },
    { title: 'Alex review', assignees: ['alex'], due: addDays(mon, 2), estimate: 240, points: 1 },
    { title: 'Alex hotfix', assignees: ['alex'], start: addDays(mon, 2), due: addDays(mon, 2), estimate: 360, points: 2 },
    { title: 'Sam week research', assignees: ['sam'], start: mon, due: addDays(mon, 4), estimate: 600, points: 5 },
    { title: 'Shared launch prep', assignees: ['alex', 'sam'], start: addDays(mon, 3), due: addDays(mon, 4), estimate: 720, points: 4 },
    { title: 'Sam over the weekend', assignees: ['sam'], start: addDays(mon, 4), due: addDays(mon, 7), estimate: 480, points: 2 },
    { title: 'Alex someday', assignees: ['alex'], estimate: 300, points: 3 },
    { title: 'Nobody owns this', due: addDays(mon, 1), estimate: 180 },
  ];
}

/** Adds a Workload view to the scratch list through "+ View". */
async function openWorkload(page: Page, scratch: Scratch) {
  await page.goto(listUrl(scratch));
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitem', { name: /Workload/ }).click();
  await expect(page.getByRole('tab', { name: 'Workload' })).toHaveAttribute('aria-selected', 'true');
  await expect(grid(page)).toBeVisible();
}

const grid = (page: Page) => page.getByRole('grid', { name: /^Workload/ });
const cell = (page: Page, person: string, day: string) => grid(page).getByRole('button', { name: new RegExp(`^${esc(person)}, ${esc(dayLabel(day))}:`) });
const unscheduledCell = (page: Page, person: string) => grid(page).getByRole('button', { name: new RegExp(`^${esc(person)}, unscheduled:`) });
const personHeader = (page: Page, person: string) => grid(page).getByRole('rowheader').filter({ hasText: person });

/**
 * Whether the grid's sideways scroll is where a fresh span puts it: at the start, or with `day`
 * leading the visible days (as far as the scroll goes), never part way into a column.
 */
async function revealedAt(page: Page, day: string): Promise<boolean> {
  return grid(page).evaluate((g, label) => {
    const target = g.querySelector(`[aria-label^="${label}"]`)?.closest('[role=gridcell]');
    if (!target) return false;
    const person = g.querySelector('[role=rowheader]')!.getBoundingClientRect().width;
    const offset = target.getBoundingClientRect().left - g.getBoundingClientRect().left + g.scrollLeft - person;
    return g.scrollLeft === 0 || Math.abs(g.scrollLeft - Math.min(offset, g.scrollWidth - g.clientWidth)) <= 1;
  }, `Alex Rivera, ${dayLabel(day)}:`);
}

async function expectCell(c: Locator, label: string, level: string, text?: RegExp) {
  await expect(c).toHaveAttribute('aria-label', new RegExp(`: ${esc(label)}$`));
  await expect(c).toHaveAttribute('data-level', level);
  if (text) await expect(c).toHaveText(text);
}

// Other areas' runs clear test-results while this one is being reviewed; QA_DIR keeps a copy elsewhere.
// Popovers pop in and colours fade; `animations: 'disabled'` pictures where they settle.
const shot = (page: Page, name: string) => page.screenshot({ path: `${process.env.QA_DIR ?? 'test-results'}/qa-workload-${name}.png`, animations: 'disabled' });

/** Light and dark screenshots of whatever is on screen now. */
async function shots(page: Page, name: string) {
  await shot(page, `${name}-light`);
  await page.emulateMedia({ colorScheme: 'dark' });
  // Cells fade their colours; let them settle before the picture.
  await page.waitForTimeout(400);
  await shot(page, `${name}-dark`);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(400);
}

async function acmeId(): Promise<string> {
  return (await db().from('workspaces').select('id').eq('slug', 'acme-inc').single()).data!.id;
}

async function resetCapacity(user: keyof typeof USERS) {
  await db().from('workspace_members').update({ capacity: DEFAULT_CAPACITY }).eq('workspace_id', await acmeId()).eq('user_id', USERS[user].id);
}

async function memberCapacity(user: keyof typeof USERS): Promise<Record<string, number>> {
  const { data } = await db().from('workspace_members').select('capacity').eq('workspace_id', await acmeId()).eq('user_id', USERS[user].id).single();
  return data!.capacity as Record<string, number>;
}

/**
 * Watches the page's Realtime socket (set up before the page loads). Broadcast does not replay:
 * a change made before a channel is joined is never heard, and the local Realtime drops
 * broadcasts outright when every test run on this machine together goes over its rate limit
 * ("UnableToBroadcastChanges: too_many_requests" in its log).
 */
function tapRealtime(page: Page) {
  const frames: string[] = [];
  page.on('websocket', (ws) => {
    if (!ws.url().includes('/realtime/')) return;
    ws.on('framereceived', ({ payload }) => frames.push(typeof payload === 'string' ? payload : payload.toString('utf8')));
  });
  const seen = (since: number, match: (f: string) => boolean) => frames.slice(since).some(match);
  return {
    /** Where the next frame will land, to look for what arrives after this point. */
    mark: () => frames.length,
    joined: (topic: string) =>
      expect.poll(() => seen(0, (f) => f.includes(`"realtime:${topic}"`) && f.includes('phx_reply') && f.includes('"status":"ok"')), { timeout: 15_000 }).toBe(true),
    /** Whether a broadcast on `topic` carrying every one of `parts` arrived since `since`. */
    heard: (since: number, topic: string, parts: string[]) =>
      expect
        .poll(() => seen(since, (f) => f.includes(`realtime:${topic}`) && parts.every((p) => f.includes(p))), { timeout: 15_000 })
        .toBe(true)
        .then(
          () => true,
          () => false,
        ),
  };
}

async function assignees(id: string): Promise<string[]> {
  const { data } = await db().from('tasks').select('assignee_ids').eq('id', id).single();
  return ((data?.assignee_ids as string[]) ?? []).slice().sort();
}

// ---------------------------------------------------------------------------------------------

test.describe('workload', () => {
  const mon = mondayOf(todayKey());

  test('hours per person per day match a hand calculation, coloured by how full the day is', async ({ page, scratch }) => {
    await seed(scratch, weekOfWork(mon));
    await openWorkload(page, scratch);

    // Default span: two weeks from this Monday.
    await expect(page.getByRole('heading', { name: spanLabel(mon, addDays(mon, 13)) })).toBeVisible();
    await expect(grid(page).getByRole('columnheader')).toHaveCount(1 + 14 + 1);
    await expect(grid(page).getByRole('rowheader')).toHaveText([/Alex Rivera/, /Jordan Patel/, /Sam Lee/, /Unassigned/]);

    // Alex: 8h/8h is full (warn), 10h/8h over, 3h/8h calm.
    await expectCell(cell(page, 'Alex Rivera', mon), '8 hours of 8 hours (100%), 1 task', 'warn', /8h\s*\/ 8h/);
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 1)), '8 hours of 8 hours (100%), 1 task', 'warn');
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 2)), '10 hours of 8 hours (125%), 2 tasks', 'over', /10h\s*\/ 8h/);
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 3)), '3 hours of 8 hours (38%), 1 task', 'ok', /3h\s*\/ 8h/);
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 4)), '3 hours of 8 hours (38%), 1 task', 'ok');
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 5)), 'day off', 'empty', /^$/);
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 7)), 'no work, 8 hours free', 'empty', /^$/);
    await expect(personHeader(page, 'Alex Rivera')).toContainText('32h / 80h');
    await expect(unscheduledCell(page, 'Alex Rivera')).toHaveAttribute('aria-label', 'Alex Rivera, unscheduled: 1 task, 5 hours');
    await expect(unscheduledCell(page, 'Alex Rivera')).toHaveText(/5h\s*· 1/);

    // Sam: Friday stacks three tasks to 9h; the weekend between Fri and next Mon stays empty.
    for (const i of [0, 1, 2]) await expectCell(cell(page, 'Sam Lee', addDays(mon, i)), '2 hours of 8 hours (25%), 1 task', 'ok', /2h\s*\/ 8h/);
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 3)), '5 hours of 8 hours (63%), 2 tasks', 'ok');
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 4)), '9 hours of 8 hours (113%), 3 tasks', 'over', /9h\s*\/ 8h/);
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 5)), 'day off', 'empty');
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 6)), 'day off', 'empty');
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 7)), '4 hours of 8 hours (50%), 1 task', 'ok', /4h\s*\/ 8h/);
    await expect(personHeader(page, 'Sam Lee')).toContainText('24h / 80h');

    // Jordan has nothing; unassigned work has no capacity to compare with.
    await expect(personHeader(page, 'Jordan Patel')).toContainText('0h / 80h');
    await expectCell(cell(page, 'Unassigned', addDays(mon, 1)), '3 hours, 1 task', 'empty', /^3h$/);
    await expect(personHeader(page, 'Unassigned')).toContainText('3h');

    await shots(page, 'hours');
  });

  test('what counts: closed work is left out, timed dates land on the viewer’s day, weekend work is a day off', async ({ page, scratch }) => {
    await seed(scratch, [
      { title: 'Parent epic', assignees: ['alex'], due: mon, estimate: 240 },
      // Subtasks are measured as tasks of their own, next to their parent.
      { title: 'Child piece', assignees: ['alex'], due: mon, estimate: 120, parent: 'Parent epic' },
      { title: 'Closed work', assignees: ['sam'], due: addDays(mon, 2), estimate: 600, status: 'Done' },
      // 02:00 UTC on Thursday is Wednesday evening in New York.
      { title: 'Evening call', assignees: ['sam'], dueAt: `${addDays(mon, 3)}T02:00:00.000Z`, estimate: 90 },
      { title: 'Unestimated', assignees: ['sam'], due: addDays(mon, 3) },
      { title: 'Weekend shift', assignees: ['sam'], start: addDays(mon, 5), due: addDays(mon, 6), estimate: 120 },
    ]);
    await openWorkload(page, scratch);

    await expectCell(cell(page, 'Alex Rivera', mon), '6 hours of 8 hours (75%), 2 tasks', 'ok', /6h\s*\/ 8h/);
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 2)), '1.5 hours of 8 hours (19%), 1 task', 'ok', /1\.5h\s*\/ 8h/);
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 3)), '0 hours of 8 hours (0%), 1 task', 'empty', /1\s*task/);
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 5)), '1 hour on a day off, 1 task', 'over', /^1h$/);
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 6)), '1 hour on a day off, 1 task', 'over');
    // 1.5 + 1 + 1: the ten closed hours are not there.
    await expect(personHeader(page, 'Sam Lee')).toContainText('3.5h / 80h');

    await cell(page, 'Sam Lee', addDays(mon, 2)).click();
    const wed = page.getByRole('dialog', { name: `Sam Lee, ${dayLabel(addDays(mon, 2))}` });
    await expect(wed.getByRole('listitem')).toHaveText([/Evening call\s*1\.5h/]);
    await page.keyboard.press('Escape');
    await cell(page, 'Sam Lee', addDays(mon, 3)).click();
    const thu = page.getByRole('dialog', { name: `Sam Lee, ${dayLabel(addDays(mon, 3))}` });
    await expect(thu.getByRole('listitem')).toHaveText([/Unestimated\s*—\s*no estimate/]);
    await shots(page, 'what-counts');
  });

  test('search and filters narrow the load', async ({ page, scratch }) => {
    await seed(scratch, weekOfWork(mon));
    await openWorkload(page, scratch);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByPlaceholder('Search tasks…').fill('alex');
    // Only Alex's own tasks are left: Wednesday is the review and the hotfix, Thursday is empty.
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 2)), '10 hours of 8 hours (125%), 2 tasks', 'over');
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 3)), 'no work, 8 hours free', 'empty');
    await expect(personHeader(page, 'Alex Rivera')).toContainText('26h / 80h');
    await expect(personHeader(page, 'Sam Lee')).toContainText('0h / 80h');

    await page.getByPlaceholder('Search tasks…').fill('zzz nothing');
    await expect(page.getByText('No tasks match the current search and filters.')).toBeVisible();
    await page.getByRole('switch', { name: 'Only people with work' }).click();
    await expect(page.getByText(/Nobody has work scheduled for .* that matches the current filters\./)).toBeVisible();
    await shots(page, 'no-matches');
    await page.getByRole('switch', { name: 'Only people with work' }).click();
  });

  test('metric and span are part of the view: Save view keeps them', async ({ page, scratch }) => {
    await seed(scratch, weekOfWork(mon));
    await openWorkload(page, scratch);
    await page.getByRole('button', { name: 'Points', exact: true }).click();
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await page.getByRole('button', { name: 'Save view' }).click();
    await expect(page.getByRole('button', { name: 'Save view' })).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Points', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(spanLabel(mon, addDays(mon, 6)));
    await expect(grid(page).getByRole('columnheader', { name: /^\w{3}, \w{3} \d+$/ })).toHaveCount(7);
    const { data } = await db().from('views').select('config').eq('node_id', scratch.listId).eq('type', 'workload').single();
    expect(data!.config).toMatchObject({ workloadMetric: 'points', workloadSpan: 'week' });
  });

  test('metric switch: points and task counts against per-day capacity', async ({ page, scratch }) => {
    await seed(scratch, weekOfWork(mon));
    await openWorkload(page, scratch);
    await page.evaluate(() => localStorage.removeItem('orbit.workload.capacity'));
    await page.reload();

    await page.getByRole('button', { name: 'Points', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Points', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expectCell(cell(page, 'Alex Rivera', mon), '2 points of 2 points (100%), 1 task', 'warn', /2\s*\/ 2/);
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 2)), '3 points of 2 points (150%), 2 tasks', 'over');
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 3)), '1 point of 2 points (50%), 1 task', 'ok');
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 4)), '3 points of 2 points (150%), 3 tasks', 'over');
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 7)), '1 point of 2 points (50%), 1 task', 'ok');
    // Two weeks of ten working days at 2 points: Alex 2+2+3+1+1 = 9 of 20.
    await expect(personHeader(page, 'Alex Rivera')).toContainText('9 / 20');
    await expect(unscheduledCell(page, 'Alex Rivera')).toHaveAttribute('aria-label', 'Alex Rivera, unscheduled: 1 task, 3 points');
    // A task with no points still occupies its day.
    await expect(cell(page, 'Unassigned', addDays(mon, 1))).toHaveText(/1\s*task/);

    // Raising the per-day points calms Wednesday down: 3 of 4 is 75%.
    await page.getByRole('button', { name: /^Capacity: 2 points per day/ }).click();
    const prefs = page.getByRole('dialog', { name: 'Capacity per working day' });
    await prefs.getByRole('textbox').first().fill('4');
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 2)), '3 points of 4 points (75%), 2 tasks', 'ok');
    await expect(personHeader(page, 'Alex Rivera')).toContainText('9 / 40');
    await shots(page, 'points-prefs');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /^Capacity: 4 points per day/ })).toBeVisible();
    await shots(page, 'points');

    await page.getByRole('button', { name: 'Tasks', exact: true }).click();
    await expectCell(cell(page, 'Alex Rivera', mon), '1 task of 3 tasks (33%)', 'ok', /1\s*\/ 3/);
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 2)), '2 tasks of 3 tasks (67%)', 'ok');
    // A shared task is half of each person's plate.
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 3)), '0.5 tasks of 3 tasks (17%), 1 task', 'ok', /0\.5\s*\/ 3/);
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 4)), '2.5 tasks of 3 tasks (83%), 3 tasks', 'warn');
    await expect(unscheduledCell(page, 'Alex Rivera')).toHaveText('1 task');
    await shots(page, 'tasks');

    await page.getByRole('button', { name: 'Hours', exact: true }).click();
    await expectCell(cell(page, 'Alex Rivera', mon), '8 hours of 8 hours (100%), 1 task', 'warn');
  });

  test('span week, two weeks and month, with previous, next and today', async ({ page, scratch }) => {
    await seed(scratch, weekOfWork(mon));
    await openWorkload(page, scratch);
    const heading = page.getByRole('heading', { level: 2 });
    const days = grid(page).getByRole('columnheader', { name: /^\w{3}, \w{3} \d+$/ });

    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await expect(heading).toHaveText(spanLabel(mon, addDays(mon, 6)));
    await expect(days).toHaveCount(7);
    // Sam's next-Monday share is outside this week, so his total is Mon–Fri only: 20h of 40h.
    await expect(personHeader(page, 'Sam Lee')).toContainText('20h / 40h');
    await shots(page, 'week');

    await page.getByRole('button', { name: 'Next week' }).click();
    await expect(heading).toHaveText(spanLabel(addDays(mon, 7), addDays(mon, 13)));
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 7)), '4 hours of 8 hours (50%), 1 task', 'ok');
    await expect(personHeader(page, 'Sam Lee')).toContainText('4h / 40h');
    await expect(personHeader(page, 'Alex Rivera')).toContainText('0h / 40h');
    // Unscheduled work does not depend on the span.
    await expect(unscheduledCell(page, 'Alex Rivera')).toHaveText(/5h/);

    await page.getByRole('button', { name: 'Previous week' }).click();
    await page.getByRole('button', { name: 'Previous week' }).click();
    await expect(heading).toHaveText(spanLabel(addDays(mon, -7), addDays(mon, -1)));
    await expect(personHeader(page, 'Alex Rivera')).toContainText('0h / 40h');

    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(heading).toHaveText(spanLabel(mon, addDays(mon, 6)));

    await page.getByRole('button', { name: 'Month', exact: true }).click();
    await expect(heading).toHaveText(spanLabel(mon, addDays(mon, 27)));
    await expect(days).toHaveCount(28);
    await expect(personHeader(page, 'Alex Rivera')).toContainText('32h / 160h');
    await expect(personHeader(page, 'Sam Lee')).toContainText('24h / 160h');
    await shots(page, 'month');
    await page.getByRole('button', { name: 'Next four weeks' }).click();
    await expect(heading).toHaveText(spanLabel(addDays(mon, 28), addDays(mon, 55)));

    await page.getByRole('button', { name: '2 weeks', exact: true }).click();
    await expect(days).toHaveCount(14);
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await expect(heading).toHaveText(spanLabel(mon, addDays(mon, 13)));
  });

  test('"Only people with work" hides idle people, and says so when nobody is left', async ({ page, scratch }) => {
    await seed(scratch, weekOfWork(mon));
    await openWorkload(page, scratch);
    const toggle = page.getByRole('switch', { name: 'Only people with work' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(personHeader(page, 'Jordan Patel')).toBeVisible();

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(grid(page).getByRole('rowheader')).toHaveText([/Alex Rivera/, /Sam Lee/, /Unassigned/]);
    await expect(grid(page).getByRole('columnheader', { name: '2 of 3 people' })).toBeVisible();
    await shots(page, 'only-with-work');

    // Remembered for this view in this browser.
    await page.reload();
    await expect(grid(page).getByRole('rowheader')).toHaveText([/Alex Rivera/, /Sam Lee/, /Unassigned/]);

    // Far in the future only Alex's unscheduled work remains.
    await page.getByRole('button', { name: 'Month', exact: true }).click();
    await page.getByRole('button', { name: 'Next four weeks' }).click();
    await expect(grid(page).getByRole('rowheader')).toHaveText([/Alex Rivera/]);

    await toggle.click();
    await expect(grid(page).getByRole('rowheader')).toHaveCount(4);
    await expect(grid(page).getByRole('columnheader', { name: '3 people' })).toBeVisible();
  });

  test('empty state when nobody has work, with a way back', async ({ page, scratch }) => {
    await seed(scratch, [{ title: 'Only on Monday', assignees: ['sam'], due: mon, estimate: 60 }]);
    await openWorkload(page, scratch);
    await page.getByRole('switch', { name: 'Only people with work' }).click();
    await expect(grid(page).getByRole('rowheader')).toHaveText([/Sam Lee/]);
    await page.getByRole('button', { name: 'Next two weeks' }).click();
    await expect(page.getByText('No work scheduled')).toBeVisible();
    await shots(page, 'empty');
    await page.getByRole('button', { name: 'Show everyone' }).click();
    await expect(grid(page).getByRole('rowheader')).toHaveCount(4);
  });

  test('cell details list the day’s tasks, and Reassign moves the work (saved)', async ({ page, scratch }) => {
    const ids = await seed(scratch, weekOfWork(mon));
    await openWorkload(page, scratch);

    await cell(page, 'Alex Rivera', addDays(mon, 2)).click();
    const pop = page.getByRole('dialog', { name: `Alex Rivera, ${dayLabel(addDays(mon, 2))}` });
    await expect(pop).toBeVisible();
    await expect(pop.getByRole('listitem')).toHaveText([/Alex review\s*4h/, /Alex hotfix\s*6h/]);
    await expect(pop).toContainText('10h / 8h');
    await expect(pop).toContainText('125%');
    await shots(page, 'details');

    // Hand the hotfix to Jordan: Alex's Wednesday drops to 4h, Jordan's rises to 6h.
    await pop.getByRole('button', { name: 'Reassign Alex hotfix' }).click();
    await page.getByRole('option', { name: /Jordan Patel/ }).click();
    await expect.poll(() => assignees(ids['Alex hotfix']!)).toEqual([USERS.jordan.id]);
    await expect(pop.getByRole('listitem')).toHaveText([/Alex review\s*4h/]);
    await expectCell(cell(page, 'Alex Rivera', addDays(mon, 2)), '4 hours of 8 hours (50%), 1 task', 'ok');
    await expectCell(cell(page, 'Jordan Patel', addDays(mon, 2)), '6 hours of 8 hours (75%), 1 task', 'ok');
    await page.keyboard.press('Escape');
    await expect(pop).toBeHidden();

    // A shared task moves only this person's half: Sam keeps his, Jordan takes Alex's.
    await cell(page, 'Alex Rivera', addDays(mon, 3)).click();
    const thu = page.getByRole('dialog', { name: `Alex Rivera, ${dayLabel(addDays(mon, 3))}` });
    await thu.getByRole('button', { name: 'Reassign Shared launch prep' }).click();
    await page.getByRole('option', { name: /Jordan Patel/ }).click();
    await expect.poll(() => assignees(ids['Shared launch prep']!)).toEqual([USERS.sam.id, USERS.jordan.id].sort());
    await expect(thu.getByText('Nothing scheduled.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expectCell(cell(page, 'Jordan Patel', addDays(mon, 3)), '3 hours of 8 hours (38%), 1 task', 'ok');
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 3)), '5 hours of 8 hours (63%), 2 tasks', 'ok');

    // Unscheduled work is listed the same way.
    await unscheduledCell(page, 'Alex Rivera').click();
    const uns = page.getByRole('dialog', { name: 'Alex Rivera, unscheduled' });
    await expect(uns.getByRole('listitem')).toHaveText([/Alex someday\s*5h/]);
    await uns.getByRole('button', { name: 'Reassign Alex someday' }).click();
    await page.getByRole('option', { name: /Sam Lee/ }).click();
    await expect.poll(() => assignees(ids['Alex someday']!)).toEqual([USERS.sam.id]);
    await page.keyboard.press('Escape');
    await expect(unscheduledCell(page, 'Sam Lee')).toHaveAttribute('aria-label', 'Sam Lee, unscheduled: 1 task, 5 hours');
    await expect(unscheduledCell(page, 'Alex Rivera')).toHaveAttribute('aria-label', 'Alex Rivera, unscheduled: nothing');

    // Unassigned work gets an owner with "Assign".
    await cell(page, 'Unassigned', addDays(mon, 1)).click();
    const una = page.getByRole('dialog', { name: `Unassigned, ${dayLabel(addDays(mon, 1))}` });
    await una.getByRole('button', { name: 'Assign Nobody owns this' }).click();
    await page.getByRole('option', { name: /Jordan Patel/ }).click();
    await expect.poll(() => assignees(ids['Nobody owns this']!)).toEqual([USERS.jordan.id]);
    await page.keyboard.press('Escape');
    await expectCell(cell(page, 'Jordan Patel', addDays(mon, 1)), '3 hours of 8 hours (38%), 1 task', 'ok');

    // Undo puts it back.
    const toast = page.locator('[data-sonner-toast]').filter({ hasText: /^Assigned to Jordan Patel/ });
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => assignees(ids['Nobody owns this']!)).toEqual([]);
    await expectCell(cell(page, 'Unassigned', addDays(mon, 1)), '3 hours, 1 task', 'empty');

    // A task's title opens it.
    await cell(page, 'Sam Lee', addDays(mon, 4)).click();
    await page.getByRole('dialog', { name: `Sam Lee, ${dayLabel(addDays(mon, 4))}` }).getByRole('button', { name: 'Sam over the weekend', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`task=${ids['Sam over the weekend']}`));
  });

  test('capacity editor saves working hours and the grid re-measures', async ({ page, scratch }) => {
    await seed(scratch, weekOfWork(mon));
    try {
      await openWorkload(page, scratch);
      await personHeader(page, 'Sam Lee').getByRole('button').click();
      const editor = page.getByRole('dialog', { name: 'Sam Lee’s working hours' });
      await expect(editor.getByText('Sam Lee’s capacity')).toBeVisible();
      await expect(editor.getByLabel('Friday')).toHaveValue('8');
      await expect(editor.getByText('40h a week')).toBeVisible();

      // Bad input is refused.
      await editor.getByLabel('Friday').fill('lots');
      await expect(editor.getByRole('alert')).toContainText('Enter hours between 0 and 24');
      await expect(editor.getByRole('button', { name: 'Save' })).toBeDisabled();
      await shots(page, 'capacity-invalid');

      // Ten hours on Friday, Monday off.
      await editor.getByLabel('Friday').fill('10');
      await editor.getByLabel('Monday').fill('0');
      await expect(editor.getByText('34h a week')).toBeVisible();
      await editor.getByRole('button', { name: 'Save' }).click();
      await expect(editor).toBeHidden();
      await expect.poll(() => memberCapacity('sam')).toEqual({ ...DEFAULT_CAPACITY, '1': 0, '5': 600 });

      // Friday's 9h is now 90% of 10h; Monday's 2h is work on a day off.
      await expectCell(cell(page, 'Sam Lee', addDays(mon, 4)), '9 hours of 10 hours (90%), 3 tasks', 'warn', /9h\s*\/ 10h/);
      await expectCell(cell(page, 'Sam Lee', mon), '2 hours on a day off, 1 task', 'over');
      await expect(personHeader(page, 'Sam Lee')).toContainText('24h / 68h');

      // Still there after a reload: it came from the database.
      await page.reload();
      await expectCell(cell(page, 'Sam Lee', addDays(mon, 4)), '9 hours of 10 hours (90%), 3 tasks', 'warn');

      // Presets fill the weekdays.
      await personHeader(page, 'Sam Lee').getByRole('button').click();
      await editor.getByRole('button', { name: '6h weekdays' }).click();
      await expect(editor.getByLabel('Monday')).toHaveValue('6');
      await expect(editor.getByText('30h a week')).toBeVisible();
      await shots(page, 'capacity');
      await editor.getByRole('button', { name: 'Save' }).click();
      await expect.poll(() => memberCapacity('sam')).toEqual({ ...DEFAULT_CAPACITY, '1': 360, '2': 360, '3': 360, '4': 360, '5': 360 });
      await expectCell(cell(page, 'Sam Lee', addDays(mon, 4)), '9 hours of 6 hours (150%), 3 tasks', 'over');
    } finally {
      await resetCapacity('sam');
    }
  });

  test('a capacity the server refuses is put back', async ({ page, scratch }) => {
    await seed(scratch, weekOfWork(mon));
    await openWorkload(page, scratch);
    await page.route('**/rest/v1/rpc/set_member_capacity', (route) =>
      route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: '42501', message: 'Only admins can change someone else’s capacity.' }) }),
    );
    await personHeader(page, 'Sam Lee').getByRole('button').click();
    const editor = page.getByRole('dialog', { name: 'Sam Lee’s working hours' });
    await editor.getByLabel('Friday').fill('12');
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(/Only admins can change/)).toBeVisible();
    // The grid goes back to what the database still has.
    await expectCell(cell(page, 'Sam Lee', addDays(mon, 4)), '9 hours of 8 hours (113%), 3 tasks', 'over');
    expect(await memberCapacity('sam')).toEqual(DEFAULT_CAPACITY);
  });

  test('members edit only their own hours', async ({ browser, scratch }) => {
    await seed(scratch, weekOfWork(mon));
    const page = await pageAs(browser, 'sam');
    try {
      await openWorkload(page, scratch);
      await personHeader(page, 'Alex Rivera').getByRole('button', { name: /View working hours/ }).click();
      const readOnly = page.getByRole('dialog', { name: 'Alex Rivera’s working hours' });
      await expect(readOnly.getByText('Only admins can change this.')).toBeVisible();
      await expect(readOnly.getByRole('textbox')).toHaveCount(0);
      await shots(page, 'capacity-readonly');
      await page.keyboard.press('Escape');

      await personHeader(page, 'Sam Lee').getByRole('button', { name: /Edit working hours/ }).click();
      const mine = page.getByRole('dialog', { name: 'Sam Lee’s working hours' });
      await expect(mine.getByText('Your capacity')).toBeVisible();
      await mine.getByLabel('Wednesday').fill('4');
      await mine.getByRole('button', { name: 'Save' }).click();
      await expect.poll(() => memberCapacity('sam')).toEqual({ ...DEFAULT_CAPACITY, '3': 240 });
      await expectCell(cell(page, 'Sam Lee', addDays(mon, 2)), '2 hours of 4 hours (50%), 1 task', 'ok');
    } finally {
      await resetCapacity('sam');
      await page.context().close();
    }
  });

  test('a guest’s work stays visible, but work is never handed to a guest', async ({ page, scratch }) => {
    await seed(scratch, [
      { title: 'Guest copy edit', assignees: ['casey'], due: addDays(mon, 1), estimate: 120 },
      { title: 'Sam polish', assignees: ['sam'], due: addDays(mon, 1), estimate: 60 },
    ]);
    await openWorkload(page, scratch);
    await expect(grid(page).getByRole('rowheader')).toHaveText([/Alex Rivera/, /Jordan Patel/, /Sam Lee/, /Casey Morgan\s*guest/, /Unassigned/]);
    await expectCell(cell(page, 'Casey Morgan', addDays(mon, 1)), '2 hours of 8 hours (25%), 1 task', 'ok', /2h\s*\/ 8h/);
    await shots(page, 'guest');

    await cell(page, 'Sam Lee', addDays(mon, 1)).click();
    await page.getByRole('dialog', { name: `Sam Lee, ${dayLabel(addDays(mon, 1))}` }).getByRole('button', { name: 'Reassign Sam polish' }).click();
    await expect(page.getByRole('option')).toHaveText([/Alex Rivera/, /Jordan Patel/, /Sam Lee/]);
    await page.keyboard.press('Escape');
  });

  test('stays live: someone else’s estimate and hours changes show up without a reload', async ({ page, scratch }) => {
    const ids = await seed(scratch, weekOfWork(mon));
    const realtime = tapRealtime(page);
    // A broadcast that never reached the browser says nothing about the view; one that did must show.
    const dropped = 'The local Realtime dropped the broadcast (rate limited by every test run at once)';
    try {
      await openWorkload(page, scratch);
      await expectCell(cell(page, 'Sam Lee', addDays(mon, 7)), '4 hours of 8 hours (50%), 1 task', 'ok');
      await realtime.joined(`list:${scratch.listId}`);
      await realtime.joined(`ws:${scratch.workspaceId}`);

      // Sixteen hours over Fri and next Mon: 8 a day.
      let since = realtime.mark();
      const { error } = await db().from('tasks').update({ estimate_min: 960 }).eq('id', ids['Sam over the weekend']!);
      expect(error).toBeNull();
      test.skip(!(await realtime.heard(since, `list:${scratch.listId}`, ['tasks', ids['Sam over the weekend']!])), dropped);
      await expectCell(cell(page, 'Sam Lee', addDays(mon, 7)), '8 hours of 8 hours (100%), 1 task', 'warn');
      await expectCell(cell(page, 'Sam Lee', addDays(mon, 4)), '13 hours of 8 hours (163%), 3 tasks', 'over');

      since = realtime.mark();
      await db().from('workspace_members').update({ capacity: { ...DEFAULT_CAPACITY, '1': 240 } }).eq('workspace_id', await acmeId()).eq('user_id', USERS.sam.id);
      test.skip(!(await realtime.heard(since, `ws:${scratch.workspaceId}`, ['workspace_members', USERS.sam.id])), dropped);
      await expectCell(cell(page, 'Sam Lee', addDays(mon, 7)), '8 hours of 4 hours (200%), 1 task', 'over');
    } finally {
      await resetCapacity('sam');
    }
  });

  test('keyboard: arrows move between cells, Enter opens details', async ({ page, scratch }) => {
    await seed(scratch, weekOfWork(mon));
    await openWorkload(page, scratch);
    await cell(page, 'Alex Rivera', mon).focus();
    await page.keyboard.press('ArrowRight');
    await expect(cell(page, 'Alex Rivera', addDays(mon, 1))).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(cell(page, 'Sam Lee', addDays(mon, 1))).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: `Sam Lee, ${dayLabel(addDays(mon, 1))}` })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(cell(page, 'Sam Lee', addDays(mon, 1))).toBeFocused();
  });

  test('phone width: today is in view and the popovers fit', async ({ page, scratch }) => {
    await seed(scratch, [...weekOfWork(mon), { title: 'Jordan long haul', assignees: ['jordan'], due: addDays(mon, 1), estimate: 3150 }]);
    await page.setViewportSize({ width: 375, height: 812 });
    await openWorkload(page, scratch);
    // Today leads the visible days, clear of the sticky person column rather than half under it.
    const todayCell = cell(page, 'Alex Rivera', todayKey());
    await expect(todayCell).toBeInViewport({ ratio: 1 });
    const personRight = await personHeader(page, 'Alex Rivera').evaluate((el) => el.getBoundingClientRect().right);
    const todayLeft = await todayCell.evaluate((el) => el.closest('[role=gridcell]')!.getBoundingClientRect().left);
    expect(todayLeft).toBeGreaterThanOrEqual(personRight - 1);
    await shots(page, 'phone');

    // Another span starts over from today, rather than keeping the old scroll (half a day in).
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await expect(grid(page).getByRole('columnheader', { name: /^\w{3}, \w{3} \d+$/ })).toHaveCount(7);
    await expect(todayCell).toBeInViewport({ ratio: 1 });
    expect(await revealedAt(page, todayKey())).toBe(true);
    await shots(page, 'phone-week');
    await cell(page, 'Sam Lee', addDays(mon, 1)).click();
    const pop = page.getByRole('dialog', { name: `Sam Lee, ${dayLabel(addDays(mon, 1))}` });
    await expect(pop).toBeInViewport({ ratio: 1 });
    await shots(page, 'phone-details');
    await page.keyboard.press('Escape');

    await personHeader(page, 'Sam Lee').getByRole('button').click();
    const editor = page.getByRole('dialog', { name: 'Sam Lee’s working hours' });
    await expect(editor).toBeInViewport({ ratio: 1 });
    await shots(page, 'phone-capacity');
    await page.keyboard.press('Escape');

    // A shorter phone: the days scroll inside the editor so Save stays on screen.
    await page.setViewportSize({ width: 375, height: 667 });
    await personHeader(page, 'Sam Lee').getByRole('button').click();
    await expect(editor).toBeInViewport({ ratio: 1 });
    await expect(editor.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
    await editor.getByLabel('Sunday').scrollIntoViewIfNeeded();
    await expect(editor.getByLabel('Sunday')).toBeInViewport({ ratio: 1 });
    await shots(page, 'phone-short-capacity');
    await page.keyboard.press('Escape');

    // A month's totals keep their digits beside the bar.
    await page.getByRole('button', { name: 'Month', exact: true }).click();
    await expect(personHeader(page, 'Jordan Patel')).toContainText('52.5h / 160h');
    for (const name of ['Alex Rivera', 'Jordan Patel', 'Sam Lee']) {
      const total = personHeader(page, name).getByText(/\/ 160h$/);
      // The laid-out text against the box showing it (scrollWidth rounds a sliver away).
      const cut = await total.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect().width - el.getBoundingClientRect().width;
      });
      expect(cut, `${name}’s total is cut off`).toBeLessThanOrEqual(0.01);
    }
    expect(await revealedAt(page, todayKey())).toBe(true);
    await shots(page, 'phone-month');

    // Nothing on the page scrolls sideways except the grid itself.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });
});
