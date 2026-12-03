/**
 * Pure helpers that keep cached task rows correct while optimistic edits, server responses and
 * realtime messages arrive in any order. A row is only ever replaced by one with a version at
 * least as new, and edits still in flight are re-applied on top of whatever the server says.
 */
import type { Status, TaskRow } from '../lib/types';

export type TaskPatch = {
  title?: string;
  description?: unknown;
  description_text?: string;
  status_id?: string | null;
  priority?: number;
  start_at?: string | null;
  start_all_day?: boolean;
  due_at?: string | null;
  due_all_day?: boolean;
  estimate_min?: number | null;
  points?: number | null;
  rank?: string;
  group_id?: string | null;
  parent_id?: string | null;
  list_id?: string;
  recurrence?: TaskRow['recurrence'];
  archived?: boolean;
  custom?: Record<string, unknown>;
  assignee_ids?: string[];
  assignee_ids_add?: string[];
  assignee_ids_remove?: string[];
  tag_ids?: string[];
  tag_ids_add?: string[];
  tag_ids_remove?: string[];
  watcher_ids?: string[];
  watcher_ids_add?: string[];
  watcher_ids_remove?: string[];
};

type ArrayKey = 'assignee_ids' | 'tag_ids' | 'watcher_ids';
const ARRAY_KEYS: ArrayKey[] = ['assignee_ids', 'tag_ids', 'watcher_ids'];

function applyIds(current: string[], patch: TaskPatch, key: ArrayKey): string[] {
  const set = patch[key];
  if (set) return [...new Set(set)];
  let out = current;
  const add = patch[`${key}_add` as const];
  const remove = patch[`${key}_remove` as const];
  if (add?.length) out = [...new Set([...out, ...add])];
  if (remove?.length) out = out.filter((x) => !remove.includes(x));
  return out;
}

const SIMPLE_KEYS = [
  'title',
  'status_id',
  'priority',
  'start_at',
  'start_all_day',
  'due_at',
  'due_all_day',
  'estimate_min',
  'points',
  'rank',
  'group_id',
  'parent_id',
  'list_id',
  'recurrence',
] as const;

/** The client's mirror of update_tasks(): what the row will look like once the server agrees. */
export function applyPatch(row: TaskRow, patch: TaskPatch, statusOf?: (id: string) => Status | undefined): TaskRow {
  const next: TaskRow = { ...row };
  const writable = next as unknown as Record<string, unknown>;
  for (const key of SIMPLE_KEYS) {
    if (key in patch) writable[key] = (patch as Record<string, unknown>)[key] ?? (key === 'priority' ? 0 : null);
  }
  if (patch.list_id && patch.list_id !== row.list_id) {
    if (!('group_id' in patch)) next.group_id = null;
    if (!('parent_id' in patch)) next.parent_id = null;
  }
  if ('description_text' in patch) next.has_description = !!patch.description_text;
  if ('archived' in patch) next.archived_at = patch.archived ? (row.archived_at ?? new Date().toISOString()) : null;
  if (patch.custom) {
    const custom = { ...row.custom };
    for (const [k, v] of Object.entries(patch.custom)) {
      if (v === null || v === undefined) delete custom[k];
      else custom[k] = v;
    }
    next.custom = custom;
  }
  for (const key of ARRAY_KEYS) next[key] = applyIds(row[key], patch, key);
  if (patch.assignee_ids || patch.assignee_ids_add) next.watcher_ids = [...new Set([...next.watcher_ids, ...next.assignee_ids])];
  if ('status_id' in patch && statusOf) {
    const s = patch.status_id ? statusOf(patch.status_id) : undefined;
    if (s) {
      const wasDone = row.status_category === 'done' || row.status_category === 'closed';
      next.status_category = s.category;
      const isDone = s.category === 'done' || s.category === 'closed';
      next.completed_at = isDone ? (wasDone ? row.completed_at : new Date().toISOString()) : null;
    }
  }
  return next;
}

/** A patch that puts back what `patch` changed on `prev`. Descriptions are not restorable here. */
export function inversePatch(prev: TaskRow, patch: TaskPatch): TaskPatch {
  const inv: Record<string, unknown> = {};
  for (const key of SIMPLE_KEYS) if (key in patch) inv[key] = (prev as unknown as Record<string, unknown>)[key];
  if ('archived' in patch) inv.archived = !!prev.archived_at;
  if (patch.custom) {
    inv.custom = Object.fromEntries(Object.keys(patch.custom).map((k) => [k, prev.custom[k] ?? null]));
  }
  for (const key of ARRAY_KEYS) {
    if (patch[key] || patch[`${key}_add` as const] || patch[`${key}_remove` as const]) inv[key] = prev[key];
  }
  return inv as TaskPatch;
}

/**
 * Merge rows into one list's cache. Rows that left the list (moved, deleted, archived) are dropped;
 * older versions never overwrite newer ones. Returns the same array when nothing changed.
 */
export function mergeIntoList(cache: TaskRow[] | undefined, listId: string, incoming: readonly TaskRow[]): TaskRow[] | undefined {
  if (!cache || !incoming.length) return cache;
  // Most writes touch other lists (a view over forty lists merges every message into each): skip
  // those without indexing this one.
  if (!incoming.some((r) => r.list_id === listId)) {
    const ids = new Set(incoming.map((r) => r.id));
    if (!cache.some((t) => ids.has(t.id))) return cache;
  }
  const index = new Map(cache.map((t) => [t.id, t]));
  let changed = false;
  for (const row of incoming) {
    const current = index.get(row.id);
    const belongs = row.list_id === listId && !row.deleted_at && !row.archived_at;
    if (!current) {
      if (belongs) {
        index.set(row.id, row);
        changed = true;
      }
      continue;
    }
    if (row.version < current.version) continue;
    if (!belongs) {
      index.delete(row.id);
      changed = true;
    } else if (row !== current && !(row.version === current.version && sameRow(row, current))) {
      // An identical copy (the realtime echo of a response already applied) keeps the cache as is,
      // so a view does not re-render 10,000 rows for nothing.
      index.set(row.id, row);
      changed = true;
    }
  }
  return changed ? [...index.values()] : cache;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Field-by-field equality of two rows (JSON columns compared by content). */
export function sameRow(a: TaskRow, b: TaskRow): boolean {
  const ka = Object.keys(a) as (keyof TaskRow)[];
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!sameValue(a[k], b[k])) return false;
  return true;
}

export function removeFromList(cache: TaskRow[] | undefined, ids: readonly string[]): TaskRow[] | undefined {
  if (!cache) return cache;
  const drop = new Set(ids);
  if (!cache.some((t) => drop.has(t.id))) return cache;
  return cache.filter((t) => !drop.has(t.id));
}

/** Server/realtime rows arrive without the description: keep the one we already have. */
export function mergeDetail<T extends TaskRow>(detail: T | undefined, row: TaskRow): T | undefined {
  if (!detail || row.version < detail.version) return detail;
  return { ...detail, ...row };
}
