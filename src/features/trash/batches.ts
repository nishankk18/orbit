/**
 * Trash, as pure functions. Everything deleted in one action shares a delete batch: a space with
 * its folders, lists and tasks, or a task with its subtasks. Trash shows one entry per batch,
 * naming only the top-level items and counting the rest.
 */
import type { NodeKind, OrbitNode } from '../../lib/types';

export const RETENTION_DAYS = 30;
const MS_DAY = 86_400_000;

export type TrashNode = Pick<OrbitNode, 'id' | 'kind' | 'name' | 'color' | 'icon' | 'parent_id' | 'ancestor_ids' | 'deleted_at' | 'deleted_by' | 'delete_batch'>;

export type TrashTask = {
  id: string;
  title: string;
  list_id: string;
  parent_id: string | null;
  number: number;
  deleted_at: string | null;
  deleted_by: string | null;
  delete_batch: string | null;
};

export type TrashBatch = {
  id: string;
  deletedAt: string;
  deletedBy: string | null;
  /** The nodes that were deleted directly (their descendants are counted, not listed). */
  nodes: TrashNode[];
  /** For task batches: the tasks that were deleted directly (subtasks are counted). */
  tasks: TrashTask[];
  /** Every node in the batch, by kind, including the top-level ones. */
  nodeCounts: Record<NodeKind, number>;
  /** Every task in the batch, including the top-level ones. */
  taskCount: number;
};

/**
 * One entry per batch, newest first. Tasks of node batches are not fetched (a deleted space can
 * hold thousands), so their number comes from `nodeBatchTaskCounts`.
 */
export function groupTrash(nodes: readonly TrashNode[], tasks: readonly TrashTask[], nodeBatchTaskCounts: ReadonlyMap<string, number> = new Map()): TrashBatch[] {
  const batches = new Map<string, TrashBatch>();
  const get = (id: string, at: string, by: string | null) => {
    let b = batches.get(id);
    if (!b) {
      b = { id, deletedAt: at, deletedBy: by, nodes: [], tasks: [], nodeCounts: { space: 0, folder: 0, list: 0, doc: 0 }, taskCount: 0 };
      batches.set(id, b);
    }
    if (at > b.deletedAt) b.deletedAt = at;
    return b;
  };

  const nodeBatchOf = new Map<string, string>();
  for (const n of nodes) if (n.delete_batch) nodeBatchOf.set(n.id, n.delete_batch);
  for (const n of nodes) {
    if (!n.delete_batch || !n.deleted_at) continue;
    const b = get(n.delete_batch, n.deleted_at, n.deleted_by);
    b.nodeCounts[n.kind] += 1;
    if (!n.parent_id || nodeBatchOf.get(n.parent_id) !== n.delete_batch) b.nodes.push(n);
  }
  for (const [batch, count] of nodeBatchTaskCounts) {
    const b = batches.get(batch);
    if (b) b.taskCount += count;
  }

  const taskBatchOf = new Map<string, string>();
  for (const t of tasks) if (t.delete_batch) taskBatchOf.set(t.id, t.delete_batch);
  for (const t of tasks) {
    if (!t.delete_batch || !t.deleted_at) continue;
    const b = get(t.delete_batch, t.deleted_at, t.deleted_by);
    b.taskCount += 1;
    if (!t.parent_id || taskBatchOf.get(t.parent_id) !== t.delete_batch) b.tasks.push(t);
  }

  const out = [...batches.values()];
  for (const b of out) {
    b.nodes.sort((x, y) => x.name.localeCompare(y.name));
    b.tasks.sort((x, y) => x.number - y.number);
  }
  return out.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : a.deletedAt > b.deletedAt ? -1 : a.id.localeCompare(b.id)));
}

/**
 * Whole days until the nightly purge removes it (0 means today). A deletion stamped after `now`
 * (the server's clock runs ahead, or the page's clock is a minute old) is brand new, not 31 days.
 */
export function daysLeft(deletedAt: string, now: Date): number {
  const age = Math.max(0, Math.floor((now.getTime() - new Date(deletedAt).getTime()) / MS_DAY));
  return Math.max(0, RETENTION_DAYS - age);
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function joinWords(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** What else went with the top-level items: "2 lists and 48 tasks", "3 subtasks". */
export function describeRest(batch: TrashBatch): string {
  if (batch.nodes.length) {
    const top: Record<NodeKind, number> = { space: 0, folder: 0, list: 0, doc: 0 };
    for (const n of batch.nodes) top[n.kind] += 1;
    const parts: string[] = [];
    const folders = batch.nodeCounts.folder - top.folder;
    const lists = batch.nodeCounts.list - top.list;
    if (folders > 0) parts.push(plural(folders, 'folder'));
    if (lists > 0) parts.push(plural(lists, 'list'));
    const docs = batch.nodeCounts.doc - top.doc;
    if (docs > 0) parts.push(plural(docs, 'doc'));
    if (batch.taskCount > 0) parts.push(plural(batch.taskCount, 'task'));
    return joinWords(parts);
  }
  const subtasks = batch.taskCount - batch.tasks.length;
  return subtasks > 0 ? plural(subtasks, 'subtask') : '';
}

/** A short name for the batch, for toasts and dialogs: "Marketing", "Fix login", "12 tasks". */
export function batchTitle(batch: TrashBatch): string {
  const items = batch.nodes.length ? batch.nodes.map((n) => n.name) : batch.tasks.map((t) => t.title || 'Untitled task');
  if (items.length === 1) return items[0]!;
  return batch.nodes.length ? plural(items.length, 'item') : plural(items.length, 'task');
}

/** Search across the names, titles and locations of a batch's top-level items. */
export function batchMatches(batch: TrashBatch, query: string, locationOf: (batch: TrashBatch) => string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (batch.nodes.some((n) => n.name.toLowerCase().includes(q))) return true;
  if (batch.tasks.some((t) => t.title.toLowerCase().includes(q))) return true;
  return locationOf(batch).toLowerCase().includes(q);
}

type PathNode = Pick<OrbitNode, 'id' | 'name' | 'ancestor_ids' | 'deleted_at' | 'delete_batch'>;

export type BatchInfo = {
  /** Where it was: the path above the item, or how many lists its tasks came from. */
  location: string;
  /** Why it cannot be restored right now, if it cannot. */
  blocked: string | null;
  canRestore: boolean;
  canPurge: boolean;
};

/**
 * Where a batch was and what this person may do with it, mirroring restore_batch() and
 * purge_batch(). `nodes` holds live and deleted nodes alike, since paths run through both; `perm`
 * is the viewer's permission on a node (3 = edit).
 */
export function resolveBatch(batch: TrashBatch, nodes: ReadonlyMap<string, PathNode>, viewer: { me: string; isAdmin: boolean; workspaceName: string }, perm: (nodeId: string) => number): BatchInfo {
  const names = (ids: readonly string[]) => ids.map((id) => nodes.get(id)?.name ?? '…').join(' / ');
  const deleted = (id: string | null | undefined) => {
    const n = id ? nodes.get(id) : undefined;
    return n?.deleted_at ? n : undefined;
  };
  let location = '';
  let blocked: string | null = null;
  let canRestore = true;
  if (batch.nodes.length) {
    const first = batch.nodes[0]!;
    location = first.ancestor_ids.length ? names(first.ancestor_ids) : viewer.workspaceName;
    for (const n of batch.nodes) {
      // Restoring under a parent that is still in Trash would leave it unreachable.
      const parent = deleted(n.parent_id);
      if (parent && parent.delete_batch !== batch.id) blocked ??= `“${parent.name}” is in Trash too. Restore it first.`;
      if (perm(n.id) < 3) canRestore = false;
    }
  } else {
    const lists = [...new Set(batch.tasks.map((t) => t.list_id))];
    const list = nodes.get(lists[0] ?? '');
    location = lists.length > 1 ? `${lists.length} lists` : list ? names([...list.ancestor_ids, list.id]) : 'A list you cannot see';
    for (const id of lists) {
      const gone = deleted(id);
      if (gone) blocked ??= `Its list “${gone.name}” is in Trash. Restore the list first.`;
      if (perm(id) < 3) canRestore = false;
    }
  }
  return { location, blocked, canRestore, canPurge: viewer.isAdmin || batch.deletedBy === viewer.me };
}
