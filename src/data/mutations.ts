/**
 * Task writes. Every change is applied to the cache first (so the UI never waits on the network),
 * sent through update_tasks() as one batch, then reconciled with what the server returns. Bulk and
 * destructive actions register an Undo.
 */
import type { QueryKey } from '@tanstack/react-query';
import { toast } from 'sonner';

import { errorMessage } from '../lib/errors';
import { rankAfter } from '../lib/rank';
import { db, supabase } from '../lib/supabase';
import type { Task, TaskRow } from '../lib/types';
import { useUndo } from '../stores/undo';
import { addPending, applyPending, bury, isBuried, removePending, sendInOrder, statusOf, unbury } from './pending';
import { queryClient } from './queryClient';
import { applyPatch, inversePatch, mergeDetail, mergeIntoList, removeFromList, type TaskPatch } from './reconcile';
import { findCachedTasks, journalRemoved, journalRows, TASK_COLUMNS, taskKeys } from './tasks';

type ListCache = { key: QueryKey; listId: string; rows: TaskRow[] };

/** Every loaded list cache. */
function listCaches(): ListCache[] {
  const out: ListCache[] = [];
  for (const [key, rows] of queryClient.getQueriesData<TaskRow[]>({ queryKey: ['tasks'] })) if (rows) out.push({ key, listId: key[1] as string, rows });
  return out;
}

/** Put rows into whichever list caches they belong to (and out of the ones they left). */
export function writeRows(rows: readonly TaskRow[]): void {
  const live = rows.filter((r) => !isBuried(r));
  if (!live.length) return;
  journalRows(live);
  const withPending = live.map((r) => applyPending(r));
  for (const c of listCaches()) {
    const merged = mergeIntoList(c.rows, c.listId, withPending);
    if (merged !== c.rows) queryClient.setQueryData(c.key, merged);
  }
  for (const r of withPending) {
    const detailKey = taskKeys.detail(r.id);
    const detail = queryClient.getQueryData<Task>(detailKey);
    if (detail) {
      const merged = mergeDetail(detail, r);
      if (merged !== detail) queryClient.setQueryData(detailKey, merged);
    }
  }
}

export function dropRows(listId: string, ids: readonly string[]): void {
  if (!ids.length) return;
  journalRemoved(listId, ids);
  const key = taskKeys.list(listId);
  const cached = queryClient.getQueryData<TaskRow[]>(key);
  const next = removeFromList(cached, ids);
  if (next !== cached) queryClient.setQueryData(key, next);
}

/**
 * Lay rows over every list cache in one pass per cache: replaced where they are, removed from
 * lists they no longer belong to, added to the list they now belong to (when it is loaded).
 * Bulk edits of thousands of tasks in a 10,000-task list stay linear.
 */
function replaceRows(rows: readonly TaskRow[]): void {
  if (!rows.length) return;
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const c of listCaches()) {
    let changed = false;
    const seen = new Set<string>();
    const out: TaskRow[] = [];
    for (const row of c.rows) {
      const next = byId.get(row.id);
      if (!next) out.push(row);
      else {
        changed = true;
        seen.add(row.id);
        if (next.list_id === c.listId) out.push(next);
      }
    }
    for (const next of byId.values()) {
      if (next.list_id === c.listId && !seen.has(next.id)) {
        out.push(next);
        changed = true;
      }
    }
    if (changed) queryClient.setQueryData(c.key, out);
  }
}

function optimistic(rows: readonly TaskRow[], patch: TaskPatch): void {
  // Same version as the cached row, so mergeIntoList accepts it, and any server row (newer) wins.
  const next = rows.map((r) => ({ ...applyPatch(r, patch, statusOf), version: r.version }));
  journalRows(next);
  replaceRows(next);
  for (const r of next) {
    const detail = queryClient.getQueryData<Task>(taskKeys.detail(r.id));
    if (detail) queryClient.setQueryData(taskKeys.detail(r.id), { ...detail, ...r, description: 'description' in patch ? patch.description : detail.description });
  }
}

/**
 * Undo an optimistic edit: put the original rows back wherever they were, whatever the version.
 * Other edits to the same tasks that are still in flight stay applied, and tasks put in Trash
 * meanwhile stay gone.
 */
function restoreRows(rows: readonly TaskRow[]): void {
  const back = rows.filter((r) => !isBuried(r));
  journalRows(back);
  replaceRows(back.map((r) => applyPending(r)));
}

export type UpdateOptions = { undo?: string; silent?: boolean };

export async function updateTasks(ids: readonly string[], patch: TaskPatch, opts: UpdateOptions = {}): Promise<boolean> {
  if (!ids.length) return true;
  const found = findCachedTasks(ids);
  const before = [...found.values()];
  const pendingId = addPending(ids, patch);
  optimistic(before, patch);
  // Register Undo now, not after the server answers: Cmd+Z pressed right after an edit must undo
  // this edit, not the one before it. The undo's own request queues behind this one (sendInOrder).
  let undoId: number | null = null;
  if (opts.undo && before.length) {
    // Tasks that shared a previous value are undone together.
    const groups = new Map<string, { patch: TaskPatch; ids: string[] }>();
    for (const b of before) {
      const inv = inversePatch(b, patch);
      const k = JSON.stringify(inv);
      const g = groups.get(k) ?? { patch: inv, ids: [] };
      g.ids.push(b.id);
      groups.set(k, g);
    }
    undoId = useUndo.getState().push(opts.undo, () => Promise.all([...groups.values()].map((g) => updateTasks(g.ids, g.patch, { silent: true }))));
  }
  try {
    const { data, error } = await sendInOrder(ids, async () => await supabase.rpc('update_tasks', { p_ids: [...ids], p_patch: patch as never }));
    removePending(pendingId, ids);
    if (error) throw error;
    writeRows((data ?? []) as unknown as TaskRow[]);
  } catch (e) {
    removePending(pendingId, ids);
    if (undoId !== null) useUndo.getState().discard(undoId);
    // Put back what we know, then refetch the lists involved to be sure.
    restoreRows(before);
    const lists = new Set([...before.map((b) => b.list_id), ...(patch.list_id ? [patch.list_id] : [])]);
    lists.forEach((l) => void queryClient.invalidateQueries({ queryKey: taskKeys.list(l) }));
    ids.forEach((id) => void queryClient.invalidateQueries({ queryKey: taskKeys.detail(id), exact: true }));
    if (!opts.silent) toast.error(errorMessage(e));
    return false;
  }
  return true;
}

export type NewTask = Partial<Omit<TaskRow, 'custom'>> & { list_id: string; title: string; custom?: Record<string, unknown>; description?: unknown; description_text?: string };

const INSERTABLE = [
  'id',
  'list_id',
  'parent_id',
  'group_id',
  'title',
  'description',
  'description_text',
  'status_id',
  'priority',
  'start_at',
  'start_all_day',
  'due_at',
  'due_all_day',
  'estimate_min',
  'points',
  'rank',
  'assignee_ids',
  'watcher_ids',
  'tag_ids',
  'custom',
  'recurrence',
] as const;

export async function createTasks(inputs: NewTask[], { me, workspaceId }: { me: string; workspaceId: string }): Promise<TaskRow[] | null> {
  const now = new Date().toISOString();
  const rows: TaskRow[] = inputs.map((input) => {
    const status = input.status_id ? statusOf(input.status_id) : undefined;
    return {
      id: input.id ?? crypto.randomUUID(),
      workspace_id: workspaceId,
      list_id: input.list_id,
      parent_id: input.parent_id ?? null,
      group_id: input.group_id ?? null,
      number: 0,
      title: input.title,
      has_description: !!input.description_text,
      status_id: input.status_id ?? null,
      status_category: status?.category ?? 'todo',
      priority: input.priority ?? 0,
      start_at: input.start_at ?? null,
      start_all_day: input.start_all_day ?? true,
      due_at: input.due_at ?? null,
      due_all_day: input.due_all_day ?? true,
      estimate_min: input.estimate_min ?? null,
      points: input.points ?? null,
      rank: input.rank ?? rankAfter(null),
      assignee_ids: input.assignee_ids ?? [],
      watcher_ids: [...new Set([me, ...(input.assignee_ids ?? [])])],
      tag_ids: input.tag_ids ?? [],
      custom: input.custom ?? {},
      recurrence: input.recurrence ?? null,
      checklist_total: 0,
      checklist_done: 0,
      comment_count: 0,
      attachment_count: 0,
      time_tracked_min: 0,
      completed_at: null,
      archived_at: null,
      created_by: me,
      created_at: now,
      updated_at: now,
      deleted_at: null,
      deleted_by: null,
      delete_batch: null,
      version: 0,
    };
  });
  // One cache write per list, so creating thousands of tasks (CSV import) stays linear.
  const byList = new Map<string, TaskRow[]>();
  for (const r of rows) {
    const list = byList.get(r.list_id) ?? [];
    list.push(r);
    byList.set(r.list_id, list);
  }
  journalRows(rows);
  for (const [listId, added] of byList) {
    const key = taskKeys.list(listId);
    const cached = queryClient.getQueryData<TaskRow[]>(key);
    if (cached) queryClient.setQueryData(key, [...cached, ...added]);
  }
  const payload = rows.map((r, i) => {
    const input = inputs[i]!;
    const out: Record<string, unknown> = {};
    for (const k of INSERTABLE) {
      if (k === 'description' || k === 'description_text') {
        if (input[k] !== undefined) out[k] = input[k];
      } else if (k !== 'status_id' || r.status_id) out[k] = (r as unknown as Record<string, unknown>)[k];
    }
    return out;
  });
  // Edits to the new tasks made before this lands (a status set on a row just added) wait for it.
  const { data, error } = await sendInOrder(
    rows.map((r) => r.id),
    // defaultToNull: false, so a key only some rows carry (a description) takes the column default
    // in the others instead of NULL.
    async () => await db.from('tasks').insert(payload as never, { defaultToNull: false }).select(TASK_COLUMNS),
  );
  if (error) {
    for (const [listId, added] of byList) dropRows(listId, added.map((r) => r.id));
    toast.error(errorMessage(error));
    return null;
  }
  const saved = (data ?? []) as unknown as TaskRow[];
  writeRows(saved);
  // Home lists my tasks across lists it may not have loaded yet.
  if (saved.some((t) => t.assignee_ids.includes(me))) void queryClient.invalidateQueries({ queryKey: ['home'] });
  return saved;
}

/** Follow or unfollow a task. Needs only view access, unlike updateTasks. */
export async function setWatching(taskId: string, on: boolean, me: string): Promise<boolean> {
  const before = findCachedTasks([taskId]).get(taskId);
  const patch: TaskPatch = on ? { watcher_ids_add: [me] } : { watcher_ids_remove: [me] };
  const pendingId = addPending([taskId], patch);
  if (before) optimistic([before], patch);
  const { error } = await sendInOrder([taskId], async () => await supabase.rpc('set_watching', { p_task: taskId, p_on: on }));
  removePending(pendingId, [taskId]);
  if (error) {
    if (before) restoreRows([before]);
    void queryClient.invalidateQueries({ queryKey: taskKeys.detail(taskId), exact: true });
    toast.error(errorMessage(error));
    return false;
  }
  // The task's row arrives over Realtime with the new watcher list and a newer version.
  return true;
}

export async function trashTasks(ids: readonly string[], label?: string): Promise<void> {
  if (!ids.length) return;
  // Subtasks go with their parents (wherever they are cached: a subtask can live in another list).
  const children = new Map<string, string[]>();
  for (const c of listCaches()) {
    for (const r of c.rows) {
      if (!r.parent_id) continue;
      const kids = children.get(r.parent_id) ?? [];
      kids.push(r.id);
      children.set(r.parent_id, kids);
    }
  }
  const doomed = new Set(ids);
  const stack = [...ids];
  while (stack.length) {
    for (const kid of children.get(stack.pop()!) ?? []) {
      if (doomed.has(kid)) continue;
      doomed.add(kid);
      stack.push(kid);
    }
  }
  const gone = [...doomed];
  // Until the server confirms, a late response or echo of an earlier edit must not bring them back.
  bury(gone);
  const touched = new Set([...findCachedTasks(ids).values()].map((t) => t.list_id));
  for (const c of listCaches()) {
    if (!c.rows.some((r) => doomed.has(r.id))) continue;
    touched.add(c.listId);
    dropRows(c.listId, gone);
  }
  // After any edit to these tasks still on its way, so the server sees them in order.
  const { data, error } = await sendInOrder(gone, async () => await supabase.rpc('trash_tasks', { p_ids: [...ids] }));
  if (error) {
    unbury(gone);
    toast.error(errorMessage(error));
    touched.forEach((l) => void queryClient.invalidateQueries({ queryKey: taskKeys.list(l) }));
    return;
  }
  const batch = data as unknown as string;
  const count = doomed.size;
  useUndo.getState().push(label ?? (count === 1 ? 'Task moved to Trash' : `${count} tasks moved to Trash`), async () => {
    unbury(gone);
    const { error: restoreError } = await supabase.rpc('restore_batch', { p_batch: batch });
    if (restoreError) throw restoreError;
    touched.forEach((l) => void queryClient.invalidateQueries({ queryKey: taskKeys.list(l) }));
  });
}

export async function duplicateTask(task: TaskRow, ctx: { me: string; workspaceId: string }): Promise<TaskRow | null> {
  const saved = await createTasks(
    [
      {
        list_id: task.list_id,
        parent_id: task.parent_id,
        group_id: task.group_id,
        title: `${task.title} (copy)`,
        status_id: task.status_id,
        priority: task.priority,
        start_at: task.start_at,
        start_all_day: task.start_all_day,
        due_at: task.due_at,
        due_all_day: task.due_all_day,
        estimate_min: task.estimate_min,
        points: task.points,
        rank: rankAfter(task.rank),
        assignee_ids: task.assignee_ids,
        tag_ids: task.tag_ids,
        custom: task.custom,
      },
    ],
    ctx,
  );
  return saved?.[0] ?? null;
}
