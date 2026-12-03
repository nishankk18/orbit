import { describe, expect, it } from 'vitest';

import { context, field, node, task } from '../test/fixtures';
import { customFieldDef, fieldsForScope, formulaValue, rollupValue } from './fields';
import { matchGroup, matchRule } from './filter';
import { aggregate, buildRowModel, flattenRows } from './pipeline';
import type { FilterGroup, FilterRule } from '../lib/types';

const rule = (fieldId: string, op: string, value?: unknown): FilterRule => ({ kind: 'rule', id: 'r', field: fieldId, op, value });
const all = (...rules: (FilterRule | FilterGroup)[]): FilterGroup => ({ kind: 'group', id: 'g', join: 'and', rules });
const any = (...rules: (FilterRule | FilterGroup)[]): FilterGroup => ({ kind: 'group', id: 'g2', join: 'or', rules });

const effort = field({ id: 'effort', type: 'dropdown', name: 'Effort', config: { options: [{ id: 's', label: 'S', color: '' }, { id: 'l', label: 'L', color: '' }] } });
const channel = field({ id: 'channel', type: 'labels', name: 'Channel', config: { options: [{ id: 'email', label: 'Email', color: '' }, { id: 'social', label: 'Social', color: '' }] } });
const budget = field({ id: 'budget', type: 'currency', name: 'Budget', config: { currency: 'USD' } });
const progress = field({ id: 'progress', type: 'progress', name: 'Progress' });
const left = field({ id: 'left', type: 'formula', name: 'Left', config: { expression: '{budget} * (100 - {progress}) / 100', format: 'currency' } });
const done = field({ id: 'done', type: 'checkbox', name: 'Shipped' });
const links = field({ id: 'links', type: 'relationship', name: 'Links' });
const linkedBudget = field({ id: 'lb', type: 'rollup', name: 'Linked budget', config: { relationship_field: 'links', target_field: 'budget', aggregate: 'sum' } });
const linkedDone = field({ id: 'ld', type: 'rollup', name: 'Linked done', config: { relationship_field: 'links', aggregate: 'percent_done' } });

const ctx = context({ fields: new Map([effort, channel, budget, progress, left, done, links, linkedBudget, linkedDone].map((f) => [f.id, f])) });

describe('filters', () => {
  const t = task({
    title: 'Launch email',
    status_id: 's-doing',
    status_category: 'active',
    priority: 2,
    assignee_ids: ['u-me'],
    due_at: '2026-10-07T00:00:00Z',
    estimate_min: 90,
    custom: { effort: 'l', channel: ['email'], budget: 4000, progress: 40, done: true },
  });

  const cases: [string, FilterRule, boolean][] = [
    ['text contains', rule('title', 'contains', 'EMAIL'), true],
    ['text not contains', rule('title', 'not_contains', 'email'), false],
    ['status any of', rule('status', 'any_of', ['s-doing', 's-todo']), true],
    ['status none of', rule('status', 'none_of', ['s-doing']), false],
    ['priority any of', rule('priority', 'any_of', ['2']), true],
    ['assignees me', rule('assignees', 'has_any', ['@me']), true],
    ['assignees none', rule('assignees', 'has_none', ['u-sam']), true],
    ['assignees set', rule('assignees', 'is_set'), true],
    ['due overdue', rule('due_at', 'overdue'), true],
    ['due today', rule('due_at', 'today'), false],
    ['due this week', rule('due_at', 'this_week'), true],
    ['due before', rule('due_at', 'before', '2026-10-08'), true],
    ['start not set', rule('start_at', 'is_not_set'), true],
    ['estimate gt', rule('estimate', 'gt', 60), true],
    ['estimate lte', rule('estimate', 'lte', 60), false],
    ['dropdown is', rule('effort', 'any_of', ['l']), true],
    ['labels has all', rule('channel', 'has_all', ['email', 'social']), false],
    ['labels has any', rule('channel', 'has_any', ['social', 'email']), true],
    ['currency gte', rule('budget', 'gte', 4000), true],
    ['formula lt', rule('left', 'lt', 2500), true],
    ['checkbox checked', rule('done', 'is_true'), true],
    ['empty value is ignored', rule('title', 'contains', ''), true],
    ['unknown field is ignored', rule('nope', 'is', 'x'), true],
  ];
  for (const [name, r, expected] of cases) {
    it(name, () => expect(matchRule(r, t, ctx)).toBe(expected));
  }

  it('nests AND/OR groups', () => {
    expect(matchGroup(all(rule('priority', 'any_of', ['2']), any(rule('title', 'contains', 'nope'), rule('effort', 'any_of', ['l']))), t, ctx)).toBe(true);
    expect(matchGroup(all(rule('priority', 'any_of', ['1']), any(rule('effort', 'any_of', ['l']))), t, ctx)).toBe(false);
    expect(matchGroup(all(), t, ctx)).toBe(true);
  });

  it('never calls a done task overdue', () => {
    expect(matchRule(rule('due_at', 'overdue'), { ...t, status_category: 'done' }, ctx)).toBe(false);
  });
});

describe('computed fields', () => {
  it('evaluates formulas against other fields', () => {
    expect(formulaValue(left, task({ custom: { budget: 4000, progress: 40 } }), ctx)).toBe(2400);
  });

  it('rolls up linked tasks', () => {
    const a = task({ id: 'ra', custom: { budget: 100 }, status_category: 'done' });
    const b = task({ id: 'rb', custom: { budget: 250 } });
    const owner = task({ custom: { links: ['ra', 'rb', 'missing'] } });
    const local = { ...ctx, tasksById: new Map([a, b].map((x) => [x.id, x])) };
    expect(rollupValue(linkedBudget, owner, local)).toBe(350);
    expect(rollupValue(linkedDone, owner, local)).toBe(50);
  });

  it('formats and sorts dropdowns by option order', () => {
    const def = customFieldDef(effort);
    expect(def.text(task({ custom: { effort: 'l' } }), ctx)).toBe('L');
    expect(def.sortValue(task({ custom: { effort: 's' } }), ctx)).toBe(0);
  });

  it('scopes custom fields to the lists they apply to', () => {
    const scoped = { ...ctx, nodes: new Map([['l1', node({ id: 'l1', kind: 'list', ancestor_ids: ['space-1'] })]]), fields: new Map([['x', field({ id: 'x', type: 'text', scope_id: 'space-1' })], ['y', field({ id: 'y', type: 'text', scope_id: 'space-2' })]]) };
    const ids = fieldsForScope(['l1'], scoped).map((f) => f.id);
    expect(ids).toContain('x');
    expect(ids).not.toContain('y');
  });
});

describe('row model', () => {
  const parent = task({ id: 'p', title: 'Parent', rank: 'a1', status_id: 's-doing', status_category: 'active' });
  const child = task({ id: 'c', title: 'Child', parent_id: 'p', rank: 'a0', assignee_ids: ['u-sam'] });
  const lone = task({ id: 'l', title: 'Lone', rank: 'a0', assignee_ids: ['u-me', 'u-sam'] });
  const closed = task({ id: 'x', title: 'Closed', status_id: 's-done', status_category: 'done' });
  const tasks = [parent, child, lone, closed];

  it('hides closed tasks unless asked', () => {
    expect(buildRowModel(tasks, { v: 1 }, ctx).total).toBe(3);
    expect(buildRowModel(tasks, { v: 1, showClosed: true }, ctx).total).toBe(4);
  });

  it('nests subtasks under their parent', () => {
    const m = buildRowModel(tasks, { v: 1 }, ctx);
    expect(m.groups[0]!.rows.map((r) => r.task.id)).toEqual(['l', 'p']);
    expect(m.groups[0]!.rows[1]!.children.map((r) => r.task.id)).toEqual(['c']);
    expect(flattenRows(m.groups[0]!.rows, () => false).map((r) => r.task.id)).toEqual(['l', 'p']);
  });

  it('keeps a parent as context when only its subtask matches', () => {
    const m = buildRowModel(tasks, { v: 1, filter: all(rule('title', 'contains', 'child')) }, ctx);
    const p = m.groups[0]!.rows[0]!;
    expect(p.task.id).toBe('p');
    expect(p.matched).toBe(false);
    expect(p.children[0]!.matched).toBe(true);
  });

  it('groups by status in workflow order, with empty columns on request', () => {
    const m = buildRowModel(tasks, { v: 1, groupBy: 'status', showClosed: true }, ctx, { ensureGroups: ['s-todo', 's-doing', 's-done'] });
    expect(m.groups.map((g) => g.label)).toEqual(['To do', 'In progress', 'Done']);
    expect(m.groups.map((g) => g.count)).toEqual([1, 2, 1]);
  });

  it('puts multi-assignee tasks in every assignee group', () => {
    const m = buildRowModel(tasks, { v: 1, groupBy: 'assignees', showSubtasks: 'separate' }, ctx);
    expect(m.groups.map((g) => [g.label, g.count])).toEqual([
      ['Alex Rivera', 1],
      ['Sam Lee', 2],
      ['Unassigned', 1],
    ]);
  });

  it('sorts with empties last in both directions', () => {
    const a = task({ id: 'a', due_at: '2026-10-10T00:00:00Z' });
    const b = task({ id: 'b', due_at: '2026-10-09T00:00:00Z' });
    const c = task({ id: 'c2' });
    const asc = buildRowModel([a, b, c], { v: 1, sorts: [{ field: 'due_at', dir: 'asc' }] }, ctx).flat.map((t) => t.id);
    const desc = buildRowModel([a, b, c], { v: 1, sorts: [{ field: 'due_at', dir: 'desc' }] }, ctx).flat.map((t) => t.id);
    expect(asc).toEqual(['b', 'a', 'c2']);
    expect(desc).toEqual(['a', 'b', 'c2']);
  });

  it('sorts text naturally: numbers by value, case and accents ignored', () => {
    const titles = ['Task 10', 'task 2', 'Été', 'Task 1', 'apple', 'Zebra'];
    const rows = titles.map((title, i) => task({ id: `n${i}`, title }));
    const asc = buildRowModel(rows, { v: 1, showSubtasks: 'separate', sorts: [{ field: 'title', dir: 'asc' }] }, ctx).flat.map((t) => t.title);
    expect(asc).toEqual(['apple', 'Été', 'Task 1', 'task 2', 'Task 10', 'Zebra']);
  });

  it('applies me mode and search', () => {
    expect(buildRowModel(tasks, { v: 1, meMode: true, showSubtasks: 'separate' }, ctx).flat.map((t) => t.id)).toEqual(['l']);
    expect(buildRowModel(tasks, { v: 1, showSubtasks: 'separate' }, ctx, { search: 'lone' }).total).toBe(1);
    expect(buildRowModel(tasks, { v: 1, showSubtasks: 'separate' }, ctx, { search: `ORB-${lone.number}`, taskPrefix: 'ORB' }).total).toBe(1);
  });

  it('totals numeric columns', () => {
    const rows = [task({ estimate_min: 30 }), task({ estimate_min: 90 }), task()];
    const est = fieldsForScope([], ctx).find((f) => f.id === 'estimate')!;
    expect(aggregate(rows, est, ctx, 'sum')).toBe(120);
    expect(aggregate(rows, est, ctx, 'avg')).toBe(60);
  });
});
