import { describe, expect, it } from 'vitest';

import { field } from '../../test/fixtures';
import type { ActivityEvent, CustomField } from '../../lib/types';
import { buildFeed, buildThreads, changePhrases, describeEvent, describeGroup, groupReactions, joinPhrases, listOf, type ActivityLookups, type EventLike } from './activityText';

const fields: CustomField[] = [
  field({ id: 'f-effort', type: 'dropdown', name: 'Effort', config: { options: [{ id: 'o-l', label: 'Large', color: '#f00' }, { id: 'o-m', label: 'Medium', color: '#0f0' }] } }),
  field({ id: 'f-est', type: 'number', name: 'Estimate', config: { decimals: 1 } }),
  field({ id: 'f-ok', type: 'checkbox', name: 'Approved' }),
  field({ id: 'f-rev', type: 'people', name: 'Reviewers' }),
  field({ id: 'f-notes', type: 'long_text', name: 'Notes' }),
  field({ id: 'f-launch', type: 'date', name: 'Launch' }),
  field({ id: 'f-site', type: 'url', name: 'Website' }),
  field({ id: 'f-q', type: 'rating', name: 'Quality', config: { max: 5 } }),
  field({ id: 'f-labels', type: 'labels', name: 'Labels', config: { options: [{ id: 'x-urgent', label: 'Urgent', color: '#f00' }] } }),
  field({ id: 'f-rel', type: 'relationship', name: 'Related' }),
  field({ id: 'f-calc', type: 'formula', name: 'Score', config: { expression: '1' } }),
];

const l: ActivityLookups = {
  tz: 'America/New_York',
  now: new Date('2026-10-08T12:00:00Z'),
  me: 'u-me',
  statuses: new Map([
    ['s-todo', { name: 'To do', category: 'todo' as const }],
    ['s-prog', { name: 'In progress', category: 'active' as const }],
    ['s-done', { name: 'Complete', category: 'done' as const }],
    ['s-closed', { name: 'Closed', category: 'closed' as const }],
    ['s-todo-other', { name: 'To Do', category: 'todo' as const }],
  ]),
  people: new Map([
    ['u-sam', { display_name: 'Sam Lee' }],
    ['u-alex', { display_name: 'Alex Kim' }],
    ['u-me', { display_name: 'Jordan Diaz' }],
    ['u-casey', { display_name: 'Casey Fox' }],
  ]),
  lists: new Map([['l-bugs', { name: 'Bugs' }]]),
  tags: new Map([
    ['g-fe', { name: 'frontend' }],
    ['g-api', { name: 'api' }],
  ]),
  fields: new Map(fields.map((f) => [f.id, f])),
  groups: new Map([['grp-1', { name: 'Backlog' }]]),
  tasks: new Map([
    ['t-parent', { title: 'Fix login' }],
    ['t-other', { title: 'Ship billing' }],
  ]),
};

const upd = (changes: Record<string, unknown>, actor: string | null = 'u-sam'): EventLike => ({ verb: 'updated', changes, actor_id: actor });
const say = (changes: Record<string, unknown>, actor?: string | null) => describeEvent(upd(changes, actor), l);

describe('status', () => {
  it('names both statuses', () => {
    expect(say({ status_id: { from: 's-todo', to: 's-prog' } })).toBe('changed status from To do to In progress');
  });
  it('reads finishing as completing (or closing)', () => {
    expect(say({ status_id: { from: 's-prog', to: 's-done' } })).toBe('completed this task');
    expect(say({ status_id: { from: 's-todo', to: 's-closed' } })).toBe('closed this task');
  });
  it('treats reopening and done-to-closed as ordinary changes', () => {
    expect(say({ status_id: { from: 's-done', to: 's-prog' } })).toBe('changed status from Complete to In progress');
    expect(say({ status_id: { from: 's-done', to: 's-closed' } })).toBe('changed status from Complete to Closed');
  });
  it('handles missing and deleted statuses', () => {
    expect(say({ status_id: { from: null, to: 's-todo' } })).toBe('set status to To do');
    expect(say({ status_id: { from: 's-gone', to: 's-prog' } })).toBe('changed status to In progress');
    expect(say({ status_id: { from: 's-todo', to: 's-gone' } })).toBe('changed the status');
    expect(say({ status_id: { from: 's-todo', to: null } })).toBe('cleared the status');
  });
});

describe('dates', () => {
  it('sets and removes all-day due dates', () => {
    expect(say({ due_at: { from: null, to: '2026-10-12T00:00:00+00:00' } })).toBe('set the due date to Oct 12');
    expect(say({ due_at: { from: '2026-10-12T00:00:00+00:00', to: null } })).toBe('removed the due date');
  });
  it('shows both days on a change', () => {
    expect(say({ due_at: { from: '2026-10-12T00:00:00Z', to: '2026-10-14T00:00:00Z' } })).toBe('changed the due date from Oct 12 to Oct 14');
  });
  it('shows timed dates in the viewer zone', () => {
    expect(say({ due_at: { from: null, to: '2026-10-12T19:30:00+00:00' }, due_all_day: { from: true, to: false } })).toBe('set the due date to Oct 12 at 3:30pm');
  });
  it('trusts the all-day flag over the time of day', () => {
    // Midnight UTC, but explicitly timed: 8pm the evening before in New York.
    expect(say({ due_at: { from: null, to: '2026-10-12T00:00:00Z' }, due_all_day: { from: true, to: false } })).toBe('set the due date to Oct 11 at 8pm');
  });
  it('adds the year outside the current one', () => {
    expect(say({ start_at: { from: null, to: '2027-01-05T00:00:00Z' } })).toBe('set the start date to Jan 5, 2027');
  });
  it('ignores a flag flip that leaves the day unchanged', () => {
    expect(say({ due_all_day: { from: true, to: false } })).toBeNull();
  });
  it('says nothing when a date moves within the same displayed day', () => {
    expect(say({ due_at: { from: '2026-10-12T00:00:00Z', to: '2026-10-12T00:00:00.000Z' } })).toBeNull();
  });
  it('reads timed changes with both times', () => {
    expect(say({ due_at: { from: '2026-10-12T14:00:00Z', to: '2026-10-12T19:30:00Z' }, due_all_day: { from: false, to: false } })).toBe('changed the due date from Oct 12 at 10am to Oct 12 at 3:30pm');
  });
});

describe('people', () => {
  it('assigns and unassigns by name', () => {
    expect(say({ assignee_ids: { from: [], to: ['u-sam'] } }, 'u-alex')).toBe('assigned Sam Lee');
    expect(say({ assignee_ids: { from: ['u-alex'], to: [] } })).toBe('unassigned Alex Kim');
    expect(say({ assignee_ids: { from: ['u-alex'], to: ['u-casey'] } })).toBe('assigned Casey Fox and unassigned Alex Kim');
  });
  it('speaks to the viewer and about the actor', () => {
    expect(say({ assignee_ids: { from: [], to: ['u-sam'] } }, 'u-sam')).toBe('assigned themselves');
    expect(say({ assignee_ids: { from: [], to: ['u-me'] } }, 'u-me')).toBe('assigned yourself');
    expect(say({ assignee_ids: { from: [], to: ['u-me'] } }, 'u-sam')).toBe('assigned you');
  });
  it('lists several people and survives former members', () => {
    expect(say({ assignee_ids: { from: [], to: ['u-alex', 'u-casey', 'u-gone'] } })).toBe('assigned Alex Kim, Casey Fox and a former member');
  });
});

describe('other built-in fields', () => {
  it('priority', () => {
    expect(say({ priority: { from: 0, to: 2 } })).toBe('set priority to High');
    expect(say({ priority: { from: 3, to: 2 } })).toBe('changed priority to High');
    expect(say({ priority: { from: 1, to: 0 } })).toBe('removed the priority');
  });
  it('title', () => {
    expect(say({ title: { from: 'Old', to: 'New name' } })).toBe('renamed the task to “New name”');
    expect(say({ title: { from: 'Old', to: 'x'.repeat(100) } })).toMatch(/^renamed the task to “x{59}…”$/);
  });
  it('list, group and parent', () => {
    expect(say({ list_id: { from: 'l-a', to: 'l-bugs' } })).toBe('moved this task to Bugs');
    expect(say({ list_id: { from: 'l-a', to: 'l-unknown' } })).toBe('moved this task to another list');
    expect(say({ group_id: { from: null, to: 'grp-1' } })).toBe('moved this task to the Backlog group');
    expect(say({ group_id: { from: 'grp-1', to: null } })).toBe('removed this task from its group');
    // Changing lists clears the group and parent by itself; only the move is news.
    expect(say({ list_id: { from: 'l-a', to: 'l-bugs' }, group_id: { from: 'grp-1', to: null }, parent_id: { from: 't-parent', to: null } })).toBe('moved this task to Bugs');
    expect(say({ parent_id: { from: null, to: 't-parent' } })).toBe('made this a subtask of “Fix login”');
    expect(say({ parent_id: { from: null, to: 't-unknown' } })).toBe('made this a subtask');
    expect(say({ parent_id: { from: 't-parent', to: 't-other' } })).toBe('moved this subtask under “Ship billing”');
    expect(say({ parent_id: { from: 't-parent', to: null } })).toBe('made this a standalone task');
  });
  it('tags', () => {
    expect(say({ tag_ids: { from: [], to: ['g-fe'] } })).toBe('added tag frontend');
    expect(say({ tag_ids: { from: [], to: ['g-fe', 'g-api'] } })).toBe('added tags frontend and api');
    expect(say({ tag_ids: { from: ['g-fe', 'g-old'], to: [] } })).toBe('removed tags frontend and a deleted tag');
  });
  it('estimate and points', () => {
    expect(say({ estimate_min: { from: null, to: 90 } })).toBe('set the time estimate to 1h 30m');
    expect(say({ estimate_min: { from: 60, to: null } })).toBe('removed the time estimate');
    expect(say({ points: { from: 2, to: 3 } })).toBe('changed the points from 2 to 3');
  });
  it('archive, trash and description', () => {
    expect(say({ archived_at: { from: null, to: '2026-10-08T10:00:00Z' } })).toBe('archived this task');
    expect(say({ archived_at: { from: '2026-10-08T10:00:00Z', to: null } })).toBe('unarchived this task');
    expect(say({ deleted_at: { from: null, to: '2026-10-08T10:00:00Z' } })).toBe('moved this task to Trash');
    expect(say({ deleted_at: { from: '2026-10-08T10:00:00Z', to: null } })).toBe('restored this task');
    expect(say({ description: { changed: true } })).toBe('updated the description');
  });
  it('recurrence', () => {
    const weekly = { freq: 'week', interval: 1, weekdays: [1, 3], mode: 'on_complete' };
    expect(say({ recurrence: { from: null, to: weekly } })).toBe('set this task to repeat every week on Mon, Wed');
    expect(say({ recurrence: { from: { freq: 'day', interval: 1, mode: 'on_complete' }, to: { freq: 'day', interval: 2, mode: 'on_complete' } } })).toBe('changed the repeat to every 2 days');
    expect(say({ recurrence: { from: weekly, to: { ...weekly, spawned: true } } })).toBeNull();
    expect(say({ recurrence: { from: weekly, to: null } })).toBe('stopped this task repeating');
  });
});

describe('custom fields', () => {
  it('dropdowns', () => {
    expect(say({ 'custom.f-effort': { from: null, to: 'o-l' } })).toBe('set Effort to Large');
    expect(say({ 'custom.f-effort': { from: 'o-m', to: 'o-l' } })).toBe('changed Effort from Medium to Large');
    expect(say({ 'custom.f-effort': { from: 'o-m', to: null } })).toBe('cleared Effort');
  });
  it('numbers, ratings, dates and links', () => {
    expect(say({ 'custom.f-est': { from: null, to: 3.5 } })).toBe('set Estimate to 3.5');
    expect(say({ 'custom.f-q': { from: null, to: 4 } })).toBe('set Quality to 4/5');
    expect(say({ 'custom.f-launch': { from: null, to: { at: '2026-10-20T00:00:00.000Z', allDay: true } } })).toBe('set Launch to Oct 20');
    expect(say({ 'custom.f-site': { from: 'a.com', to: 'example.com' } })).toBe('changed Website to example.com');
  });
  it('checkboxes, long text, people and labels', () => {
    expect(say({ 'custom.f-ok': { from: null, to: true } })).toBe('checked Approved');
    expect(say({ 'custom.f-ok': { from: true, to: false } })).toBe('unchecked Approved');
    expect(say({ 'custom.f-notes': { from: 'a', to: 'b' } })).toBe('updated Notes');
    expect(say({ 'custom.f-rev': { from: [], to: ['u-sam'] } }, 'u-alex')).toBe('added Sam Lee to Reviewers');
    expect(say({ 'custom.f-rev': { from: ['u-sam', 'u-alex'], to: ['u-alex'] } })).toBe('removed themselves from Reviewers');
    expect(say({ 'custom.f-labels': { from: null, to: ['x-urgent'] } })).toBe('added Urgent to Labels');
    expect(say({ 'custom.f-rel': { from: ['a'], to: ['a', 'b', 'c'] } })).toBe('added 2 tasks to Related');
  });
  it('unknown and computed fields', () => {
    expect(say({ 'custom.f-gone': { from: null, to: 1 } })).toBe('updated a custom field');
    expect(say({ 'custom.f-calc': { from: 1, to: 2 } })).toBeNull();
  });
});

describe('other verbs', () => {
  it('created', () => {
    expect(describeEvent({ verb: 'created', actor_id: 'u-sam', changes: { title: 'A', parent_id: null, assignee_ids: [], status_id: 's-todo' } }, l)).toBe('created this task');
    expect(describeEvent({ verb: 'created', actor_id: 'u-sam', changes: { title: 'A', parent_id: 't-parent', assignee_ids: ['u-alex'] } }, l)).toBe('created this subtask and assigned Alex Kim');
  });
  it('attachments, links and comments', () => {
    expect(describeEvent({ verb: 'attached', actor_id: 'u-sam', changes: { name: 'spec.pdf', mime: 'application/pdf', size: 10 } }, l)).toBe('attached spec.pdf');
    expect(describeEvent({ verb: 'linked', actor_id: 'u-sam', changes: { kind: 'blocks', to_task_id: 't-unknown' } }, l)).toBe('added a dependency');
    expect(describeEvent({ verb: 'linked', actor_id: 'u-sam', changes: { kind: 'blocks', to_task_id: 't-other' } }, l)).toBe('marked this as blocking “Ship billing”');
    expect(describeEvent({ verb: 'linked', actor_id: 'u-sam', changes: { kind: 'relates', to_task_id: 't-other' } }, l)).toBe('linked “Ship billing”');
    expect(describeEvent({ verb: 'unlinked', actor_id: 'u-sam', changes: { kind: 'blocks', to_task_id: 't-unknown' } }, l)).toBe('removed a dependency');
    expect(describeEvent({ verb: 'unlinked', actor_id: 'u-sam', changes: { kind: 'relates', to_task_id: 't-other' } }, l)).toBe('unlinked “Ship billing”');
    expect(describeEvent({ verb: 'commented', actor_id: 'u-sam', changes: { parent_id: null } }, l)).toBe('commented');
  });
  it('dependencies seen from the waiting task', () => {
    expect(describeEvent({ verb: 'linked', actor_id: 'u-sam', changes: { kind: 'blocks', from_task_id: 't-other' } }, l)).toBe('marked this as waiting on “Ship billing”');
    expect(describeEvent({ verb: 'linked', actor_id: 'u-sam', changes: { kind: 'blocks', from_task_id: 't-unknown' } }, l)).toBe('added a dependency');
    expect(describeEvent({ verb: 'unlinked', actor_id: 'u-sam', changes: { kind: 'blocks', from_task_id: 't-other' } }, l)).toBe('removed the dependency on “Ship billing”');
    expect(describeEvent({ verb: 'unlinked', actor_id: 'u-sam', changes: { kind: 'blocks', to_task_id: 't-other' } }, l)).toBe('removed the dependency with “Ship billing”');
    expect(describeEvent({ verb: 'linked', actor_id: 'u-sam', changes: { kind: 'relates', from_task_id: 't-other' } }, l)).toBe('linked “Ship billing”');
  });
  it('unknown verbs say nothing', () => {
    expect(describeEvent({ verb: 'exploded', actor_id: null, changes: {} }, l)).toBeNull();
  });
});

describe('several changes', () => {
  it('reads one event as one sentence, most important first', () => {
    expect(say({ due_at: { from: null, to: '2026-10-12T00:00:00Z' }, priority: { from: 0, to: 2 }, status_id: { from: 's-todo', to: 's-prog' } })).toBe(
      'changed status from To do to In progress, set priority to High and set the due date to Oct 12',
    );
  });
  it('summarises long lists', () => {
    expect(joinPhrases(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c and made 2 other changes');
    expect(joinPhrases(['a', 'b', 'c', 'd'])).toBe('a, b, c and d');
    expect(joinPhrases([])).toBe('');
    expect(listOf(['A', 'B', 'C', 'D', 'E'])).toBe('A, B and 3 others');
    expect(listOf(['A', 'B', 'C'])).toBe('A, B and C');
    expect(listOf([])).toBe('');
  });
  it('keeps custom fields after built-ins and the description last', () => {
    expect(changePhrases({ description: { changed: true }, 'custom.f-ok': { from: false, to: true }, title: { from: 'a', to: 'b' } }, l)).toEqual(['renamed the task to “b”', 'checked Approved', 'updated the description']);
  });
});

describe('describeGroup', () => {
  it('merges updates to their net effect', () => {
    const group = [upd({ status_id: { from: 's-todo', to: 's-prog' } }), upd({ status_id: { from: 's-prog', to: 's-done' } })];
    expect(describeGroup(group, l)).toBe('completed this task');
  });
  it('drops changes that were undone', () => {
    const group = [upd({ priority: { from: 0, to: 1 } }), upd({ priority: { from: 1, to: 0 } })];
    expect(describeGroup(group, l)).toBeNull();
  });
  it('keeps creation and attachments in order around the (importance-ordered) updates', () => {
    const group: EventLike[] = [
      { verb: 'created', actor_id: 'u-sam', changes: { parent_id: null, assignee_ids: [] } },
      upd({ due_at: { from: null, to: '2026-10-12T00:00:00Z' } }),
      { verb: 'attached', actor_id: 'u-sam', changes: { name: 'spec.pdf' } },
      upd({ assignee_ids: { from: [], to: ['u-alex'] } }),
    ];
    expect(describeGroup(group, l)).toBe('created this task, assigned Alex Kim, set the due date to Oct 12 and attached spec.pdf');
  });
  it('mentions the description once however many saves it took', () => {
    expect(describeGroup([upd({ description: { changed: true } }), upd({ description: { changed: true } })], l)).toBe('updated the description');
  });
  it('drops a custom value set and cleared again, keeping the rest', () => {
    const group = [upd({ 'custom.f-effort': { from: null, to: 'o-l' } }), upd({ priority: { from: 0, to: 1 } }), upd({ 'custom.f-effort': { from: 'o-l', to: null } })];
    expect(describeGroup(group, l)).toBe('set priority to Urgent');
  });
  it('nets assignee changes across events', () => {
    const group = [upd({ assignee_ids: { from: ['u-alex'], to: ['u-alex', 'u-casey'] } }), upd({ assignee_ids: { from: ['u-alex', 'u-casey'], to: ['u-casey'] } })];
    expect(describeGroup(group, l)).toBe('assigned Casey Fox and unassigned Alex Kim');
  });
});

// ---------------------------------------------------------------------------------------------
// Threads and feed
// ---------------------------------------------------------------------------------------------

type C = { id: string; parent_id: string | null; created_at: string; deleted_at: string | null };
const c = (id: string, at: string, parent: string | null = null, deleted = false): C => ({ id, parent_id: parent, created_at: `2026-10-08T${at}:00Z`, deleted_at: deleted ? '2026-10-08T23:00:00Z' : null });

describe('buildThreads', () => {
  it('nests replies (and replies to replies) under their root, in time order', () => {
    const threads = buildThreads([c('r2', '10:05', 'a'), c('b', '09:30'), c('a', '09:00'), c('r1', '09:10', 'a'), c('rr', '10:10', 'r1')]);
    expect(threads.map((t) => [t.root.id, t.replies.map((r) => r.id)])).toEqual([
      ['a', ['r1', 'r2', 'rr']],
      ['b', []],
    ]);
  });
  it('hides deleted comments unless they still head visible replies', () => {
    const threads = buildThreads([c('a', '09:00', null, true), c('r1', '09:10', 'a'), c('b', '09:30', null, true), c('c', '09:40'), c('r2', '09:50', 'c', true), c('d', '10:00', null, true), c('r3', '10:05', 'd', true)]);
    expect(threads.map((t) => [t.root.id, t.replies.map((r) => r.id)])).toEqual([
      ['a', ['r1']],
      ['c', []],
    ]);
  });
  it('treats a reply whose parent is missing as its own thread', () => {
    expect(buildThreads([c('x', '09:00', 'gone')]).map((t) => t.root.id)).toEqual(['x']);
  });
  it('survives a parent cycle in bad data', () => {
    const threads = buildThreads([c('a', '09:00', 'b'), c('b', '09:05', 'a')]);
    expect(threads.flatMap((t) => [t.root.id, ...t.replies.map((r) => r.id)]).sort()).toEqual(['a', 'b']);
  });
});

describe('buildFeed', () => {
  let id = 0;
  const ev = (actor: string | null, at: string, verb = 'updated'): ActivityEvent => ({
    id: ++id,
    workspace_id: 'ws',
    actor_id: actor,
    verb,
    entity_type: 'task',
    entity_id: 't',
    task_id: 't',
    list_id: 'l',
    batch_id: null,
    changes: {},
    created_at: `2026-10-08T${at}:00Z`,
  });

  it('collapses one person’s events within the window', () => {
    const feed = buildFeed([ev('u-sam', '09:00'), ev('u-sam', '09:03'), ev('u-sam', '09:04'), ev('u-sam', '09:06')], []);
    expect(feed.map((f) => (f.kind === 'events' ? f.events.length : 0))).toEqual([3, 1]);
  });
  it('splits on another person or an interleaved comment', () => {
    const threads = buildThreads([c('a', '09:02')]);
    const feed = buildFeed([ev('u-sam', '09:00'), ev('u-sam', '09:03'), ev('u-alex', '09:04'), ev('u-alex', '09:05')], threads);
    expect(feed.map((f) => f.kind + (f.kind === 'events' ? `:${f.actorId}:${f.events.length}` : ''))).toEqual(['events:u-sam:1', 'thread', 'events:u-sam:1', 'events:u-alex:2']);
  });
  it('keeps system events apart from a person’s', () => {
    const feed = buildFeed([ev(null, '09:00'), ev(null, '09:01'), ev('u-sam', '09:02')], []);
    expect(feed.map((f) => (f.kind === 'events' ? `${f.actorId}:${f.events.length}` : ''))).toEqual(['null:2', 'u-sam:1']);
  });
  it('leaves out comment events and dates a group by its last event', () => {
    const feed = buildFeed([ev('u-sam', '09:00'), ev('u-sam', '09:01', 'commented'), ev('u-sam', '09:02')], []);
    expect(feed).toHaveLength(1);
    expect(feed[0]!.kind === 'events' && feed[0]!.events.length).toBe(2);
    expect(feed[0]!.at).toBe('2026-10-08T09:02:00Z');
  });
  it('orders by time across formats', () => {
    const threads = buildThreads([{ id: 'opt', parent_id: null, created_at: '2026-10-08T09:01:00.000Z', deleted_at: null }]);
    const events = [{ ...ev('u-sam', '09:00'), created_at: '2026-10-08T09:00:30.123456+00:00' }];
    expect(buildFeed(events, threads).map((f) => f.kind)).toEqual(['events', 'thread']);
  });
});

describe('groupReactions', () => {
  const r = (emoji: string, user: string, at: string) => ({ emoji, user_id: user, created_at: `2026-10-08T${at}:00Z` });
  it('groups by emoji in first-use order and marks mine', () => {
    expect(groupReactions([r('🎉', 'u-sam', '09:05'), r('👍', 'u-me', '09:01'), r('👍', 'u-sam', '09:02'), r('🎉', 'u-sam', '09:06')], 'u-me')).toEqual([
      { emoji: '👍', users: ['u-me', 'u-sam'], mine: true },
      { emoji: '🎉', users: ['u-sam'], mine: false },
    ]);
  });
  it('is empty without reactions', () => {
    expect(groupReactions([], 'u-me')).toEqual([]);
  });
});

describe('moves between workflows', () => {
  it('does not report a status remapped to the same name as a change', () => {
    expect(changePhrases({ list_id: { from: 'l-x', to: 'l-bugs' }, status_id: { from: 's-todo', to: 's-todo-other' } }, l)).toEqual(['moved this task to Bugs']);
    expect(changePhrases({ list_id: { from: 'l-x', to: 'l-bugs' }, status_id: { from: 's-todo', to: 's-prog' } }, l)).toEqual(['changed status from To do to In progress', 'moved this task to Bugs']);
  });
});
