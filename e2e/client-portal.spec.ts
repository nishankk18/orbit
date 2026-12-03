/**
 * Client portal: a public read-only link to a list (made, opened signed out, expired, turned off)
 * and approvals on a task (requested by Alex, answered by Sam, reported back in Alex's inbox;
 * answered by a guest who can comment, and refused once that guest is view-only).
 */
import { expect, listUrl, pageAs, test } from './support/test';
import { dayISO, db, seedTasks } from './support/db';
import { USERS } from './support/env';

test('a public link shows the list signed out, and stops working when expired or turned off', async ({ page, browser, scratch }) => {
  await seedTasks(scratch, [
    { title: 'Homepage copy', status: 'In progress', assignees: ['sam'], due: dayISO(3), priority: 2 },
    { title: 'Logo files', status: 'Done' },
  ]);
  await db().from('tasks').update({ description_text: 'Final draft for the client' }).eq('title', 'Homepage copy').eq('list_id', scratch.listId);

  await page.goto(listUrl(scratch));
  await page.getByRole('button', { name: 'Share' }).click();
  const section = page.getByTestId('public-link');
  await section.getByRole('button', { name: 'Create public link' }).click();
  const input = section.getByRole('textbox', { name: 'Public link' });
  await expect(input).toHaveValue(/\/s\/[0-9a-f]{48}$/);
  const url = await input.inputValue();
  await expect(section.getByText('On', { exact: true })).toBeVisible();

  // Someone with no Orbit account opens it.
  const visitor = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const anon = await visitor.newPage();
  await anon.goto(url);
  await expect(anon.getByRole('heading', { level: 1 })).toHaveText(/^List /);
  await expect(anon.getByText('1 of 2 done')).toBeVisible();
  await expect(anon.getByRole('button', { name: /Homepage copy/ })).toBeVisible();
  await anon.getByRole('button', { name: 'Board' }).click();
  const column = anon.getByRole('listitem', { name: 'In progress' });
  await expect(column.getByRole('button', { name: /Homepage copy/ })).toBeVisible();
  await column.getByRole('button', { name: /Homepage copy/ }).click();
  const dialog = anon.getByRole('dialog');
  await expect(dialog.getByText('Final draft for the client')).toBeVisible();
  await expect(dialog.getByText('Sam Lee')).toBeVisible();
  await expect(dialog.getByText('Comments')).toHaveCount(0);
  await anon.keyboard.press('Escape');

  // An unknown token.
  await anon.goto('/s/not-a-real-link');
  await expect(anon.getByText('Link not found')).toBeVisible();

  // Expired.
  await db().from('share_links').update({ expires_at: new Date(Date.now() - 60_000).toISOString() }).eq('node_id', scratch.listId).is('revoked_at', null);
  await anon.goto(url);
  await expect(anon.getByText('This link has expired')).toBeVisible();

  // Turned off.
  await page.reload();
  await page.getByRole('button', { name: 'Share' }).click();
  await expect(section.getByText('Expired', { exact: true })).toBeVisible();
  await section.getByRole('button', { name: 'Turn off link' }).click();
  await expect(section.getByRole('button', { name: 'Create public link' })).toBeVisible();
  await db().from('share_links').update({ expires_at: null }).eq('node_id', scratch.listId);
  await anon.goto(url);
  await expect(anon.getByText('This link is no longer active')).toBeVisible();
  await visitor.close();
});

test('approvals: Alex asks Sam, Sam requests changes, Alex hears about it', async ({ page, browser, scratch }) => {
  const title = `Approve me ${Math.random().toString(36).slice(2, 6)}`;
  const [id] = await seedTasks(scratch, [{ title }]);

  await page.goto(`${listUrl(scratch)}?task=${id}`);
  const approvals = page.getByTestId('approvals');
  await approvals.getByRole('button', { name: 'Request approval' }).click();
  await page.getByPlaceholder('Assign people…').fill('Sam Lee');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(approvals.getByRole('listitem').filter({ hasText: 'Sam Lee' })).toContainText('Waiting');

  const sam = await pageAs(browser, 'sam');
  await sam.goto(`/w/${scratch.slug}/home`);
  const waiting = sam.getByTestId('waiting-approvals');
  await expect(waiting.getByRole('heading', { name: 'Waiting for your approval' })).toBeVisible();
  await waiting.getByText(title).click();
  const samApprovals = sam.getByTestId('approvals');
  await expect(samApprovals.getByText('You were asked to approve this task.')).toBeVisible();
  await samApprovals.getByRole('button', { name: 'Request changes' }).click();
  await samApprovals.getByRole('textbox').fill('Please add the pricing table');
  await samApprovals.getByRole('button', { name: 'Send' }).click();
  await expect(samApprovals.getByRole('listitem').filter({ hasText: 'You' })).toContainText('Changes requested');
  await expect(samApprovals.getByText('Please add the pricing table')).toBeVisible();
  await expect(sam.getByText('requested changes: “Please add the pricing table”')).toBeVisible();
  await sam.context().close();

  // Alex's panel updates live, and the inbox has the answer.
  await expect(approvals.getByRole('listitem').filter({ hasText: 'Sam Lee' })).toContainText('Changes requested');
  await page.goto(`/w/${scratch.slug}/inbox`);
  await expect(page.getByText(title).first()).toBeVisible();
  await expect(page.getByText('requested changes on').first()).toBeVisible();
});

test('approvals: the open picker survives the first approver arriving, so Escape closes only it', async ({ page, scratch }) => {
  const [id] = await seedTasks(scratch, [{ title: 'Picker stays' }]);
  await page.goto(`${listUrl(scratch)}?task=${id}`);
  const approvals = page.getByTestId('approvals');
  await approvals.getByRole('button', { name: 'Request approval' }).click();
  await page.getByPlaceholder('Assign people…').fill('Sam Lee');
  await page.keyboard.press('Enter');
  // The row lands before the Escape (as on slow CI): "Request approval" gives way to "Add approver".
  await expect(approvals.getByRole('listitem').filter({ hasText: 'Sam Lee' })).toContainText('Waiting');
  await expect(page.getByPlaceholder('Assign people…')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('Assign people…')).toHaveCount(0);
  await expect(page).toHaveURL(/\?task=/);
  await expect(approvals).toBeVisible();
});

test('approvals: a guest who can comment requests changes, then approves; view-only cannot answer', async ({ page, browser, scratch }) => {
  const { error } = await db().from('access_grants').insert({ workspace_id: scratch.workspaceId, node_id: scratch.spaceId, user_id: USERS.casey.id, perm: 2, created_by: USERS.alex.id });
  expect(error).toBeNull();
  const title = `Client sign-off ${Math.random().toString(36).slice(2, 6)}`;
  const [id] = await seedTasks(scratch, [{ title }]);

  await page.goto(`${listUrl(scratch)}?task=${id}`);
  const approvals = page.getByTestId('approvals');
  await approvals.getByRole('button', { name: 'Request approval' }).click();
  await page.getByPlaceholder('Assign people…').fill('Casey Morgan');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  const caseyRow = approvals.getByRole('listitem').filter({ hasText: 'Casey Morgan' });
  await expect(caseyRow).toContainText('Waiting');

  const casey = await pageAs(browser, 'casey');
  await casey.goto(`${listUrl(scratch)}?task=${id}`);
  const mine = casey.getByTestId('approvals');
  await expect(mine.getByText('You were asked to approve this task.')).toBeVisible();
  await mine.getByRole('button', { name: 'Request changes' }).click();
  await mine.getByRole('textbox').fill('Use the new logo');
  await mine.getByRole('button', { name: 'Send' }).click();
  await expect(mine.getByRole('listitem').filter({ hasText: 'You' })).toContainText('Changes requested');
  await expect(caseyRow).toContainText('Changes requested');

  await mine.getByRole('button', { name: 'Approve instead' }).click();
  await expect(mine.getByRole('listitem').filter({ hasText: 'You' })).toContainText('Approved');
  await expect(caseyRow).toContainText('Approved');

  // Down to view-only: the row stays visible but Casey can no longer answer.
  await db().from('access_grants').update({ perm: 1 }).eq('node_id', scratch.spaceId).eq('user_id', USERS.casey.id);
  await casey.reload();
  await expect(mine.getByRole('listitem').filter({ hasText: 'You' })).toContainText('Approved');
  await expect(mine.getByRole('button', { name: /Request changes|Approve/ })).toHaveCount(0);
  await casey.context().close();
});
