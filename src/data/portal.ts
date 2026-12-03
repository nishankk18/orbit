/**
 * Client portal reads and writes: public share links for a node, the signed-out share page, and
 * approvals on tasks. Every write is an RPC (or a column-granted update) that checks permission in
 * the database; errors are toasted here, like the helpers in ./structure.
 */
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';

import { errorMessage } from '../lib/errors';
import { supabase } from '../lib/supabase';
import type { Database } from '../lib/database.types';
import { queryClient } from './queryClient';
import { taskKeys } from './tasks';

type Tables = Database['public']['Tables'];
export type ShareLink = Omit<Tables['share_links']['Row'], 'token_hash'>;
export type ApprovalState = Database['public']['Enums']['approval_state'];
export type Approval = Tables['task_approvals']['Row'];

async function must<T>(promise: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await promise;
  if (error) {
    toast.error(errorMessage(error));
    throw error;
  }
  return data;
}

// ---------------------------------------------------------------------------------------------
// Share links
// ---------------------------------------------------------------------------------------------

const shareKey = (nodeId: string) => ['share-link', nodeId] as const;

export const shareUrl = (token: string) => `${window.location.origin}/s/${token}`;

/** The node's live link, if any (revoked ones are history). */
export function useShareLink(nodeId: string, enabled = true) {
  return useQuery({
    queryKey: shareKey(nodeId),
    enabled,
    queryFn: async (): Promise<ShareLink | null> => {
      const { data, error } = await supabase
        .from('share_links')
        .select('id, workspace_id, node_id, created_by, created_at, expires_at, show_comments, revoked_at')
        .eq('node_id', nodeId)
        .is('revoked_at', null)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

/** Makes a new link (replacing the live one) and returns its URL, which is shown only now. */
export async function createShareLink(nodeId: string, expiresAt: string | null, showComments: boolean): Promise<string> {
  const data = await must(supabase.rpc('create_share_link', { p_node: nodeId, p_expires_at: expiresAt ?? undefined, p_show_comments: showComments }));
  await queryClient.invalidateQueries({ queryKey: shareKey(nodeId) });
  return shareUrl((data as { token: string }).token);
}

export async function updateShareLink(link: ShareLink, patch: { expires_at?: string | null; show_comments?: boolean; revoked_at?: string }): Promise<void> {
  const key = shareKey(link.node_id);
  const prev = queryClient.getQueryData<ShareLink | null>(key);
  queryClient.setQueryData(key, patch.revoked_at ? null : { ...link, ...patch });
  const { error } = await supabase.from('share_links').update(patch).eq('id', link.id);
  if (error) {
    queryClient.setQueryData(key, prev);
    toast.error(errorMessage(error));
    throw error;
  }
}

export type PublicStatus = { id: string; name: string; color: string; category: 'todo' | 'active' | 'done' | 'closed' };
export type PublicTask = {
  id: string;
  list_id: string;
  parent_id: string | null;
  title: string;
  description: string;
  status_id: string | null;
  status_category: PublicStatus['category'];
  priority: number;
  start_at: string | null;
  start_all_day: boolean;
  due_at: string | null;
  due_all_day: boolean;
  completed_at: string | null;
  assignees: string[];
  comments: { author: string; body: string; created_at: string }[] | null;
};
export type PublicShare =
  | { status: 'expired' | 'inactive' }
  | {
      status: 'ok';
      workspace: { name: string; color: string };
      node: { name: string; kind: 'space' | 'folder' | 'list' };
      expires_at: string | null;
      show_comments: boolean;
      lists: { id: string; name: string }[];
      statuses: PublicStatus[];
      tasks: PublicTask[];
    };

/** What a share token shows, signed in or not. null: there is no such link. */
export function usePublicShare(token: string) {
  return useQuery({
    queryKey: ['public-share', token],
    retry: 1,
    queryFn: async (): Promise<PublicShare | null> => {
      const { data, error } = await supabase.rpc('public_share', { p_token: token });
      if (error) throw error;
      return data as unknown as PublicShare | null;
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------------------------

/** Kept under the task's parts, so the task channel's "part changed" ping refreshes it. */
const approvalsKey = (taskId: string) => taskKeys.part(taskId, 'task_approvals');

export function useApprovals(taskId: string) {
  return useQuery({
    queryKey: approvalsKey(taskId),
    queryFn: async (): Promise<Approval[]> => {
      const { data, error } = await supabase.from('task_approvals').select('*').eq('task_id', taskId).order('requested_at');
      if (error) throw error;
      return data ?? [];
    },
  });
}

async function afterApproval(taskId: string) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: approvalsKey(taskId) }),
    queryClient.invalidateQueries({ queryKey: ['inbox'] }),
  ]);
}

export async function requestApproval(taskId: string, userIds: string[]): Promise<void> {
  await must(supabase.rpc('request_approval', { p_task: taskId, p_users: userIds }));
  await afterApproval(taskId);
}

export async function removeApproval(taskId: string, userId: string): Promise<void> {
  await must(supabase.rpc('remove_approval', { p_task: taskId, p_user: userId }));
  await afterApproval(taskId);
}

export async function decideApproval(taskId: string, state: Exclude<ApprovalState, 'pending'>, note = ''): Promise<void> {
  await must(supabase.rpc('decide_approval', { p_task: taskId, p_state: state, p_note: note }));
  await afterApproval(taskId);
}

export type WaitingApproval = Approval & { task: { id: string; title: string; number: number; list_id: string; deleted_at: string | null } | null };

/**
 * Tasks waiting on my answer. Under ['inbox'] on purpose: a new request notifies me, and the user
 * channel refreshes every ['inbox'] query when that happens.
 */
export function useWaitingApprovals(ws: string, me: string) {
  return useQuery({
    queryKey: ['inbox', ws, 'approvals', me],
    queryFn: async (): Promise<WaitingApproval[]> => {
      const { data, error } = await supabase
        .from('task_approvals')
        .select('*, task:tasks(id, title, number, list_id, deleted_at)')
        .eq('workspace_id', ws)
        .eq('user_id', me)
        .eq('state', 'pending')
        .order('requested_at', { ascending: false })
        .limit(50);
      if (error) throw error;
      return ((data ?? []) as unknown as WaitingApproval[]).filter((a) => a.task && !a.task.deleted_at);
    },
  });
}
