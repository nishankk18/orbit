import { afterEach, describe, expect, it } from 'vitest';

import { task } from '../test/fixtures';
import { addPending, applyPending, bury, hasPending, isBuried, removePending, resetPending, sendInOrder, TOMBSTONE_MS, unbury } from './pending';

afterEach(() => resetPending());

describe('pending edits', () => {
  it('lays edits still in flight over any row, in the order they were made', () => {
    const row = task({ id: 't', title: 'A', priority: 0 });
    const first = addPending(['t'], { title: 'B' });
    addPending(['t'], { title: 'C', priority: 2 });
    expect(applyPending(row)).toMatchObject({ title: 'C', priority: 2 });
    removePending(first, ['t']);
    expect(applyPending(row)).toMatchObject({ title: 'C', priority: 2 });
    expect(applyPending(task({ id: 'other' }))).toMatchObject({ id: 'other' });
  });

  it('forgets an edit once settled, with or without the ids at hand', () => {
    const one = addPending(['a', 'b'], { priority: 1 });
    const two = addPending(['b'], { priority: 2 });
    removePending(one);
    expect(hasPending('a')).toBe(false);
    expect(hasPending('b')).toBe(true);
    removePending(two, ['b']);
    expect(hasPending('b')).toBe(false);
  });
});

describe('tombstones', () => {
  const live = (version: number) => ({ id: 't', version, deleted_at: null });
  const gone = (version: number) => ({ id: 't', version, deleted_at: '2026-10-08T12:00:00Z' });

  it('turns away live copies of a task deleted here until the deletion is confirmed', () => {
    bury(['t'], 1_000);
    expect(isBuried(live(2), 1_001)).toBe(true);
    expect(isBuried(live(9), 1_001)).toBe(true);
    // The deletion's own row passes (it removes the task) and sets the bar.
    expect(isBuried(gone(3), 1_002)).toBe(false);
    expect(isBuried(live(3), 1_003)).toBe(true);
    // A restore (newer) gets through and lifts the tombstone.
    expect(isBuried(live(4), 1_004)).toBe(false);
    expect(isBuried(live(2), 1_005)).toBe(false);
  });

  it('expires, for tasks whose deletion this tab never hears about', () => {
    bury(['t'], 1_000);
    expect(isBuried(live(2), 1_000 + TOMBSTONE_MS - 1)).toBe(true);
    expect(isBuried(live(2), 1_000 + TOMBSTONE_MS + 1)).toBe(false);
    expect(isBuried(live(2), 1_000)).toBe(false);
  });

  it('is lifted at once by unbury (undo, or the delete failed)', () => {
    bury(['t', 'u']);
    unbury(['t']);
    expect(isBuried(live(2))).toBe(false);
    expect(isBuried({ id: 'u', version: 1, deleted_at: null })).toBe(true);
  });
});

describe('sendInOrder', () => {
  function gate() {
    let open!: () => void;
    const opened = new Promise<void>((r) => (open = r));
    return { open, opened };
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('holds a write until earlier writes to the same tasks settle, failures included', async () => {
    const log: string[] = [];
    const g1 = gate();
    const g2 = gate();
    const first = sendInOrder(['a'], async () => {
      log.push('send 1');
      await g1.opened;
      throw new Error('first failed');
    });
    const second = sendInOrder(['a', 'b'], async () => {
      log.push('send 2');
      await g2.opened;
      return 2;
    });
    const other = sendInOrder(['c'], async () => {
      log.push('send 3');
      return 3;
    });
    await tick();
    expect(log).toEqual(['send 1', 'send 3']);
    g1.open();
    await expect(first).rejects.toThrow('first failed');
    await tick();
    expect(log).toEqual(['send 1', 'send 3', 'send 2']);
    // A write to b now waits for the second.
    const third = sendInOrder(['b'], async () => {
      log.push('send 4');
      return 4;
    });
    await tick();
    expect(log).not.toContain('send 4');
    g2.open();
    expect(await second).toBe(2);
    expect(await third).toBe(4);
    expect(await other).toBe(3);
  });
});
