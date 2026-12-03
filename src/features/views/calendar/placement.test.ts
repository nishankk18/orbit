import { describe, expect, it } from 'vitest';

import { nudgeMove, placeTask, resizePatch, schedulePatch, shiftPatch, toAllDayPatch, toTimedPatch, unschedulePatch, type Placement, type TaskDates } from './placement';

const TZ = 'America/New_York';

const task = (t: Partial<TaskDates>): TaskDates => ({ start_at: null, start_all_day: true, due_at: null, due_all_day: true, estimate_min: null, ...t });

describe('placeTask', () => {
  it('leaves tasks without a date in the field unscheduled', () => {
    expect(placeTask(task({}), 'due_at', TZ)).toBeNull();
    expect(placeTask(task({ start_at: '2026-10-08T00:00:00.000Z' }), 'due_at', TZ)).toBeNull();
  });

  it('plots all-day dates on their UTC day', () => {
    expect(placeTask(task({ due_at: '2026-10-08T00:00:00.000Z' }), 'due_at', TZ)).toEqual({ start: '2026-10-08', end: '2026-10-08', timed: false, startMin: 0, durMin: 0, ranged: false });
  });

  it('plots timed dates in the viewer zone with the estimate as length', () => {
    // 13:30 UTC is 9:30am in New York.
    const p = placeTask(task({ due_at: '2026-10-08T13:30:00.000Z', due_all_day: false, estimate_min: 90 }), 'due_at', TZ);
    expect(p).toEqual({ start: '2026-10-08', end: '2026-10-08', timed: true, startMin: 570, durMin: 90, ranged: false });
    const late = placeTask(task({ due_at: '2026-10-09T02:00:00.000Z', due_all_day: false }), 'due_at', TZ);
    expect(late).toMatchObject({ start: '2026-10-08', startMin: 22 * 60, durMin: 30 });
  });

  it('spans from start to due', () => {
    const p = placeTask(task({ start_at: '2026-10-05T00:00:00.000Z', due_at: '2026-10-09T00:00:00.000Z' }), 'due_at', TZ);
    expect(p).toMatchObject({ start: '2026-10-05', end: '2026-10-09', timed: false, ranged: true });
    // The same, whichever field the view plots.
    expect(placeTask(task({ start_at: '2026-10-05T00:00:00.000Z', due_at: '2026-10-09T00:00:00.000Z' }), 'start_at', TZ)).toEqual(p);
  });

  it('turns a timed start and due on one day into a block', () => {
    const p = placeTask(task({ start_at: '2026-10-08T13:00:00.000Z', start_all_day: false, due_at: '2026-10-08T15:30:00.000Z', due_all_day: false }), 'due_at', TZ);
    expect(p).toEqual({ start: '2026-10-08', end: '2026-10-08', timed: true, startMin: 540, durMin: 150, ranged: true });
  });

  it('keeps a block that ends at midnight on its own day', () => {
    // 10pm Oct 8 → 12am Oct 9 in New York.
    const p = placeTask(task({ start_at: '2026-10-09T02:00:00.000Z', start_all_day: false, due_at: '2026-10-09T04:00:00.000Z', due_all_day: false }), 'due_at', TZ);
    expect(p).toEqual({ start: '2026-10-08', end: '2026-10-08', timed: true, startMin: 1320, durMin: 120, ranged: true });
    // A minute later it really does cross into the next day.
    const late = placeTask(task({ start_at: '2026-10-09T02:00:00.000Z', start_all_day: false, due_at: '2026-10-09T04:01:00.000Z', due_all_day: false }), 'due_at', TZ);
    expect(late).toMatchObject({ start: '2026-10-08', end: '2026-10-09', timed: false });
  });

  it('plots the field alone when the start is after the due date', () => {
    const p = placeTask(task({ start_at: '2026-10-12T00:00:00.000Z', due_at: '2026-10-08T00:00:00.000Z' }), 'due_at', TZ);
    expect(p).toMatchObject({ start: '2026-10-08', end: '2026-10-08', ranged: false });
  });
});

describe('moving tasks', () => {
  it('shifts all-day dates by days', () => {
    expect(shiftPatch(task({ due_at: '2026-10-08T00:00:00.000Z' }), 3, 0, TZ)).toEqual({ due_at: '2026-10-11T00:00:00.000Z' });
  });

  it('shifts start and due together so the span keeps its length', () => {
    const patch = shiftPatch(task({ start_at: '2026-10-05T00:00:00.000Z', due_at: '2026-10-09T00:00:00.000Z' }), -2, 0, TZ);
    expect(patch).toEqual({ start_at: '2026-10-03T00:00:00.000Z', due_at: '2026-10-07T00:00:00.000Z' });
  });

  it('keeps the wall-clock time across a DST change', () => {
    // 9am EDT on Oct 30 → 9am EST on Nov 2.
    const patch = shiftPatch(task({ due_at: '2026-10-30T13:00:00.000Z', due_all_day: false }), 3, 0, TZ);
    expect(patch).toEqual({ due_at: '2026-11-02T14:00:00.000Z' });
  });

  it('moves timed tasks by minutes, rolling over midnight', () => {
    const patch = shiftPatch(task({ due_at: '2026-10-09T03:30:00.000Z', due_all_day: false }), 0, 60, TZ);
    // 11:30pm Oct 8 + 1h = 12:30am Oct 9 in New York.
    expect(patch).toEqual({ due_at: '2026-10-09T04:30:00.000Z' });
  });

  it('does nothing for a zero move', () => {
    expect(shiftPatch(task({ due_at: '2026-10-08T00:00:00.000Z' }), 0, 0, TZ)).toEqual({});
  });

  it('schedules and unschedules', () => {
    expect(schedulePatch('due_at', '2026-10-08', null, TZ)).toEqual({ due_at: '2026-10-08T00:00:00.000Z', due_all_day: true });
    expect(schedulePatch('start_at', '2026-10-08', 9 * 60 + 15, TZ)).toEqual({ start_at: '2026-10-08T13:15:00.000Z', start_all_day: false });
    expect(unschedulePatch('due_at')).toEqual({ due_at: null });
  });

  it('turns a timed task into an all-day one on the drop day', () => {
    const t = task({ due_at: '2026-10-08T13:00:00.000Z', due_all_day: false });
    const p = placeTask(t, 'due_at', TZ)!;
    expect(toAllDayPatch(t, p, '2026-10-09', TZ)).toEqual({ due_at: '2026-10-09T00:00:00.000Z', due_all_day: true });
  });

  it('turns an all-day task into a timed one', () => {
    const single = task({ due_at: '2026-10-08T00:00:00.000Z' });
    expect(toTimedPatch(single, 'due_at', placeTask(single, 'due_at', TZ)!, '2026-10-10', 600, TZ)).toEqual({ due_at: '2026-10-10T14:00:00.000Z', due_all_day: false });
    const both = task({ start_at: '2026-10-08T00:00:00.000Z', due_at: '2026-10-08T00:00:00.000Z', estimate_min: 45 });
    expect(toTimedPatch(both, 'due_at', placeTask(both, 'due_at', TZ)!, '2026-10-08', 600, TZ)).toEqual({
      start_at: '2026-10-08T14:00:00.000Z',
      start_all_day: false,
      due_at: '2026-10-08T14:45:00.000Z',
      due_all_day: false,
    });
  });

  it('turns a start→due block into a single all-day date, even one that ends at midnight', () => {
    const block = task({ start_at: '2026-10-09T02:00:00.000Z', start_all_day: false, due_at: '2026-10-09T04:00:00.000Z', due_all_day: false });
    expect(toAllDayPatch(block, placeTask(block, 'due_at', TZ)!, '2026-10-10', TZ)).toEqual({
      start_at: '2026-10-10T00:00:00.000Z',
      start_all_day: true,
      due_at: '2026-10-10T00:00:00.000Z',
      due_all_day: true,
    });
  });

  it('resizes a block down to midnight without it becoming a span', () => {
    const block = task({ start_at: '2026-10-09T02:00:00.000Z', start_all_day: false, due_at: '2026-10-09T03:00:00.000Z', due_all_day: false });
    const patch = resizePatch(placeTask(block, 'due_at', TZ)!, 1440, TZ);
    expect(patch).toEqual({ due_at: '2026-10-09T04:00:00.000Z', due_all_day: false });
    expect(placeTask({ ...block, ...patch } as TaskDates, 'due_at', TZ)).toMatchObject({ start: '2026-10-08', end: '2026-10-08', timed: true, durMin: 120 });
  });

  it('resizes the due date of a block, or the estimate of a single time', () => {
    const block = task({ start_at: '2026-10-08T13:00:00.000Z', start_all_day: false, due_at: '2026-10-08T14:00:00.000Z', due_all_day: false });
    expect(resizePatch(placeTask(block, 'due_at', TZ)!, 11 * 60, TZ)).toEqual({ due_at: '2026-10-08T15:00:00.000Z', due_all_day: false });
    const single = task({ due_at: '2026-10-08T13:00:00.000Z', due_all_day: false });
    expect(resizePatch(placeTask(single, 'due_at', TZ)!, 10 * 60 + 15, TZ)).toEqual({ estimate_min: 75 });
  });
});

describe('keyboard moves', () => {
  const at = (start: string, extra: Partial<Placement> = {}): Placement => ({ start, end: start, timed: false, startMin: 0, durMin: 0, ranged: false, ...extra });

  it('moves by days, hopping over hidden weekends', () => {
    // Friday Oct 9 → Saturday, or Monday with weekends hidden; and back from Monday to Friday.
    expect(nudgeMove(at('2026-10-09'), 1, 0, false)).toEqual({ days: 1, minutes: 0 });
    expect(nudgeMove(at('2026-10-09'), 1, 0, true)).toEqual({ days: 3, minutes: 0 });
    expect(nudgeMove(at('2026-10-12'), -1, 0, true)).toEqual({ days: -3, minutes: 0 });
    expect(nudgeMove(at('2026-10-07'), 7, 0, true)).toEqual({ days: 7, minutes: 0 });
  });

  it('moves timed tasks by minutes inside the day only', () => {
    const timed = at('2026-10-08', { timed: true, startMin: 540, durMin: 60 });
    expect(nudgeMove(timed, 0, 15, false)).toEqual({ days: 0, minutes: 15 });
    expect(nudgeMove({ ...timed, startMin: 0 }, 0, -15, false)).toBeNull();
    // An estimate-sized block may run past midnight; a start→due block may not.
    expect(nudgeMove({ ...timed, startMin: 1410 }, 0, 15, false)).toEqual({ days: 0, minutes: 15 });
    expect(nudgeMove({ ...timed, startMin: 1410 }, 0, 30, false)).toBeNull();
    expect(nudgeMove({ ...timed, startMin: 1380, ranged: true }, 0, 15, false)).toBeNull();
    expect(nudgeMove(at('2026-10-08'), 0, 15, false)).toBeNull();
  });
});
