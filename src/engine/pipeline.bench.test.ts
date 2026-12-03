/**
 * The view engine runs on every render that changes tasks, filters or the clock, so it must stay
 * fast on big lists. Each case takes 5-15ms on a laptop; the 60ms budget leaves room for a slow CI
 * box while still catching an accidental O(n²) or a per-comparison cost (sorting by a text field
 * through String#localeCompare with options took 86ms here).
 */
import { describe, expect, it } from 'vitest';

import { generateNKeysBetween } from 'fractional-indexing';

import type { FilterGroup, TaskRow, ViewConfig } from '../lib/types';
import { context, field, task } from '../test/fixtures';
import { buildRowModel } from './pipeline';

const N = 10_000;
const ranks = generateNKeysBetween(null, null, N);
const effort = field({ id: 'effort', type: 'dropdown', name: 'Effort', config: { options: [{ id: 's', label: 'S', color: '' }, { id: 'm', label: 'M', color: '' }, { id: 'l', label: 'L', color: '' }] } });
const ctx = context({ fields: new Map([[effort.id, effort]]) });
const statuses = [
  ['s-todo', 'todo'],
  ['s-doing', 'active'],
  ['s-done', 'done'],
] as const;

function bigList(): TaskRow[] {
  const out: TaskRow[] = [];
  for (let i = 0; i < N; i++) {
    const [status_id, status_category] = statuses[i % 3]!;
    const parent = i >= 8000 ? out[i - 8000]!.id : null;
    out.push(
      task({
        id: `t-${i}`,
        title: `Perf ${String(i).padStart(5, '0')}`,
        number: i + 1,
        rank: ranks[i]!,
        parent_id: parent,
        status_id,
        status_category,
        priority: i % 5,
        assignee_ids: i % 4 === 0 ? [] : i % 4 === 1 ? ['u-me'] : i % 4 === 2 ? ['u-sam'] : ['u-me', 'u-sam'],
        due_at: i % 10 < 7 ? new Date(Date.UTC(2026, 9, 1 + (i % 60))).toISOString() : null,
        estimate_min: i % 3 ? 30 + (i % 8) * 15 : null,
        custom: i % 3 === 0 ? { effort: ['s', 'm', 'l'][i % 3 === 0 ? (i / 3) % 3 : 0] } : {},
      }),
    );
  }
  // Shuffle, as rows arrive from the server ordered by id rather than rank.
  for (let i = out.length - 1; i > 0; i--) {
    const j = (i * 7919) % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function time(fn: () => void, runs = 5): number {
  fn(); // warm the JIT
  const samples: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  return samples.sort((a, b) => a - b)[Math.floor(runs / 2)]!;
}

describe('buildRowModel on 10,000 tasks', () => {
  const tasks = bigList();
  const filter: FilterGroup = {
    kind: 'group',
    id: 'g',
    join: 'and',
    rules: [
      { kind: 'rule', id: 'r1', field: 'assignees', op: 'has_any', value: ['@me'] },
      { kind: 'rule', id: 'r2', field: 'due_at', op: 'is_set' },
    ],
  };
  const configs: [string, ViewConfig][] = [
    ['list: grouped by status, nested subtasks', { v: 1, groupBy: 'status', showSubtasks: 'nested' }],
    ['board: by priority, closed shown', { v: 1, groupBy: 'priority', showSubtasks: 'hidden', showClosed: true }],
    ['table: flat, sorted by due date then title', { v: 1, groupBy: 'none', showSubtasks: 'separate', sorts: [{ field: 'due_at', dir: 'asc' }, { field: 'title', dir: 'desc' }] }],
    ['grouped by a multi-valued field (assignees)', { v: 1, groupBy: 'assignees', showSubtasks: 'nested', showClosed: true }],
    ['grouped by due date buckets with a filter', { v: 1, groupBy: 'due_at', filter, showSubtasks: 'nested' }],
    ['grouped by a custom dropdown, sorted by it', { v: 1, groupBy: 'effort', sorts: [{ field: 'effort', dir: 'asc' }], showSubtasks: 'separate' }],
  ];

  for (const [name, config] of configs) {
    it(`${name}: under 60ms`, () => {
      const model = buildRowModel(tasks, config, ctx, { search: '', taskPrefix: 'ACM' });
      expect(model.total).toBeGreaterThan(0);
      const ms = time(() => buildRowModel(tasks, config, ctx, { taskPrefix: 'ACM' }));
      console.log(`buildRowModel 10k · ${name}: ${ms.toFixed(1)}ms`);
      expect(ms).toBeLessThan(60);
    });
  }

  it('search across 10,000 titles: under 60ms', () => {
    const ms = time(() => buildRowModel(tasks, { v: 1, groupBy: 'status' }, ctx, { search: 'perf 0999', taskPrefix: 'ACM' }));
    console.log(`buildRowModel 10k · search: ${ms.toFixed(1)}ms`);
    expect(ms).toBeLessThan(60);
  });
});
