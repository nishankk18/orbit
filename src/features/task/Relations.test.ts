import { describe, expect, it, vi } from 'vitest';

import { task } from '../../test/fixtures';
import type { TaskRelation, TaskRow } from '../../lib/types';

vi.mock('../../lib/supabase', () => ({ supabase: {}, db: {} }));

const { openBlockers, splitRelations, withRows } = await import('./Relations');

function rel(id: string, from: string, to: string, kind: 'blocks' | 'relates'): TaskRelation {
  return { id, from_task_id: from, to_task_id: to, kind, from_list_id: 'l', to_list_id: 'l', workspace_id: 'ws', created_at: '', created_by: null };
}

describe('splitRelations', () => {
  const relations = [
    rel('r1', 'x', 'me', 'blocks'),
    rel('r2', 'me', 'y', 'blocks'),
    rel('r3', 'me', 'z', 'relates'),
    rel('r4', 'w', 'me', 'relates'),
    rel('r5', 'z', 'me', 'relates'),
    rel('r6', 'p', 'q', 'blocks'),
  ];

  it('reads dependencies from this task’s side', () => {
    const g = splitRelations(relations, 'me');
    expect(g.waitingOn.map((e) => [e.relation.id, e.otherId])).toEqual([['r1', 'x']]);
    expect(g.blocking.map((e) => [e.relation.id, e.otherId])).toEqual([['r2', 'y']]);
  });

  it('lists links either way, once per task', () => {
    const g = splitRelations(relations, 'me');
    expect(g.linked.map((e) => e.otherId)).toEqual(['z', 'w']);
  });

  it('ignores relations between other tasks and self-references', () => {
    const g = splitRelations([rel('r6', 'p', 'q', 'blocks'), rel('r7', 'me', 'me', 'blocks'), rel('r8', 'me', 'me', 'relates')], 'me');
    expect(g).toEqual({ waitingOn: [], blocking: [], linked: [] });
  });
});

describe('openBlockers', () => {
  it('flags waiting-on tasks that are not done, skipping trashed and unknown ones', () => {
    const g = splitRelations([rel('a', 't1', 'me', 'blocks'), rel('b', 't2', 'me', 'blocks'), rel('c', 't3', 'me', 'blocks'), rel('d', 't4', 'me', 'blocks'), rel('e', 't5', 'me', 'blocks')], 'me');
    const tasks = new Map([
      ['t1', { status_category: 'todo' as const, deleted_at: null }],
      ['t2', { status_category: 'done' as const, deleted_at: null }],
      ['t3', { status_category: 'active' as const, deleted_at: null }],
      ['t4', { status_category: 'todo' as const, deleted_at: '2026-10-01T00:00:00Z' }],
      ['t5x', { status_category: 'closed' as const, deleted_at: null }],
    ]);
    expect(openBlockers(g.waitingOn, tasks)).toEqual(['t1', 't3']);
  });
});

describe('withRows', () => {
  it('keeps rows from earlier answers and takes newer copies of the same task', () => {
    const a = task({ id: 'a', title: 'Old' });
    const b = task({ id: 'b' });
    const first = withRows(new Map(), [a]);
    const next = withRows(first, [b, { ...a, title: 'New' }]);
    expect([...next.keys()].sort()).toEqual(['a', 'b']);
    expect(next.get('a')!.title).toBe('New');
    expect(first.get('a')!.title).toBe('Old');
  });

  it('is unchanged by an empty or missing answer, so it can seed from a query still loading', () => {
    const known = new Map<string, TaskRow>();
    expect(withRows(known, undefined)).toBe(known);
    expect(withRows(known, [])).toBe(known);
  });
});
