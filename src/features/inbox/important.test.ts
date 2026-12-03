import { describe, expect, it } from 'vitest';

import type { Notification } from '../../lib/types';
import { typeOn } from '../notifications/prefs';
import { buildSentence, excerptOf, visibleIn, type SentenceEnv } from './model';

const NOW = new Date('2026-10-08T15:00:00Z'); // 11am in New York
const env: SentenceEnv = { actorName: () => 'Sam Lee', statusName: () => undefined, tz: 'America/New_York', now: NOW };

const n = (kind: string, data: Notification['data'] = { title: 'Ship it', ref: 'ORB-8', changes: {} }): Notification => ({
  id: 1, workspace_id: 'ws', user_id: 'me', kind, actor_id: null, task_id: 't1', comment_id: null, event_id: null, data,
  created_at: '2026-10-08T14:00:00Z', read_at: null, cleared_at: null, snoozed_until: null,
});

describe('Important tab', () => {
  it('keeps things addressed to me and leaves activity on followed tasks under All', () => {
    for (const kind of ['assigned', 'mention', 'comment_assigned', 'reply', 'due_soon']) expect(visibleIn(n(kind), 'important', NOW)).toBe(true);
    for (const kind of ['comment', 'status', 'due_date', 'priority']) expect(visibleIn(n(kind), 'important', NOW)).toBe(false);
  });
});

describe('new kinds', () => {
  it('reads a reply, and quotes it', () => {
    const reply = n('reply', { title: 'Ship it', ref: 'ORB-8', changes: { excerpt: 'Done  already' } });
    expect(buildSentence(reply, env).text).toBe('Sam Lee replied to you on ORB-8 Ship it');
    expect(excerptOf(reply)).toBe('Done already');
  });

  it('reads a due-soon reminder without an actor', () => {
    const due = n('due_soon', { title: 'Ship it', ref: 'ORB-8', due_at: '2026-10-09T00:00:00+00:00', due_all_day: true } as Notification['data']);
    expect(buildSentence(due, env)).toMatchObject({ actor: '', text: 'ORB-8 Ship it is due tomorrow' });
  });
});

describe('type defaults', () => {
  it('turns field changes on followed tasks off unless chosen', () => {
    expect(typeOn({ types: {} }, 'status')).toBe(false);
    expect(typeOn({ types: {} }, 'mention')).toBe(true);
    expect(typeOn({ types: { status: true, mention: false } }, 'status')).toBe(true);
    expect(typeOn({ types: { mention: false } }, 'mention')).toBe(false);
  });
});
