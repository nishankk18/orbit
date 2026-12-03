import { describe, expect, it } from 'vitest';

import { describeRecurrence, nextOccurrence, upcoming } from './recurrence';
import type { Recurrence } from './types';

const rule = (r: Partial<Recurrence>): Recurrence => ({ freq: 'week', interval: 1, mode: 'on_complete', ...r });

// The same cases as supabase/tests/database/recurrence.test.sql, so the preview and the database agree.
const cases: [string, Partial<Recurrence>, string, boolean, string][] = [
  ['daily', { freq: 'day' }, '2026-10-08T00:00:00.000Z', true, '2026-10-09T00:00:00.000Z'],
  ['every 3 days', { freq: 'day', interval: 3 }, '2026-10-30T00:00:00.000Z', true, '2026-11-02T00:00:00.000Z'],
  ['weekly', { freq: 'week' }, '2026-10-08T00:00:00.000Z', true, '2026-10-15T00:00:00.000Z'],
  ['mon and thu from a monday', { freq: 'week', weekdays: [1, 4] }, '2026-10-05T00:00:00.000Z', true, '2026-10-08T00:00:00.000Z'],
  ['mon and thu from a thursday', { freq: 'week', weekdays: [1, 4] }, '2026-10-08T00:00:00.000Z', true, '2026-10-12T00:00:00.000Z'],
  ['every other week on monday', { freq: 'week', interval: 2, weekdays: [1] }, '2026-10-05T00:00:00.000Z', true, '2026-10-19T00:00:00.000Z'],
  ['monthly on the 31st clamps', { freq: 'month', monthday: 31 }, '2026-01-31T00:00:00.000Z', true, '2026-02-28T00:00:00.000Z'],
  ['monthly on the 31st recovers', { freq: 'month', monthday: 31 }, '2026-02-28T00:00:00.000Z', true, '2026-03-31T00:00:00.000Z'],
  ['monthly on the last day', { freq: 'month', monthday: -1 }, '2026-04-30T00:00:00.000Z', true, '2026-05-31T00:00:00.000Z'],
  ['second tuesday', { freq: 'month', nth: { n: 2, weekday: 2 } }, '2026-10-13T00:00:00.000Z', true, '2026-11-10T00:00:00.000Z'],
  ['last friday', { freq: 'month', nth: { n: -1, weekday: 5 } }, '2026-10-30T00:00:00.000Z', true, '2026-11-27T00:00:00.000Z'],
  ['yearly from a leap day', { freq: 'year' }, '2028-02-29T00:00:00.000Z', true, '2029-02-28T00:00:00.000Z'],
  // 9am New York stays 9am across the November DST change (EDT -4 → EST -5).
  ['9am across DST', { freq: 'week', tz: 'America/New_York' }, '2026-10-30T13:00:00.000Z', false, '2026-11-06T14:00:00.000Z'],
  ['9am Sydney across DST', { freq: 'day', tz: 'Australia/Sydney' }, '2026-10-02T23:00:00.000Z', false, '2026-10-03T22:00:00.000Z'],
];

describe('nextOccurrence', () => {
  for (const [name, r, base, allDay, expected] of cases) {
    it(name, () => {
      expect(nextOccurrence(rule(r), base, allDay)).toBe(expected);
    });
  }

  it('previews several dates and stops at until', () => {
    const r = rule({ freq: 'day', until: '2026-10-10T00:00:00.000Z' });
    expect(upcoming(r, '2026-10-08T00:00:00.000Z', true, 5)).toEqual(['2026-10-09T00:00:00.000Z', '2026-10-10T00:00:00.000Z']);
  });
});

describe('describeRecurrence', () => {
  it('reads like a person wrote it', () => {
    expect(describeRecurrence(rule({ freq: 'day' }))).toBe('Daily');
    expect(describeRecurrence(rule({ weekdays: [1, 2, 3, 4, 5] }))).toBe('Every weekday');
    expect(describeRecurrence(rule({ interval: 2, weekdays: [4, 1] }))).toBe('Every 2 weeks on Mon, Thu');
    expect(describeRecurrence(rule({ freq: 'month', monthday: 1 }))).toBe('Every month on the 1st');
    expect(describeRecurrence(rule({ freq: 'month', nth: { n: -1, weekday: 5 } }))).toBe('Every month on the last Friday');
    expect(describeRecurrence(rule({ freq: 'year', mode: 'on_schedule' }))).toBe('Every year (on schedule)');
  });
});
