// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildRowModel } from '../../../engine/pipeline';
import type { SavedView, TaskRow, ViewConfig } from '../../../lib/types';
import { useSelection } from '../../../stores/selection';
import { context, task } from '../../../test/fixtures';
import { TooltipProvider } from '../../../ui/Tooltip';
import type { FieldEnv } from '../../fields/env';
import type { ViewProps } from '../types';
import BoardView from './BoardView';

const mocks = vi.hoisted(() => ({
  updateTasks: vi.fn(async () => true),
  createTasks: vi.fn(async () => []),
  open: vi.fn(),
  env: null as unknown as FieldEnv,
  perm: 4,
}));

vi.mock('../../../lib/supabase', () => ({ supabase: {}, db: {} }));
vi.mock('../../../data/mutations', () => ({ updateTasks: mocks.updateTasks, createTasks: mocks.createTasks, trashTasks: vi.fn(), duplicateTask: vi.fn() }));
vi.mock('../../task/open', () => ({ useOpenTask: () => mocks.open }));
vi.mock('../../fields/env', () => ({ useFieldEnv: () => mocks.env }));

const tasks: TaskRow[] = [
  task({ id: 'a', title: 'Write spec', rank: 'a1', comment_count: 2, checklist_total: 3, checklist_done: 1 }),
  task({ id: 'b', title: 'Review copy', rank: 'a2' }),
  task({ id: 'c', title: 'Ship it', rank: 'a1', status_id: 's-doing', status_category: 'active' }),
];
const ctx = context({ tasksById: new Map(tasks.map((t) => [t.id, t])) });

const view: SavedView = {
  id: 'board-test',
  workspace_id: 'ws',
  node_id: 'list-a',
  scope: 'node',
  type: 'board',
  name: 'Board',
  config: { v: 1, groupBy: 'status' },
  is_private: false,
  owner_id: null,
  rank: 'a0',
  created_at: '',
  updated_at: '',
};

function boardProps(config: ViewConfig = { v: 1, groupBy: 'status' }, overrides: Partial<ViewProps> = {}, list: TaskRow[] = tasks): ViewProps {
  const model = buildRowModel(list, config, ctx, { ensureGroups: config.groupBy === 'status' ? ['s-todo', 's-doing', 's-done'] : [] });
  return { view, config, setConfig: vi.fn(), model, tasks: list, ctx, fields: [], listIds: ['list-a'], node: null, defaultListId: 'list-a', loading: false, canEdit: true, ...overrides };
}

const wrap = (props: ViewProps) => (
  <MemoryRouter>
    <TooltipProvider>
      <BoardView {...props} />
    </TooltipProvider>
  </MemoryRouter>
);

function renderBoard(config?: ViewConfig, overrides: Partial<ViewProps> = {}) {
  return render(wrap(boardProps(config, overrides)));
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // jsdom has no layout; give scroll containers a size so the virtualiser renders rows.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 272 });
  HTMLElement.prototype.scrollIntoView ??= () => undefined;
  globalThis.CSS ??= { escape: (s: string) => s } as unknown as typeof CSS;
  const statuses = [...ctx.statuses.values()];
  mocks.env = {
    wsId: 'ws',
    slug: 'acme',
    prefix: 'ORB',
    me: 'u-me',
    role: 'member',
    tz: 'America/New_York',
    weekStart: 1,
    tree: { byId: new Map() } as unknown as FieldEnv['tree'],
    people: [],
    peopleById: new Map(),
    statusesForList: () => statuses,
    statusById: ctx.statuses,
    tagsForList: () => [],
    tagById: new Map(),
    groupsForList: () => [],
    createTagIn: async () => null,
    canEdit: true,
    perm: () => mocks.perm,
  };
});

beforeEach(() => {
  mocks.perm = 4;
  localStorage.clear();
  useSelection.getState().clear();
  vi.clearAllMocks();
});

afterEach(cleanup);

describe('BoardView', () => {
  it('renders a column per status, empty ones included, with cards and badges', () => {
    renderBoard();
    const todo = screen.getByRole('region', { name: 'To do, 2 tasks' });
    expect(within(todo).getAllByRole('listitem').map((el) => el.getAttribute('aria-label'))).toEqual(['Write spec', 'Review copy']);
    expect(within(todo).getByText('2 comments')).toBeTruthy();
    expect(within(todo).getByText('Checklist: 1 of 3 done')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'In progress, 1 task' })).toBeTruthy();
    const done = screen.getByRole('region', { name: 'Done, 0 tasks' });
    expect(within(done).getByText('Done tasks are hidden')).toBeTruthy();
  });

  it('falls back to status columns when the view is not grouped', () => {
    renderBoard({ v: 1, groupBy: 'none' });
    expect(screen.getByRole('region', { name: 'To do, 2 tasks' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'In progress, 1 task' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Done, 0 tasks' })).toBeTruthy();
  });

  it('opens on click and selects with modifier clicks', () => {
    renderBoard();
    fireEvent.click(screen.getByRole('listitem', { name: 'Write spec' }));
    expect(mocks.open).toHaveBeenCalledWith('a');

    fireEvent.click(screen.getByRole('listitem', { name: 'Write spec' }), { metaKey: true });
    expect([...useSelection.getState().ids]).toEqual(['a']);
    fireEvent.click(screen.getByRole('listitem', { name: 'Ship it' }), { shiftKey: true });
    expect([...useSelection.getState().ids]).toEqual(['a', 'b', 'c']);
    expect(mocks.open).toHaveBeenCalledTimes(1);
  });

  it('moves focus between cards and columns with the keyboard', async () => {
    renderBoard();
    const first = screen.getByRole('listitem', { name: 'Write spec' });
    expect(first.tabIndex).toBe(0);
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Review copy'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Ship it'));
    fireEvent.keyDown(document.activeElement!, { key: 'x' });
    expect(useSelection.getState().ids.has('c')).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(mocks.open).toHaveBeenCalledWith('c');
  });

  it('adds a task in a column with that column as its status', async () => {
    renderBoard();
    const doing = screen.getByRole('region', { name: 'In progress, 1 task' });
    fireEvent.click(within(doing).getByRole('button', { name: 'Add task to In progress' }));
    const input = within(doing).getByPlaceholderText('Task name, then Enter');
    fireEvent.change(input, { target: { value: 'Draft release notes' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(mocks.createTasks).toHaveBeenCalled());
    const [[created]] = mocks.createTasks.mock.calls as unknown as [[{ title: string; status_id: string; list_id: string; rank: string }[]]];
    expect(created[0]).toMatchObject({ title: 'Draft release notes', status_id: 's-doing', list_id: 'list-a' });
    expect(created[0]!.rank > 'a1').toBe(true);
  });

  it('remembers collapsed columns and expands them again', () => {
    localStorage.setItem('orbit.set.collapsed.board-test', JSON.stringify(['s-todo']));
    renderBoard();
    const strip = screen.getByRole('region', { name: 'To do, 2 tasks, collapsed' });
    expect(within(strip).queryAllByRole('listitem')).toHaveLength(0);
    // Keyboard order skips the collapsed column.
    expect(screen.getByRole('listitem', { name: 'Ship it' }).tabIndex).toBe(0);
    fireEvent.click(within(strip).getByRole('button', { name: 'Expand To do' }));
    expect(screen.getByRole('region', { name: 'To do, 2 tasks' })).toBeTruthy();
  });

  it('offers no add in a done column whose tasks are hidden, since the new task would vanish', () => {
    renderBoard();
    const done = screen.getByRole('region', { name: 'Done, 0 tasks' });
    expect(within(done).queryByRole('button', { name: /Add task/ })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'To do, 2 tasks' })).getByRole('button', { name: 'Add task to To do' })).toBeTruthy();
    cleanup();
    renderBoard({ v: 1, groupBy: 'status', showClosed: true });
    expect(within(screen.getByRole('region', { name: 'Done, 0 tasks' })).getByRole('button', { name: 'Add task to Done' })).toBeTruthy();
  });

  it('hides adding for people who cannot edit the list', () => {
    mocks.perm = 2;
    renderBoard();
    expect(screen.queryByRole('button', { name: /^Add task/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Status:/ })).toBeNull();
  });

  it('shows a status button on cards when the columns are not statuses', () => {
    renderBoard({ v: 1, groupBy: 'priority' }, {});
    expect(screen.getAllByRole('button', { name: 'Status: To do' })).toHaveLength(2);
  });

  it('shows skeleton columns while the first load is in flight', () => {
    renderBoard(undefined, { tasks: [], loading: true });
    expect(screen.getByRole('status').textContent).toBe('Loading board');
  });

  it('moves a card to the next column with Shift+ArrowRight, at the same height', async () => {
    renderBoard();
    const card = screen.getByRole('listitem', { name: 'Write spec' });
    act(() => card.focus());
    fireEvent.keyDown(card, { key: 'ArrowRight', shiftKey: true });
    await waitFor(() => expect(mocks.updateTasks).toHaveBeenCalledTimes(1));
    const [ids, patch] = mocks.updateTasks.mock.calls[0] as unknown as [string[], { status_id: string; rank: string }];
    expect(ids).toEqual(['a']);
    expect(patch.status_id).toBe('s-doing');
    // Lands above "Ship it", the card at the same height in the next column.
    expect(patch.rank < 'a1').toBe(true);
  });

  it('keeps focus on a card the keyboard moved into another column', async () => {
    const { rerender } = renderBoard();
    const card = screen.getByRole('listitem', { name: 'Write spec' });
    act(() => card.focus());
    fireEvent.keyDown(card, { key: 'ArrowRight', shiftKey: true });
    const [, patch] = mocks.updateTasks.mock.calls[0] as unknown as [string[], { status_id: string; rank: string }];
    // What the optimistic write does to the cache, delivered as the next board.
    const moved = tasks.map((t) => (t.id === 'a' ? { ...t, status_id: patch.status_id, status_category: 'active' as const, rank: patch.rank } : t));
    rerender(wrap(boardProps(undefined, {}, moved)));
    const doing = screen.getByRole('region', { name: 'In progress, 2 tasks' });
    await waitFor(() => expect(document.activeElement).toBe(within(doing).getByRole('listitem', { name: 'Write spec' })));
    expect(screen.getByText('In progress, 1 of 2')).toBeTruthy();
  });

  it('reorders within a column with Shift+ArrowDown, and refuses on a sorted board', async () => {
    renderBoard();
    const card = screen.getByRole('listitem', { name: 'Write spec' });
    act(() => card.focus());
    fireEvent.keyDown(card, { key: 'ArrowDown', shiftKey: true });
    await waitFor(() => expect(mocks.updateTasks).toHaveBeenCalledTimes(1));
    const [ids, patch] = mocks.updateTasks.mock.calls[0] as unknown as [string[], { rank: string; status_id?: string }];
    expect(ids).toEqual(['a']);
    expect(patch.status_id).toBeUndefined();
    expect(patch.rank > 'a2').toBe(true);

    cleanup();
    mocks.updateTasks.mockClear();
    renderBoard({ v: 1, groupBy: 'status', sorts: [{ field: 'title', dir: 'asc' }] });
    const sorted = screen.getByRole('listitem', { name: 'Review copy' });
    act(() => sorted.focus());
    fireEvent.keyDown(sorted, { key: 'ArrowDown', shiftKey: true });
    expect(mocks.updateTasks).not.toHaveBeenCalled();
  });

  it('renames from the card (button or F2): Escape discards, Enter saves once, and focus returns to the card', () => {
    renderBoard();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Write spec' }));
    // The rename button is not a click on the card: the task does not open.
    expect(mocks.open).not.toHaveBeenCalled();
    let box = screen.getByRole('textbox', { name: 'Task name' });
    fireEvent.change(box, { target: { value: 'Never mind' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    fireEvent.blur(box);
    expect(mocks.updateTasks).not.toHaveBeenCalled();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Write spec');

    // F2 on the focused card.
    fireEvent.keyDown(document.activeElement!, { key: 'F2' });
    box = screen.getByRole('textbox', { name: 'Task name' });
    fireEvent.change(box, { target: { value: 'Write the spec' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.blur(box);
    expect(mocks.updateTasks).toHaveBeenCalledTimes(1);
    expect(mocks.updateTasks).toHaveBeenCalledWith(['a'], { title: 'Write the spec' });
  });

  it('offers no rename to people who cannot edit', () => {
    mocks.perm = 2;
    renderBoard();
    expect(screen.queryByRole('button', { name: /^Rename/ })).toBeNull();
    fireEvent.keyDown(screen.getByRole('listitem', { name: 'Write spec' }), { key: 'F2' });
    expect(screen.queryByRole('textbox', { name: 'Task name' })).toBeNull();
  });

  it('tells a viewer who cannot edit that the card cannot move', () => {
    mocks.perm = 2;
    renderBoard();
    const card = screen.getByRole('listitem', { name: 'Write spec' });
    act(() => card.focus());
    fireEvent.keyDown(card, { key: 'ArrowRight', shiftKey: true });
    expect(mocks.updateTasks).not.toHaveBeenCalled();
    expect(screen.getByText('You can view this task but not move it')).toBeTruthy();
  });

  it('hands focus to the column menu when a collapsed column is expanded', () => {
    localStorage.setItem('orbit.set.collapsed.board-test', JSON.stringify(['s-doing']));
    renderBoard();
    fireEvent.click(screen.getByRole('button', { name: 'Expand In progress' }));
    expect(document.activeElement?.getAttribute('aria-label')).toBe('In progress column actions');
  });

  it('dims a parent that is shown only for its matching subtask', () => {
    const parent = task({ id: 'p', title: 'Launch', rank: 'a5' });
    const child = task({ id: 'k', title: 'Book the venue', parent_id: 'p', rank: 'a6' });
    const nested: ViewConfig = { v: 1, groupBy: 'status', showSubtasks: 'nested', filter: { kind: 'group', id: 'f', join: 'and', rules: [{ kind: 'rule', id: 'r', field: 'title', op: 'contains', value: 'venue' }] } };
    const all = [...tasks, parent, child];
    const model = buildRowModel(all, nested, ctx, { ensureGroups: ['s-todo', 's-doing', 's-done'] });
    renderBoard(nested, { model, tasks: all });
    expect(screen.getByRole('listitem', { name: 'Launch' }).className).toContain('opacity-75');
  });
});
