/**
 * The Overview tab end to end: progress, health, due-date counts that open the List view filtered,
 * tasks per person, and a phone-width layout without sideways scrolling.
 */
import { dayISO, seedTasks } from './support/db';
import { expect, listUrl, test } from './support/test';

test('overview summarises a list and links counts to the filtered List view', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    // Ten days back is never in the current week, so "Due this week" counts only the next one.
    { title: 'Late invoice', due: dayISO(-10), assignees: ['sam'], priority: 1 },
    { title: 'Ship today', due: dayISO(0), assignees: ['alex', 'sam'], priority: 2 },
    { title: 'Someday idea' },
    { title: 'Wrapped up', status: 'Done' },
  ]);

  await page.goto(listUrl(scratch));
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'List' })).toHaveAttribute('aria-selected', 'false');

  const overview = page.getByTestId('overview');
  await expect(overview.getByRole('img', { name: /^25% done\. To do: 3, In progress: 0, Done: 1, Closed: 0\.$/ })).toBeVisible();
  // 1 of 3 open tasks overdue is 33%: off track.
  await expect(overview.getByTestId('health-chip')).toHaveText('Off track');
  await expect(overview.getByText('1 of 3 open tasks are overdue (33%).')).toBeVisible();

  await expect(overview.getByRole('button', { name: /^Overdue: 1\./ })).toBeVisible();
  await expect(overview.getByRole('button', { name: /^Due this week: 1\./ })).toBeVisible();
  await expect(overview.getByRole('button', { name: /^No due date: 1\./ })).toBeVisible();
  await expect(overview.getByRole('button', { name: /^Unassigned: 1\./ })).toBeVisible();

  await expect(overview.getByRole('listitem', { name: 'Sam Lee: 2 open tasks, 1 overdue' })).toBeVisible();
  await expect(overview.getByRole('listitem', { name: 'Unassigned: 1 open task, 0 overdue' })).toBeVisible();
  await expect(overview.getByRole('listitem', { name: /Week of .*: 1 task completed/ })).toBeVisible();

  // A count opens the List view with that filter as an unsaved change.
  await overview.getByRole('button', { name: /^Overdue: 1\./ }).click();
  await expect(page.getByRole('tab', { name: 'List' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Late invoice')).toBeVisible();
  await expect(page.getByText('Ship today')).toHaveCount(0);
  await expect(page.getByText('Someday idea')).toHaveCount(0);
});

test('overview fits a phone screen', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'Phone task', due: dayISO(-2), assignees: ['jordan'], priority: 3, estimate: 120 },
    { title: 'Another phone task', assignees: ['alex'] },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${listUrl(scratch)}/overview`);
  const overview = page.getByTestId('overview');
  await expect(overview.getByRole('heading', { name: 'Tasks per person' })).toBeVisible();
  await expect(overview.getByText(/of 2h estimated/)).toBeVisible();
  const overflow = await overview.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('an empty list explains what the overview will show', async ({ page, scratch }) => {
  await page.goto(`${listUrl(scratch)}/overview`);
  await expect(page.getByText('Nothing to report yet')).toBeVisible();
  // The view toolbar belongs to saved views, not the Overview.
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toHaveCount(0);
});

test('a count shows its tasks even after a search or Me mode on the List view', async ({ page, scratch }) => {
  await seedTasks(scratch, [
    { title: 'Nobody owns this', due: dayISO(-3) },
    { title: 'Alex owns this', due: dayISO(-3), assignees: ['alex'] },
  ]);
  await page.goto(listUrl(scratch));
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByPlaceholder('Search tasks…').fill('alex');
  await page.getByTitle('Only tasks assigned to me').click();
  await expect(page.getByText('Nobody owns this')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Overview' }).click();
  await page.getByTestId('overview').getByRole('button', { name: /^Overdue: 2\./ }).click();
  await expect(page.getByRole('tab', { name: 'List' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Nobody owns this')).toBeVisible();
  await expect(page.getByText('Alex owns this')).toBeVisible();
});
