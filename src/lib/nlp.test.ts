import { describe, expect, it } from 'vitest';

import { parseQuickAdd, type QuickAddContext } from './nlp';

// Thursday 8 October 2026, 11am in New York.
const ctx: QuickAddContext = {
  now: new Date('2026-10-08T15:00:00Z'),
  tz: 'America/New_York',
  me: 'u-alex',
  members: [
    { id: 'u-alex', name: 'Alex Rivera', email: 'alex@orbit.test' },
    { id: 'u-sam', name: 'Sam Lee', email: 'sam@orbit.test' },
    { id: 'u-samira', name: 'Samira Khan', email: 'samira@orbit.test' },
  ],
  tags: [{ id: 't-billing', name: 'billing' }],
};

describe('parseQuickAdd', () => {
  it('pulls everything out of the title', () => {
    const r = parseQuickAdd('Send invoice to Northwind tomorrow 3pm !high @sam #billing #q4 ~30m', ctx);
    expect(r.title).toBe('Send invoice to Northwind');
    expect(r.dueAt).toBe('2026-10-09T19:00:00.000Z');
    expect(r.dueAllDay).toBe(false);
    expect(r.priority).toBe(2);
    expect(r.assigneeIds).toEqual(['u-sam']);
    expect(r.tagIds).toEqual(['t-billing']);
    expect(r.newTags).toEqual(['q4']);
    expect(r.estimateMin).toBe(30);
    expect(r.tokens.map((t) => t.kind)).toEqual(['date', 'priority', 'assignee', 'tag', 'tag', 'estimate']);
  });

  it('makes all-day dates when no time is given', () => {
    const r = parseQuickAdd('Ship release notes by friday', ctx);
    expect(r.title).toBe('Ship release notes');
    expect(r.dueAt).toBe('2026-10-09T00:00:00.000Z');
    expect(r.dueAllDay).toBe(true);
  });

  it('reads ranges as start and due', () => {
    const r = parseQuickAdd('Offsite from monday to friday next week', ctx);
    expect(r.title).toBe('Offsite');
    expect(r.startAt).toBe('2026-10-12T00:00:00.000Z');
    expect(r.dueAt).toBe('2026-10-16T00:00:00.000Z');
  });

  it('understands recurrence and starts on the first occurrence', () => {
    const weekly = parseQuickAdd('Team sync every monday and thursday', ctx);
    expect(weekly.title).toBe('Team sync');
    expect(weekly.recurrence).toMatchObject({ freq: 'week', weekdays: [1, 4] });
    expect(weekly.dueAt).toBe('2026-10-08T00:00:00.000Z');

    const monthly = parseQuickAdd('Pay rent every month on the 1st', ctx);
    expect(monthly.recurrence).toMatchObject({ freq: 'month', monthday: 1 });
    expect(monthly.dueAt).toBe('2026-11-01T00:00:00.000Z');

    expect(parseQuickAdd('Review every other week', ctx).recurrence).toMatchObject({ freq: 'week', interval: 2 });
    expect(parseQuickAdd('Standup every weekday', ctx).recurrence).toMatchObject({ weekdays: [1, 2, 3, 4, 5] });
    expect(parseQuickAdd('Board meeting every last friday', ctx).recurrence).toMatchObject({ freq: 'month', nth: { n: -1, weekday: 5 } });
    expect(parseQuickAdd('Backups daily', ctx).recurrence).toMatchObject({ freq: 'day' });
  });

  it('keeps ambiguous handles and ignored tokens as text', () => {
    const r = parseQuickAdd('Lunch with @sa', ctx);
    expect(r.assigneeIds).toEqual([]);
    expect(r.title).toBe('Lunch with @sa');
    expect(parseQuickAdd('Assign to @me', ctx).assigneeIds).toEqual(['u-alex']);
    const ignored = parseQuickAdd('Read chapter tomorrow', ctx, new Set(['tomorrow']));
    expect(ignored.title).toBe('Read chapter tomorrow');
    expect(ignored.dueAt).toBeUndefined();
  });

  it('does not treat bare numbers or "May" as dates', () => {
    expect(parseQuickAdd('Ask May about 3 invoices', ctx).dueAt).toBeUndefined();
  });
});
