import { describe, expect, it, vi } from 'vitest';

import { BUILTIN_FIELDS, customFieldDef } from '../../engine/fields';
import { context, field, task } from '../../test/fixtures';

vi.mock('../../lib/supabase', () => ({ supabase: {}, db: {} }));

const { isEmptyValue, isFieldEmpty, watcherPatch } = await import('./Properties');

describe('isEmptyValue', () => {
  it('treats missing, blank and unchecked as empty', () => {
    for (const v of [null, undefined, '', false, [], Number.NaN, { address: '' }, { at: null }]) expect(isEmptyValue(v)).toBe(true);
  });

  it('treats anything set as filled, zero included', () => {
    for (const v of [0, 'x', true, ['a'], { address: 'Main St' }, { at: '2026-10-08T00:00:00Z' }, new Date()]) expect(isEmptyValue(v)).toBe(false);
  });
});

describe('isFieldEmpty', () => {
  const ctx = context();
  const builtin = (id: string) => BUILTIN_FIELDS.get(id)!;

  it('reads built-in fields', () => {
    const blank = task();
    expect(isFieldEmpty(builtin('assignees'), blank, ctx)).toBe(true);
    expect(isFieldEmpty(builtin('due_at'), blank, ctx)).toBe(true);
    expect(isFieldEmpty(builtin('priority'), blank, ctx)).toBe(true);
    expect(isFieldEmpty(builtin('estimate'), blank, ctx)).toBe(true);
    const full = task({ assignee_ids: ['u-me'], due_at: '2026-10-08T00:00:00.000Z', priority: 2, estimate_min: 30, points: 0 });
    expect(isFieldEmpty(builtin('assignees'), full, ctx)).toBe(false);
    expect(isFieldEmpty(builtin('due_at'), full, ctx)).toBe(false);
    expect(isFieldEmpty(builtin('priority'), full, ctx)).toBe(false);
    expect(isFieldEmpty(builtin('estimate'), full, ctx)).toBe(false);
    expect(isFieldEmpty(builtin('points'), full, ctx)).toBe(false);
  });

  it('reads custom fields', () => {
    const text = customFieldDef(field({ id: 'f-text', type: 'text' }));
    const box = customFieldDef(field({ id: 'f-box', type: 'checkbox' }));
    const labels = customFieldDef(field({ id: 'f-labels', type: 'labels' }));
    expect(isFieldEmpty(text, task(), ctx)).toBe(true);
    expect(isFieldEmpty(text, task({ custom: { 'f-text': 'hi' } }), ctx)).toBe(false);
    expect(isFieldEmpty(box, task({ custom: { 'f-box': true } }), ctx)).toBe(false);
    expect(isFieldEmpty(labels, task({ custom: { 'f-labels': [] } }), ctx)).toBe(true);
  });

  it('never hides a files field, whose files live in attachments', () => {
    expect(isFieldEmpty(customFieldDef(field({ id: 'f-files', type: 'files' })), task(), ctx)).toBe(false);
  });
});

describe('watcherPatch', () => {
  it('sends only who was added and who was removed', () => {
    expect(watcherPatch(['a', 'b'], ['b', 'c'])).toEqual({ watcher_ids_add: ['c'], watcher_ids_remove: ['a'] });
    expect(watcherPatch([], ['a'])).toEqual({ watcher_ids_add: ['a'] });
    expect(watcherPatch(['a'], [])).toEqual({ watcher_ids_remove: ['a'] });
  });

  it('is nothing when the list did not change, order aside', () => {
    expect(watcherPatch(['a', 'b'], ['b', 'a'])).toBeNull();
  });
});
