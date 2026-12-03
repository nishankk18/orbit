/**
 * Where the person is and where new things should go: the node page in the URL, the list quick add
 * should default to, the parent for a new list or folder, and the recent-tasks memory. Pure, so the
 * shortcut handler (which sits outside the workspace providers) and the dialogs agree.
 */
import type { Tree } from '../../data/workspace';
import type { OrbitNode } from '../../lib/types';

const WORKSPACE_PATH = /^\/w\/([^/?#]+)(?:\/n\/([^/?#]+))?/;
const TASK_PAGE = /^\/w\/[^/?#]+\/t\/([^/?#]+)/;

// A hand-typed URL can hold a stray "%", which decodeURIComponent throws on.
function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function slugFromPath(pathname: string): string | null {
  const m = WORKSPACE_PATH.exec(pathname);
  return m ? decode(m[1]!) : null;
}

/** The space, folder or list whose page this is (/w/:slug/n/:nodeId/:viewId?). */
export function nodeIdFromPath(pathname: string): string | null {
  const m = WORKSPACE_PATH.exec(pathname);
  return m?.[2] ? decode(m[2]) : null;
}

/** The task on screen: the side panel (?task=id) first, else the full task page (/w/:slug/t/:ref). */
export function taskRefFromLocation(pathname: string, search: string): string | null {
  const panel = new URLSearchParams(search).get('task');
  if (panel) return panel;
  const m = TASK_PAGE.exec(pathname);
  return m ? decode(m[1]!) : null;
}

/**
 * Where quick add should start from this page: the list of the task on screen when the app knows
 * it, else the space, folder or list whose page this is. Null leaves it to the last list used.
 */
export function quickAddTarget(pathname: string, search: string, listOfTask: (ref: string) => string | null | undefined): string | null {
  const ref = taskRefFromLocation(pathname, search);
  return (ref ? listOfTask(ref) : null) ?? nodeIdFromPath(pathname);
}

/** Lists in sidebar order (depth first, by rank) at or below a node, or in the whole workspace. */
export function listsInOrder(tree: Pick<Tree, 'byId' | 'children' | 'roots'>, under: string | null = null): string[] {
  const out: string[] = [];
  const walk = (nodes: readonly OrbitNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'list') out.push(n.id);
      else walk(tree.children.get(n.id) ?? []);
    }
  };
  if (under === null) walk(tree.roots);
  else {
    const node = tree.byId.get(under);
    if (node) walk([node]);
  }
  return out;
}

/**
 * The list quick add opens on. An explicit list wins (even one the person can only view: the
 * dialog says so and offers the chooser). A space or folder means "somewhere in here": the last
 * list used if it is inside, else the first editable one. Otherwise the last list used, then the
 * first list the person can add to.
 */
export function pickQuickAddList(
  tree: Pick<Tree, 'byId' | 'children' | 'roots'>,
  opts: { requested?: string | null; last?: string | null; canEdit: (listId: string) => boolean },
): string | null {
  const { requested, last, canEdit } = opts;
  const lastList = last && tree.byId.get(last)?.kind === 'list' && canEdit(last) ? last : null;
  const node = requested ? tree.byId.get(requested) : undefined;
  if (node?.kind === 'list') return node.id;
  if (node) {
    const inside = listsInOrder(tree, node.id);
    if (lastList && inside.includes(lastList)) return lastList;
    const pick = inside.find(canEdit);
    if (pick) return pick;
  }
  if (lastList) return lastList;
  const all = listsInOrder(tree);
  return all.find(canEdit) ?? all[0] ?? null;
}

/**
 * The space or folder a new list or folder goes into from the page you are on: the node itself,
 * or a list's parent (lists hold only tasks). Falls back to the first space you can add to.
 */
export function containerFor(tree: Pick<Tree, 'byId' | 'roots'>, nodeId: string | null, canEdit: (nodeId: string) => boolean): OrbitNode | null {
  const node = nodeId ? tree.byId.get(nodeId) : undefined;
  const here = node?.kind === 'list' ? (node.parent_id ? tree.byId.get(node.parent_id) : undefined) : node;
  if (here && canEdit(here.id)) return here;
  return tree.roots.find((n) => n.kind === 'space' && canEdit(n.id)) ?? null;
}

/** Most recent first, no duplicates, at most `max`. */
export function pushRecent(ids: readonly string[], id: string, max = 10): string[] {
  return [id, ...ids.filter((x) => x !== id)].slice(0, max);
}

export function readRecent(key: string): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function writeRecent(key: string, ids: readonly string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    /* storage unavailable: recents last for this session only */
  }
}
