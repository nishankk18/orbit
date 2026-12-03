/** A doc's page tree, and where a page lands when it is reordered or (un)nested. No React. */
import { compareRank, rankAfter, rankBetween } from '../../lib/rank';

type Page = { id: string; parent_page_id: string | null; rank: string };

export type PageTree<T extends Page> = {
  byId: Map<string, T>;
  children: Map<string | null, T[]>;
  /** Every page, depth first, in reading order. */
  order: T[];
};

export function buildPageTree<T extends Page>(pages: readonly T[]): PageTree<T> {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const children = new Map<string | null, T[]>();
  for (const p of pages) {
    // A page whose parent is gone (deleted meanwhile) shows at the top level rather than vanishing.
    const parent = p.parent_page_id && byId.has(p.parent_page_id) ? p.parent_page_id : null;
    const list = children.get(parent) ?? [];
    list.push(p);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort(compareRank);
  const order: T[] = [];
  const walk = (id: string | null) => {
    for (const c of children.get(id) ?? []) {
      order.push(c);
      walk(c.id);
    }
  };
  walk(null);
  return { byId, children, order };
}

function parentOf<T extends Page>(tree: PageTree<T>, p: T): string | null {
  return p.parent_page_id && tree.byId.has(p.parent_page_id) ? p.parent_page_id : null;
}

/** The rank for a new page at the end of `parent`'s children. */
export function rankAtEnd<T extends Page>(tree: PageTree<T>, parent: string | null): string {
  const kids = tree.children.get(parent) ?? [];
  return rankAfter(kids[kids.length - 1]?.rank ?? null);
}

export type MoveOp = 'up' | 'down' | 'indent' | 'outdent';

/** Where a page goes for a move, or null when it cannot move that way. */
export function moveTarget<T extends Page>(tree: PageTree<T>, id: string, op: MoveOp): { parent_page_id: string | null; rank: string } | null {
  const page = tree.byId.get(id);
  if (!page) return null;
  const parent = parentOf(tree, page);
  const sibs = tree.children.get(parent) ?? [];
  const i = sibs.findIndex((s) => s.id === id);
  if (op === 'up') {
    if (i <= 0) return null;
    return { parent_page_id: parent, rank: rankBetween(sibs[i - 2]?.rank ?? null, sibs[i - 1]!.rank) };
  }
  if (op === 'down') {
    if (i < 0 || i >= sibs.length - 1) return null;
    return { parent_page_id: parent, rank: rankBetween(sibs[i + 1]!.rank, sibs[i + 2]?.rank ?? null) };
  }
  if (op === 'indent') {
    const prev = sibs[i - 1];
    if (!prev) return null;
    return { parent_page_id: prev.id, rank: rankAtEnd(tree, prev.id) };
  }
  if (!parent) return null;
  const p = tree.byId.get(parent)!;
  const grand = parentOf(tree, p);
  const uncles = tree.children.get(grand) ?? [];
  const j = uncles.findIndex((s) => s.id === p.id);
  return { parent_page_id: grand, rank: rankBetween(p.rank, uncles[j + 1]?.rank ?? null) };
}
