import { describe, expect, it } from 'vitest';

import type { RowModel, RowNode } from '../../../engine/pipeline';
import type { TaskRow } from '../../../lib/types';
import { collectItems, compareItems, itemsOnDay, lastRankIn, overlapping } from './items';

const task = (id: string, t: Partial<TaskRow> = {}) =>
  ({ id, list_id: 'l1', rank: 'a0', start_at: null, start_all_day: true, due_at: null, due_all_day: true, estimate_min: null, ...t }) as TaskRow;

const node = (t: TaskRow, matched = true, children: RowNode[] = []): RowNode => ({ task: t, depth: 0, matched, children });

const model = (rows: RowNode[]): RowModel => ({ groups: [{ key: 'all', label: 'All', order: '0', rows, count: rows.length }], flat: [], total: rows.length, groupField: null });

describe('collectItems', () => {
  it('splits placed and unscheduled tasks in view order, skipping unmatched parents', () => {
    const parent = task('parent', { due_at: '2026-10-08T00:00:00.000Z' });
    const child = task('child', { due_at: '2026-10-09T00:00:00.000Z' });
    const loose = task('loose');
    const { placed, unscheduled } = collectItems(model([node(parent, false, [node(child)]), node(loose)]), 'due_at', 'UTC');
    expect(placed.map((i) => [i.task.id, i.order])).toEqual([['child', 0]]);
    expect(unscheduled.map((t) => t.id)).toEqual(['loose']);
  });

  it('re-places a task when the field changes, even for the same row object', () => {
    const t = task('t', { start_at: '2026-10-05T00:00:00.000Z' });
    expect(collectItems(model([node(t)]), 'due_at', 'UTC').placed).toHaveLength(0);
    expect(collectItems(model([node(t)]), 'start_at', 'UTC').placed).toHaveLength(1);
  });
});

describe('day lists', () => {
  const span = task('span', { start_at: '2026-10-05T00:00:00.000Z', due_at: '2026-10-09T00:00:00.000Z' });
  const timed = task('timed', { due_at: '2026-10-07T09:00:00.000Z', due_all_day: false });
  const early = task('early', { due_at: '2026-10-07T07:00:00.000Z', due_all_day: false });
  const allDay = task('allday', { due_at: '2026-10-07T00:00:00.000Z' });
  const { placed } = collectItems(model([node(timed), node(allDay), node(early), node(span)]), 'due_at', 'UTC');

  it('lists a day with spans first, then all-day, then by time', () => {
    expect(itemsOnDay(placed, '2026-10-07').map((i) => i.task.id)).toEqual(['span', 'allday', 'early', 'timed']);
    expect([...placed].sort(compareItems)[0]!.task.id).toBe('span');
  });

  it('finds what overlaps a range', () => {
    expect(overlapping(placed, '2026-10-08', '2026-10-20').map((i) => i.task.id)).toEqual(['span']);
  });

  it('finds the last rank in a list', () => {
    expect(lastRankIn([task('a', { rank: 'a1' }), task('b', { rank: 'a3' }), task('c', { rank: 'a9', list_id: 'l2' })], 'l1')).toBe('a3');
    expect(lastRankIn([], null)).toBeNull();
  });
});
