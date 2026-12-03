// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '../../../data/queryClient';
import { buildRowModel } from '../../../engine/pipeline';
import type { SavedView, TaskRelation, TaskRow, ViewConfig } from '../../../lib/types';
import { useSelection } from '../../../stores/selection';
import { useUndo } from '../../../stores/undo';
import { context, task } from '../../../test/fixtures';
import { TooltipProvider } from '../../../ui/Tooltip';
import type { FieldEnv } from '../../fields/env';
import type { ViewProps } from '../types';
import GanttView from './GanttView';

const mocks = vi.hoisted(() => ({
  updateTasks: vi.fn(async () => true),
  duplicateTask: vi.fn(async () => null),
  addRelation: vi.fn(async () => true),
  removeRelation: vi.fn(async () => undefined),
  open: vi.fn(),
  env: null as unknown as FieldEnv,
  perm: 4,
  relations: [] as TaskRelation[],
}));

vi.mock('../../../lib/supabase', () => ({ supabase: {}, db: {} }));
vi.mock('../../../data/mutations', () => ({ updateTasks: mocks.updateTasks, createTasks: vi.fn(), trashTasks: vi.fn(), duplicateTask: mocks.duplicateTask }));
vi.mock('../../../data/taskParts', () => ({ addRelation: mocks.addRelation, removeRelation: mocks.removeRelation }));
vi.mock('../../../data/tasks', () => ({ useRelationsForLists: () => ({ data: mocks.relations, isError: false, refetch: vi.fn() }) }));
vi.mock('../../task/open', () => ({ useOpenTask: () => mocks.open }));
vi.mock('../../fields/env', () => ({ useFieldEnv: () => mocks.env }));
// The task menu's "Move to…" chooser reads the workspace tree; nothing here opens it.
vi.mock('../../fields/LocationPicker', () => ({ ListChooser: () => null }));

const day = (d: string) => `${d}T00:00:00.000Z`;
const tasks: TaskRow[] = [
  task({ id: 'a', title: 'Design', rank: 'a1', start_at: day('2026-10-05'), due_at: day('2026-10-09'), status_id: 's-doing', status_category: 'active', checklist_total: 4, checklist_done: 2 }),
  task({ id: 'b', title: 'Build', rank: 'a2', start_at: day('2026-10-08'), due_at: day('2026-10-14') }),
  task({ id: 'c', title: 'Launch', rank: 'a3', due_at: day('2026-10-20') }),
  task({ id: 'd', title: 'Backlog idea', rank: 'a4' }),
];
const relation = (id: string, from: string, to: string): TaskRelation => ({ id, workspace_id: 'ws', from_task_id: from, to_task_id: to, from_list_id: 'list-a', to_list_id: 'list-a', kind: 'blocks', created_by: null, created_at: '' });
const ctx = context({ tasksById: new Map(tasks.map((t) => [t.id, t])) });

const view: SavedView = {
  id: 'gantt-test',
  workspace_id: 'ws',
  node_id: 'list-a',
  scope: 'node',
  type: 'gantt',
  name: 'Timeline',
  config: { v: 1 },
  is_private: false,
  owner_id: null,
  rank: 'a0',
  created_at: '',
  updated_at: '',
};

const WEEK: ViewConfig = { v: 1, groupBy: 'none', ganttZoom: 'week', showSubtasks: 'nested', showClosed: true };

function gantt(config: ViewConfig = WEEK, overrides: Partial<ViewProps> = {}) {
  const model = buildRowModel(tasks, config, ctx);
  const props: ViewProps = { view, config, setConfig: vi.fn(), model, tasks, ctx, fields: [], listIds: ['list-a'], node: null, defaultListId: 'list-a', loading: false, canEdit: true, ...overrides };
  return (
    <MemoryRouter>
      <TooltipProvider>
        <GanttView {...props} />
      </TooltipProvider>
    </MemoryRouter>
  );
}

function renderGantt(config: ViewConfig = WEEK, overrides: Partial<ViewProps> = {}) {
  return render(gantt(config, overrides));
}

/** Props for a different set of tasks. */
function withTasks(list: TaskRow[], config: ViewConfig = WEEK): Partial<ViewProps> {
  const c = context({ tasksById: new Map(list.map((t) => [t.id, t])) });
  return { tasks: list, ctx: c, model: buildRowModel(list, config, c) };
}

const bar = (id: string) => document.querySelector<HTMLElement>(`[data-gantt-bar][data-gantt-task="${id}"]`)!;
const canvas = () => bar('a').parentElement!;

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // jsdom has no layout: give every box a size so the virtualiser and the timeline have room.
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1000 });
  HTMLElement.prototype.scrollTo ??= function scrollTo(this: HTMLElement, opts?: ScrollToOptions | number) {
    if (typeof opts === 'object' && opts.left !== undefined) this.scrollLeft = opts.left;
    if (typeof opts === 'object' && opts.top !== undefined) this.scrollTop = opts.top;
  } as HTMLElement['scrollTo'];
  HTMLElement.prototype.scrollIntoView ??= () => undefined;
  globalThis.CSS ??= { escape: (s: string) => s } as unknown as typeof CSS;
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
    statusesForList: () => [...ctx.statuses.values()],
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
  mocks.relations = [relation('r1', 'a', 'b'), relation('r2', 'b', 'c')];
  localStorage.clear();
  useSelection.getState().clear();
  vi.clearAllMocks();
});

afterEach(cleanup);

describe('GanttView', () => {
  it('lists tasks with their dates and draws bars, a milestone and dependency arrows', () => {
    renderGantt();
    expect(screen.getByRole('row', { name: 'Design, Oct 5 – Oct 9' })).toBeTruthy();
    expect(screen.getByRole('row', { name: 'Launch, Due Oct 20' })).toBeTruthy();
    expect(screen.getByRole('row', { name: 'Backlog idea, no dates' })).toBeTruthy();
    expect(screen.getByText('October 2026')).toBeTruthy();
    expect(screen.getByText('3 of 4 scheduled')).toBeTruthy();
    expect(document.querySelectorAll('[data-gantt-bar]')).toHaveLength(3);
    // Week zoom is 20px a day; the range starts July 1st.
    expect(bar('a').style.left).toBe(`${96 * 20}px`);
    // Build starts before Design is done; Launch comes well after Build.
    expect(screen.getByRole('button', { name: 'Design blocks Build, starts too early' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Build blocks Launch' })).toBeTruthy();
  });

  it('opens a task from its row', () => {
    renderGantt();
    fireEvent.click(screen.getByRole('row', { name: 'Build, Oct 8 – Oct 14' }));
    expect(mocks.open).toHaveBeenCalledWith('b');
  });

  it('moves a bar by whole days and saves with an undo', async () => {
    renderGantt();
    const x = 96 * 20 + 10;
    fireEvent.pointerDown(bar('a'), { pointerId: 1, pointerType: 'mouse', button: 0, clientX: x, clientY: 18 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: x + 30, clientY: 18 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: x + 60, clientY: 18 });
    expect(await screen.findByText('Oct 8 – Oct 12 · 5 days')).toBeTruthy();
    fireEvent.pointerUp(window, { pointerId: 1, clientX: x + 60, clientY: 18 });
    expect(mocks.updateTasks).toHaveBeenCalledWith(['a'], { start_at: day('2026-10-08'), due_at: day('2026-10-12') }, { undo: 'Dates moved' });
    // The bar stays where it was dropped while the save is on its way.
    expect(bar('a').style.left).toBe(`${99 * 20}px`);
  });

  it('stretches the due date from the right edge, and Escape cancels a drag', () => {
    renderGantt();
    const end = bar('a').querySelector<HTMLElement>('[data-part="end"]')!;
    const x = 101 * 20 - 2;
    fireEvent.pointerDown(end, { pointerId: 2, pointerType: 'mouse', button: 0, clientX: x, clientY: 18 });
    fireEvent.pointerMove(window, { pointerId: 2, clientX: x + 40, clientY: 18 });
    fireEvent.pointerUp(window, { pointerId: 2, clientX: x + 40, clientY: 18 });
    expect(mocks.updateTasks).toHaveBeenCalledWith(['a'], { due_at: day('2026-10-11') }, { undo: 'Due date changed' });

    mocks.updateTasks.mockClear();
    fireEvent.pointerDown(bar('b'), { pointerId: 3, pointerType: 'mouse', button: 0, clientX: 99 * 20 + 5, clientY: 54 });
    fireEvent.pointerMove(window, { pointerId: 3, clientX: 99 * 20 + 85, clientY: 54 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(window, { pointerId: 3, clientX: 99 * 20 + 85, clientY: 54 });
    expect(mocks.updateTasks).not.toHaveBeenCalled();
  });

  it('gives an undated task dates by dragging across its row', () => {
    renderGantt();
    const y = 3 * 36 + 10;
    fireEvent.pointerDown(canvas(), { pointerId: 4, pointerType: 'mouse', button: 0, clientX: 103 * 20 + 5, clientY: y });
    fireEvent.pointerMove(window, { pointerId: 4, clientX: 105 * 20 + 5, clientY: y });
    fireEvent.pointerUp(window, { pointerId: 4, clientX: 105 * 20 + 5, clientY: y });
    expect(mocks.updateTasks).toHaveBeenCalledWith(['d'], { start_at: day('2026-10-12'), start_all_day: true, due_at: day('2026-10-14'), due_all_day: true }, { undo: 'Dates set' });
  });

  it('does not let viewers move bars; a click still opens the task', () => {
    mocks.perm = 1;
    renderGantt();
    expect(bar('a').querySelector('[data-part]')).toBeNull();
    fireEvent.pointerDown(bar('a'), { pointerId: 5, pointerType: 'mouse', button: 0, clientX: 1930, clientY: 18 });
    fireEvent.pointerUp(window, { pointerId: 5, clientX: 1930, clientY: 18 });
    expect(mocks.open).toHaveBeenCalledWith('a');
    expect(mocks.updateTasks).not.toHaveBeenCalled();
  });

  it('links two bars by dragging from the dot, and refuses loops', async () => {
    renderGantt();
    const target = bar('c');
    const original = document.elementFromPoint;
    document.elementFromPoint = () => target;
    try {
      const dot = bar('a').querySelector<HTMLElement>('[data-part="link"]')!;
      fireEvent.pointerDown(dot, { pointerId: 6, pointerType: 'mouse', button: 0, clientX: 101 * 20 + 8, clientY: 18 });
      fireEvent.pointerMove(window, { pointerId: 6, clientX: 115 * 20, clientY: 90 });
      expect(await screen.findByText('Blocks “Launch”')).toBeTruthy();
      await act(async () => {
        fireEvent.pointerUp(window, { pointerId: 6, clientX: 115 * 20, clientY: 90 });
      });
      expect(mocks.addRelation).toHaveBeenCalledWith('a', 'c', 'blocks');

      // Launch already waits on Design (through Build), so Launch cannot block Design.
      mocks.addRelation.mockClear();
      document.elementFromPoint = () => bar('a');
      const launchDot = bar('c').querySelector<HTMLElement>('[data-part="link"]')!;
      fireEvent.pointerDown(launchDot, { pointerId: 7, pointerType: 'mouse', button: 0, clientX: 111 * 20 + 20, clientY: 90 });
      fireEvent.pointerMove(window, { pointerId: 7, clientX: 97 * 20, clientY: 18 });
      await act(async () => {
        fireEvent.pointerUp(window, { pointerId: 7, clientX: 97 * 20, clientY: 18 });
      });
      expect(mocks.addRelation).not.toHaveBeenCalled();
    } finally {
      document.elementFromPoint = original;
    }
  });

  it('offers Undo for a new dependency once the server has it, whatever addRelation answers', async () => {
    // addRelation's insert returns no row, so it answers false even on success; the refetched
    // relations are what tell the view the link was saved.
    mocks.addRelation.mockImplementationOnce(async () => {
      queryClient.setQueryData(['relations', 'list-a'], [...mocks.relations, relation('r9', 'a', 'c')]);
      return false;
    });
    renderGantt();
    const original = document.elementFromPoint;
    document.elementFromPoint = () => bar('c');
    try {
      const dot = bar('a').querySelector<HTMLElement>('[data-part="link"]')!;
      fireEvent.pointerDown(dot, { pointerId: 13, pointerType: 'mouse', button: 0, clientX: 101 * 20 + 8, clientY: 18 });
      fireEvent.pointerMove(window, { pointerId: 13, clientX: 115 * 20, clientY: 90 });
      await act(async () => {
        fireEvent.pointerUp(window, { pointerId: 13, clientX: 115 * 20, clientY: 90 });
      });
      expect(mocks.addRelation).toHaveBeenCalledWith('a', 'c', 'blocks');
      const top = useUndo.getState().stack.at(-1);
      expect(top?.label).toBe('Dependency added');
      await act(async () => {
        await top!.undo();
      });
      expect(mocks.removeRelation).toHaveBeenCalledWith(expect.objectContaining({ id: 'r9' }));
    } finally {
      document.elementFromPoint = original;
      queryClient.clear();
    }
  });

  it('removes a dependency from the arrow’s popover', async () => {
    renderGantt();
    fireEvent.click(screen.getByRole('button', { name: 'Build blocks Launch' }));
    const remove = await screen.findByRole('button', { name: /Remove dependency/ });
    // A real click starts with a press; the popover is portalled but its events still bubble
    // through the canvas, which must not treat the press as the start of a pan.
    fireEvent.pointerDown(remove, { pointerId: 9, pointerType: 'mouse', button: 0 });
    fireEvent.pointerUp(window, { pointerId: 9 });
    expect(remove.isConnected).toBe(true);
    await act(async () => {
      fireEvent.click(remove);
    });
    expect(mocks.removeRelation).toHaveBeenCalledWith(expect.objectContaining({ id: 'r2' }));
  });

  it('keeps keys typed in a portalled popover to itself', async () => {
    renderGantt();
    const grid = screen.getByRole('treegrid');
    act(() => grid.focus());
    fireEvent.click(screen.getByRole('button', { name: 'Build blocks Launch' }));
    const remove = await screen.findByRole('button', { name: /Remove dependency/ });
    fireEvent.keyDown(remove, { key: 'ArrowDown' });
    fireEvent.keyDown(remove, { key: 'x' });
    expect(grid.getAttribute('aria-activedescendant')).toBe('gantt-row-0');
    expect(useSelection.getState().ids.size).toBe(0);
  });

  it('chooses from the task menu without also opening the task', async () => {
    renderGantt();
    const row = screen.getByRole('row', { name: 'Build, Oct 8 – Oct 14' });
    const trigger = row.querySelector<HTMLElement>('[aria-label="Task actions"]')!;
    expect(trigger.tabIndex).toBe(-1);
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    const duplicate = await screen.findByRole('menuitem', { name: /Duplicate/ });
    await act(async () => {
      fireEvent.click(duplicate);
    });
    expect(mocks.duplicateTask).toHaveBeenCalled();
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it('links onto any part of the waiting task’s row, not only its bar', async () => {
    renderGantt();
    const grid = screen.getByRole('treegrid');
    // jsdom has no layout, so the timeline's x is the client x: make the viewport that wide.
    grid.getBoundingClientRect = () => ({ left: 0, top: 0, right: 10_000, bottom: 600, width: 10_000, height: 600, x: 0, y: 0, toJSON: () => ({}) });
    const original = document.elementFromPoint;
    // Empty timeline under the pointer: no bar, no task-list row.
    document.elementFromPoint = () => canvas();
    try {
      const dot = bar('a').querySelector<HTMLElement>('[data-part="link"]')!;
      fireEvent.pointerDown(dot, { pointerId: 10, pointerType: 'mouse', button: 0, clientX: 101 * 20 + 8, clientY: 18 });
      // Row 3 is "Backlog idea", which has no dates and so no bar at all.
      fireEvent.pointerMove(window, { pointerId: 10, clientX: 130 * 20, clientY: 3 * 36 + 10 });
      expect(await screen.findByText('Blocks “Backlog idea”')).toBeTruthy();
      await act(async () => {
        fireEvent.pointerUp(window, { pointerId: 10, clientX: 130 * 20, clientY: 3 * 36 + 10 });
      });
      expect(mocks.addRelation).toHaveBeenCalledWith('a', 'd', 'blocks');
    } finally {
      document.elementFromPoint = original;
    }
  });

  it('says before the drop when a link would make a loop', async () => {
    renderGantt();
    const original = document.elementFromPoint;
    document.elementFromPoint = () => bar('a');
    try {
      const dot = bar('c').querySelector<HTMLElement>('[data-part="link"]')!;
      fireEvent.pointerDown(dot, { pointerId: 11, pointerType: 'mouse', button: 0, clientX: 111 * 20 + 20, clientY: 90 });
      fireEvent.pointerMove(window, { pointerId: 11, clientX: 97 * 20, clientY: 18 });
      expect(await screen.findByText('“Design” already blocks this, so that would make a loop')).toBeTruthy();
      fireEvent.keyDown(window, { key: 'Escape' });
    } finally {
      document.elementFromPoint = original;
    }
  });

  it('nudges dates from the keyboard and saves once', async () => {
    renderGantt();
    const grid = screen.getByRole('treegrid');
    act(() => grid.focus());
    // Tabbing in focuses the first row.
    expect(grid.getAttribute('aria-activedescendant')).toBe('gantt-row-0');
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(grid.getAttribute('aria-activedescendant')).toBe('gantt-row-1');
    fireEvent.keyDown(grid, { key: 'ArrowUp' });
    fireEvent.keyDown(grid, { key: 'ArrowRight', altKey: true });
    fireEvent.keyDown(grid, { key: 'ArrowRight', altKey: true });
    expect(screen.getByText('Design: Oct 7 – Oct 11')).toBeTruthy();
    expect(mocks.updateTasks).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.updateTasks).toHaveBeenCalledWith(['a'], { start_at: day('2026-10-07'), due_at: day('2026-10-11') }, { undo: 'Dates moved' }), { timeout: 2000 });
    expect(mocks.updateTasks).toHaveBeenCalledTimes(1);
  });

  it('schedules a task without dates for today from the keyboard', () => {
    renderGantt();
    const grid = screen.getByRole('treegrid');
    act(() => grid.focus());
    fireEvent.keyDown(grid, { key: 'End' });
    expect(grid.getAttribute('aria-activedescendant')).toBe('gantt-row-3');
    fireEvent.keyDown(grid, { key: 'ArrowRight', altKey: true });
    expect(mocks.updateTasks).toHaveBeenCalledWith(['d'], { start_at: day('2026-10-08'), start_all_day: true, due_at: day('2026-10-08'), due_all_day: true }, { undo: 'Dates set' });
    expect(screen.getByText('Backlog idea: Oct 8')).toBeTruthy();
  });

  it('commits a pending keyboard nudge before a drag starts', () => {
    renderGantt();
    const grid = screen.getByRole('treegrid');
    act(() => grid.focus());
    fireEvent.keyDown(grid, { key: 'ArrowRight', altKey: true });
    expect(mocks.updateTasks).not.toHaveBeenCalled();
    fireEvent.pointerDown(bar('b'), { pointerId: 12, pointerType: 'mouse', button: 0, clientX: 99 * 20 + 5, clientY: 54 });
    expect(mocks.updateTasks).toHaveBeenCalledWith(['a'], { start_at: day('2026-10-06'), due_at: day('2026-10-10') }, { undo: 'Dates moved' });
    fireEvent.pointerUp(window, { pointerId: 12, clientX: 99 * 20 + 5, clientY: 54 });
  });

  it('keeps focus on the same task when rows arrive above it', () => {
    const { rerender } = renderGantt();
    const grid = screen.getByRole('treegrid');
    act(() => grid.focus());
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    expect(grid.getAttribute('aria-activedescendant')).toBe('gantt-row-1');
    const first = task({ id: 'z', title: 'Kickoff', rank: 'a0', due_at: day('2026-10-01') });
    rerender(gantt(WEEK, withTasks([first, ...tasks])));
    expect(grid.getAttribute('aria-activedescendant')).toBe('gantt-row-2');
    expect(document.getElementById('gantt-row-2')!.getAttribute('aria-label')).toBe('Build, Oct 8 – Oct 14');
    // When the focused task goes away, focus stays where it was rather than vanishing.
    rerender(gantt(WEEK, withTasks(tasks.filter((t) => t.id !== 'b'))));
    expect(grid.getAttribute('aria-activedescendant')).toBe('gantt-row-2');
    expect(document.getElementById('gantt-row-2')!.getAttribute('aria-label')).toBe('Backlog idea, no dates');
  });

  it('moves into and out of subtasks with the arrow keys', () => {
    const parent = task({ id: 'p', title: 'Phase 1', rank: 'a1', start_at: day('2026-10-05'), due_at: day('2026-10-20') });
    const child = task({ id: 'ch', title: 'Research', rank: 'a1', parent_id: 'p', start_at: day('2026-10-05'), due_at: day('2026-10-07') });
    const other = task({ id: 'o', title: 'Phase 2', rank: 'a2', due_at: day('2026-10-30') });
    renderGantt(WEEK, withTasks([parent, child, other]));
    const grid = screen.getByRole('treegrid');
    act(() => grid.focus());
    expect(grid.getAttribute('aria-activedescendant')).toBe('gantt-row-0');
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(grid.getAttribute('aria-activedescendant')).toBe('gantt-row-1');
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    expect(grid.getAttribute('aria-activedescendant')).toBe('gantt-row-0');
    fireEvent.keyDown(grid, { key: 'ArrowLeft' });
    expect(screen.queryByRole('row', { name: /Research/ })).toBeNull();
    expect(screen.getByRole('row', { name: /Phase 1/ }).getAttribute('aria-expanded')).toBe('false');
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    expect(screen.getByRole('row', { name: /Research/ })).toBeTruthy();
  });

  it('leaves keys a global shortcut already used alone', () => {
    renderGantt();
    const grid = screen.getByRole('treegrid');
    act(() => grid.focus());
    const scrollTo = vi.spyOn(grid, 'scrollTo');
    // The "t" of "g t" (Go to Trash) is claimed by the global shortcuts first.
    const claim = (e: KeyboardEvent) => e.preventDefault();
    window.addEventListener('keydown', claim, true);
    fireEvent.keyDown(grid, { key: 't' });
    window.removeEventListener('keydown', claim, true);
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent.keyDown(grid, { key: 'x', metaKey: true });
    expect(useSelection.getState().ids.size).toBe(0);
    fireEvent.keyDown(grid, { key: 't' });
    expect(scrollTo).toHaveBeenCalled();
  });

  it('collapses group sections', () => {
    renderGantt({ v: 1, groupBy: 'status', ganttZoom: 'day', showClosed: true });
    const header = screen.getByRole('row', { name: 'To do, 3 tasks' });
    expect(screen.getByRole('row', { name: 'Build, Oct 8 – Oct 14' })).toBeTruthy();
    fireEvent.click(header);
    expect(screen.queryByRole('row', { name: 'Build, Oct 8 – Oct 14' })).toBeNull();
    expect(screen.getByRole('row', { name: 'Design, Oct 5 – Oct 9' })).toBeTruthy();
  });

  it('renders only a window of rows and bars for ten thousand tasks', () => {
    const many = Array.from({ length: 10_000 }, (_, i) =>
      task({ id: `m${i}`, title: `Task ${i}`, rank: `b${String(i).padStart(5, '0')}`, start_at: day(`2026-${String((i % 12) + 1).padStart(2, '0')}-01`), due_at: day(`2026-${String((i % 12) + 1).padStart(2, '0')}-20`) }),
    );
    const manyCtx = context({ tasksById: new Map(many.map((t) => [t.id, t])) });
    const config: ViewConfig = { v: 1, groupBy: 'none', ganttZoom: 'month', showClosed: true };
    const started = performance.now();
    renderGantt(config, { tasks: many, ctx: manyCtx, model: buildRowModel(many, config, manyCtx) });
    expect(performance.now() - started).toBeLessThan(3000);
    expect(screen.getByText('10000 of 10000 scheduled')).toBeTruthy();
    expect(screen.getAllByRole('row').length).toBeLessThan(60);
    expect(document.querySelectorAll('[data-gantt-bar]').length).toBeLessThan(60);
  });

  it('shows an empty state with nothing to schedule', () => {
    renderGantt(undefined, { tasks: [], model: buildRowModel([], { v: 1 }, ctx) });
    expect(screen.getByText('Nothing on the timeline yet')).toBeTruthy();
  });
});
