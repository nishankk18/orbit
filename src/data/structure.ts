/**
 * Writes to a workspace's structure: spaces/folders/lists, statuses, fields, views, groups, tags,
 * favourites, members and invites. Lists update optimistically where the UI drags things around;
 * everything else refetches the one table it touched (and Realtime tells everyone else).
 */
import { toast } from 'sonner';

import { errorMessage } from '../lib/errors';
import { db, supabase } from '../lib/supabase';
import type { CustomField, FieldConfig, FieldType, Member, NodeKind, OrbitNode, SavedView, Status, StatusCategory, ViewConfig, ViewType, WorkspaceRole } from '../lib/types';
import { useUndo } from '../stores/undo';
import { queryClient } from './queryClient';
import { wsKeys } from './workspace';

function refresh(ws: string, table: string) {
  return queryClient.invalidateQueries({ queryKey: wsKeys.table(ws, table) });
}

async function must<T>(promise: PromiseLike<{ data: T; error: unknown }>, fallback?: string): Promise<T> {
  const { data, error } = await promise;
  if (error) {
    toast.error(errorMessage(error, fallback));
    throw error;
  }
  return data;
}

// ---------------------------------------------------------------------------------------------
// Nodes
// ---------------------------------------------------------------------------------------------

export async function createNode(ws: string, input: { kind: NodeKind; name: string; parent_id?: string | null; rank: string; color?: string | null; icon?: string | null; is_private?: boolean }): Promise<OrbitNode> {
  const row = await must(
    db
      .from('nodes')
      .insert({ workspace_id: ws, parent_id: input.parent_id ?? null, kind: input.kind, name: input.name, rank: input.rank, color: input.color ?? null, icon: input.icon ?? null, is_private: input.is_private ?? false } as never)
      .select('*')
      .single(),
  );
  await Promise.all([refresh(ws, 'nodes'), input.kind === 'space' ? refresh(ws, 'statuses') : null]);
  return row as unknown as OrbitNode;
}

export async function updateNode(ws: string, id: string, patch: Partial<Pick<OrbitNode, 'name' | 'description' | 'color' | 'icon' | 'rank' | 'parent_id' | 'is_private' | 'settings' | 'archived_at'>>): Promise<void> {
  const key = wsKeys.table(ws, 'nodes');
  const prev = queryClient.getQueryData<OrbitNode[]>(key);
  if (prev) queryClient.setQueryData(key, prev.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  const { error } = await db.from('nodes').update(patch as never).eq('id', id);
  if (error) {
    if (prev) queryClient.setQueryData(key, prev);
    toast.error(errorMessage(error));
    return;
  }
  await refresh(ws, 'nodes');
}

export async function trashNodes(ws: string, ids: string[], label: string): Promise<void> {
  const key = wsKeys.table(ws, 'nodes');
  const prev = queryClient.getQueryData<OrbitNode[]>(key);
  if (prev) queryClient.setQueryData(key, prev.filter((n) => !ids.includes(n.id) && !n.ancestor_ids.some((a) => ids.includes(a))));
  const { data, error } = await supabase.rpc('trash_nodes', { p_ids: ids });
  if (error) {
    if (prev) queryClient.setQueryData(key, prev);
    toast.error(errorMessage(error));
    return;
  }
  void refresh(ws, 'nodes');
  const batch = data as unknown as string;
  useUndo.getState().push(label, async () => {
    const { error: e } = await supabase.rpc('restore_batch', { p_batch: batch });
    if (e) throw e;
    await refresh(ws, 'nodes');
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
  });
}

export async function restoreBatch(ws: string, batch: string): Promise<boolean> {
  const { error } = await supabase.rpc('restore_batch', { p_batch: batch });
  if (error) {
    toast.error(errorMessage(error));
    return false;
  }
  await refresh(ws, 'nodes');
  void queryClient.invalidateQueries({ queryKey: ['tasks'] });
  void queryClient.invalidateQueries({ queryKey: ['trash', ws] });
  return true;
}

export async function purgeBatch(ws: string, batch: string): Promise<boolean> {
  const { error } = await supabase.rpc('purge_batch', { p_batch: batch });
  void queryClient.invalidateQueries({ queryKey: ['trash', ws] });
  if (error) {
    toast.error(errorMessage(error));
    return false;
  }
  return true;
}

export async function setOwnStatuses(ws: string, nodeId: string, enabled: boolean): Promise<void> {
  await must(supabase.rpc('set_own_statuses', { p_node: nodeId, p_enabled: enabled }));
  await Promise.all([refresh(ws, 'nodes'), refresh(ws, 'statuses')]);
  void queryClient.invalidateQueries({ queryKey: ['tasks'] });
}

// ---------------------------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------------------------

export async function grantAccess(ws: string, nodeId: string, userId: string, perm: number): Promise<void> {
  // Column grants allow changing only perm on an existing grant, so update first, insert if new.
  const updated = await must(supabase.from('access_grants').update({ perm }).eq('node_id', nodeId).eq('user_id', userId).select('id'));
  if (!(updated as unknown[] | null)?.length) await must(db.from('access_grants').insert({ node_id: nodeId, user_id: userId, perm } as never));
  void queryClient.invalidateQueries({ queryKey: ['ws', ws, 'grants'] });
}

export async function revokeAccess(ws: string, grantId: string): Promise<void> {
  await must(supabase.from('access_grants').delete().eq('id', grantId));
  void queryClient.invalidateQueries({ queryKey: ['ws', ws, 'grants'] });
}

// ---------------------------------------------------------------------------------------------
// Statuses, groups, tags
// ---------------------------------------------------------------------------------------------

export async function createStatus(ws: string, scopeId: string, input: { name: string; color: string; category: StatusCategory; rank: string }): Promise<void> {
  await must(db.from('statuses').insert({ workspace_id: ws, scope_id: scopeId, ...input } as never));
  await refresh(ws, 'statuses');
}

export async function updateStatus(ws: string, id: string, patch: Partial<Pick<Status, 'name' | 'color' | 'category' | 'rank'>>): Promise<void> {
  const key = wsKeys.table(ws, 'statuses');
  const prev = queryClient.getQueryData<Status[]>(key);
  if (prev) queryClient.setQueryData(key, prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const { error } = await supabase.from('statuses').update(patch).eq('id', id);
  if (error) {
    if (prev) queryClient.setQueryData(key, prev);
    toast.error(errorMessage(error));
  }
  await refresh(ws, 'statuses');
  if (patch.category) void queryClient.invalidateQueries({ queryKey: ['tasks'] });
}

export async function deleteStatus(ws: string, id: string): Promise<void> {
  await must(supabase.from('statuses').delete().eq('id', id));
  await refresh(ws, 'statuses');
  void queryClient.invalidateQueries({ queryKey: ['tasks'] });
}

export async function createGroup(ws: string, listId: string, input: { name: string; color: string; rank: string }): Promise<void> {
  await must(db.from('list_groups').insert({ workspace_id: ws, list_id: listId, ...input } as never));
  await refresh(ws, 'list_groups');
}

export async function updateGroup(ws: string, id: string, patch: { name?: string; color?: string; rank?: string }): Promise<void> {
  await must(supabase.from('list_groups').update(patch).eq('id', id));
  await refresh(ws, 'list_groups');
}

export async function deleteGroup(ws: string, id: string): Promise<void> {
  await must(supabase.from('list_groups').delete().eq('id', id));
  await refresh(ws, 'list_groups');
  void queryClient.invalidateQueries({ queryKey: ['tasks'] });
}

export async function createTag(ws: string, spaceId: string, name: string, color: string): Promise<string> {
  const row = await must(db.from('tags').insert({ workspace_id: ws, space_id: spaceId, name, color } as never).select('id').single());
  await refresh(ws, 'tags');
  return (row as unknown as { id: string }).id;
}

export async function updateTag(ws: string, id: string, patch: { name?: string; color?: string }): Promise<void> {
  await must(supabase.from('tags').update(patch).eq('id', id));
  await refresh(ws, 'tags');
}

export async function deleteTag(ws: string, id: string): Promise<void> {
  await must(supabase.from('tags').delete().eq('id', id));
  await refresh(ws, 'tags');
  void queryClient.invalidateQueries({ queryKey: ['tasks'] });
}

// ---------------------------------------------------------------------------------------------
// Custom fields
// ---------------------------------------------------------------------------------------------

export async function createField(ws: string, input: { scope_id: string | null; type: FieldType; name: string; config: FieldConfig; rank: string; description?: string }): Promise<CustomField> {
  const row = await must(db.from('custom_fields').insert({ workspace_id: ws, ...input } as never).select('*').single());
  await refresh(ws, 'custom_fields');
  return row as unknown as CustomField;
}

export async function updateField(ws: string, id: string, patch: Partial<Pick<CustomField, 'name' | 'description' | 'config' | 'rank' | 'scope_id'>>): Promise<void> {
  await must(supabase.from('custom_fields').update(patch as never).eq('id', id));
  await refresh(ws, 'custom_fields');
}

export async function deleteField(ws: string, id: string): Promise<void> {
  await must(supabase.from('custom_fields').delete().eq('id', id));
  await refresh(ws, 'custom_fields');
  void queryClient.invalidateQueries({ queryKey: ['tasks'] });
}

// ---------------------------------------------------------------------------------------------
// Views and favourites
// ---------------------------------------------------------------------------------------------

export async function createView(ws: string, input: { node_id: string | null; type: ViewType; name: string; config: ViewConfig; is_private?: boolean; rank: string }): Promise<SavedView> {
  const row = await must(
    db
      .from('views')
      .insert({ workspace_id: ws, scope: input.node_id ? 'node' : 'everything', ...input, config: input.config as never } as never)
      .select('*')
      .single(),
  );
  await refresh(ws, 'views');
  return row as unknown as SavedView;
}

export async function updateView(ws: string, id: string, patch: Partial<Pick<SavedView, 'name' | 'config' | 'is_private' | 'rank' | 'type'>>): Promise<void> {
  const key = wsKeys.table(ws, 'views');
  const prev = queryClient.getQueryData<SavedView[]>(key);
  if (prev) queryClient.setQueryData(key, prev.map((v) => (v.id === id ? { ...v, ...patch } : v)));
  const { error } = await supabase.from('views').update(patch as never).eq('id', id);
  if (error) {
    if (prev) queryClient.setQueryData(key, prev);
    toast.error(errorMessage(error));
    return;
  }
  await refresh(ws, 'views');
}

export async function deleteView(ws: string, id: string): Promise<void> {
  await must(supabase.from('views').delete().eq('id', id));
  await refresh(ws, 'views');
}

export async function toggleFavorite(ws: string, target: { type: 'node' | 'view' | 'task'; id: string }, existingId: string | null, rank: string): Promise<void> {
  if (existingId) await must(supabase.from('favorites').delete().eq('id', existingId));
  else await must(db.from('favorites').insert({ workspace_id: ws, target_type: target.type, target_id: target.id, rank } as never));
  await refresh(ws, 'favorites');
}

// ---------------------------------------------------------------------------------------------
// Workspace, members, invites
// ---------------------------------------------------------------------------------------------

export async function updateWorkspace(ws: string, patch: { name?: string; color?: string; task_prefix?: string; logo_url?: string | null }): Promise<void> {
  await must(supabase.from('workspaces').update(patch).eq('id', ws));
  await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
}

/** How the invite email went: sent, or the link must be shared by hand (with the reason). */
export type InviteDelivery = { status: 'sent' } | { status: 'link_only'; reason?: string };

export type CreatedInvite = { token: string; email: string; emailed: Promise<InviteDelivery> };

/**
 * Create an invite and ask the Worker to email it. The token is only available now, so callers
 * show the link either way; `emailed` says whether they still need to share it by hand.
 * `silent` leaves error reporting to the caller (it still throws).
 */
export async function createInvite(ws: string, email: string, role: WorkspaceRole, grants: { node_id: string; perm: number }[] = [], opts: { silent?: boolean } = {}): Promise<CreatedInvite> {
  const { data, error } = await supabase.rpc('create_invite', { p_workspace: ws, p_email: email, p_role: role, p_grants: grants as never });
  if (error) {
    if (!opts.silent) toast.error(errorMessage(error));
    throw error;
  }
  await refresh(ws, 'invites');
  const result = data as unknown as { token: string; email: string };
  return { ...result, emailed: sendInviteEmail(ws, result.email, result.token) };
}

async function sendInviteEmail(ws: string, email: string, token: string): Promise<InviteDelivery> {
  try {
    const { data } = await supabase.auth.getSession();
    const access = data.session?.access_token;
    if (!access) return { status: 'link_only', reason: 'Not signed in' };
    const response = await fetch('/api/invites/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${access}` },
      body: JSON.stringify({ workspaceId: ws, email, token }),
    });
    const body = (await response.json().catch(() => null)) as { sent?: boolean; reason?: string; error?: string } | null;
    if (response.ok && body?.sent) return { status: 'sent' };
    if (response.ok) return { status: 'link_only', reason: body?.reason === 'not_configured' ? 'Email is not set up for this workspace yet' : body?.reason };
    return { status: 'link_only', reason: body?.error ?? (response.status >= 500 ? 'The email service could not be reached' : 'Email could not be sent') };
  } catch {
    // No Worker in this environment (plain `npm run dev`): the link in the dialog is the way in.
    return { status: 'link_only', reason: 'Email is not available here' };
  }
}

export async function revokeInvite(ws: string, id: string): Promise<void> {
  await must(supabase.from('invites').delete().eq('id', id));
  await refresh(ws, 'invites');
}

export async function setMemberRole(ws: string, userId: string, role: WorkspaceRole): Promise<void> {
  await must(supabase.rpc('set_member_role', { p_workspace: ws, p_user: userId, p_role: role }));
  await refresh(ws, 'workspace_members');
}

export async function setMemberCapacity(ws: string, userId: string, capacity: Record<string, number>): Promise<boolean> {
  const key = wsKeys.table(ws, 'workspace_members');
  await queryClient.cancelQueries({ queryKey: key });
  const prev = queryClient.getQueryData<Member[]>(key);
  if (prev) queryClient.setQueryData(key, prev.map((m) => (m.user_id === userId ? { ...m, capacity } : m)));
  const { error } = await supabase.rpc('set_member_capacity', { p_workspace: ws, p_user: userId, p_capacity: capacity });
  if (error) {
    if (prev) queryClient.setQueryData(key, prev);
    toast.error(errorMessage(error));
    return false;
  }
  await refresh(ws, 'workspace_members');
  return true;
}

export async function removeMember(ws: string, userId: string): Promise<void> {
  await must(supabase.rpc('remove_member', { p_workspace: ws, p_user: userId }));
  await refresh(ws, 'workspace_members');
}
