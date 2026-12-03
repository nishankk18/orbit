/** Notifications: the inbox list, unread count and triage. */
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { supabase } from '../lib/supabase';
import type { Notification } from '../lib/types';
import { queryClient } from './queryClient';
import { useUserId } from './session';

export const inboxKeys = {
  list: (ws: string, filter: string) => ['inbox', ws, 'list', filter] as const,
  unread: (ws: string) => ['inbox', ws, 'unread'] as const,
};

/**
 * The Important tab: things addressed to me (assignments, mentions, replies, reminders, approvals,
 * form submissions routed to me) rather than activity on tasks I follow.
 */
export const IMPORTANT_KINDS: readonly string[] = ['assigned', 'mention', 'comment_assigned', 'reply', 'due_soon', 'approval_requested', 'approved', 'changes_requested', 'form'];

export function useInbox(ws: string, filter: 'important' | 'all' | 'unread' | 'mentions' | 'assigned' | 'cleared') {
  const uid = useUserId();
  return useQuery({
    queryKey: inboxKeys.list(ws, filter),
    enabled: !!uid,
    queryFn: async (): Promise<Notification[]> => {
      let q = supabase.from('notifications').select('*').eq('workspace_id', ws).eq('user_id', uid!).order('id', { ascending: false }).limit(200);
      if (filter === 'cleared') q = q.not('cleared_at', 'is', null);
      else q = q.is('cleared_at', null);
      if (filter === 'unread') q = q.is('read_at', null);
      if (filter === 'important') q = q.in('kind', [...IMPORTANT_KINDS]);
      if (filter === 'mentions') q = q.in('kind', ['mention', 'comment_assigned']);
      if (filter === 'assigned') q = q.eq('kind', 'assigned');
      const { data, error } = await q;
      if (error) throw error;
      const now = Date.now();
      return ((data ?? []) as unknown as Notification[]).filter((n) => !n.snoozed_until || new Date(n.snoozed_until).getTime() <= now || filter === 'cleared');
    },
  });
}

/**
 * Nothing is broadcast when a snooze ends, so this watches the earliest snooze and refreshes the
 * inbox (lists and unread count) at the moment it wakes. Mounted once, in the sidebar.
 */
export function useSnoozeWake(ws: string): void {
  const uid = useUserId();
  // Under ['inbox', ws], so a snooze, a wake-up or a new notification re-reads it.
  const next = useQuery({
    queryKey: ['inbox', ws, 'snoozed'],
    enabled: !!uid,
    queryFn: async (): Promise<number | null> => {
      const { data, error } = await supabase
        .from('notifications')
        .select('snoozed_until')
        .eq('workspace_id', ws)
        .eq('user_id', uid!)
        .is('cleared_at', null)
        .gt('snoozed_until', new Date().toISOString())
        .order('snoozed_until')
        .limit(1);
      if (error) throw error;
      return data?.[0]?.snoozed_until ? new Date(data[0].snoozed_until).getTime() : null;
    },
  });
  const at = next.data;
  // A plain timer, not refetchInterval: that callback also runs while the wake-up's own refetch is
  // starting (data still holding the snooze that just ended), and would invalidate in a loop.
  useEffect(() => {
    if (!at) return;
    const delay = Math.min(Math.max(0, at - Date.now()) + 1000, 2 ** 31 - 1);
    const t = setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['inbox', ws] }), delay);
    return () => clearTimeout(t);
  }, [at, ws]);
}

export function useUnreadCount(ws: string) {
  const uid = useUserId();
  return useQuery({
    queryKey: inboxKeys.unread(ws),
    enabled: !!uid && !!ws,
    queryFn: async (): Promise<number> => {
      const { count, error } = await supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', ws)
        .eq('user_id', uid!)
        .is('read_at', null)
        .is('cleared_at', null)
        // Snoozed notifications stay out of the count until they wake.
        .or(`snoozed_until.is.null,snoozed_until.lte."${new Date().toISOString()}"`);
      if (error) throw error;
      return count ?? 0;
    },
  });
}

export async function markNotifications(ids: number[], patch: { read_at?: string | null; cleared_at?: string | null; snoozed_until?: string | null }): Promise<void> {
  if (!ids.length) return;
  const { error } = await supabase.from('notifications').update(patch).in('id', ids);
  if (error) throw error;
  await queryClient.invalidateQueries({ queryKey: ['inbox'] });
}

export async function markAllRead(ws: string): Promise<void> {
  const { error } = await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('workspace_id', ws).is('read_at', null);
  if (error) throw error;
  await queryClient.invalidateQueries({ queryKey: ['inbox'] });
}
