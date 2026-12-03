/**
 * My notification preferences in a workspace: which types I hear about, what I have muted and the
 * daily digest. One row per person and workspace, created on the first change; until then the
 * defaults in src/features/notifications/prefs.ts apply (the database uses the same ones).
 */
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';

import type { Database } from '../lib/database.types';
import { errorMessage } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { queryClient } from './queryClient';
import { useUserId } from './session';

type Row = Database['public']['Tables']['notification_prefs']['Row'];
export type NotificationPrefs = Pick<Row, 'muted_node_ids' | 'muted_task_ids' | 'digest' | 'email_mentions'> & { types: Record<string, boolean> };
export type PrefsPatch = Partial<NotificationPrefs>;

export const DEFAULT_PREFS: NotificationPrefs = { muted_node_ids: [], muted_task_ids: [], types: {}, digest: true, email_mentions: true };

const key = (ws: string) => ['notification-prefs', ws] as const;

// RLS returns only my own row.
async function fetchPrefs(ws: string): Promise<NotificationPrefs> {
  const { data, error } = await supabase.from('notification_prefs').select('muted_node_ids, muted_task_ids, types, digest, email_mentions').eq('workspace_id', ws).maybeSingle();
  if (error) throw error;
  if (!data) return DEFAULT_PREFS;
  const types = data.types && typeof data.types === 'object' && !Array.isArray(data.types) ? (data.types as Record<string, boolean>) : {};
  return { ...data, types };
}

export function useNotificationPrefs(ws: string) {
  const uid = useUserId();
  return useQuery({ queryKey: key(ws), enabled: !!uid && !!ws, queryFn: () => fetchPrefs(ws) });
}

/** Optimistic upsert; puts the cache back and says why if the server refuses. */
export async function savePrefs(ws: string, patch: PrefsPatch): Promise<boolean> {
  const prev = queryClient.getQueryData<NotificationPrefs>(key(ws));
  queryClient.setQueryData<NotificationPrefs>(key(ws), { ...(prev ?? DEFAULT_PREFS), ...patch });
  const { error } = await supabase.from('notification_prefs').upsert({ workspace_id: ws, ...patch }, { onConflict: 'user_id,workspace_id' });
  if (error) {
    queryClient.setQueryData(key(ws), prev);
    toast.error(errorMessage(error));
    return false;
  }
  return true;
}

/** Mute or unmute a space, folder, list or task. */
export async function setMuted(ws: string, target: { type: 'node' | 'task'; id: string }, muted: boolean): Promise<boolean> {
  let prefs: NotificationPrefs;
  try {
    prefs = queryClient.getQueryData<NotificationPrefs>(key(ws)) ?? (await queryClient.fetchQuery({ queryKey: key(ws), queryFn: () => fetchPrefs(ws) }));
  } catch (e) {
    toast.error(errorMessage(e));
    return false;
  }
  const field = target.type === 'node' ? 'muted_node_ids' : 'muted_task_ids';
  const rest = prefs[field].filter((id) => id !== target.id);
  const ok = await savePrefs(ws, { [field]: muted ? [...rest, target.id] : rest });
  if (ok) toast.success(muted ? 'Notifications muted' : 'Notifications unmuted');
  return ok;
}
