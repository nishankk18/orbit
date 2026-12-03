import { describe, expect, it } from 'vitest';

import { buildSentence, excerptOf } from '../inbox/model';
import { describeEvent, type ActivityLookups } from '../task/activityText';
import { approvalSummary } from './Approvals';
import { expiryFrom } from './PublicLink';

const none = { get: () => undefined };
const l: ActivityLookups = {
  tz: 'UTC',
  me: 'me',
  statuses: none,
  people: { get: (id: string) => ({ display_name: id === 'cara' ? 'Cara Client' : 'Sam Lee' }) },
  lists: none,
  tags: none,
  fields: none,
};

describe('approvalSummary', () => {
  it('says what is holding a task up', () => {
    expect(approvalSummary([])).toBe('');
    expect(approvalSummary([{ state: 'approved' }])).toBe('Approved');
    expect(approvalSummary([{ state: 'approved' }, { state: 'approved' }])).toBe('Everyone approved');
    expect(approvalSummary([{ state: 'approved' }, { state: 'pending' }])).toBe('1 of 2 approved');
    expect(approvalSummary([{ state: 'changes_requested' }, { state: 'pending' }])).toBe('Changes requested');
  });
});

describe('expiryFrom', () => {
  it('turns a choice into an instant, or null for never', () => {
    expect(expiryFrom('never', 0)).toBeNull();
    expect(expiryFrom('7', 0)).toBe(new Date(7 * 86_400_000).toISOString());
  });
});

describe('approval notifications and activity', () => {
  const env = { actorName: () => 'Cara Client', statusName: () => undefined, tz: 'UTC', now: new Date() };
  const data = { title: 'Homepage copy', ref: 'ORB-7', list_id: 'l', changes: { excerpt: 'Bigger logo' } };

  it('reads as a sentence in the inbox, quoting the note', () => {
    expect(buildSentence({ kind: 'approval_requested', data, actor_id: 'a' }, env).text).toBe('Cara Client asked you to approve ORB-7 Homepage copy');
    expect(buildSentence({ kind: 'changes_requested', data, actor_id: 'a' }, env).text).toBe('Cara Client requested changes on ORB-7 Homepage copy');
    expect(excerptOf({ kind: 'changes_requested', data })).toBe('Bigger logo');
  });

  it('reads in the activity feed', () => {
    expect(describeEvent({ verb: 'approval_requested', actor_id: 'sam', changes: { user_ids: ['cara', 'me'] } }, l)).toContain('asked Cara Client and you to approve this');
    expect(describeEvent({ verb: 'approved', actor_id: 'cara', changes: { excerpt: '' } }, l)).toContain('approved this');
    expect(describeEvent({ verb: 'changes_requested', actor_id: 'cara', changes: { excerpt: 'Bigger logo' } }, l)).toContain('requested changes: “Bigger logo”');
  });
});
