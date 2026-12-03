import { describe, expect, it } from 'vitest';

import type { OrbitNode } from '../../lib/types';
import { node } from '../../test/fixtures';
import { containerFor, listsInOrder, nodeIdFromPath, pickQuickAddList, pushRecent, quickAddTarget, slugFromPath, taskRefFromLocation } from './context';

/** The same shape buildTree() makes, without pulling the data layer into a node test. */
function tree(nodes: OrbitNode[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string | null, OrbitNode[]>();
  const roots: OrbitNode[] = [];
  for (const n of nodes) {
    if (n.parent_id) children.set(n.parent_id, [...(children.get(n.parent_id) ?? []), n]);
    else roots.push(n);
  }
  const byRank = (a: OrbitNode, b: OrbitNode) => (a.rank < b.rank ? -1 : 1);
  for (const list of children.values()) list.sort(byRank);
  roots.sort(byRank);
  return { byId, children, roots };
}

// Engineering (space): Backlog (list), Platform (folder): API (list), Infra (list)
// Marketing (space): Launch (list)
const t = tree([
  node({ id: 'eng', kind: 'space', rank: 'a0' }),
  node({ id: 'mkt', kind: 'space', rank: 'a1' }),
  node({ id: 'platform', kind: 'folder', parent_id: 'eng', ancestor_ids: ['eng'], rank: 'a1' }),
  node({ id: 'backlog', kind: 'list', parent_id: 'eng', ancestor_ids: ['eng'], rank: 'a0' }),
  node({ id: 'api', kind: 'list', parent_id: 'platform', ancestor_ids: ['eng', 'platform'], rank: 'a0' }),
  node({ id: 'infra', kind: 'list', parent_id: 'platform', ancestor_ids: ['eng', 'platform'], rank: 'a1' }),
  node({ id: 'launch', kind: 'list', parent_id: 'mkt', ancestor_ids: ['mkt'], rank: 'a0' }),
]);
const all = () => true;

describe('paths', () => {
  it('reads the workspace and node from the URL', () => {
    expect(slugFromPath('/w/acme/n/abc-123/view-9')).toBe('acme');
    expect(nodeIdFromPath('/w/acme/n/abc-123/view-9')).toBe('abc-123');
    expect(nodeIdFromPath('/w/acme/n/abc-123')).toBe('abc-123');
    expect(nodeIdFromPath('/w/acme/everything')).toBeNull();
    expect(nodeIdFromPath('/w/acme/inbox')).toBeNull();
    expect(slugFromPath('/signin')).toBeNull();
  });

  it('survives a malformed escape in a hand-typed URL', () => {
    expect(nodeIdFromPath('/w/acme/n/100%')).toBe('100%');
    expect(slugFromPath('/w/a%20b/home')).toBe('a b');
  });

  it('finds the task on screen: the side panel first, then the task page', () => {
    expect(taskRefFromLocation('/w/acme/n/list-1', '?task=t-9&view=v')).toBe('t-9');
    expect(taskRefFromLocation('/w/acme/t/OPS-12', '')).toBe('OPS-12');
    expect(taskRefFromLocation('/w/acme/t/OPS-12', '?task=t-9')).toBe('t-9');
    expect(taskRefFromLocation('/w/acme/everything', '')).toBeNull();
  });
});

describe('quickAddTarget', () => {
  const lists: Record<string, string> = { 't-9': 'infra', 'OPS-12': 'launch' };
  const lookup = (ref: string) => lists[ref] ?? null;

  it('prefers the list of the task on screen, then the page’s node', () => {
    expect(quickAddTarget('/w/acme/n/platform', '?task=t-9', lookup)).toBe('infra');
    expect(quickAddTarget('/w/acme/t/OPS-12', '', lookup)).toBe('launch');
    expect(quickAddTarget('/w/acme/n/platform/view-2', '', lookup)).toBe('platform');
  });

  it('falls back to the node, or nothing, when the task is not known', () => {
    expect(quickAddTarget('/w/acme/n/platform', '?task=unknown', lookup)).toBe('platform');
    expect(quickAddTarget('/w/acme/t/OPS-99', '', lookup)).toBeNull();
    expect(quickAddTarget('/w/acme/home', '', lookup)).toBeNull();
  });
});

describe('listsInOrder', () => {
  it('walks depth first in sidebar order', () => {
    expect(listsInOrder(t)).toEqual(['backlog', 'api', 'infra', 'launch']);
    expect(listsInOrder(t, 'platform')).toEqual(['api', 'infra']);
    expect(listsInOrder(t, 'launch')).toEqual(['launch']);
    expect(listsInOrder(t, 'missing')).toEqual([]);
  });
});

describe('pickQuickAddList', () => {
  it('uses the requested list even when it is read-only', () => {
    expect(pickQuickAddList(t, { requested: 'infra', last: 'launch', canEdit: (id) => id !== 'infra' })).toBe('infra');
  });

  it('reads a space or folder as somewhere inside it', () => {
    expect(pickQuickAddList(t, { requested: 'platform', last: 'launch', canEdit: all })).toBe('api');
    expect(pickQuickAddList(t, { requested: 'platform', last: 'infra', canEdit: all })).toBe('infra');
    expect(pickQuickAddList(t, { requested: 'platform', canEdit: (id) => id !== 'api' })).toBe('infra');
  });

  it('falls back to the last list used, then the first editable list', () => {
    expect(pickQuickAddList(t, { last: 'launch', canEdit: all })).toBe('launch');
    expect(pickQuickAddList(t, { last: 'launch', canEdit: (id) => id !== 'launch' })).toBe('backlog');
    expect(pickQuickAddList(t, { last: 'gone', canEdit: (id) => id === 'infra' })).toBe('infra');
    expect(pickQuickAddList(t, { requested: 'gone', canEdit: () => false })).toBe('backlog');
    expect(pickQuickAddList(tree([]), { canEdit: all })).toBeNull();
  });
});

describe('containerFor', () => {
  it('uses the page you are on, a list’s parent, or the first space you can add to', () => {
    expect(containerFor(t, 'platform', all)?.id).toBe('platform');
    expect(containerFor(t, 'api', all)?.id).toBe('platform');
    expect(containerFor(t, 'launch', all)?.id).toBe('mkt');
    expect(containerFor(t, null, all)?.id).toBe('eng');
    expect(containerFor(t, 'api', (id) => id === 'mkt')?.id).toBe('mkt');
    expect(containerFor(t, null, () => false)).toBeNull();
  });
});

describe('pushRecent', () => {
  it('moves to the front, dedupes and caps', () => {
    expect(pushRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
    expect(pushRecent(['a', 'b', 'c'], 'd', 3)).toEqual(['d', 'a', 'b']);
    expect(pushRecent([], 'a')).toEqual(['a']);
  });
});
