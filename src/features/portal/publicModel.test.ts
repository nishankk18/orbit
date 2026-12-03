import { describe, expect, it } from 'vitest';

import type { PublicStatus, PublicTask } from '../../data/portal';
import { progressOf, statusColumns } from './publicModel';

const status = (id: string, name: string, category: PublicStatus['category']): PublicStatus => ({ id, name, color: '#999', category });
const task = (id: string, status_id: string | null, status_category: PublicStatus['category'] = 'todo'): PublicTask => ({
  id, list_id: 'l', parent_id: null, title: id, description: '', status_id, status_category, priority: 0,
  start_at: null, start_all_day: true, due_at: null, due_all_day: true, completed_at: null, assignees: [], comments: null,
});

describe('statusColumns', () => {
  it('merges statuses with the same name from different lists, in workflow order', () => {
    const statuses = [status('d1', 'Done', 'done'), status('t1', 'To do', 'todo'), status('t2', 'to do ', 'todo')];
    const cols = statusColumns(statuses, [task('a', 't1'), task('b', 't2'), task('c', 'd1', 'done')]);
    expect(cols.map((c) => c.status?.name)).toEqual(['To do', 'Done']);
    expect(cols[0].tasks.map((t) => t.id)).toEqual(['a', 'b']);
  });

  it('puts tasks with an unknown status in a leading "No status" column, and keeps empty ones', () => {
    const cols = statusColumns([status('t1', 'To do', 'todo'), status('p', 'In progress', 'active')], [task('a', null), task('b', 'gone')]);
    expect(cols.map((c) => c.status?.name ?? null)).toEqual([null, 'To do', 'In progress']);
    expect(cols[0].tasks).toHaveLength(2);
  });
});

describe('progressOf', () => {
  it('counts done and closed', () => {
    expect(progressOf([task('a', null, 'done'), task('b', null, 'closed'), task('c', null, 'active')])).toEqual({ done: 2, total: 3 });
  });
});
