import { describe, expect, it } from 'vitest';

import { addDays, addMonths, dayKeyOf, dueState, formatTaskDate, isoWeekday, parseDuration, startOfWeek, zonedISO } from './dates';

const NOW = new Date('2026-10-08T15:00:00Z'); // Thursday, 11am in New York

describe('day keys', () => {
  it('reads all-day dates in UTC and timed dates in the viewer zone', () => {
    expect(dayKeyOf('2026-10-09T00:00:00Z', true, 'Australia/Sydney')).toBe('2026-10-09');
    expect(dayKeyOf('2026-10-09T00:00:00+00:00', true, 'Australia/Sydney')).toBe('2026-10-09');
    expect(dayKeyOf('2026-10-09', true, 'UTC')).toBe('2026-10-09');
    // UTC midnight written in another zone's offset is still the 9th.
    expect(dayKeyOf('2026-10-08T20:00:00-04:00', true, 'Europe/Paris')).toBe('2026-10-09');
    expect(dayKeyOf('2026-10-09T09:00:00+09:00', true, 'UTC')).toBe('2026-10-09');
    expect(dayKeyOf('2026-10-09T02:00:00Z', false, 'America/Los_Angeles')).toBe('2026-10-08');
  });

  it('does calendar arithmetic', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(isoWeekday('2026-10-08')).toBe(4);
    expect(startOfWeek('2026-10-08', 1)).toBe('2026-10-05');
    expect(startOfWeek('2026-10-08', 7)).toBe('2026-10-04');
  });

  it('builds instants from wall-clock times', () => {
    expect(zonedISO('2026-03-09', 9, 0, 'America/New_York')).toBe('2026-03-09T13:00:00.000Z');
    expect(zonedISO('2026-03-06', 9, 0, 'America/New_York')).toBe('2026-03-06T14:00:00.000Z');
  });
});

describe('formatting', () => {
  it('labels dates relative to today in the viewer zone', () => {
    const tz = 'America/New_York';
    expect(formatTaskDate('2026-10-08T00:00:00Z', true, tz, NOW)).toBe('Today');
    expect(formatTaskDate('2026-10-09T00:00:00Z', true, tz, NOW)).toBe('Tomorrow');
    expect(formatTaskDate('2026-10-12T00:00:00Z', true, tz, NOW)).toBe('Mon');
    expect(formatTaskDate('2026-11-20T00:00:00Z', true, tz, NOW)).toBe('Nov 20');
    expect(formatTaskDate('2027-01-02T00:00:00Z', true, tz, NOW)).toBe('Jan 2, 2027');
    expect(formatTaskDate('2026-10-09T19:30:00Z', false, tz, NOW)).toBe('Tomorrow, 3:30pm');
  });

  it('knows what is overdue', () => {
    const tz = 'America/New_York';
    expect(dueState('2026-10-07T00:00:00Z', true, false, tz, NOW)).toBe('overdue');
    expect(dueState('2026-10-07T00:00:00Z', true, true, tz, NOW)).toBe('later');
    expect(dueState('2026-10-08T00:00:00Z', true, false, tz, NOW)).toBe('today');
    expect(dueState('2026-10-08T14:00:00Z', false, false, tz, NOW)).toBe('overdue');
    expect(dueState('2026-10-10T00:00:00Z', true, false, tz, NOW)).toBe('soon');
  });

  it('parses durations', () => {
    expect(parseDuration('90')).toBe(90);
    expect(parseDuration('2h')).toBe(120);
    expect(parseDuration('1h30m')).toBe(90);
    expect(parseDuration('1.5h')).toBe(90);
    expect(parseDuration('1d')).toBe(480);
    expect(parseDuration('soon')).toBeNull();
  });
});
