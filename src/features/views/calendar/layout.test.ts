import { describe, expect, it } from 'vitest';

import {
  clipToRow,
  hourLabel,
  lanesThatFit,
  layoutTimed,
  longDayLabel,
  minuteLabel,
  monthWeeks,
  packRow,
  rangeTitle,
  slotStart,
  snapMinutes,
  stepAnchor,
  timeRangeLabel,
  visibleDays,
  weekDays,
  type RowItem,
} from './layout';

const item = (id: string, start: number, end: number, extra: Partial<RowItem> = {}): RowItem => ({ id, start, end, contBefore: false, contAfter: false, minute: -1, order: 0, ...extra });

describe('ranges', () => {
  it('builds a six-week month grid from the week start', () => {
    const weeks = monthWeeks('2026-10-08', 1);
    expect(weeks).toHaveLength(6);
    expect(weeks[0]![0]).toBe('2026-09-28');
    expect(weeks[5]![6]).toBe('2026-11-08');
    expect(monthWeeks('2026-10-08', 7)[0]![0]).toBe('2026-09-27');
    // A month that starts on the week start still begins on its first day.
    expect(monthWeeks('2026-06-15', 1)[0]![0]).toBe('2026-06-01');
  });

  it('builds a week and hides weekends on request', () => {
    const days = weekDays('2026-10-08', 1);
    expect(days[0]).toBe('2026-10-05');
    expect(days[6]).toBe('2026-10-11');
    expect(visibleDays(days, false)).toEqual(['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09']);
    expect(visibleDays(weekDays('2026-10-08', 7), false)[0]).toBe('2026-10-05');
  });

  it('steps by month or week', () => {
    expect(stepAnchor('month', '2026-01-31', 1)).toBe('2026-02-28');
    expect(stepAnchor('month', '2026-01-15', -1)).toBe('2025-12-15');
    expect(stepAnchor('week', '2026-12-29', 1)).toBe('2027-01-05');
  });

  it('titles months and weeks', () => {
    expect(rangeTitle('month', '2026-10-08', [])).toBe('October 2026');
    expect(rangeTitle('week', '2026-10-08', weekDays('2026-10-08', 1))).toBe('Oct 5 – 11, 2026');
    expect(rangeTitle('week', '2026-10-01', weekDays('2026-10-01', 1))).toBe('Sep 28 – Oct 4, 2026');
    expect(rangeTitle('week', '2026-12-30', weekDays('2026-12-30', 1))).toBe('Dec 28, 2026 – Jan 3, 2027');
    expect(longDayLabel('2026-10-08')).toBe('Thursday, October 8');
  });
});

describe('times', () => {
  it('labels hours and minutes', () => {
    expect(hourLabel(0)).toBe('12am');
    expect(hourLabel(12)).toBe('12pm');
    expect(hourLabel(17)).toBe('5pm');
    expect(minuteLabel(555)).toBe('9:15am');
    expect(minuteLabel(540)).toBe('9am');
    expect(minuteLabel(1440)).toBe('12am');
    expect(timeRangeLabel(540, 570)).toBe('9 – 9:30am');
    expect(timeRangeLabel(690, 735)).toBe('11:30am – 12:15pm');
    expect(timeRangeLabel(1380, 1440)).toBe('11pm – 12am');
  });

  it('snaps to quarter hours inside the day', () => {
    expect(snapMinutes(547)).toBe(540);
    expect(snapMinutes(553)).toBe(555);
    expect(snapMinutes(-20)).toBe(0);
    expect(snapMinutes(1439, 60)).toBe(1380);
    expect(slotStart(560)).toBe(540);
    expect(slotStart(1439)).toBe(1410);
  });
});

describe('lane packing', () => {
  it('stacks overlapping bars and reuses free lanes', () => {
    const { segments, more, lanes } = packRow([item('a', 0, 2), item('b', 1, 3), item('c', 3, 4), item('d', 5, 5)], 7);
    const lane = (id: string) => segments.find((s) => s.id === id)!.lane;
    expect(lane('a')).toBe(0);
    expect(lane('b')).toBe(1);
    expect(lane('c')).toBe(0);
    expect(lane('d')).toBe(0);
    expect(lanes).toBe(2);
    expect(more).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('puts longer spans first, then all-day before timed, then by time', () => {
    const { segments } = packRow([item('timed', 2, 2, { minute: 540 }), item('allday', 2, 2), item('span', 2, 4)], 7);
    const lanes = Object.fromEntries(segments.map((s) => [s.id, s.lane]));
    expect(lanes).toEqual({ span: 0, allday: 1, timed: 2 });
  });

  it('follows the view order for ties', () => {
    const { segments } = packRow([item('second', 0, 0, { order: 2 }), item('first', 0, 0, { order: 1 })], 7);
    expect(segments.map((s) => s.id)).toEqual(['first', 'second']);
  });

  it('counts what does not fit and frees the last lane for "+N more"', () => {
    const items = [item('a', 0, 0, { order: 1 }), item('b', 0, 0, { order: 2 }), item('c', 0, 0, { order: 3 }), item('d', 0, 0, { order: 4 }), item('e', 1, 1)];
    const { segments, more } = packRow(items, 7, 3);
    // Day 0 has four tasks and three lanes: two show, the label takes the third.
    expect(segments.filter((s) => s.start === 0).map((s) => s.id)).toEqual(['a', 'b']);
    expect(more[0]).toBe(2);
    expect(more[1]).toBe(0);
    expect(segments.some((s) => s.id === 'e')).toBe(true);
  });

  it('splits a bar around a day that needs its lane for "+N more"', () => {
    // Lane 0: x on days 0-1 and z on day 3; the bar lands in lane 1 (the last of two) across days 0-4,
    // and day 0 overflows with y.
    const items = [item('bar', 0, 4, { order: 0 }), item('x', 0, 1, { order: 1 }), item('y', 0, 0, { order: 2 })];
    const { segments, more } = packRow(items, 7, 2);
    expect(segments.find((s) => s.id === 'bar')).toMatchObject({ lane: 0, start: 0, end: 4 });
    expect(segments.filter((s) => s.id === 'x')).toEqual([{ id: 'x', lane: 1, start: 1, end: 1, contBefore: true, contAfter: false }]);
    expect(more[0]).toBe(2);
    expect(more[1]).toBe(0);
  });

  it('shows only "+N more" when a cell has room for a single lane', () => {
    const { segments, more } = packRow([item('a', 0, 0), item('b', 0, 0), item('c', 1, 1)], 7, 1);
    expect(segments.map((s) => s.id)).toEqual(['c']);
    expect(more[0]).toBe(2);
  });

  it('keeps continuation flags from the row edges', () => {
    const { segments } = packRow([item('a', 0, 6, { contBefore: true, contAfter: true })], 7);
    expect(segments[0]).toMatchObject({ contBefore: true, contAfter: true });
  });

  it('clips spans to the visible days of a row', () => {
    const week = weekDays('2026-10-08', 1);
    expect(clipToRow('2026-10-01', '2026-10-06', week)).toEqual({ start: 0, end: 1, contBefore: true, contAfter: false });
    expect(clipToRow('2026-10-09', '2026-10-20', week)).toEqual({ start: 4, end: 6, contBefore: false, contAfter: true });
    expect(clipToRow('2026-10-12', '2026-10-13', week)).toBeNull();
    // Weekend hidden: a Saturday-only task disappears; a Friday-to-Monday task continues.
    const weekdays = visibleDays(week, false);
    expect(clipToRow('2026-10-10', '2026-10-10', weekdays)).toBeNull();
    expect(clipToRow('2026-10-09', '2026-10-12', weekdays)).toEqual({ start: 4, end: 4, contBefore: false, contAfter: true });
  });

  it('works out how many lanes fit in a cell', () => {
    expect(lanesThatFit(120, 26, 22)).toBe(4);
    expect(lanesThatFit(40, 26, 22)).toBe(1);
  });
});

describe('timed layout', () => {
  it('gives non-overlapping tasks the full width', () => {
    const boxes = layoutTimed([
      { id: 'a', start: 540, end: 600 },
      { id: 'b', start: 600, end: 660 },
    ]);
    expect(boxes.get('a')).toEqual({ col: 0, cols: 1, span: 1 });
    expect(boxes.get('b')).toEqual({ col: 0, cols: 1, span: 1 });
  });

  it('places overlapping tasks side by side and reuses freed columns', () => {
    const boxes = layoutTimed([
      { id: 'a', start: 540, end: 660 },
      { id: 'b', start: 570, end: 600 },
      { id: 'c', start: 600, end: 630 },
      { id: 'd', start: 610, end: 700 },
    ]);
    expect(boxes.get('a')).toMatchObject({ col: 0, cols: 3 });
    expect(boxes.get('b')).toMatchObject({ col: 1, cols: 3 });
    expect(boxes.get('c')).toMatchObject({ col: 1, cols: 3 });
    expect(boxes.get('d')).toMatchObject({ col: 2, cols: 3 });
  });

  it('widens a task into columns that stay free', () => {
    const boxes = layoutTimed([
      { id: 'long', start: 540, end: 720 },
      { id: 'early', start: 540, end: 570 },
      { id: 'mid', start: 545, end: 560 },
      { id: 'late', start: 600, end: 660 },
    ]);
    expect(boxes.get('late')).toEqual({ col: 1, cols: 3, span: 2 });
    expect(boxes.get('mid')).toEqual({ col: 2, cols: 3, span: 1 });
  });

  it('starts a new cluster after a gap', () => {
    const boxes = layoutTimed([
      { id: 'a', start: 540, end: 600 },
      { id: 'b', start: 550, end: 590 },
      { id: 'c', start: 700, end: 730 },
    ]);
    expect(boxes.get('c')).toEqual({ col: 0, cols: 1, span: 1 });
  });
});
