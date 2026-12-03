import { describe, expect, it } from 'vitest';

import type { GroupModel, RowModel, RowNode } from '../../../engine/pipeline';
import type { FieldDef } from '../../../engine/fields';
import type { TaskRow } from '../../../lib/types';
import { buildItems, firstRows, GROUP_H, indexAtY, itemKey, itemTops, nearestFocusable, nextFocusable, parentRow, ROW_H } from './layout';

const node = (id: string, children: RowNode[] = [], depth = 0): RowNode => ({ task: { id } as TaskRow, depth, matched: true, children });
const group = (key: string, rows: RowNode[]): GroupModel => ({ key, label: key, order: key, rows, count: rows.length });

const model = (groups: GroupModel[], grouped: boolean): RowModel => ({
  groups,
  flat: [],
  total: 0,
  groupField: grouped ? ({ id: 'status' } as FieldDef) : null,
});

describe('buildItems', () => {
  const groups = [group('a', [node('t1', [node('t1a', [], 1)]), node('t2')]), group('b', [node('t3'), node('t1')])];

  it('lists sections, tasks with subtasks out, and add rows', () => {
    const items = buildItems(model(groups, true), { collapsed: new Set(), folded: new Set(), addable: () => true });
    expect(items.map((i) => (i.kind === 'task' ? i.row.task.id : `${i.kind}:${i.group.key}`))).toEqual(['group:a', 't1', 't1a', 't2', 'add:a', 'group:b', 't3', 't1', 'add:b']);
  });

  it('hides collapsed sections and folded subtasks', () => {
    const items = buildItems(model(groups, true), { collapsed: new Set(['b']), folded: new Set(['t1']), addable: () => false });
    expect(items.map((i) => (i.kind === 'task' ? i.row.task.id : `${i.kind}:${i.group.key}`))).toEqual(['group:a', 't1', 't2', 'group:b']);
  });

  it('has no section headers when ungrouped', () => {
    const items = buildItems(model([group('all', [node('t1')])], false), { collapsed: new Set(['all']), folded: new Set(), addable: () => false });
    expect(items).toHaveLength(1);
  });
});

describe('positions', () => {
  const items = buildItems(model([group('a', [node('t1'), node('t2')]), group('b', [node('t1')])], true), { collapsed: new Set(), folded: new Set(), addable: () => false });
  const tops = itemTops(items);

  it('stacks fixed heights', () => {
    expect(tops).toEqual([0, GROUP_H, GROUP_H + ROW_H, GROUP_H + 2 * ROW_H, 2 * GROUP_H + 2 * ROW_H, 2 * GROUP_H + 3 * ROW_H]);
  });

  it('finds the row under a y', () => {
    expect(indexAtY(tops, 0)).toBe(0);
    expect(indexAtY(tops, GROUP_H - 1)).toBe(0);
    expect(indexAtY(tops, GROUP_H)).toBe(1);
    expect(indexAtY(tops, tops[tops.length - 1]! - 1)).toBe(4);
    expect(indexAtY(tops, tops[tops.length - 1]!)).toBe(-1);
    expect(indexAtY(tops, -5)).toBe(-1);
    expect(indexAtY([0], 0)).toBe(-1);
  });

  it('maps a task to its first row', () => {
    expect(firstRows(items).get('t1')).toBe(1);
  });

  it('skips add rows when moving focus', () => {
    const withAdd = buildItems(model([group('a', [node('t1')]), group('b', [node('t2')])], true), { collapsed: new Set(), folded: new Set(), addable: () => true });
    expect(nextFocusable(withAdd, 1, 1)).toBe(3);
    expect(nextFocusable(withAdd, 3, -1)).toBe(1);
    expect(nextFocusable(withAdd, 4, 1)).toBe(4);
  });
});

describe('focus', () => {
  const groups = [group('a', [node('t1', [node('t1a', [node('t1a1', [], 2)], 1), node('t1b', [], 1)]), node('t2')]), group('b', [node('t1')])];
  const items = buildItems(model(groups, true), { collapsed: new Set(), folded: new Set(), addable: () => true });
  // group:a t1 t1a t1a1 t1b t2 add:a group:b t1 add:b

  it('keys items by what they show, so one task in two sections has two keys', () => {
    const keys = items.map(itemKey);
    expect(keys.slice(0, 3)).toEqual(['group:a', 't:a:t1', 't:a:t1a']);
    expect(keys[6]).toBe('add:a');
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('t:b:t1');
  });

  it('lands next to a row that went away, never on an add row', () => {
    expect(nearestFocusable(items, 2)).toBe(2);
    expect(nearestFocusable(items, 6)).toBe(5);
    expect(nearestFocusable(items, 99)).toBe(8);
    expect(nearestFocusable(items, -1)).toBe(-1);
    expect(nearestFocusable([], 0)).toBe(-1);
    const onlyAdd = buildItems(model([group('a', [])], false), { collapsed: new Set(), folded: new Set(), addable: () => true });
    expect(nearestFocusable(onlyAdd, 0)).toBe(-1);
  });

  it('finds a subtask’s parent row', () => {
    expect(parentRow(items, 3)).toBe(2);
    expect(parentRow(items, 4)).toBe(1);
    expect(parentRow(items, 2)).toBe(1);
    expect(parentRow(items, 1)).toBe(1);
    expect(parentRow(items, 0)).toBe(0);
  });
});
