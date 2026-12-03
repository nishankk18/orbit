import { describe, expect, it } from 'vitest';

import { BUILTIN_FIELDS, customFieldDef } from '../../../engine/fields';
import type { GroupModel, RowNode } from '../../../engine/pipeline';
import { context, field, task } from '../../../test/fixtures';
import {
  buildItems,
  HEADER,
  groupTasks,
  inDisplayOrder,
  indexItems,
  lastChildRank,
  moveCell,
  parentItem,
  ranksInGap,
  readsOtherTasks,
  resolveActive,
  sameForCells,
  toActive,
  treeAction,
  wouldCycle,
  type ItemOptions,
} from './grid';

const node = (id: string, children: RowNode[] = [], depth = 0): RowNode => ({ task: task({ id }), depth, children, matched: true });
const group = (key: string, rows: RowNode[]): GroupModel => ({ key, label: key, order: key, rows, count: rows.length });

const opts = (o: Partial<ItemOptions> = {}): ItemOptions => ({
  grouped: true,
  collapsed: new Set(),
  expanded: new Set(),
  subAdding: null,
  summaries: true,
  canAdd: () => true,
  ...o,
});

describe('buildItems', () => {
  const groups = [group('a', [node('t1', [node('t1a', [], 1)]), node('t2')]), group('b', [node('t3')]), group('c', [])];

  it('lays out header, rows, add row and summary per group, numbering rows across groups', () => {
    const items = buildItems(groups, opts());
    expect(items.map((i) => i.key)).toEqual(['g:a', 'r:a:t1', 'r:a:t2', 'a:a', 't:a', 'g:b', 'r:b:t3', 'a:b', 't:b', 'g:c', 'a:c']);
    expect(items.filter((i) => i.kind === 'row').map((i) => (i.kind === 'row' ? i.number : 0))).toEqual([1, 2, 3]);
  });

  it('opens subtasks of expanded parents and the inline subtask row', () => {
    const items = buildItems(groups, opts({ expanded: new Set(['t1']), subAdding: 't1a' }));
    expect(items.slice(0, 5).map((i) => i.key)).toEqual(['g:a', 'r:a:t1', 'r:a:t1a', 's:a:t1a', 'r:a:t2']);
    const sub = items[3]!;
    expect(sub.kind === 'subadd' && sub.depth).toBe(2);
  });

  it('collapses groups to their header and skips add rows where tasks cannot be added', () => {
    const items = buildItems(groups, opts({ collapsed: new Set(['a']), canAdd: (g) => g.key !== 'b', summaries: false }));
    expect(items.map((i) => i.key)).toEqual(['g:a', 'g:b', 'r:b:t3', 'g:c', 'a:c']);
  });

  it('has no headers or group summaries when ungrouped', () => {
    const items = buildItems([group('all', [node('t1'), node('t2')])], opts({ grouped: false }));
    expect(items.map((i) => i.kind)).toEqual(['row', 'row', 'add']);
  });

  it('keys a task that sits in two groups once per group', () => {
    const shared = node('t9');
    const items = buildItems([group('x', [shared]), group('y', [shared])], opts({ summaries: false, canAdd: () => false }));
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it('collects every task in a group for its footer', () => {
    expect(groupTasks(groups[0]!).map((t) => t.id)).toEqual(['t1', 't1a', 't2']);
  });
});

describe('moveCell', () => {
  // Items 0 and 4 are group headers; rows are 1, 2, 3, 5, 6.
  const rows = [1, 2, 3, 5, 6];
  const nav = (cell: { item: number; col: number } | null, key: string, jump = false) => moveCell(cell, key, rows, 4, { page: 2, jump });

  it('starts at the first Name cell', () => {
    expect(nav(null, 'ArrowDown')).toEqual({ item: 1, col: 0 });
    expect(moveCell(null, 'ArrowDown', [], 4, { page: 2, jump: false })).toBeNull();
  });

  it('moves between rows, skipping non-row items, and stops at the edges', () => {
    expect(nav({ item: 3, col: 2 }, 'ArrowDown')).toEqual({ item: 5, col: 2 });
    expect(nav({ item: 5, col: 2 }, 'ArrowUp')).toEqual({ item: 3, col: 2 });
    expect(nav({ item: 6, col: 0 }, 'ArrowDown')).toEqual({ item: 6, col: 0 });
    expect(nav({ item: 1, col: 2 }, 'ArrowUp', true)).toEqual({ item: 1, col: 2 });
    expect(nav({ item: 2, col: 1 }, 'PageUp')).toEqual({ item: 1, col: 1 });
  });

  it('goes up from the first row into the header, which has the extra "+" column', () => {
    expect(nav({ item: 1, col: 2 }, 'ArrowUp')).toEqual({ item: HEADER, col: 2 });
    expect(nav({ item: HEADER, col: 2 }, 'ArrowUp')).toEqual({ item: HEADER, col: 2 });
    expect(nav({ item: HEADER, col: 3 }, 'ArrowRight')).toEqual({ item: HEADER, col: 4 });
    expect(nav({ item: HEADER, col: 4 }, 'ArrowRight')).toEqual({ item: HEADER, col: 4 });
    expect(nav({ item: HEADER, col: 1 }, 'ArrowLeft', true)).toEqual({ item: HEADER, col: 0 });
    expect(nav({ item: HEADER, col: 1 }, 'End')).toEqual({ item: HEADER, col: 4 });
    expect(nav({ item: HEADER, col: 3 }, 'Home')).toEqual({ item: HEADER, col: 0 });
    // Back down, off the "+" onto the last real column.
    expect(nav({ item: HEADER, col: 4 }, 'ArrowDown')).toEqual({ item: 1, col: 3 });
    expect(nav({ item: HEADER, col: 1 }, 'ArrowDown', true)).toEqual({ item: 6, col: 1 });
    expect(nav({ item: HEADER, col: 2 }, 'Home', true)).toEqual({ item: 1, col: 0 });
  });

  it('moves between columns within bounds', () => {
    expect(nav({ item: 2, col: 0 }, 'ArrowLeft')).toEqual({ item: 2, col: 0 });
    expect(nav({ item: 2, col: 3 }, 'ArrowRight')).toEqual({ item: 2, col: 3 });
    expect(nav({ item: 2, col: 1 }, 'ArrowRight')).toEqual({ item: 2, col: 2 });
    expect(nav({ item: 2, col: 1 }, 'ArrowRight', true)).toEqual({ item: 2, col: 3 });
  });

  it('handles Home, End and paging', () => {
    expect(nav({ item: 3, col: 2 }, 'Home')).toEqual({ item: 3, col: 0 });
    expect(nav({ item: 3, col: 2 }, 'End')).toEqual({ item: 3, col: 3 });
    expect(nav({ item: 3, col: 2 }, 'Home', true)).toEqual({ item: 1, col: 0 });
    expect(nav({ item: 3, col: 2 }, 'End', true)).toEqual({ item: 6, col: 3 });
    expect(nav({ item: 1, col: 1 }, 'PageDown')).toEqual({ item: 3, col: 1 });
    expect(nav({ item: 2, col: 1 }, 'PageUp')).toEqual({ item: 1, col: 1 });
  });

  it('recovers when the active item is no longer a row', () => {
    expect(nav({ item: 4, col: 9 }, 'ArrowDown')).toEqual({ item: 5, col: 3 });
  });
});

describe('render stability', () => {
  const ctx = context();
  it('ignores a new task index unless a column reads other tasks', () => {
    const next = { ...ctx, tasksById: new Map() };
    expect(sameForCells(ctx, next, false)).toBe(true);
    expect(sameForCells(ctx, next, true)).toBe(false);
    expect(sameForCells(ctx, { ...ctx, now: new Date(0) }, false)).toBe(false);
    expect(sameForCells(ctx, { ...ctx, statuses: new Map() }, false)).toBe(false);
  });

  it('knows which field types read other tasks', () => {
    expect(readsOtherTasks([BUILTIN_FIELDS.get('status')!])).toBe(false);
    expect(readsOtherTasks([customFieldDef(field({ id: 'f', type: 'formula' }))])).toBe(true);
    expect(readsOtherTasks([customFieldDef(field({ id: 'r', type: 'relationship' }))])).toBe(true);
  });
});

describe('active cell', () => {
  const groups = [group('a', [node('t1'), node('t2')]), group('b', [node('t3')])];
  const before = buildItems(groups, opts({ summaries: false, canAdd: () => false }));
  // t1 at index 1, t2 at 2, t3 at 4.
  const onT2 = toActive(before, { item: 2, col: 3 })!;

  it('remembers the row by key and task', () => {
    expect(onT2).toEqual({ item: 2, col: 3, key: 'r:a:t2', taskId: 't2' });
    expect(toActive(before, { item: 0, col: 0 })).toMatchObject({ key: 'g:a', taskId: null });
    expect(toActive(before, { item: 99, col: 0 })).toBeNull();
  });

  it('follows its row when rows are added above it', () => {
    const after = buildItems([group('a', [node('t0'), node('t1'), node('t2')]), group('b', [node('t3')])], opts({ summaries: false, canAdd: () => false }));
    expect(resolveActive(onT2, indexItems(after), after.length, 5)).toEqual({ item: 3, col: 3 });
  });

  it('follows its task into another group, and falls back to the old index when it is gone', () => {
    const moved = buildItems([group('a', [node('t1')]), group('b', [node('t2'), node('t3')])], opts({ summaries: false, canAdd: () => false }));
    expect(resolveActive(onT2, indexItems(moved), moved.length, 5)).toEqual({ item: 3, col: 3 });
    const gone = buildItems([group('a', [node('t1')])], opts({ summaries: false, canAdd: () => false }));
    expect(resolveActive(onT2, indexItems(gone), gone.length, 5)).toEqual({ item: 1, col: 3 });
  });

  it('keeps the header as the header, clamped to its columns', () => {
    const head = toActive(before, { item: HEADER, col: 9 })!;
    expect(head).toMatchObject({ item: HEADER, taskId: null });
    expect(resolveActive(head, indexItems(before), before.length, 5)).toEqual({ item: HEADER, col: 5 });
    expect(resolveActive(head, indexItems([]), 0, 5)).toEqual({ item: HEADER, col: 5 });
  });

  it('clamps the column when columns are hidden, and is empty without items', () => {
    expect(resolveActive(onT2, indexItems(before), before.length, 2)).toEqual({ item: 2, col: 1 });
    expect(resolveActive(onT2, indexItems([]), 0, 5)).toBeNull();
    expect(resolveActive(null, indexItems(before), before.length, 5)).toBeNull();
  });
});

describe('tree keys', () => {
  it('opens and closes parents, and climbs from a subtask', () => {
    expect(treeAction('ArrowRight', { depth: 0, hasChildren: true, expanded: false })).toBe('expand');
    expect(treeAction('ArrowRight', { depth: 0, hasChildren: true, expanded: true })).toBeNull();
    expect(treeAction('ArrowRight', { depth: 1, hasChildren: false, expanded: false })).toBeNull();
    expect(treeAction('ArrowLeft', { depth: 0, hasChildren: true, expanded: true })).toBe('collapse');
    expect(treeAction('ArrowLeft', { depth: 2, hasChildren: false, expanded: false })).toBe('parent');
    expect(treeAction('ArrowLeft', { depth: 0, hasChildren: false, expanded: false })).toBeNull();
    expect(treeAction('ArrowDown', { depth: 0, hasChildren: true, expanded: false })).toBeNull();
  });

  it('finds the parent row above a nested row', () => {
    const items = buildItems([group('a', [node('p', [node('c1', [node('g1', [], 2)], 1), node('c2', [], 1)])])], opts({ expanded: new Set(['p', 'c1']), summaries: false }));
    const at = (id: string) => items.findIndex((i) => i.kind === 'row' && i.row.task.id === id);
    expect(parentItem(items, at('g1'))).toBe(at('c1'));
    expect(parentItem(items, at('c2'))).toBe(at('p'));
    expect(parentItem(items, at('p'))).toBe(-1);
    expect(parentItem(items, 0)).toBe(-1);
  });
});

describe('dropping rows', () => {
  it('ranks dropped tasks inside the gap, in order', () => {
    const r = ranksInGap('a1', 'a2', 3);
    expect(r).toHaveLength(3);
    expect(r.every((x) => x > 'a1' && x < 'a2')).toBe(true);
    expect([...r].sort()).toEqual(r);
    expect(ranksInGap(null, null, 2)[0]! < ranksInGap(null, null, 2)[1]!).toBe(true);
    expect(ranksInGap('a1', 'a2', 0)).toEqual([]);
  });

  it('does not throw between neighbours that share a rank, and lands after them', () => {
    const r = ranksInGap('a5', 'a5', 2);
    expect(r[0]! > 'a5' && r[1]! > r[0]!).toBe(true);
  });

  it('refuses to put a task under itself or its own subtasks', () => {
    const parents: Record<string, string | null> = { p: null, c: 'p', g: 'c', other: null };
    const parentOf = (id: string) => parents[id];
    expect(wouldCycle('p', 'g', parentOf)).toBe(true);
    expect(wouldCycle('p', 'p', parentOf)).toBe(true);
    expect(wouldCycle('g', 'p', parentOf)).toBe(false);
    expect(wouldCycle('p', 'other', parentOf)).toBe(false);
    expect(wouldCycle('p', null, parentOf)).toBe(false);
    // An existing loop elsewhere is refused instead of walked forever.
    expect(wouldCycle('x', 'l1', (id) => (id === 'l1' ? 'l2' : 'l1'))).toBe(true);
  });

  it('keeps the on-screen order of a multi-row drag', () => {
    const flat = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(inDisplayOrder(['c', 'a', 'gone', 'b'], flat)).toEqual(['a', 'b', 'c', 'gone']);
  });

  it('adds a subtask after the last live one', () => {
    const tasks = [task({ id: 's1', parent_id: 'p', rank: 'a3' }), task({ id: 's2', parent_id: 'p', rank: 'a7' }), task({ id: 's3', parent_id: 'p', rank: 'a9', deleted_at: '2026-10-01T00:00:00Z' }), task({ id: 'x', parent_id: 'q', rank: 'b0' })];
    expect(lastChildRank(tasks, 'p')).toBe('a7');
    expect(lastChildRank(tasks, 'none')).toBeNull();
  });
});
