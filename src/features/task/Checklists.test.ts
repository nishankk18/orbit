import { describe, expect, it, vi } from 'vitest';

import type { ChecklistItem } from '../../lib/types';

vi.mock('../../lib/supabase', () => ({ supabase: {}, db: {} }));

const { itemsByChecklist, pastedItems, stillPending } = await import('./Checklists');

function item(id: string, checklist: string, rank: string, title = id): ChecklistItem {
  return { id, checklist_id: checklist, task_id: 't', list_id: 'l', workspace_id: 'ws', title, done: false, assignee_id: null, rank, created_at: '', updated_at: '' };
}

const list = (id: string, items: ChecklistItem[]) => ({ id, task_id: 't', list_id: 'l', workspace_id: 'ws', name: id, rank: 'a0', created_at: '', items });

describe('itemsByChecklist', () => {
  it('orders each checklist by rank, ties by id', () => {
    const byList = itemsByChecklist([list('c1', [item('b', 'c1', 'a2'), item('a', 'c1', 'a1'), item('z', 'c1', 'a1')])]);
    expect(byList.get('c1')!.map((i) => i.id)).toEqual(['a', 'z', 'b']);
  });

  it('files an item under the checklist it now belongs to, before the server regroups it', () => {
    const moved = { ...item('m', 'c2', 'a0') };
    const byList = itemsByChecklist([list('c1', [item('a', 'c1', 'a1'), moved]), list('c2', [item('b', 'c2', 'a1')])]);
    expect(byList.get('c1')!.map((i) => i.id)).toEqual(['a']);
    expect(byList.get('c2')!.map((i) => i.id)).toEqual(['m', 'b']);
  });

  it('gives every checklist an entry, even an empty one', () => {
    expect(itemsByChecklist([list('c1', [])]).get('c1')).toEqual([]);
  });

  it('slots items still being added into their checklist, in rank order', () => {
    const byList = itemsByChecklist([list('c1', [item('a', 'c1', 'a1'), item('c', 'c1', 'a3')])], [item('tmp-b', 'c1', 'a2'), item('tmp-gone', 'deleted', 'a0')]);
    expect(byList.get('c1')!.map((i) => i.id)).toEqual(['a', 'tmp-b', 'c']);
    expect(byList.has('deleted')).toBe(false);
  });
});

describe('stillPending', () => {
  const pend = (id: string, checklist: string, title: string, known: string[] = []) => ({ item: item(id, checklist, 'a9', title), known: new Set(known), settled: false });

  it('keeps an item until a new row with its title shows up in its checklist', () => {
    const p = pend('tmp-1', 'c1', 'Ship it', ['a']);
    expect(stillPending([p], [list('c1', [item('a', 'c1', 'a1', 'Old')])])).toEqual([p]);
    expect(stillPending([p], [list('c1', [item('a', 'c1', 'a1', 'Old'), item('r1', 'c1', 'a2', 'Ship it')])])).toEqual([]);
  });

  it('does not take a row that was already there, or one in another checklist', () => {
    const p = pend('tmp-1', 'c1', 'Ship it', ['old']);
    const lists = [list('c1', [item('old', 'c1', 'a1', 'Ship it')]), list('c2', [item('r2', 'c2', 'a1', 'Ship it')])];
    expect(stillPending([p], lists)).toEqual([p]);
  });

  it('matches one row per item, so the same title typed twice waits for two rows', () => {
    const first = pend('tmp-1', 'c1', 'Call', []);
    const second = pend('tmp-2', 'c1', 'Call', []);
    expect(stillPending([first, second], [list('c1', [item('r1', 'c1', 'a1', 'Call')])])).toEqual([second]);
    expect(stillPending([first, second], [list('c1', [item('r1', 'c1', 'a1', 'Call'), item('r2', 'c1', 'a2', 'Call')])])).toEqual([]);
  });

  it('never mistakes another pending item for a row', () => {
    const p = pend('tmp-1', 'c1', 'Call', []);
    expect(stillPending([p], [list('c1', [item('tmp-x', 'c1', 'a1', 'Call')])])).toEqual([p]);
  });
});

describe('pastedItems', () => {
  it('makes one item per line, stripping bullets, numbers and boxes', () => {
    expect(pastedItems('- Buy milk\n* Call Sam\r\n• Ship it\n1. First\n2) Second\n[ ] Open box\n[x] Done box\n\n   \nPlain')).toEqual([
      'Buy milk',
      'Call Sam',
      'Ship it',
      'First',
      'Second',
      'Open box',
      'Done box',
      'Plain',
    ]);
  });

  it('keeps a single line as it is', () => {
    expect(pastedItems('Just one thing')).toEqual(['Just one thing']);
  });
});
