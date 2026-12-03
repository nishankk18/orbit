/**
 * Home's reads. My tasks are not a query of their own: Home finds the lists that hold them, then
 * reads those lists through the shared per-list caches, so edits are optimistic and Realtime keeps
 * them live exactly as in any list view (and opening one of those lists afterwards is instant).
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { queryClient } from '../../data/queryClient';
import { resolveComment } from '../../data/taskParts';
import { supabase } from '../../lib/supabase';
import type { Task, TaskRow } from '../../lib/types';
import { useUi } from '../../stores/ui';
import { useUndo } from '../../stores/undo';
import { DONE_WINDOW_DAYS, isClosed, scanListIds } from './myWork';

/** PostgREST's row cap (max_rows in supabase/config.toml): a bigger limit is silently cut to it. */
const LIST_SCAN_PAGE = 1000;
/** Every page adds at least one list, so this only bounds a pathological workspace. */
const LIST_SCAN_PAGES = 25;

export const homeKeys = {
  lists: (ws: string, me: string) => ['home', ws, me] as const,
  // Under ['inbox'] on purpose: someone assigning me a comment notifies me, and the user channel
  // refreshes every ['inbox'] query when that happens.
  comments: (ws: string, me: string) => ['inbox', ws, 'assigned-comments', me] as const,
};

/** The lists holding my open tasks (and the ones I closed recently, for "Done recently"). */
export function useMyListIds(ws: string, me: string) {
  return useQuery({
    queryKey: homeKeys.lists(ws, me),
    queryFn: async (): Promise<string[]> => {
      const since = new Date(Date.now() - DONE_WINDOW_DAYS * 86_400_000).toISOString();
      return scanListIds(
        async (after) => {
          let q = supabase
            .from('tasks')
            .select('list_id')
            .eq('workspace_id', ws)
            .contains('assignee_ids', [me])
            .is('deleted_at', null)
            .is('archived_at', null)
            .or(`completed_at.is.null,completed_at.gte."${since}"`);
          if (after) q = q.gt('list_id', after);
          const { data, error } = await q.order('list_id').limit(LIST_SCAN_PAGE);
          if (error) throw error;
          return data ?? [];
        },
        LIST_SCAN_PAGE,
        LIST_SCAN_PAGES,
      );
    },
    // Cheap, and the only way to notice work landing in a list Home is not watching yet.
    staleTime: 0,
  });
}

/**
 * Keep the list-id query honest. It is re-run when:
 * - a task vanishes from a list Home still watches (moved to another list, or trashed),
 * - a list Home does not watch shows up in the cache with an open task of mine,
 * - the unread count moves (someone assigned me something, perhaps in a new list),
 * - Quick add closes (I may have given myself a task in a list nothing has loaded).
 */
export function useListIdsFreshness(ws: string, me: string, listIds: readonly string[], tasks: readonly TaskRow[], loading: boolean, unread: number | undefined): void {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Debounced, and a beat late on purpose: an optimistic edit (a move, an assignment) reaches the
  // cache before the server has it, and a re-scan sent at once would miss it.
  const refetch = (delay = 1000) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void queryClient.invalidateQueries({ queryKey: homeKeys.lists(ws, me), exact: true }), delay);
  };
  const refetchRef = useRef(refetch);
  const watchedRef = useRef(new Set(listIds));
  useEffect(() => {
    refetchRef.current = refetch;
    watchedRef.current = new Set(listIds);
  });
  useEffect(() => () => clearTimeout(timer.current), []);

  const seen = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (loading) return;
    const watched = new Set(listIds);
    const now = new Map(tasks.map((t) => [t.id, t.list_id]));
    const before = seen.current;
    seen.current = now;
    if (!before) return;
    for (const [id, listId] of before) {
      if (!now.has(id) && watched.has(listId)) return refetchRef.current();
    }
  }, [tasks, listIds, loading]);

  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success') return;
        const key = event.query.queryKey;
        const mineAndOpen = (t: TaskRow | undefined) => !!t && !t.deleted_at && !t.archived_at && !isClosed(t) && t.assignee_ids.includes(me) && t.workspace_id === ws && !watchedRef.current.has(t.list_id);
        if (key[0] === 'tasks' && typeof key[1] === 'string' && !watchedRef.current.has(key[1])) {
          if ((event.query.state.data as TaskRow[] | undefined)?.some(mineAndOpen)) refetchRef.current();
        } else if (key[0] === 'task' && key.length === 2) {
          if (mineAndOpen(event.query.state.data as Task | undefined)) refetchRef.current();
        }
      }),
    [ws, me],
  );

  const lastUnread = useRef(unread);
  useEffect(() => {
    if (unread === undefined || lastUnread.current === unread) return;
    const grew = lastUnread.current !== undefined && unread > lastUnread.current;
    lastUnread.current = unread;
    if (grew) refetchRef.current();
  }, [unread]);

  // A task I create for myself in a list nothing has loaded leaves no trace Home can see: no
  // notification for my own work, no channel on that list. Quick add closes before its insert
  // lands, hence the longer wait.
  useEffect(
    () =>
      useUi.subscribe((state, prev) => {
        if (prev.quickAdd.open && !state.quickAdd.open) refetchRef.current(2500);
      }),
    [],
  );
}

// ---------------------------------------------------------------------------------------------
// Assigned comments
// ---------------------------------------------------------------------------------------------

export type AssignedComment = {
  id: string;
  task_id: string;
  body_text: string;
  created_at: string;
  created_by: string | null;
  task: { id: string; title: string; number: number; list_id: string; deleted_at: string | null; archived_at: string | null } | null;
};

export function useAssignedComments(ws: string, me: string) {
  const key = homeKeys.comments(ws, me);
  const query = useQuery({
    queryKey: key,
    queryFn: async (): Promise<AssignedComment[]> => {
      const { data, error } = await supabase
        .from('comments')
        .select('id, task_id, body_text, created_at, created_by, task:tasks(id, title, number, list_id, deleted_at, archived_at)')
        .eq('workspace_id', ws)
        .eq('assignee_id', me)
        .is('resolved_at', null)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      // Comments on trashed or archived tasks are out of sight until the task comes back.
      return ((data ?? []) as unknown as AssignedComment[]).filter((c) => c.task && !c.task.deleted_at && !c.task.archived_at);
    },
  });

  // Resolving (or reassigning) in the task panel refreshes that task's comments; follow along.
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((event) => {
        if (event.type !== 'updated' || event.action.type !== 'success' || event.action.manual) return;
        const k = event.query.queryKey;
        if (k[0] === 'task' && k[2] === 'comments') void queryClient.invalidateQueries({ queryKey: homeKeys.comments(ws, me), exact: true });
      }),
    [ws, me],
  );

  return query;
}

/** Resolve an assigned comment: gone from Home at once, with an Undo. */
export async function resolveAssigned(ws: string, me: string, comment: AssignedComment): Promise<void> {
  const key = homeKeys.comments(ws, me);
  await queryClient.cancelQueries({ queryKey: key, exact: true });
  queryClient.setQueryData<AssignedComment[]>(key, (prev) => prev?.filter((c) => c.id !== comment.id));
  // resolveComment toasts its own errors but does not say whether it failed (and an update RLS
  // turns away fails silently), so read the list back: if the comment is still open, it returns
  // here and there is nothing to undo.
  await resolveComment(comment.task_id, comment.id, true);
  await queryClient.refetchQueries({ queryKey: key, exact: true });
  if (queryClient.getQueryData<AssignedComment[]>(key)?.some((c) => c.id === comment.id)) return;
  useUndo.getState().push('Comment resolved', async () => {
    await resolveComment(comment.task_id, comment.id, false);
    await queryClient.invalidateQueries({ queryKey: key, exact: true });
  });
}
