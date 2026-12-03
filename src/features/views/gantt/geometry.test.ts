import { describe, expect, it } from 'vitest';

import { barBox, computeRange, dayAtX, dayX, headerTiers, nowX, PX_PER_DAY, startOfQuarter, weekendBands, type Range } from './geometry';

const TODAY = '2026-10-08'; // a Thursday

describe('computeRange', () => {
  it('spans at least two months back and four ahead, starting on a month', () => {
    const r = computeRange({ today: TODAY, zoom: 'week', min: null, max: null, viewportDays: 10 });
    expect(r.start).toBe('2026-08-01');
    expect(r.end).toBe('2027-02-28');
    expect(r.days).toBe(212);
  });

  it('covers every task with padding', () => {
    const r = computeRange({ today: TODAY, zoom: 'day', min: '2026-01-10', max: '2027-06-28', viewportDays: 10 });
    expect(r.start).toBe('2026-01-01');
    expect(r.end).toBe('2027-07-31');
  });

  it('is several screens wide when zoomed out', () => {
    const r = computeRange({ today: TODAY, zoom: 'quarter', min: null, max: null, viewportDays: 600 });
    expect(r.start).toBe('2024-04-01');
    expect(r.start).toBe(startOfQuarter(r.start));
    expect(r.end >= '2028-05-29').toBe(true);
    expect(r.days * PX_PER_DAY.quarter).toBeGreaterThan(600 * 3 * PX_PER_DAY.quarter);
  });

  it('grows to where the viewer scrolled, but never absurdly far', () => {
    const r = computeRange({ today: TODAY, zoom: 'week', min: null, max: null, viewportDays: 10, extend: { min: '2025-12-15', max: '2027-04-02' } });
    expect(r.start).toBe('2025-12-01');
    expect(r.end).toBe('2027-04-30');
    const wild = computeRange({ today: TODAY, zoom: 'month', min: '1900-01-01', max: '9999-12-31', viewportDays: 10 });
    expect(wild.start).toBe('2001-10-01');
    expect(wild.end).toBe('2051-10-31');
  });
});

describe('coordinates', () => {
  const range: Range = { start: '2026-10-01', end: '2026-12-31', days: 92 };

  it('maps days to x and back', () => {
    expect(dayX(range, 40, '2026-10-01')).toBe(0);
    expect(dayX(range, 40, '2026-10-08')).toBe(280);
    expect(dayX(range, 20, '2026-09-30')).toBe(-20);
    expect(dayAtX(range, 40, 280)).toBe('2026-10-08');
    expect(dayAtX(range, 40, 319.9)).toBe('2026-10-08');
    expect(dayAtX(range, 40, -1)).toBe('2026-09-30');
  });

  it('boxes bars and milestones', () => {
    expect(barBox(range, 40, { start: '2026-10-02', end: '2026-10-04', kind: 'range' })).toEqual({ x: 40, w: 120 });
    expect(barBox(range, 40, { start: '2026-10-02', end: '2026-10-02', kind: 'milestone' })).toEqual({ x: 53, w: 14 });
    expect(barBox(range, 2, { start: '2026-10-02', end: '2026-10-02', kind: 'start' })).toEqual({ x: 2, w: 6 });
  });

  it('places now within today', () => {
    expect(nowX(range, 40, '2026-10-08', 720)).toBe(300);
    expect(nowX(range, 40, '2026-10-08', 0)).toBe(280);
  });
});

describe('headerTiers', () => {
  const range: Range = { start: '2026-10-01', end: '2026-12-31', days: 92 };

  it('day zoom: months over days with weekday letters', () => {
    const t = headerTiers(range, 'day', 40, { weekStart: 1, today: TODAY, fromX: 0, toX: 40 * 40 });
    expect(t.top.map((c) => c.label)).toEqual(['October 2026', 'November 2026']);
    expect(t.top[0]).toMatchObject({ x: 0, w: 31 * 40 });
    expect(t.bottom[0]).toMatchObject({ key: '2026-10-01', label: '1', sub: 'T', x: 0, w: 40 });
    expect(t.bottom.find((c) => c.key === '2026-10-03')).toMatchObject({ sub: 'S', weekend: true });
    expect(t.bottom.filter((c) => c.today).map((c) => c.key)).toEqual([TODAY]);
  });

  it('only builds the visible slice', () => {
    const t = headerTiers(range, 'day', 40, { weekStart: 1, today: TODAY, fromX: 400, toX: 800 });
    expect(t.bottom[0]!.key).toBe('2026-10-11');
    expect(t.bottom).toHaveLength(11);
  });

  it('week zoom: weeks start on the viewer’s week start and clip at the range', () => {
    const t = headerTiers(range, 'week', 20, { weekStart: 1, today: TODAY, fromX: 0, toX: 300 });
    expect(t.bottom[0]).toMatchObject({ key: '2026-09-28', label: 'Sep 28', x: 0, w: 4 * 20 });
    expect(t.bottom[1]).toMatchObject({ key: '2026-10-05', label: 'Oct 5', x: 80, w: 140, today: true });
    const sunday = headerTiers(range, 'week', 20, { weekStart: 7, today: TODAY, fromX: 0, toX: 300 });
    expect(sunday.bottom[1]!.key).toBe('2026-10-04');
  });

  it('month and quarter zoom: years and quarters over months', () => {
    const wide: Range = { start: '2026-10-01', end: '2027-03-31', days: 182 };
    const m = headerTiers(wide, 'month', 6, { weekStart: 1, today: TODAY, fromX: 0, toX: 182 * 6 });
    expect(m.top.map((c) => c.label)).toEqual(['2026', '2027']);
    expect(m.bottom.map((c) => c.label)).toEqual(['October', 'November', 'December', 'January', 'February', 'March']);
    const q = headerTiers(wide, 'quarter', 2, { weekStart: 1, today: TODAY, fromX: 0, toX: 182 * 2 });
    expect(q.top.map((c) => c.label)).toEqual(['Q4 2026', 'Q1 2027']);
    expect(q.top[1]).toMatchObject({ x: 92 * 2, w: 90 * 2 });
    expect(q.bottom.map((c) => c.label)).toEqual(['Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar']);
  });
});

describe('weekendBands', () => {
  it('merges Saturday and Sunday into one band', () => {
    const range: Range = { start: '2026-10-01', end: '2026-10-31', days: 31 };
    const bands = weekendBands(range, 20, 0, 20 * 14);
    expect(bands).toEqual([
      { x: 2 * 20, w: 40 },
      { x: 9 * 20, w: 40 },
    ]);
    // A slice that starts on a Sunday keeps that Sunday.
    expect(weekendBands(range, 20, 3 * 20, 5 * 20)).toEqual([{ x: 60, w: 20 }]);
  });
});
