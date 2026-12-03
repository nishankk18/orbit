import { describe, expect, it } from 'vitest';

import { buildPageTree, moveTarget, rankAtEnd } from './tree';

const pages = [
  { id: 'a', parent_page_id: null, rank: 'a0' },
  { id: 'b', parent_page_id: null, rank: 'a1' },
  { id: 'b1', parent_page_id: 'b', rank: 'a0' },
  { id: 'c', parent_page_id: null, rank: 'a2' },
  { id: 'orphan', parent_page_id: 'gone', rank: 'a3' },
];

function apply(id: string, t: { parent_page_id: string | null; rank: string } | null) {
  expect(t).not.toBeNull();
  return buildPageTree(pages.map((p) => (p.id === id ? { ...p, ...t! } : p)));
}

describe('page tree', () => {
  const tree = buildPageTree(pages);

  it('orders pages depth first and keeps orphans at the top level', () => {
    expect(tree.order.map((p) => p.id)).toEqual(['a', 'b', 'b1', 'c', 'orphan']);
  });

  it('moves a page up and down among its siblings', () => {
    expect(apply('c', moveTarget(tree, 'c', 'up')).order.map((p) => p.id)).toEqual(['a', 'c', 'b', 'b1', 'orphan']);
    expect(apply('a', moveTarget(tree, 'a', 'down')).order.map((p) => p.id)).toEqual(['b', 'b1', 'a', 'c', 'orphan']);
    expect(moveTarget(tree, 'a', 'up')).toBeNull();
    expect(moveTarget(tree, 'orphan', 'down')).toBeNull();
  });

  it('nests a page under the one above it, at the end', () => {
    const t = moveTarget(tree, 'c', 'indent');
    expect(t?.parent_page_id).toBe('b');
    expect(apply('c', t).order.map((p) => p.id)).toEqual(['a', 'b', 'b1', 'c', 'orphan']);
    expect(apply('c', t).children.get('b')!.map((p) => p.id)).toEqual(['b1', 'c']);
    expect(moveTarget(tree, 'a', 'indent')).toBeNull();
  });

  it('moves a nested page out to just after its parent', () => {
    const t = moveTarget(tree, 'b1', 'outdent');
    expect(t?.parent_page_id).toBeNull();
    expect(apply('b1', t).order.map((p) => p.id)).toEqual(['a', 'b', 'b1', 'c', 'orphan']);
    expect(apply('b1', t).children.get(null)!.map((p) => p.id)).toEqual(['a', 'b', 'b1', 'c', 'orphan']);
    expect(moveTarget(tree, 'a', 'outdent')).toBeNull();
  });

  it('adds new pages after the last child', () => {
    expect(rankAtEnd(tree, null) > 'a3').toBe(true);
    expect(rankAtEnd(tree, 'a')).toBeTruthy();
  });
});
