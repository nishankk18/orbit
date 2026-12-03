import { describe, expect, it } from 'vitest';

import type { Notification } from '../../lib/types';
import { buildSentence, dayGroupOf, excerptOf, groupByDay, patchList, snoozeOptions, unreadDelta, visibleIn, wakeDelay, type SentenceEnv } from './model';

const NOW = new Date('2026-10-08T15:00:00Z'); // Thursday, 11am in New York
const TZ = 'America/New_York';

let seq = 0;
function notification(overrides: Partial<Notification> = {}): Notification {
  seq += 1;
  return {
    id: overrides.id ?? seq,
    workspace_id: 'ws',
    user_id: 'me',
    kind: 'assigned',
    actor_id: 'sam',
    task_id: 't1',
    comment_id: null,
    event_id: null,
    data: { title: 'Redesign onboarding', ref: 'ORB-12', list_id: 'l1', changes: {} },
    created_at: '2026-10-08T14:00:00Z',
    read_at: null,
    cleared_at: null,
    snoozed_until: null,
    ...overrides,
  };
}

const env: SentenceEnv = {
  actorName: (id) => (id === 'sam' ? 'Sam Lee' : 'Someone'),
  statusName: (id) => (id === 's-done' ? 'Done' : undefined),
  tz: TZ,
  now: NOW,
};

const text = (overrides: Partial<Notification>) => buildSentence(notification(overrides), env).text;

describe('buildSentence', () => {
  it('reads each kind as a sentence', () => {
    expect(text({ kind: 'mention' })).toBe('Sam Lee mentioned you in ORB-12 Redesign onboarding');
    expect(text({ kind: 'assigned' })).toBe('Sam Lee assigned you ORB-12 Redesign onboarding');
    expect(text({ kind: 'comment' })).toBe('Sam Lee commented on ORB-12 Redesign onboarding');
    expect(text({ kind: 'comment', actor_id: null, data: { title: 'Redesign onboarding', ref: 'ORB-12', changes: { automation: true } } })).toBe(
      'Orbit automation commented on ORB-12 Redesign onboarding',
    );
    expect(text({ kind: 'comment_assigned' })).toBe('Sam Lee assigned you a comment on ORB-12 Redesign onboarding');
    expect(text({ kind: 'something_new' })).toBe('Sam Lee updated ORB-12 Redesign onboarding');
  });

  it('names the new status', () => {
    const data = { title: 'Ship it', ref: 'ORB-3', changes: { status_id: { from: 's-todo', to: 's-done' } } };
    expect(text({ kind: 'status', data })).toBe('Sam Lee changed the status of ORB-3 Ship it to Done');
    expect(text({ kind: 'status', data: { ...data, changes: { status_id: { from: 'a', to: 'gone' } } } })).toBe('Sam Lee changed the status of ORB-3 Ship it');
  });

  it('describes due date changes relative to today', () => {
    const allDay = { title: 'Ship it', ref: 'ORB-3', changes: { due_at: { from: null, to: '2026-10-09T00:00:00+00:00' } } };
    expect(text({ kind: 'due_date', data: allDay })).toBe('Sam Lee changed the due date of ORB-3 Ship it to tomorrow');
    const timed = { ...allDay, changes: { due_at: { to: '2026-10-20T19:00:00+00:00' }, due_all_day: { from: true, to: false } } };
    expect(text({ kind: 'due_date', data: timed })).toBe('Sam Lee changed the due date of ORB-3 Ship it to Oct 20, 3pm');
    const cleared = { ...allDay, changes: { due_at: { from: '2026-10-09T00:00:00+00:00', to: null } } };
    expect(text({ kind: 'due_date', data: cleared })).toBe('Sam Lee removed the due date from ORB-3 Ship it');
  });

  it('describes priority changes', () => {
    expect(text({ kind: 'priority', data: { title: 'X', ref: 'ORB-1', changes: { priority: { from: 0, to: 1 } } } })).toBe('Sam Lee changed the priority of ORB-1 X to Urgent');
    expect(text({ kind: 'priority', data: { title: 'X', ref: 'ORB-1', changes: { priority: { from: 2, to: 0 } } } })).toBe('Sam Lee cleared the priority of ORB-1 X');
  });

  it('copes with missing data', () => {
    const s = buildSentence(notification({ actor_id: null, data: {} }), env);
    expect(s).toMatchObject({ actor: 'Someone', ref: '', title: 'Untitled task' });
    expect(s.text).toBe('Someone assigned you Untitled task');
  });
});

describe('excerptOf', () => {
  it('quotes comments only', () => {
    const data = { title: 'X', changes: { excerpt: '  Can you\n\nlook at this?  ' } };
    expect(excerptOf(notification({ kind: 'mention', data }))).toBe('Can you look at this?');
    expect(excerptOf(notification({ kind: 'status', data }))).toBe('');
    expect(excerptOf(notification({ kind: 'comment', data: { changes: {} } }))).toBe('');
  });
});

describe('day groups', () => {
  it('groups by the viewer calendar', () => {
    expect(dayGroupOf('2026-10-08T05:00:00Z', TZ, NOW, 1)).toBe('today'); // 1am NY
    expect(dayGroupOf('2026-10-08T03:00:00Z', TZ, NOW, 1)).toBe('yesterday'); // 11pm NY on the 7th
    expect(dayGroupOf('2026-10-05T12:00:00Z', TZ, NOW, 1)).toBe('week'); // Monday
    expect(dayGroupOf('2026-10-04T12:00:00Z', TZ, NOW, 1)).toBe('older'); // Sunday, last week
    expect(dayGroupOf('2026-10-04T12:00:00Z', TZ, NOW, 7)).toBe('week'); // weeks start on Sunday
    expect(dayGroupOf('2026-10-09T15:00:00Z', TZ, NOW, 1)).toBe('today'); // clock skew
  });

  it('keeps list order and merges runs', () => {
    const groups = groupByDay(
      [notification({ id: 1, created_at: '2026-10-08T14:00:00Z' }), notification({ id: 2, created_at: '2026-10-08T12:00:00Z' }), notification({ id: 3, created_at: '2026-10-07T12:00:00Z' }), notification({ id: 4, created_at: '2026-09-01T12:00:00Z' })],
      (n) => n.created_at,
      TZ,
      NOW,
      1,
    );
    expect(groups.map((g) => [g.label, g.items.map((n) => n.id)])).toEqual([
      ['Today', [1, 2]],
      ['Yesterday', [3]],
      ['Older', [4]],
    ]);
  });

  it('never splits a group when ids and timestamps disagree', () => {
    const groups = groupByDay(
      [notification({ id: 9, created_at: '2026-10-07T23:00:00Z' }), notification({ id: 8, created_at: '2026-10-08T14:00:00Z' }), notification({ id: 7, created_at: '2026-10-07T12:00:00Z' }), notification({ id: 6, created_at: '2026-10-08T13:00:00Z' })],
      (n) => n.created_at,
      TZ,
      NOW,
      1,
    );
    // 23:00Z on the 7th is 7pm in New York: yesterday. Today still comes first, once.
    expect(groups.map((g) => [g.key, g.items.map((n) => n.id)])).toEqual([
      ['today', [8, 6]],
      ['yesterday', [9, 7]],
    ]);
  });
});

describe('snoozeOptions', () => {
  it('uses wall-clock times in the viewer zone', () => {
    const [hour, tomorrow, monday] = snoozeOptions(NOW, TZ);
    expect(hour).toMatchObject({ until: '2026-10-08T16:00:00.000Z', hint: '12pm' });
    expect(tomorrow).toMatchObject({ until: '2026-10-09T13:00:00.000Z', hint: 'Fri 9am' });
    expect(monday).toMatchObject({ until: '2026-10-12T13:00:00.000Z', hint: 'Oct 12, 9am' });
  });

  it('never picks today for "next Monday"', () => {
    const mondayMorning = new Date('2026-10-12T12:00:00Z'); // Monday, 8am in New York
    expect(snoozeOptions(mondayMorning, TZ)[2]!.until).toBe('2026-10-19T13:00:00.000Z');
    const sunday = new Date('2026-10-11T15:00:00Z');
    expect(snoozeOptions(sunday, TZ)[2]!.until).toBe('2026-10-12T13:00:00.000Z');
  });
});

describe('wakeDelay', () => {
  it('waits until just after the snooze ends, never less than zero or past the timer ceiling', () => {
    const now = NOW.getTime();
    expect(wakeDelay('2026-10-08T16:00:00Z', now)).toBe(3_600_000 + 1000);
    expect(wakeDelay('2026-10-08T14:00:00Z', now)).toBe(1000);
    expect(wakeDelay('2027-10-08T15:00:00Z', now)).toBe(2 ** 31 - 1);
  });
});

describe('optimistic triage', () => {
  const unread = notification({ id: 10 });
  const read = notification({ id: 11, read_at: '2026-10-08T14:30:00Z' });
  const mention = notification({ id: 12, kind: 'mention' });
  const cleared = notification({ id: 13, cleared_at: '2026-10-08T14:30:00Z' });

  it('mirrors the server filters', () => {
    expect(visibleIn(unread, 'unread', NOW)).toBe(true);
    expect(visibleIn(read, 'unread', NOW)).toBe(false);
    expect(visibleIn(mention, 'mentions', NOW)).toBe(true);
    expect(visibleIn(unread, 'mentions', NOW)).toBe(false);
    expect(visibleIn(unread, 'assigned', NOW)).toBe(true);
    expect(visibleIn(cleared, 'all', NOW)).toBe(false);
    expect(visibleIn(cleared, 'cleared', NOW)).toBe(true);
    expect(visibleIn(notification({ snoozed_until: '2026-10-09T13:00:00Z' }), 'all', NOW)).toBe(false);
    expect(visibleIn(notification({ snoozed_until: '2026-10-08T13:00:00Z' }), 'all', NOW)).toBe(true);
  });

  it('updates rows and drops the ones that leave the list', () => {
    const list = [unread, read, mention];
    const marked = patchList(list, [10], { read_at: '2026-10-08T15:00:00Z' }, 'all', NOW);
    expect(marked.map((n) => n.id)).toEqual([10, 11, 12]);
    expect(marked[0]!.read_at).toBe('2026-10-08T15:00:00Z');
    expect(marked[1]).toBe(read);
    expect(patchList(list, [10], { read_at: '2026-10-08T15:00:00Z' }, 'unread', NOW).map((n) => n.id)).toEqual([11, 12]);
    expect(patchList(list, [10, 12], { cleared_at: '2026-10-08T15:00:00Z' }, 'all', NOW).map((n) => n.id)).toEqual([11]);
    expect(patchList(list, [11], { snoozed_until: '2026-10-09T13:00:00Z' }, 'all', NOW).map((n) => n.id)).toEqual([10, 12]);
    expect(patchList([cleared], [13], { cleared_at: null }, 'cleared', NOW)).toEqual([]);
  });

  it('moves the unread count the way the badge counts', () => {
    expect(unreadDelta([unread, read], { read_at: '2026-10-08T15:00:00Z' })).toBe(-1);
    expect(unreadDelta([read], { read_at: null })).toBe(1);
    expect(unreadDelta([unread, mention], { cleared_at: '2026-10-08T15:00:00Z' })).toBe(-2);
    expect(unreadDelta([notification({ cleared_at: '2026-10-08T14:30:00Z' })], { cleared_at: null })).toBe(1);
  });

  it('takes a snoozed notification off the badge until it wakes, as useUnreadCount() does', () => {
    // Regression: snoozing used to leave the badge alone until the server count came back lower.
    expect(unreadDelta([unread], { snoozed_until: '2026-10-09T13:00:00Z' }, NOW)).toBe(-1);
    expect(unreadDelta([read], { snoozed_until: '2026-10-09T13:00:00Z' }, NOW)).toBe(0);
    // Undoing the snooze puts it back; a snooze already over counts as awake.
    expect(unreadDelta([notification({ snoozed_until: '2026-10-09T13:00:00Z' })], { snoozed_until: null }, NOW)).toBe(1);
    expect(unreadDelta([unread], { snoozed_until: '2026-10-08T14:00:00Z' }, NOW)).toBe(0);
  });
});
