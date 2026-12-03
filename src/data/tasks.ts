/**
 * Task data. Each list's tasks live in their own cache entry (['tasks', listId]); a view spanning
 * many lists reads several entries. Requests made in the same tick are batched into one query and
 * paged past PostgREST's 1000-row cap, so opening a space with forty lists is still one round trip.
 */
import { useQueries, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { supabase } from '../lib/supabase';
import type { ActivityEvent, Attachment, Checklist, ChecklistItem, Comment, Reaction, Task, TaskRelation, TaskRow } from '../lib/types';
import { queryClient } from './queryClient';
import { applyPending, isBuried } from './pending';
import { mergeIntoList, removeFromList } from './reconcile';

/** Every column but the description and the search vector. */
export const TASK_COLUMNS = [
  'id',
  'workspace_id',
  'list_id',
  'parent_id',
  'group_id',
  'number',
  'title',
  'has_description',
  'status_id',
  'status_category',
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
  'checklist_total',
  'checklist_done',
  'comment_count',
  'attachment_count',
  'time_tracked_min',
  'completed_at',
  'archived_at',
  'created_by',
  'created_at',
  'updated_at',
  'deleted_at',
  'deleted_by',
  'delete_batch',
  'version',
].join(',');

export const taskKeys = {
  list: (listId: string) => ['tasks', listId] as const,
  detail: (id: string) => ['task', id] as const,
  part: (id: string, part: string) => ['task', id, part] as const,
  relationsForLists: (listIds: string) => ['relations', listIds] as const,
};

const PAGE = 1000;

async function fetchPage(listIds: string[], from: number, withCount: boolean) {
  const query = supabase
    .from('tasks')
    .select(TASK_COLUMNS, withCount ? { count: 'exact' } : undefined)
    .in('list_id', listIds)
    .is('deleted_at', null)
    .is('archived_at', null)
    .order('id')
    .range(from, from + PAGE - 1);
  const { data, error, count } = await query;
  if (error) throw error;
  return { rows: (data ?? []) as unknown as TaskRow[], count: count ?? 0 };
}

export async function fetchTasksForLists(listIds: string[]): Promise<TaskRow[]> {
  // Pages are offsets: a task added or removed mid-read shifts the rest, so one can show up on two
  // pages. Keep the first copy.
  const out = new Map<string, TaskRow>();
  const add = (rows: TaskRow[]) => {
    for (const r of rows) if (!out.has(r.id)) out.set(r.id, r);
  };
  for (let i = 0; i < listIds.length; i += 80) {
    const chunk = listIds.slice(i, i + 80);
    const first = await fetchPage(chunk, 0, true);
    add(first.rows);
    const pages: Promise<{ rows: TaskRow[] }>[] = [];
    for (let from = PAGE; from < first.count; from += PAGE) pages.push(fetchPage(chunk, from, false));
    for (const p of await Promise.all(pages)) add(p.rows);
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------------------------
// Writes that land while a list is being read
// ---------------------------------------------------------------------------------------------

type JournalEntry = { rows: readonly TaskRow[] } | { removed: { listId: string; ids: readonly string[] } };
/** One journal per list read in flight. */
const journals = new Map<string, Set<JournalEntry[]>>();

/**
 * A read returns the rows as they were when the server ran it; whatever arrived meanwhile (a
 * response to an edit, a realtime message, an optimistic insert) was written to the cache the
 * read is about to replace. Those writes are journalled and replayed onto the read's rows.
 */
export function journalRows(rows: readonly TaskRow[]): void {
  if (!journals.size || !rows.length) return;
  for (const set of journals.values()) for (const j of set) j.push({ rows });
}

export function journalRemoved(listId: string, ids: readonly string[]): void {
  for (const j of journals.get(listId) ?? []) j.push({ removed: { listId, ids } });
}

/** Lay the journalled writes over freshly read rows, oldest first; versions decide conflicts. */
export function replayJournal(listId: string, rows: TaskRow[], journal: readonly JournalEntry[]): TaskRow[] {
  let out = rows;
  for (const entry of journal) {
    if ('rows' in entry) out = mergeIntoList(out, listId, entry.rows) ?? out;
    else if (entry.removed.listId === listId) out = removeFromList(out, entry.removed.ids) ?? out;
  }
  return out;
}

type Waiter = { resolve: (rows: TaskRow[]) => void; reject: (e: unknown) => void };
const waiting = new Map<string, Waiter[]>();
let flushScheduled = false;

function flush() {
  flushScheduled = false;
  const batch = new Map(waiting);
  waiting.clear();
  const open = new Map<string, JournalEntry[]>();
  for (const id of batch.keys()) {
    const journal: JournalEntry[] = [];
    open.set(id, journal);
    const set = journals.get(id) ?? new Set();
    set.add(journal);
    journals.set(id, set);
  }
  const close = () => {
    for (const [id, journal] of open) {
      const set = journals.get(id);
      set?.delete(journal);
      if (!set?.size) journals.delete(id);
    }
  };
  fetchTasksForLists([...batch.keys()]).then(
    (rows) => {
      close();
      const byList = new Map<string, TaskRow[]>();
      for (const r of rows) {
        if (isBuried(r)) continue;
        const list = byList.get(r.list_id) ?? [];
        list.push(r);
        byList.set(r.list_id, list);
      }
      for (const [id, waiters] of batch) {
        // Edits still in flight go on top; one moving or archiving a task takes it out of here.
        const fresh = replayJournal(id, byList.get(id) ?? [], open.get(id) ?? [])
          .map((r) => applyPending(r))
          .filter((r) => r.list_id === id && !r.archived_at && !r.deleted_at);
        waiters.forEach((w) => w.resolve(fresh));
      }
    },
    (error) => {
      close();
      for (const waiters of batch.values()) waiters.forEach((w) => w.reject(error));
    },
  );
}

/** One list's live tasks; lists asked for in the same tick share a request. */
export function loadList(listId: string): Promise<TaskRow[]> {
  return new Promise((resolve, reject) => {
    const list = waiting.get(listId) ?? [];
    list.push({ resolve, reject });
    waiting.set(listId, list);
    if (!flushScheduled) {
      flushScheduled = true;
      setTimeout(flush, 0);
    }
  });
}

const EMPTY: TaskRow[] = [];

type Combined = { tasks: TaskRow[]; loading: boolean; error: unknown };

// Module-level so TanStack keeps the combined result stable until a list's data actually changes.
function combineLists(results: { data?: TaskRow[]; isLoading: boolean; error: unknown }[]): Combined {
  return {
    tasks: results.length === 1 ? (results[0]!.data ?? EMPTY) : results.flatMap((r) => r.data ?? EMPTY),
    loading: results.some((r) => r.isLoading),
    error: results.find((r) => r.error)?.error ?? null,
  };
}

/** The live tasks of every given list, merged. */
export function useTasks(listIds: readonly string[]): Combined {
  return useQueries({
    queries: listIds.map((id) => ({
      queryKey: taskKeys.list(id),
      queryFn: () => loadList(id),
      staleTime: 5 * 60_000,
    })),
    combine: combineLists,
  });
}

/** Every task currently cached, by id (subtasks, parents, relationship targets). */
export function cachedTasks(): Map<string, TaskRow> {
  const out = new Map<string, TaskRow>();
  for (const [, rows] of queryClient.getQueriesData<TaskRow[]>({ queryKey: ['tasks'] })) {
    for (const r of rows ?? []) out.set(r.id, r);
  }
  return out;
}

export function findCachedTask(id: string): TaskRow | undefined {
  for (const [, rows] of queryClient.getQueriesData<TaskRow[]>({ queryKey: ['tasks'] })) {
    const hit = rows?.find((r) => r.id === id);
    if (hit) return hit;
  }
  return queryClient.getQueryData<Task>(taskKeys.detail(id));
}

/** findCachedTask for many ids in one pass over the caches (bulk edits on big lists). */
export function findCachedTasks(ids: readonly string[]): Map<string, TaskRow> {
  const want = new Set(ids);
  const out = new Map<string, TaskRow>();
  for (const [, rows] of queryClient.getQueriesData<TaskRow[]>({ queryKey: ['tasks'] })) {
    for (const r of rows ?? []) if (want.has(r.id) && !out.has(r.id)) out.set(r.id, r);
    if (out.size === want.size) return out;
  }
  for (const id of want) {
    if (out.has(id)) continue;
    const detail = queryClient.getQueryData<Task>(taskKeys.detail(id));
    if (detail) out.set(id, detail);
  }
  return out;
}

/** Rows by id from anywhere in the workspace, for relationship targets in other lists. */
export function useTasksById(ids: readonly string[]) {
  const sorted = useMemo(() => [...new Set(ids)].sort(), [ids]);
  return useQuery({
    queryKey: ['tasksById', sorted.join(',')],
    enabled: sorted.length > 0,
    queryFn: async (): Promise<TaskRow[]> => {
      const out: TaskRow[] = [];
      for (let i = 0; i < sorted.length; i += 150) {
        const { data, error } = await supabase.from('tasks').select(TASK_COLUMNS).in('id', sorted.slice(i, i + 150));
        if (error) throw error;
        out.push(...((data ?? []) as unknown as TaskRow[]));
      }
      return out;
    },
    staleTime: 60_000,
    // Keep showing the previous rows while a changed id set loads, instead of flashing placeholders.
    placeholderData: (prev) => prev,
  });
}

// ---------------------------------------------------------------------------------------------
// One task, in full
// ---------------------------------------------------------------------------------------------

export function useTask(id: string | null | undefined) {
  return useQuery({
    queryKey: taskKeys.detail(id ?? ''),
    enabled: !!id,
    queryFn: async (): Promise<Task> => {
      const { data, error } = await supabase.from('tasks').select(`${TASK_COLUMNS},description,description_text`).eq('id', id!).single();
      if (error) throw error;
      return applyPending(data as unknown as Task);
    },
    staleTime: 30_000,
  });
}

/** The task with this number, or null when there is none (or it is not visible). Network errors throw. */
export async function findTaskByNumber(workspaceId: string, number: number): Promise<string | null> {
  const { data, error } = await supabase.from('tasks').select('id').eq('workspace_id', workspaceId).eq('number', number).maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

export type ChecklistWithItems = Checklist & { items: ChecklistItem[] };

export function useChecklists(taskId: string) {
  return useQuery({
    queryKey: taskKeys.part(taskId, 'checklists'),
    queryFn: async (): Promise<ChecklistWithItems[]> => {
      const [lists, items] = await Promise.all([
        supabase.from('checklists').select('*').eq('task_id', taskId).order('rank'),
        supabase.from('checklist_items').select('*').eq('task_id', taskId).order('rank'),
      ]);
      if (lists.error) throw lists.error;
      if (items.error) throw items.error;
      return (lists.data ?? []).map((c) => ({ ...c, items: (items.data ?? []).filter((i) => i.checklist_id === c.id) }));
    },
  });
}

export type CommentWithReactions = Comment & { reactions: Reaction[] };

export function useComments(taskId: string) {
  return useQuery({
    queryKey: taskKeys.part(taskId, 'comments'),
    queryFn: async (): Promise<CommentWithReactions[]> => {
      const [comments, reactions] = await Promise.all([
        supabase.from('comments').select('*').eq('task_id', taskId).order('created_at'),
        supabase.from('comment_reactions').select('*').eq('task_id', taskId),
      ]);
      if (comments.error) throw comments.error;
      if (reactions.error) throw reactions.error;
      return ((comments.data ?? []) as unknown as Comment[]).map((c) => ({ ...c, reactions: (reactions.data ?? []).filter((r) => r.comment_id === c.id) }));
    },
  });
}

export function useAttachments(taskId: string) {
  return useQuery({
    queryKey: taskKeys.part(taskId, 'attachments'),
    queryFn: async (): Promise<Attachment[]> => {
      const { data, error } = await supabase.from('attachments').select('*').eq('task_id', taskId).order('created_at');
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useActivity(taskId: string) {
  return useQuery({
    queryKey: taskKeys.part(taskId, 'events'),
    queryFn: async (): Promise<ActivityEvent[]> => {
      // The newest 300, oldest first.
      const { data, error } = await supabase.from('events').select('*').eq('task_id', taskId).order('id', { ascending: false }).limit(300);
      if (error) throw error;
      return ((data ?? []) as unknown as ActivityEvent[]).reverse();
    },
  });
}

export type RelationView = TaskRelation & { other?: TaskRow };

export function useTaskRelations(taskId: string) {
  return useQuery({
    queryKey: taskKeys.part(taskId, 'task_relations'),
    queryFn: async (): Promise<TaskRelation[]> => {
      const { data, error } = await supabase.from('task_relations').select('*').or(`from_task_id.eq.${taskId},to_task_id.eq.${taskId}`);
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** Dependencies touching any of these lists, for Gantt arrows and blocked badges. */
export function useRelationsForLists(listIds: readonly string[]) {
  const key = useMemo(() => [...listIds].sort().join(','), [listIds]);
  return useQuery({
    queryKey: taskKeys.relationsForLists(key),
    enabled: listIds.length > 0,
    queryFn: async (): Promise<TaskRelation[]> => {
      const ids = key.split(',');
      const out = new Map<string, TaskRelation>();
      for (let i = 0; i < ids.length; i += 80) {
        const chunk = ids.slice(i, i + 80).join(',');
        const { data, error } = await supabase.from('task_relations').select('*').or(`from_list_id.in.(${chunk}),to_list_id.in.(${chunk})`);
        if (error) throw error;
        for (const r of data ?? []) out.set(r.id, r);
      }
      return [...out.values()];
    },
    staleTime: 60_000,
  });
}
