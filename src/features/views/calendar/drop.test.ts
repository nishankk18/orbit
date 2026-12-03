import { describe, expect, it } from 'vitest';

import type { TaskRow } from '../../../lib/types';
import { dayAt, patchForDrop, resolveDrop, samePreview, type DropTarget, type Pointer } from './drop';
import { weekDays } from './layout';
import { placeTask } from './placement';

const TZ = 'UTC';
const days = weekDays('2026-10-08', 1); // Oct 5 (Mon) … Oct 11 (Sun)
const rect = { left: 0, top: 0, width: 700 };
const PX = 0.8;
const at = (col: number, minute = 0): Pointer => ({ x: col * 100 + 50, y: minute * PX, rect, pxPerMin: PX });

const row: DropTarget = { type: 'cal-days', days, allDay: false };
const allDayLane: DropTarget = { type: 'cal-days', days, allDay: true };
const grid: DropTarget = { type: 'cal-time', days };

const task = (t: Partial<TaskRow>) => ({ start_at: null, start_all_day: true, due_at: null, due_all_day: true, estimate_min: null, ...t }) as TaskRow;

describe('resolveDrop', () => {
  it('finds the day under the pointer', () => {
    expect(dayAt(days, 0, rect)).toBe('2026-10-05');
    expect(dayAt(days, 699, rect)).toBe('2026-10-11');
    expect(dayAt(days, 5000, rect)).toBe('2026-10-11');
  });

  it('moves a span by the distance from the day it was grabbed', () => {
    const t = task({ start_at: '2026-10-05T00:00:00.000Z', due_at: '2026-10-07T00:00:00.000Z' });
    const p = placeTask(t, 'due_at', TZ)!;
    // Grabbed by its middle day (Tue), dropped on Thu: two days later.
    const drop = resolveDrop(row, at(3), { anchorDay: '2026-10-06', grabMin: 0 }, p)!;
    expect(drop).toMatchObject({ kind: 'shift', days: 2, minutes: 0, preview: { kind: 'days', from: '2026-10-07', to: '2026-10-09' } });
    expect(patchForDrop(drop, t, p, 'due_at', TZ)).toEqual({
      patch: { start_at: '2026-10-07T00:00:00.000Z', due_at: '2026-10-09T00:00:00.000Z' },
      label: 'Task rescheduled',
    });
  });

  it('keeps the time of a timed task moved to another day', () => {
    const t = task({ due_at: '2026-10-05T09:30:00.000Z', due_all_day: false });
    const p = placeTask(t, 'due_at', TZ)!;
    const drop = resolveDrop(row, at(1), { anchorDay: '2026-10-05', grabMin: 0 }, p)!;
    expect(patchForDrop(drop, t, p, 'due_at', TZ)?.patch).toEqual({ due_at: '2026-10-06T09:30:00.000Z' });
  });

  it('snaps timed drags in the grid to quarter hours, minding where the block was grabbed', () => {
    const t = task({ due_at: '2026-10-05T09:00:00.000Z', due_all_day: false, estimate_min: 60 });
    const p = placeTask(t, 'due_at', TZ)!;
    // Pointer at 11:07 on Wednesday, grabbed 20 minutes below the top: the block starts at 10:45.
    const drop = resolveDrop(grid, at(2, 11 * 60 + 7), { anchorDay: '2026-10-05', grabMin: 20 }, p)!;
    expect(drop).toMatchObject({ kind: 'shift', days: 2, minutes: 105, preview: { kind: 'time', day: '2026-10-07', start: 645, dur: 60 } });
    expect(patchForDrop(drop, t, p, 'due_at', TZ)?.patch).toEqual({ due_at: '2026-10-07T10:45:00.000Z' });
  });

  it('keeps a start→due block inside the day, but lets a long estimate run past midnight', () => {
    const block = task({ start_at: '2026-10-05T20:00:00.000Z', start_all_day: false, due_at: '2026-10-05T22:00:00.000Z', due_all_day: false });
    const pb = placeTask(block, 'due_at', TZ)!;
    // Pointer at 11:30pm: a two-hour block can start no later than 10pm.
    expect(resolveDrop(grid, at(0, 23 * 60 + 30), { anchorDay: '2026-10-05', grabMin: 0 }, pb)).toMatchObject({ kind: 'shift', minutes: 120, preview: { start: 1320 } });
    const long = task({ due_at: '2026-10-05T18:00:00.000Z', due_all_day: false, estimate_min: 600 });
    const pl = placeTask(long, 'due_at', TZ)!;
    const drop = resolveDrop(grid, at(0, 21 * 60), { anchorDay: '2026-10-05', grabMin: 0 }, pl)!;
    expect(patchForDrop(drop, long, pl, 'due_at', TZ)?.patch).toEqual({ due_at: '2026-10-05T21:00:00.000Z' });
  });

  it('turns timed tasks dropped on the all-day strip into all-day ones, and back', () => {
    const timed = task({ due_at: '2026-10-05T09:00:00.000Z', due_all_day: false });
    const pt = placeTask(timed, 'due_at', TZ)!;
    const toAllDay = resolveDrop(allDayLane, at(4), { anchorDay: '2026-10-05', grabMin: 0 }, pt)!;
    expect(patchForDrop(toAllDay, timed, pt, 'due_at', TZ)?.patch).toEqual({ due_at: '2026-10-09T00:00:00.000Z', due_all_day: true });

    const allDay = task({ due_at: '2026-10-05T00:00:00.000Z' });
    const pa = placeTask(allDay, 'due_at', TZ)!;
    const toTimed = resolveDrop(grid, at(0, 14 * 60 + 3), { anchorDay: '2026-10-05', grabMin: 0 }, pa)!;
    expect(toTimed).toMatchObject({ kind: 'timed', day: '2026-10-05', minute: 840 });
    expect(patchForDrop(toTimed, allDay, pa, 'due_at', TZ)?.patch).toEqual({ due_at: '2026-10-05T14:00:00.000Z', due_all_day: false });
  });

  it('schedules unscheduled tasks as all-day on rows and timed in the grid', () => {
    const t = task({});
    const onRow = resolveDrop(row, at(2), { anchorDay: null, grabMin: 0 }, null)!;
    expect(patchForDrop(onRow, t, null, 'start_at', TZ)).toEqual({ patch: { start_at: '2026-10-07T00:00:00.000Z', start_all_day: true }, label: 'Task scheduled' });
    const inGrid = resolveDrop(grid, at(2, 9 * 60 + 10), { anchorDay: null, grabMin: 0 }, null)!;
    expect(patchForDrop(inGrid, t, null, 'due_at', TZ)?.patch).toEqual({ due_at: '2026-10-07T09:00:00.000Z', due_all_day: false });
  });

  it('unschedules scheduled tasks dropped on the panel, and ignores no-op moves', () => {
    const t = task({ due_at: '2026-10-05T00:00:00.000Z' });
    const p = placeTask(t, 'due_at', TZ)!;
    const drop = resolveDrop({ type: 'cal-unscheduled' }, at(0), { anchorDay: '2026-10-05', grabMin: 0 }, p)!;
    expect(patchForDrop(drop, t, p, 'due_at', TZ)).toEqual({ patch: { due_at: null }, label: 'Task unscheduled' });
    expect(resolveDrop({ type: 'cal-unscheduled' }, at(0), { anchorDay: null, grabMin: 0 }, null)).toBeNull();
    const same = resolveDrop(row, at(0), { anchorDay: '2026-10-05', grabMin: 0 }, p)!;
    expect(patchForDrop(same, t, p, 'due_at', TZ)).toBeNull();
  });

  it('compares previews by value', () => {
    expect(samePreview({ kind: 'days', from: 'a', to: 'b' }, { kind: 'days', from: 'a', to: 'b' })).toBe(true);
    expect(samePreview({ kind: 'time', day: 'a', start: 1, dur: 2 }, { kind: 'time', day: 'a', start: 2, dur: 2 })).toBe(false);
    expect(samePreview(null, { kind: 'unscheduled' })).toBe(false);
  });
});
