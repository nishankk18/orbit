/**
 * Inbox triage. Each change lands in every cached inbox list and the unread badge before the
 * request goes out, so read, clear and snooze feel instant; markNotifications() then refetches, and
 * a failure puts the caches back.
 */
import { toast } from 'sonner';

import { inboxKeys, markAllRead, markNotifications } from '../../data/inbox';
import { queryClient } from '../../data/queryClient';
import { errorMessage } from '../../lib/errors';
import type { Notification } from '../../lib/types';
import { useUndo } from '../../stores/undo';
import { patchList, unreadDelta, type InboxFilter, type TriagePatch } from './model';

const listsKey = (ws: string) => ['inbox', ws, 'list'] as const;

/** Apply a patch to the caches; returns how to put them back. */
async function applyLocal(ws: string, ids: readonly number[] | 'all-unread', patch: TriagePatch): Promise<() => void> {
  // A fetch already in flight would land on top of the optimistic rows (and cancelling reverts to
  // the pre-fetch state), so cancel first and only then write.
  await Promise.all([queryClient.cancelQueries({ queryKey: listsKey(ws) }), queryClient.cancelQueries({ queryKey: inboxKeys.unread(ws) })]);
  const lists = queryClient.getQueriesData<Notification[]>({ queryKey: listsKey(ws) });
  const unread = queryClient.getQueryData<number>(inboxKeys.unread(ws));

  const touched = new Map<number, Notification>();
  const wanted = ids === 'all-unread' ? null : new Set(ids);
  for (const [, list] of lists) {
    for (const n of list ?? []) if (wanted ? wanted.has(n.id) : !n.read_at) touched.set(n.id, n);
  }
  const touchedIds = [...touched.keys()];
  const now = new Date();
  for (const [key, list] of lists) {
    if (list) queryClient.setQueryData(key, patchList(list, touchedIds, patch, key[3] as InboxFilter, now));
  }
  if (unread !== undefined) {
    queryClient.setQueryData(inboxKeys.unread(ws), ids === 'all-unread' ? 0 : Math.max(0, unread + unreadDelta([...touched.values()], patch)));
  }
  return () => {
    for (const [key, list] of lists) queryClient.setQueryData(key, list);
    if (unread !== undefined) queryClient.setQueryData(inboxKeys.unread(ws), unread);
  };
}

async function send(ws: string, ids: readonly number[], patch: TriagePatch): Promise<void> {
  const rollback = await applyLocal(ws, ids, patch);
  try {
    await markNotifications([...ids], patch);
  } catch (e) {
    rollback();
    void queryClient.invalidateQueries({ queryKey: ['inbox', ws] });
    throw e;
  }
}

/**
 * Read, unread, clear, restore or snooze. With `undo`, the change registers an Undo (toast and
 * Cmd/Ctrl+Z) that applies `undo.revert` the same optimistic way.
 */
export async function triage(ws: string, ids: readonly number[], patch: TriagePatch, undo?: { label: string; revert: TriagePatch }): Promise<boolean> {
  if (!ids.length) return true;
  try {
    await send(ws, ids, patch);
  } catch (e) {
    toast.error(errorMessage(e));
    return false;
  }
  if (undo) useUndo.getState().push(undo.label, () => send(ws, ids, undo.revert));
  return true;
}

export async function readAll(ws: string): Promise<void> {
  const rollback = await applyLocal(ws, 'all-unread', { read_at: new Date().toISOString() });
  try {
    await markAllRead(ws);
  } catch (e) {
    rollback();
    void queryClient.invalidateQueries({ queryKey: ['inbox', ws] });
    toast.error(errorMessage(e));
  }
}
