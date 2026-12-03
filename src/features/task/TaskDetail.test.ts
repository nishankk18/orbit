import { describe, expect, it, vi } from 'vitest';

import { status, task } from '../../test/fixtures';

vi.mock('../../lib/supabase', () => ({ supabase: {}, db: {} }));
vi.mock('./Description', () => ({ TaskDescription: () => null }));
vi.mock('./Activity', () => ({ TaskActivity: () => null }));

const { completionTarget, isNotFound, nextOnComplete, selfAndDescendants } = await import('./TaskDetail');

const open = status('s-open', 'Open', 'todo', 'a0');
const doing = status('s-doing', 'Doing', 'active', 'a1');
const done = status('s-done', 'Done', 'done', 'a2');
const closed = status('s-closed', 'Closed', 'closed', 'a3');

describe('completionTarget', () => {
  it('completes into the first done status', () => {
    expect(completionTarget([open, doing, done, closed], false)).toBe(done);
  });

  it('falls back to a closed status when the list has no done one', () => {
    expect(completionTarget([open, doing, closed], false)).toBe(closed);
  });

  it('reopens into the first to-do status, or an active one', () => {
    expect(completionTarget([open, doing, done], true)).toBe(open);
    expect(completionTarget([doing, done], true)).toBe(doing);
  });

  it('has nowhere to go in a list without the right statuses', () => {
    expect(completionTarget([open, doing], false)).toBeUndefined();
    expect(completionTarget([done, closed], true)).toBeUndefined();
  });
});

describe('nextOnComplete', () => {
  const weekly = { freq: 'week' as const, interval: 1, mode: 'on_complete' as const };
  const due = { due_at: '2026-10-08T00:00:00.000Z', due_all_day: true };

  it('previews the next occurrence completing will create', () => {
    expect(nextOnComplete(task({ ...due, recurrence: weekly }))).toEqual({ iso: '2026-10-15T00:00:00.000Z', allDay: true });
    expect(nextOnComplete(task({ start_at: '2026-10-08T13:00:00.000Z', start_all_day: false, recurrence: { ...weekly, tz: 'UTC' } }))).toEqual({ iso: '2026-10-15T13:00:00.000Z', allDay: false });
  });

  it('is nothing when completing creates nothing', () => {
    expect(nextOnComplete(task({ ...due, recurrence: null }))).toBeNull();
    expect(nextOnComplete(task({ ...due, recurrence: { ...weekly, mode: 'on_schedule' } }))).toBeNull();
    expect(nextOnComplete(task({ ...due, recurrence: { ...weekly, spawned: true } }))).toBeNull();
    expect(nextOnComplete(task({ ...due, recurrence: { ...weekly, count: 1 } }))).toBeNull();
    expect(nextOnComplete(task({ ...due, recurrence: { ...weekly, until: '2026-10-10T23:59:59.000Z' } }))).toBeNull();
    expect(nextOnComplete(task({ recurrence: weekly }))).toBeNull();
  });
});

describe('selfAndDescendants', () => {
  it('collects the whole subtree, however deep, and nothing else', () => {
    const rows = [
      { id: 'a', parent_id: null },
      { id: 'b', parent_id: 'a' },
      { id: 'c', parent_id: 'b' },
      { id: 'd', parent_id: 'a' },
      { id: 'e', parent_id: null },
      { id: 'f', parent_id: 'e' },
    ];
    expect(selfAndDescendants('a', rows).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(selfAndDescendants('c', rows)).toEqual(['c']);
    expect(selfAndDescendants('zzz', rows)).toEqual(['zzz']);
  });
});

describe('isNotFound', () => {
  it('knows the errors a retry cannot fix', () => {
    expect(isNotFound({ code: 'PGRST116' })).toBe(true);
    expect(isNotFound({ code: '22P02' })).toBe(true);
  });

  it('leaves network and server errors to be retried', () => {
    expect(isNotFound({ code: '57014' })).toBe(false);
    expect(isNotFound(new TypeError('Failed to fetch'))).toBe(false);
    expect(isNotFound(null)).toBe(false);
    expect(isNotFound(undefined)).toBe(false);
  });
});
