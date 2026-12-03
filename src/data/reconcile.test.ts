import { describe, expect, it } from 'vitest';

import { status, task } from '../test/fixtures';
import { applyPatch, inversePatch, mergeIntoList, removeFromList, sameRow } from './reconcile';

describe('mergeIntoList', () => {
  const a = task({ id: 'a', list_id: 'L', version: 3, title: 'A' });
  const b = task({ id: 'b', list_id: 'L', version: 1 });

  it('ignores stale and out-of-order versions', () => {
    const cache = [a, b];
    expect(mergeIntoList(cache, 'L', [{ ...a, version: 2, title: 'old' }])).toBe(cache);
    expect(mergeIntoList(cache, 'L', [{ ...a, version: 4, title: 'new' }])![0]!.title).toBe('new');
  });

  it('adds new rows and drops ones that left the list', () => {
    const cache = [a, b];
    const c = task({ id: 'c', list_id: 'L' });
    expect(mergeIntoList(cache, 'L', [c])!.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(mergeIntoList(cache, 'L', [{ ...b, version: 2, list_id: 'M' }])!.map((t) => t.id)).toEqual(['a']);
    expect(mergeIntoList(cache, 'L', [{ ...b, version: 2, deleted_at: 'now' }])!.map((t) => t.id)).toEqual(['a']);
    expect(mergeIntoList(cache, 'L', [task({ id: 'z', list_id: 'M' })])).toBe(cache);
  });

  it('keeps the cache when a row arrives again unchanged (a realtime echo)', () => {
    const cache = [a, b];
    const echo = JSON.parse(JSON.stringify(a)) as typeof a;
    expect(mergeIntoList(cache, 'L', [echo])).toBe(cache);
    // Same version, different content (an optimistic row being corrected): replaced.
    expect(mergeIntoList(cache, 'L', [{ ...echo, title: 'server says' }])![0]!.title).toBe('server says');
  });

  it('ignores rows for other lists it does not hold', () => {
    const cache = [a, b];
    expect(mergeIntoList(cache, 'L', [task({ id: 'x', list_id: 'M' }), task({ id: 'y', list_id: 'M' })])).toBe(cache);
    expect(mergeIntoList(cache, 'L', [])).toBe(cache);
  });

  it('leaves unloaded lists alone', () => {
    expect(mergeIntoList(undefined, 'L', [a])).toBeUndefined();
    expect(removeFromList([a, b], ['b'])!.map((t) => t.id)).toEqual(['a']);
  });
});

describe('applyPatch / inversePatch', () => {
  const done = status('s-done', 'Done', 'done', 'a2');
  const statusOf = (id: string) => (id === 's-done' ? done : undefined);
  const base = task({ assignee_ids: ['u1'], tag_ids: ['t1'], custom: { f1: 3, f2: 'x' }, priority: 3 });

  it('mirrors the server: arrays, custom merge, status category', () => {
    const next = applyPatch(base, { assignee_ids_add: ['u2'], tag_ids_remove: ['t1'], custom: { f1: 5, f2: null }, status_id: 's-done' }, statusOf);
    expect(next.assignee_ids).toEqual(['u1', 'u2']);
    expect(next.watcher_ids).toContain('u2');
    expect(next.tag_ids).toEqual([]);
    expect(next.custom).toEqual({ f1: 5 });
    expect(next.status_category).toBe('done');
    expect(next.completed_at).not.toBeNull();
  });

  it('clears the group and parent when moving lists', () => {
    const next = applyPatch({ ...base, group_id: 'g', parent_id: 'p' }, { list_id: 'other' });
    expect(next.group_id).toBeNull();
    expect(next.parent_id).toBeNull();
  });

  it('builds the patch that undoes a patch', () => {
    const patch = { priority: 1, assignee_ids_add: ['u2'], custom: { f1: 9, f3: 'new' }, archived: true };
    const inv = inversePatch(base, patch);
    expect(inv).toEqual({ priority: 3, assignee_ids: ['u1'], custom: { f1: 3, f3: null }, archived: false });
    const roundTrip = applyPatch(applyPatch(base, patch), inv);
    expect(roundTrip.priority).toBe(3);
    expect(roundTrip.assignee_ids).toEqual(['u1']);
    expect(roundTrip.custom).toEqual(base.custom);
    expect(roundTrip.archived_at).toBeNull();
  });
});

describe('sameRow', () => {
  it('compares JSON columns by content and every other column by value', () => {
    const t = task({ custom: { f: [1, 2] }, assignee_ids: ['u1'] });
    expect(sameRow(t, JSON.parse(JSON.stringify(t)))).toBe(true);
    expect(sameRow(t, { ...t, custom: { f: [1, 3] } })).toBe(false);
    expect(sameRow(t, { ...t, assignee_ids: ['u1', 'u2'] })).toBe(false);
    expect(sameRow(t, { ...t, due_at: '2026-10-09T00:00:00Z' })).toBe(false);
    expect(sameRow(t, { ...t, extra: 1 } as typeof t)).toBe(false);
  });
});
