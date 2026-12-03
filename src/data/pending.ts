/**
 * Edits that have been applied optimistically but not yet confirmed. Whatever the server or a
 * realtime message says about a task, these are laid back on top until their request settles, so
 * a quick second edit is never flickered away by the echo of the first.
 *
 * Also: the tasks this client just put in Trash (a response or echo of an edit made a moment
 * before the delete still describes them as live, and must not bring them back), and the queue
 * that sends each task's writes in the order they were made.
 */
import type { Status, TaskRow } from '../lib/types';
import { applyPatch, type TaskPatch } from './reconcile';

const pending = new Map<string, { id: number; patch: TaskPatch }[]>();
let seq = 0;
let statusLookup: (id: string) => Status | undefined = () => undefined;

export function setStatusLookup(fn: (id: string) => Status | undefined): void {
  statusLookup = fn;
}

export function statusOf(id: string): Status | undefined {
  return statusLookup(id);
}

export function addPending(taskIds: readonly string[], patch: TaskPatch): number {
  const id = ++seq;
  for (const t of taskIds) {
    const list = pending.get(t) ?? [];
    list.push({ id, patch });
    pending.set(t, list);
  }
  return id;
}

export function removePending(id: number, taskIds?: readonly string[]): void {
  // With the ids at hand this is proportional to the edit, not to everything in flight.
  const scan = taskIds ?? [...pending.keys()];
  for (const task of scan) {
    const list = pending.get(task);
    if (!list) continue;
    const rest = list.filter((p) => p.id !== id);
    if (rest.length) pending.set(task, rest);
    else pending.delete(task);
  }
}

export function hasPending(taskId: string): boolean {
  return pending.has(taskId);
}

export function applyPending<T extends TaskRow>(row: T): T {
  const list = pending.get(row.id);
  if (!list?.length) return row;
  let out: TaskRow = row;
  for (const p of list) out = applyPatch(out, p.patch, statusLookup);
  return out as T;
}

// ---------------------------------------------------------------------------------------------
// Tombstones for tasks put in Trash here
// ---------------------------------------------------------------------------------------------

type Tombstone = { version: number | null; until: number };
const buried = new Map<string, Tombstone>();

/** How long to wait for the server's word on a deletion before trusting older rows again. */
export const TOMBSTONE_MS = 15_000;

/**
 * Mark tasks as being deleted. For a while, live rows for them are stale and ignored, unless they
 * are newer than the server's own row for the deletion (a restore).
 */
export function bury(ids: Iterable<string>, now = Date.now()): void {
  for (const id of ids) buried.set(id, { version: null, until: now + TOMBSTONE_MS });
}

/** The deletion failed or was undone: rows for these tasks are welcome again. */
export function unbury(ids: Iterable<string>): void {
  for (const id of ids) buried.delete(id);
}

/**
 * True when this row is an outdated copy of a task this client deleted. A deleted row passes (it
 * removes the task wherever it is) and records the deletion's version; after that only newer rows
 * (a restore, by anyone) get through.
 */
export function isBuried(row: Pick<TaskRow, 'id' | 'version' | 'deleted_at'>, now = Date.now()): boolean {
  const t = buried.get(row.id);
  if (!t) return false;
  if (now > t.until) {
    buried.delete(row.id);
    return false;
  }
  if (row.deleted_at) {
    t.version = Math.max(t.version ?? 0, row.version);
    return false;
  }
  if (t.version !== null && row.version > t.version) {
    buried.delete(row.id);
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------------------------
// One task's writes reach the server in the order they were made
// ---------------------------------------------------------------------------------------------

/**
 * Requests still in flight, per task. Two quick edits to one task are two requests that can reach
 * Postgres in either order (separate connections), and the later edit could lose. Each write
 * waits for earlier writes to the same tasks to settle; writes to other tasks are not held up.
 */
const inFlight = new Map<string, Promise<void>>();

export function sendInOrder<T>(ids: readonly string[], send: () => Promise<T>): Promise<T> {
  const earlier = new Set<Promise<void>>();
  for (const id of ids) {
    const p = inFlight.get(id);
    if (p) earlier.add(p);
  }
  const result = earlier.size ? Promise.all(earlier).then(send) : send();
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  for (const id of ids) inFlight.set(id, settled);
  void settled.then(() => {
    for (const id of ids) if (inFlight.get(id) === settled) inFlight.delete(id);
  });
  return result;
}

/** Sign-out: nothing in flight or buried belongs to the next person. */
export function resetPending(): void {
  pending.clear();
  buried.clear();
  inFlight.clear();
}
