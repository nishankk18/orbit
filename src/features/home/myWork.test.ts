import { describe, expect, it } from 'vitest';

import { status, task } from '../../test/fixtures';
import { agenda, buildMyWork, completeStatus, firstName, greetingFor, isMine, longDate, openCount, reopenStatus, scanListIds, sectionOf, sortByDue, summarize, workLine } from './myWork';

const NOW = new Date('2026-10-08T15:00:00Z'); // Thursday, 11am in New York
const TZ = 'America/New_York';

const due = (iso: string, allDay = true) => ({ due_at: iso, due_all_day: allDay });

describe('sectionOf', () => {
  it('sorts open tasks by when they are due, in the viewer zone', () => {
    expect(sectionOf(task(due('2026-10-07T00:00:00Z')), TZ, NOW)).toBe('overdue');
    expect(sectionOf(task(due('2026-10-08T00:00:00Z')), TZ, NOW)).toBe('today');
    expect(sectionOf(task(due('2026-10-09T00:00:00Z')), TZ, NOW)).toBe('next7');
    expect(sectionOf(task(due('2026-10-15T00:00:00Z')), TZ, NOW)).toBe('next7');
    expect(sectionOf(task(due('2026-10-16T00:00:00Z')), TZ, NOW)).toBe('later');
    expect(sectionOf(task(), TZ, NOW)).toBe('none');
  });

  it('treats a timed task earlier today as overdue and a later one as today', () => {
    expect(sectionOf(task(due('2026-10-08T13:00:00Z', false)), TZ, NOW)).toBe('overdue'); // 9am NY
    expect(sectionOf(task(due('2026-10-08T20:00:00Z', false)), TZ, NOW)).toBe('today'); // 4pm NY
    // 11pm NY on the 8th is the 9th in UTC, but still today for this viewer.
    expect(sectionOf(task(due('2026-10-09T03:00:00Z', false)), TZ, NOW)).toBe('today');
  });

  it('keeps closed tasks for a week, then drops them', () => {
    expect(sectionOf(task({ status_category: 'done', completed_at: '2026-10-03T12:00:00Z' }), TZ, NOW)).toBe('done');
    expect(sectionOf(task({ status_category: 'closed', completed_at: '2026-09-30T12:00:00Z' }), TZ, NOW)).toBeNull();
    expect(sectionOf(task({ status_category: 'done', completed_at: null, updated_at: '2026-10-07T12:00:00Z' }), TZ, NOW)).toBe('done');
    // A done task is never overdue.
    expect(sectionOf(task({ status_category: 'done', completed_at: '2026-10-08T12:00:00Z', ...due('2026-10-01T00:00:00Z') }), TZ, NOW)).toBe('done');
  });
});

describe('isMine', () => {
  it('needs me among the assignees, and a live task', () => {
    expect(isMine(task({ assignee_ids: ['me', 'sam'] }), 'me')).toBe(true);
    expect(isMine(task({ assignee_ids: ['sam'] }), 'me')).toBe(false);
    expect(isMine(task({ assignee_ids: ['me'], archived_at: '2026-10-01T00:00:00Z' }), 'me')).toBe(false);
    expect(isMine(task({ assignee_ids: ['me'], deleted_at: '2026-10-01T00:00:00Z' }), 'me')).toBe(false);
  });
});

describe('buildMyWork', () => {
  it('orders by day, all-day before timed, then time, then priority', () => {
    const a = task({ id: 'a', ...due('2026-10-10T00:00:00Z'), priority: 3 });
    const b = task({ id: 'b', ...due('2026-10-10T00:00:00Z'), priority: 1 });
    const c = task({ id: 'c', ...due('2026-10-10T14:00:00Z', false) });
    const d = task({ id: 'd', ...due('2026-10-10T13:00:00Z', false) });
    const e = task({ id: 'e', ...due('2026-10-09T00:00:00Z') });
    expect(sortByDue([a, b, c, d, e], TZ).map((t) => t.id)).toEqual(['e', 'b', 'a', 'd', 'c']);
  });

  it('puts undated tasks in priority order, no priority last', () => {
    const work = buildMyWork(
      [task({ id: 'x', priority: 0 }), task({ id: 'y', priority: 4 }), task({ id: 'z', priority: 1 })],
      TZ,
      NOW,
    );
    expect(work.none.map((t) => t.id)).toEqual(['z', 'y', 'x']);
  });

  it('lists recently done tasks newest first and counts only open ones', () => {
    const work = buildMyWork(
      [
        task({ id: 'old', status_category: 'done', completed_at: '2026-10-05T00:00:00Z' }),
        task({ id: 'new', status_category: 'done', completed_at: '2026-10-08T00:00:00Z' }),
        task({ id: 'open', ...due('2026-10-08T00:00:00Z') }),
      ],
      TZ,
      NOW,
    );
    expect(work.done.map((t) => t.id)).toEqual(['new', 'old']);
    expect(openCount(work)).toBe(1);
  });
});

describe('summary and agenda', () => {
  const work = buildMyWork(
    [
      task({ id: 'late', ...due('2026-10-06T00:00:00Z') }),
      task({ id: 'today', ...due('2026-10-08T00:00:00Z') }),
      task({ id: 'sat', ...due('2026-10-10T00:00:00Z') }),
      task({ id: 'sun', ...due('2026-10-11T18:00:00Z', false) }),
      task({ id: 'mon', ...due('2026-10-12T00:00:00Z') }),
      task({ id: 'far', ...due('2026-11-01T00:00:00Z') }),
    ],
    TZ,
    NOW,
  );

  it('counts this week up to the end of the viewer week', () => {
    expect(summarize(work, TZ, NOW, 1)).toEqual({ overdue: 1, today: 1, thisWeek: 3 }); // Mon-Sun week
    expect(summarize(work, TZ, NOW, 7)).toEqual({ overdue: 1, today: 1, thisWeek: 2 }); // Sun-Sat week
  });

  it('sums the day up in a line', () => {
    expect(workLine({ overdue: 1, today: 2, thisWeek: 3 }, 6)).toBe('2 due today and 1 overdue.');
    expect(workLine({ overdue: 1, today: 0, thisWeek: 0 }, 1)).toBe('1 overdue.');
    expect(workLine({ overdue: 0, today: 0, thisWeek: 0 }, 1)).toBe('Nothing due today · 1 open task.');
    expect(workLine({ overdue: 0, today: 0, thisWeek: 0 }, 0)).toBe('Nothing assigned to you is open.');
  });

  it('builds the next seven days with their tasks', () => {
    const days = agenda(work, TZ, NOW);
    expect(days).toHaveLength(7);
    expect(days[0]).toMatchObject({ key: '2026-10-08', weekday: 'Thu', weekdayLong: 'Thursday', label: 'Oct 8', date: 8, isToday: true });
    expect(days.map((d) => d.tasks.map((t) => t.id))).toEqual([['today'], [], ['sat'], ['sun'], ['mon'], [], []]);
  });

  it('keeps work due earlier today on today, all-day first, and leaves older overdue work off the strip', () => {
    const w = buildMyWork(
      [
        task({ id: 'late', ...due('2026-10-06T00:00:00Z') }),
        task({ id: 'nine', ...due('2026-10-08T13:00:00Z', false) }), // 9am NY: overdue by now
        task({ id: 'four', ...due('2026-10-08T20:00:00Z', false) }),
        task({ id: 'allday', ...due('2026-10-08T00:00:00Z') }),
      ],
      TZ,
      NOW,
    );
    expect(w.overdue.map((t) => t.id)).toEqual(['late', 'nine']);
    expect(agenda(w, TZ, NOW)[0]!.tasks.map((t) => t.id)).toEqual(['allday', 'nine', 'four']);
  });
});

describe('scanListIds', () => {
  // A fake server: rows sorted by list id, `after` exclusive, at most `size` rows per page.
  const server = (lists: Record<string, number>, size: number) => {
    const rows = Object.entries(lists)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .flatMap(([id, n]) => Array.from({ length: n }, () => ({ list_id: id })));
    const calls: (string | null)[] = [];
    const fetchPage = async (after: string | null) => {
      calls.push(after);
      return rows.filter((r) => after === null || r.list_id > after).slice(0, size);
    };
    return { fetchPage, calls };
  };

  it('finds every list past the row cap, skipping the rest of a big list', async () => {
    const { fetchPage, calls } = server({ b: 2500, a: 3, c: 1, d: 4 }, 1000);
    expect(await scanListIds(fetchPage, 1000, 25)).toEqual(['a', 'b', 'c', 'd']);
    expect(calls).toEqual([null, 'b']);
  });

  it('stops after one short page, and at the page limit', async () => {
    const small = server({ x: 2, y: 1 }, 1000);
    expect(await scanListIds(small.fetchPage, 1000, 25)).toEqual(['x', 'y']);
    expect(small.calls).toHaveLength(1);
    const capped = server({ a: 5, b: 5, c: 5 }, 5);
    expect(await scanListIds(capped.fetchPage, 5, 2)).toEqual(['a', 'b']);
  });
});

describe('statuses', () => {
  const statuses = [status('t', 'To do', 'todo', 'a'), status('p', 'In progress', 'active', 'b'), status('c', 'Closed', 'closed', 'd'), status('d', 'Done', 'done', 'c')];

  it('completes to the first done status and reopens to the first to-do one', () => {
    expect(completeStatus(statuses)?.id).toBe('d');
    expect(completeStatus(statuses.filter((s) => s.category !== 'done'))?.id).toBe('c');
    expect(reopenStatus(statuses)?.id).toBe('t');
    expect(reopenStatus([])).toBeUndefined();
  });
});

describe('greeting', () => {
  it('follows the time of day', () => {
    expect(greetingFor(4)).toBe('Good evening');
    expect(greetingFor(5)).toBe('Good morning');
    expect(greetingFor(12)).toBe('Good afternoon');
    expect(greetingFor(17)).toBe('Good evening');
  });

  it('formats the date and the first name', () => {
    expect(longDate('2026-10-08')).toBe('Thursday, Oct 8');
    expect(firstName('Alex Morgan')).toBe('Alex');
    expect(firstName('  sam@orbit.test ')).toBe('sam');
    expect(firstName('')).toBe('');
  });
});
