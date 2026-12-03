import { describe, expect, it } from 'vitest';

import { customFieldDef, getField } from '../../engine/fields';
import { NOW, context, field, task } from '../../test/fixtures';
import { canDropInGroup, defaultsForGroup, patchForGroupMove } from './grouping';

const ctx = context();
const status = getField('status', ctx)!;
const assignees = getField('assignees', ctx)!;
const due = getField('due_at', ctx)!;
const launch = customFieldDef(field({ id: 'launch', type: 'date', name: 'Launch' }));
const labels = customFieldDef(field({ id: 'ch', type: 'labels', name: 'Channel', config: { options: [{ id: 'a', label: 'A', color: '' }, { id: 'b', label: 'B', color: '' }] } }));
const tz = 'America/New_York';
void NOW;

describe('group semantics', () => {
  it('maps a move between groups to a patch', () => {
    const t = task({ assignee_ids: ['u1', 'u2'], custom: { ch: ['a'] } });
    expect(patchForGroupMove(status, 's-todo', 's-done', t, tz)).toEqual({ status_id: 's-done' });
    expect(patchForGroupMove(assignees, 'u1', 'u3', t, tz)).toEqual({ assignee_ids: ['u2', 'u3'] });
    expect(patchForGroupMove(assignees, 'u1', '', t, tz)).toEqual({ assignee_ids: [] });
    expect(patchForGroupMove(labels, 'a', 'b', t, tz)).toEqual({ custom: { ch: ['b'] } });
    expect(patchForGroupMove(status, 's-todo', 's-todo', t, tz)).toBeNull();
  });

  it('handles built-in and custom date buckets alike', () => {
    const t = task();
    expect(patchForGroupMove(due, 'later', '', t, tz)).toEqual({ due_at: null, due_all_day: true });
    const today = patchForGroupMove(launch, '', 'today', t, tz);
    expect(today).toMatchObject({ custom: { launch: { allDay: true } } });
    expect(patchForGroupMove(launch, 'today', '', t, tz)).toEqual({ custom: { launch: null } });
    expect(patchForGroupMove(launch, '', 'later', t, tz)).toBeNull();
    expect(defaultsForGroup(launch, 'tomorrow', 'me', tz)).toMatchObject({ custom: { launch: { allDay: true } } });
  });

  it('refuses groups that are not a value', () => {
    expect(canDropInGroup(status, '')).toBe(false);
    expect(canDropInGroup(due, 'later')).toBe(false);
    expect(canDropInGroup(due, 'today')).toBe(true);
    expect(canDropInGroup(assignees, '')).toBe(true);
  });
});
