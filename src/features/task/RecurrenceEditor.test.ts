import { describe, expect, it } from 'vitest';

import type { Recurrence } from '../../lib/types';
import {
  anchorDay,
  applyPreset,
  draftFrom,
  isTimed,
  nthWeekdayOf,
  presetLabel,
  presetOf,
  presetRule,
  previewDates,
  recurrencePatch,
  seriesStart,
  toRecurrence,
} from './RecurrenceEditor';

// Thursday 8 October 2026.
const DAY = '2026-10-08';
const undated = { due_at: null, due_all_day: true, start_at: null, start_all_day: true };
const rule = (r: Partial<Recurrence>): Recurrence => ({ freq: 'week', interval: 1, mode: 'on_complete', ...r });

describe('reading the task', () => {
  it('anchors on the due date, then the start date, then today', () => {
    expect(anchorDay({ ...undated, due_at: '2026-10-20T00:00:00.000Z' }, 'UTC', DAY)).toBe('2026-10-20');
    expect(anchorDay({ ...undated, start_at: '2026-10-21T03:00:00.000Z', start_all_day: false }, 'America/New_York', DAY)).toBe('2026-10-20');
    expect(anchorDay(undated, 'UTC', DAY)).toBe(DAY);
  });

  it('knows when the repeating date is timed', () => {
    expect(isTimed({ ...undated, due_at: '2026-10-20T13:00:00.000Z', due_all_day: false })).toBe(true);
    expect(isTimed({ ...undated, due_at: '2026-10-20T00:00:00.000Z' })).toBe(false);
    expect(isTimed({ ...undated, start_at: '2026-10-20T13:00:00.000Z', start_all_day: false })).toBe(true);
    expect(isTimed(undated)).toBe(false);
  });

  it('finds the nth weekday of the month, with a fifth one read as the last', () => {
    expect(nthWeekdayOf('2026-10-13')).toEqual({ n: 2, weekday: 2 });
    expect(nthWeekdayOf('2026-10-01')).toEqual({ n: 1, weekday: 4 });
    expect(nthWeekdayOf('2026-10-30')).toEqual({ n: -1, weekday: 5 });
  });
});

describe('presets', () => {
  it('builds each preset from the task day', () => {
    expect(presetRule('daily', DAY)).toEqual({ freq: 'day', interval: 1 });
    expect(presetRule('weekdays', DAY)).toEqual({ freq: 'week', interval: 1, weekdays: [1, 2, 3, 4, 5] });
    expect(presetRule('weekly', DAY)).toEqual({ freq: 'week', interval: 1, weekdays: [4] });
    expect(presetRule('monthly', DAY)).toEqual({ freq: 'month', interval: 1, monthday: 8 });
    expect(presetRule('yearly', DAY)).toEqual({ freq: 'year', interval: 1 });
  });

  it('labels them in words', () => {
    expect(presetLabel('weekly', DAY)).toBe('Weekly on Thursday');
    expect(presetLabel('monthly', '2026-10-22')).toBe('Monthly on the 22nd');
    expect(presetLabel('monthly', '2026-10-11')).toBe('Monthly on the 11th');
    expect(presetLabel('yearly', DAY)).toBe('Yearly on Oct 8');
  });

  it('recognises a stored rule as a preset, ignoring mode and end', () => {
    expect(presetOf(null, DAY)).toBeNull();
    expect(presetOf(rule({ freq: 'day', mode: 'on_schedule', count: 3 }), DAY)).toBe('daily');
    expect(presetOf(rule({ weekdays: [5, 4, 3, 2, 1] }), DAY)).toBe('weekdays');
    expect(presetOf(rule({ weekdays: [4] }), DAY)).toBe('weekly');
    expect(presetOf(rule({ freq: 'month', monthday: 8 }), DAY)).toBe('monthly');
    expect(presetOf(rule({ freq: 'year' }), DAY)).toBe('yearly');
  });

  it('calls anything else custom', () => {
    expect(presetOf(rule({ weekdays: [1, 4] }), DAY)).toBe('custom');
    expect(presetOf(rule({ freq: 'day', interval: 2 }), DAY)).toBe('custom');
    expect(presetOf(rule({ freq: 'month', monthday: 9 }), DAY)).toBe('custom');
    expect(presetOf(rule({ freq: 'month', nth: { n: 2, weekday: 4 } }), DAY)).toBe('custom');
    // Weekly with no days repeats on the task's own weekday, but is not "weekly on Thursday" as stored.
    expect(presetOf(rule({}), DAY)).toBe('custom');
  });

  it('keeps the mode and end when a preset is applied', () => {
    const draft = { ...draftFrom(rule({ mode: 'on_schedule', count: 4 }), DAY), freq: 'year' as const, interval: 3 };
    const next = applyPreset(draft, 'monthly', DAY);
    expect(next).toMatchObject({ freq: 'month', interval: 1, monthMode: 'day', monthday: 8, mode: 'on_schedule', end: 'count', count: 4 });
  });
});

describe('toRecurrence', () => {
  const base = draftFrom(null, DAY);

  it('defaults a new rule to weekly on the task weekday', () => {
    expect(toRecurrence(base, { timed: false, tz: 'UTC' })).toEqual({ freq: 'week', interval: 1, weekdays: [4], mode: 'on_complete' });
  });

  it('keeps only the fields the frequency uses', () => {
    expect(toRecurrence({ ...base, freq: 'day', interval: 3 }, { timed: false, tz: 'UTC' })).toEqual({ freq: 'day', interval: 3, mode: 'on_complete' });
    expect(toRecurrence({ ...base, freq: 'month', monthMode: 'day', monthday: 31 }, { timed: false, tz: 'UTC' })).toEqual({ freq: 'month', interval: 1, monthday: 31, mode: 'on_complete' });
    expect(toRecurrence({ ...base, freq: 'month', monthMode: 'last' }, { timed: false, tz: 'UTC' })).toMatchObject({ monthday: -1 });
    expect(toRecurrence({ ...base, freq: 'month', monthMode: 'nth', nth: { n: -1, weekday: 5 } }, { timed: false, tz: 'UTC' })).toEqual({ freq: 'month', interval: 1, nth: { n: -1, weekday: 5 }, mode: 'on_complete' });
  });

  it('clamps the interval and de-duplicates weekdays', () => {
    expect(toRecurrence({ ...base, interval: 0, weekdays: [5, 1, 5] }, { timed: false, tz: 'UTC' })).toMatchObject({ interval: 1, weekdays: [1, 5] });
    expect(toRecurrence({ ...base, interval: 250 }, { timed: false, tz: 'UTC' })).toMatchObject({ interval: 99 });
  });

  it('stores the zone only for timed tasks', () => {
    expect(toRecurrence(base, { timed: true, tz: 'Europe/Paris' }).tz).toBe('Europe/Paris');
    expect(toRecurrence(base, { timed: false, tz: 'Europe/Paris' }).tz).toBeUndefined();
  });

  it('ends on a day (inclusive) or after a number of times', () => {
    expect(toRecurrence({ ...base, end: 'until', untilDay: '2026-12-31' }, { timed: false, tz: 'UTC' }).until).toBe('2026-12-31T23:59:59.000Z');
    expect(toRecurrence({ ...base, end: 'until', untilDay: '2026-12-31' }, { timed: true, tz: 'America/New_York' }).until).toBe('2027-01-01T04:59:00.000Z');
    expect(toRecurrence({ ...base, end: 'count', count: 5 }, { timed: false, tz: 'UTC' }).count).toBe(5);
    expect(toRecurrence({ ...base, end: 'never', count: 5 }, { timed: false, tz: 'UTC' }).count).toBeUndefined();
  });

  it('keeps a series that already spawned its next task marked, so it is not spawned twice', () => {
    expect(toRecurrence(base, { timed: false, tz: 'UTC', previous: rule({ spawned: true }) }).spawned).toBe(true);
    expect(toRecurrence(base, { timed: false, tz: 'UTC', previous: rule({}) }).spawned).toBeUndefined();
  });

  it('round-trips a stored rule through the draft', () => {
    const stored: Recurrence[] = [
      rule({ weekdays: [1, 3], interval: 2, mode: 'on_schedule' }),
      rule({ freq: 'month', monthday: -1, until: '2027-03-31T23:59:59.000Z' }),
      rule({ freq: 'month', nth: { n: 2, weekday: 2 }, count: 6 }),
      rule({ freq: 'day', interval: 3, tz: 'America/New_York', until: '2027-01-01T04:59:00.000Z' }),
    ];
    for (const r of stored) {
      expect(toRecurrence(draftFrom(r, DAY), { timed: !!r.tz, tz: r.tz ?? 'UTC' })).toEqual(r);
    }
  });
});

describe('preview and saving', () => {
  const weekly = rule({ weekdays: [4] });
  const dated = { ...undated, due_at: '2026-10-08T00:00:00.000Z' };

  it('previews the next dates after the task', () => {
    const start = seriesStart(weekly, dated, DAY);
    expect(start).toEqual({ iso: '2026-10-08T00:00:00.000Z', allDay: true, isNew: false });
    expect(previewDates(weekly, start)).toEqual(['2026-10-15T00:00:00.000Z', '2026-10-22T00:00:00.000Z', '2026-10-29T00:00:00.000Z']);
  });

  it('honours the end of the series', () => {
    const start = seriesStart(weekly, dated, DAY);
    expect(previewDates({ ...weekly, count: 2 }, start)).toEqual(['2026-10-15T00:00:00.000Z']);
    expect(previewDates({ ...weekly, count: 1 }, start)).toEqual([]);
    expect(previewDates({ ...weekly, until: '2026-10-22T23:59:59.000Z' }, start)).toEqual(['2026-10-15T00:00:00.000Z', '2026-10-22T00:00:00.000Z']);
  });

  it('starts an undated task on the first matching day', () => {
    const mondays = rule({ weekdays: [1] });
    const start = seriesStart(mondays, undated, DAY);
    expect(start).toEqual({ iso: '2026-10-12T00:00:00.000Z', allDay: true, isNew: true });
    expect(previewDates(mondays, start)).toEqual(['2026-10-12T00:00:00.000Z', '2026-10-19T00:00:00.000Z', '2026-10-26T00:00:00.000Z']);
    expect(previewDates({ ...mondays, count: 2 }, start)).toEqual(['2026-10-12T00:00:00.000Z', '2026-10-19T00:00:00.000Z']);
  });

  it('gives an undated task a due date when it starts repeating', () => {
    expect(recurrencePatch(rule({ weekdays: [1] }), undated, DAY)).toEqual({ recurrence: rule({ weekdays: [1] }), due_at: '2026-10-12T00:00:00.000Z', due_all_day: true });
    expect(recurrencePatch(weekly, dated, DAY)).toEqual({ recurrence: weekly });
    expect(recurrencePatch(weekly, { ...undated, start_at: '2026-10-09T00:00:00.000Z' }, DAY)).toEqual({ recurrence: weekly });
    expect(recurrencePatch(null, undated, DAY)).toEqual({ recurrence: null });
  });
});
