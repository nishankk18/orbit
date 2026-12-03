import { describe, expect, it } from 'vitest';

import { context, field, status, task } from '../../../test/fixtures';
import { BUILTIN_FIELDS, getField, NONE_KEY } from '../../../engine/fields';
import { buildRowModel } from '../../../engine/pipeline';
import type { ListGroup, Status, TaskRow } from '../../../lib/types';
import { cardFields, columnAccepts, fitsColumn, hasColumns, isEmptyValue, keyboardMove, moveCard, planDrop, rangeBetween, ranksForDrop, regroupRows, resolveStatus, subtaskCounts, withBoardColumns, type DropInput } from './boardModel';

const ctx = context();
const statusField = BUILTIN_FIELDS.get('status')!;
const priorityField = BUILTIN_FIELDS.get('priority')!;
const tagsField = BUILTIN_FIELDS.get('tags')!;

describe('regroupRows', () => {
  const tasks = [
    task({ id: 'a', status_id: 's-doing', status_category: 'active', rank: 'a1' }),
    task({ id: 'b', status_id: 's-todo', rank: 'a2' }),
    task({ id: 'c', status_id: 's-todo', rank: 'a0' }),
  ];

  it('splits an ungrouped model into status columns, keeping row order and empty columns', () => {
    const flat = buildRowModel(tasks, { v: 1, groupBy: 'none' }, ctx);
    expect(hasColumns(flat)).toBe(false);
    const board = regroupRows(flat, statusField, ctx, ['s-todo', 's-doing', 's-done']);
    expect(hasColumns(board)).toBe(true);
    expect(board.groupField?.id).toBe('status');
    expect(board.groups.map((g) => [g.key, g.rows.map((r) => r.task.id)])).toEqual([
      ['s-todo', ['c', 'b']],
      ['s-doing', ['a']],
      ['s-done', []],
    ]);
    expect(board.groups.map((g) => g.count)).toEqual([2, 1, 0]);
    expect(board.flat.map((t) => t.id)).toEqual(['c', 'b', 'a']);
  });

  it('keeps the search and filter result it was given', () => {
    const filtered = buildRowModel(tasks, { v: 1 }, ctx, { search: 'nothing matches this' });
    const board = regroupRows(filtered, statusField, ctx, ['s-todo']);
    expect(board.groups).toHaveLength(1);
    expect(board.groups[0]!.rows).toHaveLength(0);
    expect(board.total).toBe(0);
  });

  it('never lists a task twice in a column when the model already has it under several values', () => {
    const tagged = buildRowModel([task({ id: 't', tag_ids: ['red', 'blue'] })], { v: 1, groupBy: 'tags' }, ctx);
    const board = regroupRows(tagged, tagsField, ctx, []);
    expect(board.groups.map((g) => [g.key, g.rows.map((r) => r.task.id)])).toEqual(
      tagged.groups.map((g) => [g.key, ['t']]),
    );
  });
});

describe('withBoardColumns', () => {
  const tasks = [task({ id: 'a', due_at: '2026-10-08T00:00:00Z' }), task({ id: 'b', status_id: 's-doing', status_category: 'active' })];
  const today = context({ tz: 'UTC', now: new Date('2026-10-08T12:00:00Z') });

  it('gives an ungrouped view status columns', () => {
    const board = withBoardColumns(buildRowModel(tasks, { v: 1, groupBy: 'none' }, today), today, ['s-todo', 's-doing', 's-done']);
    expect(board.groupField?.id).toBe('status');
    expect(board.groups.map((g) => g.key)).toEqual(['s-todo', 's-doing', 's-done']);
  });

  it('adds the droppable date buckets to a due date board', () => {
    const board = withBoardColumns(buildRowModel(tasks, { v: 1, groupBy: 'due_at' }, today), today, []);
    expect(board.groups.map((g) => [g.key, g.rows.map((r) => r.task.id)])).toEqual([
      ['today', ['a']],
      ['tomorrow', []],
      [NONE_KEY, ['b']],
    ]);
  });

  it('passes a model that already has its columns through untouched', () => {
    const model = buildRowModel(tasks, { v: 1, groupBy: 'status' }, today);
    expect(withBoardColumns(model, today, [])).toBe(model);
  });
});

describe('columnAccepts and fitsColumn', () => {
  it('refuses columns a move cannot set', () => {
    expect(columnAccepts(statusField, 's-todo')).toBe(true);
    expect(columnAccepts(statusField, NONE_KEY)).toBe(false);
    expect(columnAccepts(priorityField, NONE_KEY)).toBe(true);
    expect(columnAccepts(BUILTIN_FIELDS.get('due_at')!, 'today')).toBe(true);
    expect(columnAccepts(BUILTIN_FIELDS.get('due_at')!, 'later')).toBe(false);
    expect(columnAccepts(BUILTIN_FIELDS.get('created_by')!, 'u1')).toBe(false);
    const launch = field({ id: 'cf-launch', type: 'date' });
    const withDate = context({ fields: new Map([[launch.id, launch]]) });
    expect(columnAccepts(getField('cf-launch', withDate), 'today')).toBe(false);
  });

  it('keeps a task out of another list\'s section', () => {
    const groupField = BUILTIN_FIELDS.get('group')!;
    const groups = new Map([['g-a', { id: 'g-a', list_id: 'list-a' } as ListGroup], ['g-b', { id: 'g-b', list_id: 'list-b' } as ListGroup]]);
    const withGroups = context({ groups });
    const t = task({ list_id: 'list-a' });
    expect(fitsColumn(groupField, 'g-a', t, withGroups)).toBe(true);
    expect(fitsColumn(groupField, 'g-b', t, withGroups)).toBe(false);
    expect(fitsColumn(groupField, NONE_KEY, t, withGroups)).toBe(true);
    expect(fitsColumn(statusField, 's-done', t, withGroups)).toBe(true);
  });
});

describe('cardFields', () => {
  it('defaults to people, due date, priority and tags', () => {
    expect(cardFields(undefined, null, ctx).map((f) => f.id)).toEqual(['assignees', 'due_at', 'priority', 'tags']);
  });

  it('skips hidden, unknown, title and status fields', () => {
    const cols = [{ field: 'title' }, { field: 'due_at', hidden: true }, { field: 'nope' }, { field: 'status' }, { field: 'estimate' }];
    expect(cardFields(cols, null, ctx).map((f) => f.id)).toEqual(['estimate']);
    expect(cardFields(cols, priorityField, ctx).map((f) => f.id)).toEqual(['estimate']);
  });

  it('drops a single-valued field the board is grouped by, but keeps multi-valued ones', () => {
    expect(cardFields(undefined, priorityField, ctx).map((f) => f.id)).toEqual(['assignees', 'due_at', 'tags']);
    expect(cardFields(undefined, tagsField, ctx).map((f) => f.id)).toEqual(['assignees', 'due_at', 'priority', 'tags']);
  });
});

describe('isEmptyValue', () => {
  it('treats null, blank, empty arrays, unchecked and no priority as empty', () => {
    expect(isEmptyValue(tagsField, [])).toBe(true);
    expect(isEmptyValue(tagsField, ['x'])).toBe(false);
    expect(isEmptyValue(priorityField, 0)).toBe(true);
    expect(isEmptyValue(priorityField, 2)).toBe(false);
    expect(isEmptyValue(statusField, null)).toBe(true);
    expect(isEmptyValue(statusField, '')).toBe(true);
    expect(isEmptyValue(statusField, false)).toBe(true);
    expect(isEmptyValue(BUILTIN_FIELDS.get('points')!, 0)).toBe(false);
  });
});

describe('subtaskCounts', () => {
  it('counts live children only', () => {
    const m = subtaskCounts([
      task({ id: 'p' }),
      task({ parent_id: 'p' }),
      task({ parent_id: 'p' }),
      task({ parent_id: 'p', deleted_at: '2026-10-01T00:00:00Z' }),
      task({ parent_id: 'p', archived_at: '2026-10-01T00:00:00Z' }),
    ]);
    expect(m.get('p')).toBe(2);
    expect(m.has('x')).toBe(false);
  });
});

describe('ranksForDrop', () => {
  const column = [
    { id: 'a', rank: 'a1' },
    { id: 'b', rank: 'a3' },
    { id: 'c', rank: 'a5' },
  ];

  it('lands between the neighbours on either edge of the target', () => {
    const top = ranksForDrop(column, ['x'], { id: 'b', edge: 'top' });
    expect(top.unchanged).toBe(false);
    expect(top.ranks[0]! > 'a1' && top.ranks[0]! < 'a3').toBe(true);
    const bottom = ranksForDrop(column, ['x'], { id: 'b', edge: 'bottom' });
    expect(bottom.ranks[0]! > 'a3' && bottom.ranks[0]! < 'a5').toBe(true);
  });

  it('appends when dropped on the column itself', () => {
    const { ranks } = ranksForDrop(column, ['x', 'y'], null);
    expect(ranks[0]! > 'a5').toBe(true);
    expect(ranks[1]! > ranks[0]!).toBe(true);
  });

  it('prepends above the first card', () => {
    const { ranks } = ranksForDrop(column, ['x'], { id: 'a', edge: 'top' });
    expect(ranks[0]! < 'a1').toBe(true);
  });

  it('gives several cards increasing ranks inside the gap', () => {
    const { ranks } = ranksForDrop(column, ['x', 'y', 'z'], { id: 'a', edge: 'bottom' });
    expect(ranks).toHaveLength(3);
    expect(ranks[0]! > 'a1').toBe(true);
    expect(ranks[0]! < ranks[1]! && ranks[1]! < ranks[2]!).toBe(true);
    expect(ranks[2]! < 'a3').toBe(true);
  });

  it('ignores the moving card itself when finding neighbours', () => {
    // Move a below c: neighbours are c and nothing.
    const { ranks, unchanged } = ranksForDrop(column, ['a'], { id: 'c', edge: 'bottom' });
    expect(unchanged).toBe(false);
    expect(ranks[0]! > 'a5').toBe(true);
  });

  it('reports a drop onto its own position as unchanged', () => {
    expect(ranksForDrop(column, ['b'], { id: 'a', edge: 'bottom' }).unchanged).toBe(true);
    expect(ranksForDrop(column, ['b'], { id: 'c', edge: 'top' }).unchanged).toBe(true);
    expect(ranksForDrop(column, ['c'], null).unchanged).toBe(true);
    expect(ranksForDrop(column, ['a', 'b'], { id: 'c', edge: 'top' }).unchanged).toBe(true);
    expect(ranksForDrop(column, ['b', 'a'], { id: 'c', edge: 'top' }).unchanged).toBe(false);
    expect(ranksForDrop(column, ['a', 'c'], { id: 'b', edge: 'bottom' }).unchanged).toBe(false);
  });

  it('handles a target that is one of the selected cards', () => {
    // Drag a+b, drop on the bottom of b: they stay before c.
    const { ranks } = ranksForDrop(column, ['a', 'b'], { id: 'b', edge: 'bottom' });
    expect(ranks[1]! < 'a5').toBe(true);
  });

  it('appends into an empty column', () => {
    const { ranks, unchanged } = ranksForDrop([], ['x'], null);
    expect(unchanged).toBe(false);
    expect(ranks).toHaveLength(1);
  });

  it('treats a card dropped on itself, either half, as not moving', () => {
    expect(ranksForDrop(column, ['b'], { id: 'b', edge: 'top' }).unchanged).toBe(true);
    expect(ranksForDrop(column, ['b'], { id: 'b', edge: 'bottom' }).unchanged).toBe(true);
    expect(ranksForDrop(column, ['a', 'b'], { id: 'a', edge: 'bottom' }).unchanged).toBe(true);
  });

  it('stays linear for thousands of cards', () => {
    const big = Array.from({ length: 5000 }, (_, i) => ({ id: `c${i}`, rank: `b${String(i).padStart(5, '0')}` }));
    const moving = big.filter((_, i) => i % 2 === 0).map((c) => c.id);
    const started = performance.now();
    const { ranks } = ranksForDrop(big, moving, { id: 'c4999', edge: 'bottom' });
    expect(performance.now() - started).toBeLessThan(1000);
    expect(ranks).toHaveLength(2500);
    expect(ranks[0]! > 'b04999').toBe(true);
  });
});

describe('resolveStatus', () => {
  const mine = [status('m-todo', 'Backlog', 'todo', 'a0'), status('m-review', 'Review', 'active', 'a2'), status('m-wip', 'Doing', 'active', 'a1'), status('m-done', 'Shipped', 'done', 'a3')];
  const theirs = [status('t-review', 'review', 'active', 'b0'), status('t-qa', 'QA', 'active', 'b1'), status('t-closed', 'Closed', 'closed', 'b2'), status('t-x', 'X', 'todo', 'b3')];
  const byId = new Map([...mine, ...theirs].map((s) => [s.id, s]));

  it('keeps a status the list already uses', () => {
    expect(resolveStatus('m-wip', mine, byId)).toBe('m-wip');
  });
  it('matches by name, ignoring case', () => {
    expect(resolveStatus('t-review', mine, byId)).toBe('m-review');
  });
  it('falls back to the first status of the same category', () => {
    expect(resolveStatus('t-qa', mine, byId)).toBe('m-wip');
  });
  it('falls back to the first to-do status', () => {
    expect(resolveStatus('t-closed', mine, byId)).toBe('m-todo');
    expect(resolveStatus('unknown', mine, byId)).toBe('m-todo');
  });
  it('leaves it to the server when the list statuses are unknown', () => {
    expect(resolveStatus('t-qa', [], byId)).toBe('t-qa');
  });
});

describe('rangeBetween', () => {
  const order = ['a', 'b', 'c', 'd'];
  it('selects inclusively in either direction', () => {
    expect(rangeBetween(order, 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(rangeBetween(order, 'c', 'a')).toEqual(['a', 'b', 'c']);
  });
  it('returns null when either end is gone', () => {
    expect(rangeBetween(order, 'zz', 'a')).toBeNull();
  });
});

describe('moveCard', () => {
  const counts = [3, 0, 1, 5];
  it('moves within a column and stops at the ends', () => {
    expect(moveCard(counts, { col: 0, row: 0 }, 'down')).toEqual({ col: 0, row: 1 });
    expect(moveCard(counts, { col: 0, row: 2 }, 'down')).toBeNull();
    expect(moveCard(counts, { col: 0, row: 0 }, 'up')).toBeNull();
    expect(moveCard(counts, { col: 3, row: 2 }, 'last')).toEqual({ col: 3, row: 4 });
    expect(moveCard(counts, { col: 3, row: 2 }, 'first')).toEqual({ col: 3, row: 0 });
  });
  it('skips empty columns sideways and clamps the row', () => {
    expect(moveCard(counts, { col: 0, row: 2 }, 'right')).toEqual({ col: 2, row: 0 });
    expect(moveCard(counts, { col: 2, row: 0 }, 'right')).toEqual({ col: 3, row: 0 });
    expect(moveCard(counts, { col: 3, row: 4 }, 'left')).toEqual({ col: 2, row: 0 });
    expect(moveCard(counts, { col: 3, row: 4 }, 'right')).toBeNull();
    expect(moveCard(counts, { col: 0, row: 1 }, 'left')).toBeNull();
  });
});

describe('keyboardMove', () => {
  const cols = [['a', 'b', 'c'], [], ['d', 'e'], ['f']];
  const none = new Set<string>();
  const all = () => true;

  it('steps past the neighbour above or below', () => {
    expect(keyboardMove(cols, { col: 0, row: 1 }, none, 'up', all)).toEqual({ col: 0, target: { id: 'a', edge: 'top' } });
    expect(keyboardMove(cols, { col: 0, row: 1 }, none, 'down', all)).toEqual({ col: 0, target: { id: 'c', edge: 'bottom' } });
    expect(keyboardMove(cols, { col: 0, row: 0 }, none, 'up', all)).toBeNull();
    expect(keyboardMove(cols, { col: 0, row: 2 }, none, 'down', all)).toBeNull();
  });

  it('steps over the other cards of the selection', () => {
    expect(keyboardMove(cols, { col: 0, row: 2 }, new Set(['b', 'c']), 'up', all)).toEqual({ col: 0, target: { id: 'a', edge: 'top' } });
    expect(keyboardMove(cols, { col: 0, row: 0 }, new Set(['a', 'b', 'c']), 'down', all)).toBeNull();
  });

  it('moves sideways to the next column that can take it, at the same height', () => {
    expect(keyboardMove(cols, { col: 0, row: 1 }, none, 'right', all)).toEqual({ col: 1, target: null });
    expect(keyboardMove(cols, { col: 0, row: 1 }, none, 'right', (c) => c !== 1)).toEqual({ col: 2, target: { id: 'e', edge: 'top' } });
    expect(keyboardMove(cols, { col: 0, row: 2 }, none, 'right', (c) => c !== 1)).toEqual({ col: 2, target: null });
    expect(keyboardMove(cols, { col: 3, row: 0 }, none, 'left', all)).toEqual({ col: 2, target: { id: 'd', edge: 'top' } });
    expect(keyboardMove(cols, { col: 3, row: 0 }, none, 'right', all)).toBeNull();
    expect(keyboardMove(cols, { col: 2, row: 0 }, none, 'left', (c) => c === 2)).toBeNull();
  });
});

describe('planDrop', () => {
  const statuses = [...ctx.statuses.values()];
  const tasks = [
    task({ id: 'a', rank: 'a1' }),
    task({ id: 'b', rank: 'a3' }),
    task({ id: 'c', rank: 'a5' }),
    task({ id: 'd', rank: 'a2', status_id: 's-doing', status_category: 'active' }),
    task({ id: 'ro', rank: 'a4', status_id: 's-doing', status_category: 'active', list_id: 'list-locked' }),
  ];
  const board = buildRowModel(tasks, { v: 1, groupBy: 'status' }, ctx, { ensureGroups: ['s-todo', 's-doing', 's-done'] });
  const base = (over: Partial<DropInput>): DropInput => ({
    board,
    ctx,
    ids: ['a'],
    fromKey: 's-todo',
    toKey: 's-todo',
    target: null,
    manual: true,
    tz: 'UTC',
    canEdit: (t: TaskRow) => t.list_id !== 'list-locked',
    statusesFor: () => statuses,
    statusById: ctx.statuses,
    ...over,
  });

  it('reorders within a column with a rank and no undo entry', () => {
    const { moves, label } = planDrop(base({ target: { id: 'c', edge: 'bottom' } }));
    expect(label).toBeNull();
    expect(moves).toHaveLength(1);
    expect(Object.keys(moves[0]!.patch)).toEqual(['rank']);
    expect(moves[0]!.patch.rank! > 'a5').toBe(true);
  });

  it('skips a drop back onto the same spot', () => {
    expect(planDrop(base({ ids: ['b'], target: { id: 'a', edge: 'bottom' } })).moves).toEqual([]);
  });

  it('moves across columns with the new status and the drop position', () => {
    const { moves, label } = planDrop(base({ toKey: 's-doing', target: { id: 'd', edge: 'top' } }));
    expect(label).toBe('Moved to In progress');
    expect(moves[0]!.patch.status_id).toBe('s-doing');
    expect(moves[0]!.patch.rank! < 'a2').toBe(true);
  });

  it('only changes the column on a sorted board', () => {
    const { moves } = planDrop(base({ toKey: 's-done', manual: false }));
    expect(moves[0]!.patch).toEqual({ status_id: 's-done' });
    expect(planDrop(base({ manual: false, target: { id: 'c', edge: 'bottom' } })).moves).toEqual([]);
  });

  it('moves a multi-selection in board order, from whichever columns, skipping read-only tasks', () => {
    const { moves, label } = planDrop(base({ ids: ['d', 'ro', 'b', 'a'], fromKey: 's-doing', toKey: 's-done' }));
    expect(moves.map((m) => [m.task.id, m.from, m.patch.status_id])).toEqual([
      ['a', 's-todo', 's-done'],
      ['b', 's-todo', 's-done'],
      ['d', 's-doing', 's-done'],
    ]);
    const ranks = moves.map((m) => m.patch.rank!);
    expect([...ranks].sort()).toEqual(ranks);
    expect(label).toBe('Moved 3 tasks to Done');
  });

  it('maps a status from another workflow onto the task list\'s own', () => {
    const other: Status = { ...ctx.statuses.get('s-doing')!, id: 'x-doing', scope_id: 'other' };
    const byId = new Map([...ctx.statuses, ['x-doing', other] as const]);
    const crossBoard = buildRowModel(tasks, { v: 1, groupBy: 'status' }, { ...ctx, statuses: byId }, { ensureGroups: ['x-doing'] });
    const { moves } = planDrop(base({ board: crossBoard, toKey: 'x-doing', statusById: byId }));
    expect(moves[0]!.patch.status_id).toBe('s-doing');
  });

  it('refuses columns that are not a value, like a "Later" date bucket', () => {
    const byDue = buildRowModel([task({ id: 'z', due_at: '2027-03-01T00:00:00Z' })], { v: 1, groupBy: 'due_at' }, ctx);
    expect(byDue.groups.map((g) => g.key)).toEqual(['later']);
    expect(planDrop(base({ board: byDue, ids: ['z'], fromKey: 'later', toKey: 'later' })).moves).toEqual([]);
  });

  it('leaves a card alone when its list already has the column\'s status under another workflow', () => {
    const other: Status = { ...ctx.statuses.get('s-todo')!, id: 'x-todo', scope_id: 'other' };
    const byId = new Map([...ctx.statuses, ['x-todo', other] as const]);
    const crossBoard = buildRowModel(tasks, { v: 1, groupBy: 'status' }, { ...ctx, statuses: byId }, { ensureGroups: ['x-todo'] });
    // 'a' is already in s-todo, which is what x-todo maps to for its list: nothing to write.
    expect(planDrop(base({ board: crossBoard, toKey: 'x-todo', statusById: byId })).moves).toEqual([]);
    // 'd' does change status; only it moves, and the label counts only it.
    const { moves, label } = planDrop(base({ board: crossBoard, ids: ['a', 'd'], toKey: 'x-todo', statusById: byId }));
    expect(moves.map((m) => [m.task.id, m.patch.status_id])).toEqual([['d', 's-todo']]);
    expect(label).toBe('Moved to To do');
  });

  it('counts only cards that changed column in the label', () => {
    const { moves, label } = planDrop(base({ ids: ['a', 'd'], fromKey: 's-doing', toKey: 's-todo', target: { id: 'c', edge: 'bottom' } }));
    expect(moves.map((m) => m.task.id)).toEqual(['a', 'd']);
    expect(Object.keys(moves[0]!.patch)).toEqual(['rank']);
    expect(label).toBe('Moved to To do');
  });

  it('skips cards that cannot join a section of another list', () => {
    const groups = new Map([['g-b', { id: 'g-b', list_id: 'list-b', name: 'B', color: '#999', rank: 'a0' } as ListGroup]]);
    const withGroups = context({ groups });
    const sectioned = buildRowModel([task({ id: 's1', list_id: 'list-a' }), task({ id: 's2', list_id: 'list-b' })], { v: 1, groupBy: 'group' }, withGroups, { ensureGroups: ['g-b', NONE_KEY] });
    const { moves } = planDrop(base({ board: sectioned, ctx: withGroups, ids: ['s1', 's2'], fromKey: NONE_KEY, toKey: 'g-b', manual: false }));
    expect(moves.map((m) => [m.task.id, m.patch])).toEqual([['s2', { group_id: 'g-b' }]]);
  });

  it('plans a drop of thousands of selected cards on a ten-thousand-card board quickly', () => {
    const many = Array.from({ length: 10_000 }, (_, i) =>
      task({ id: `m${i}`, rank: `b${String(i).padStart(5, '0')}`, ...(i % 2 ? { status_id: 's-doing', status_category: 'active' as const } : {}) }),
    );
    const big = buildRowModel(many, { v: 1, groupBy: 'status' }, ctx, { ensureGroups: ['s-todo', 's-doing', 's-done'] });
    const started = performance.now();
    const { moves } = planDrop(base({ board: big, ids: many.slice(0, 3000).map((t) => t.id), fromKey: 's-todo', toKey: 's-doing', target: { id: 'm5001', edge: 'top' } }));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(moves).toHaveLength(3000);
    expect(moves.filter((m) => m.patch.status_id === 's-doing')).toHaveLength(1500);
  });

  it('replaces only the value the card was dragged out of for multi-valued fields', () => {
    const tagged = [task({ id: 't', tag_ids: ['red', 'blue'], rank: 'a1' })];
    const byTag = buildRowModel(tagged, { v: 1, groupBy: 'tags' }, ctx, { ensureGroups: ['green'] });
    const { moves } = planDrop(base({ board: byTag, ids: ['t'], fromKey: 'blue', toKey: 'green', manual: false }));
    expect(moves[0]!.from).toBe('blue');
    expect(moves[0]!.patch.tag_ids).toEqual(['red', 'green']);
  });
});
