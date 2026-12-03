import { describe, expect, it } from 'vitest';

import { emptyContext } from '../../engine/context';
import { matchGroup } from '../../engine/filter';
import { task } from '../../test/fixtures';
import { computeOverview, projectHealth, quickFilter, UNASSIGNED } from './logic';

// Wednesday 18 Nov 2026, noon UTC; weeks start on Monday.
const ctx = emptyContext({ now: new Date('2026-11-18T12:00:00Z'), tz: 'UTC', weekStart: 1 });

describe('computeOverview', () => {
  const tasks = [
    task({ id: 'late', due_at: '2026-11-10T00:00:00+00:00', assignee_ids: ['ann'], priority: 1 }),
    task({ id: 'soon', due_at: '2026-11-20T00:00:00+00:00', assignee_ids: ['ann', 'bob'], status_category: 'active', priority: 2 }),
    task({ id: 'loose' }),
    task({ id: 'done', status_category: 'done', due_at: '2026-11-01T00:00:00+00:00', completed_at: '2026-11-17T09:00:00Z' }),
    task({ id: 'closed', status_category: 'closed', completed_at: '2026-10-01T09:00:00Z' }),
    task({ id: 'ancient', status_category: 'done', completed_at: '2026-01-01T09:00:00Z', estimate_min: 60, time_tracked_min: 90 }),
  ];
  const o = computeOverview(tasks, ctx, new Set(['soon', 'done']));

  it('counts status categories and percent done', () => {
    expect(o.byCategory).toEqual({ todo: 2, active: 1, done: 2, closed: 1 });
    expect(o.total).toBe(6);
    expect(o.open).toBe(3);
    expect(o.percentDone).toBe(50);
  });

  it('counts open tasks only for the quick filters', () => {
    expect(o.counts).toEqual({ overdue: 1, due_this_week: 1, no_due_date: 1, unassigned: 1 });
  });

  it('matches what the List view filter shows', () => {
    for (const key of ['overdue', 'due_this_week', 'no_due_date', 'unassigned'] as const) {
      const shown = tasks.filter((t) => t.status_category !== 'done' && t.status_category !== 'closed' && matchGroup(quickFilter(key), t, ctx));
      expect(shown.length, key).toBe(o.counts[key]);
    }
  });

  it('splits open and overdue work per assignee, busiest first', () => {
    expect(o.people).toEqual([
      { id: 'ann', open: 2, overdue: 1 },
      { id: UNASSIGNED, open: 1, overdue: 0 },
      { id: 'bob', open: 1, overdue: 0 },
    ]);
  });

  it('buckets completions into the last 8 weeks, oldest first', () => {
    expect(o.weeks).toHaveLength(8);
    expect(o.weeks[7]).toEqual({ start: '2026-11-16', count: 1 });
    expect(o.weeks[0]!.start).toBe('2026-09-28');
    expect(o.weeks.find((w) => w.start === '2026-09-28')!.count).toBe(1);
    expect(o.weeks.reduce((s, w) => s + w.count, 0)).toBe(2);
  });

  it('breaks open tasks down by priority', () => {
    expect(o.priorities.map((p) => [p.label, p.count])).toEqual([
      ['Urgent', 1],
      ['High', 1],
      ['Normal', 0],
      ['Low', 0],
      ['No priority', 1],
    ]);
  });

  it('counts slipping only among open tasks', () => {
    expect(o.slipping).toBe(1);
  });

  it('totals tracked against estimated time over every task', () => {
    expect(o.time).toEqual({ trackedMin: 90, estimateMin: 60, overEstimate: 1 });
  });

  it('handles nothing at all', () => {
    const empty = computeOverview([], ctx);
    expect(empty.percentDone).toBe(0);
    expect(empty.people).toEqual([]);
    expect(empty.health.level).toBe('on_track');
  });
});

describe('projectHealth', () => {
  it('is on track with little overdue and little slipping', () => {
    expect(projectHealth({ open: 20, overdue: 1, slipping: 3 }).level).toBe('on_track');
  });
  it('is at risk from 10% overdue', () => {
    expect(projectHealth({ open: 20, overdue: 2, slipping: 0 }).level).toBe('at_risk');
  });
  it('is at risk when 20% of due dates slipped', () => {
    expect(projectHealth({ open: 10, overdue: 0, slipping: 2 }).level).toBe('at_risk');
  });
  it('is off track from 25% overdue', () => {
    const h = projectHealth({ open: 8, overdue: 2, slipping: 0 });
    expect(h.level).toBe('off_track');
    expect(h.reasons[0]).toBe('2 of 8 open tasks are overdue (25%).');
  });
  it('is on track with nothing open', () => {
    expect(projectHealth({ open: 0, overdue: 0, slipping: 0 })).toEqual({ level: 'on_track', reasons: ['No open tasks.'] });
  });
});
