/**
 * A workspace's structure: the node tree, statuses, fields, views, groups, tags, members and
 * favourites. Each is its own query so a realtime "changed" message refetches only what changed.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo } from 'react';

import { supabase } from '../lib/supabase';
import type {
  CustomField,
  Favorite,
  Invite,
  ListGroup,
  Member,
  OrbitNode,
  Profile,
  SavedView,
  Status,
  Tag,
  Workspace,
  WorkspaceRole,
} from '../lib/types';
import { compareRank } from '../lib/rank';
import { useUserId } from './session';

export type WorkspaceContextValue = { workspace: Workspace; me: string; role: WorkspaceRole };

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function useWs(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWs() outside a workspace');
  return ctx;
}

export const wsKeys = {
  all: ['ws'] as const,
  list: () => ['workspaces'] as const,
  table: (ws: string, table: string) => ['ws', ws, table] as const,
};

async function rows<T>(promise: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await promise;
  if (error) throw error;
  return (data ?? []) as T[];
}

export type MyWorkspace = Workspace & { role: WorkspaceRole };

export function useMyWorkspaces() {
  const uid = useUserId();
  return useQuery({
    queryKey: wsKeys.list(),
    enabled: !!uid,
    queryFn: async (): Promise<MyWorkspace[]> => {
      const [workspaces, memberships] = await Promise.all([
        rows<Workspace>(supabase.from('workspaces').select('*').order('created_at')),
        rows<{ workspace_id: string; role: WorkspaceRole }>(supabase.from('workspace_members').select('workspace_id, role').eq('user_id', uid!)),
      ]);
      const roles = new Map(memberships.map((m) => [m.workspace_id, m.role]));
      return workspaces.filter((w) => roles.has(w.id)).map((w) => ({ ...w, role: roles.get(w.id)! }));
    },
  });
}

function useTable<T>(ws: string | undefined, table: string, fetcher: (ws: string) => Promise<T[]>) {
  return useQuery({
    queryKey: wsKeys.table(ws ?? '', table),
    enabled: !!ws,
    queryFn: () => fetcher(ws!),
    staleTime: 5 * 60_000,
  });
}

export const fetchers = {
  nodes: (ws: string) =>
    rows<OrbitNode>(supabase.from('nodes').select('*').eq('workspace_id', ws).is('deleted_at', null).order('rank').order('id')),
  statuses: (ws: string) => rows<Status>(supabase.from('statuses').select('*').eq('workspace_id', ws).order('rank')),
  custom_fields: (ws: string) => rows<CustomField>(supabase.from('custom_fields').select('*').eq('workspace_id', ws).order('rank')),
  views: (ws: string) => rows<SavedView>(supabase.from('views').select('*').eq('workspace_id', ws).order('rank')),
  list_groups: (ws: string) => rows<ListGroup>(supabase.from('list_groups').select('*').eq('workspace_id', ws).order('rank')),
  tags: (ws: string) => rows<Tag>(supabase.from('tags').select('*').eq('workspace_id', ws).order('name')),
  favorites: (ws: string) => rows<Favorite>(supabase.from('favorites').select('*').eq('workspace_id', ws).order('rank')),
  workspace_members: (ws: string) => rows<Member>(supabase.from('workspace_members').select('*').eq('workspace_id', ws)),
  invites: (ws: string) =>
    rows<Invite>(
      supabase
        .from('invites')
        .select('id, workspace_id, email, role, grants, invited_by, created_at, expires_at, accepted_at, accepted_by')
        .eq('workspace_id', ws)
        .is('accepted_at', null)
        .order('created_at', { ascending: false }),
    ),
};

export const useNodes = (ws?: string) => useTable(ws, 'nodes', fetchers.nodes);
export const useStatuses = (ws?: string) => useTable(ws, 'statuses', fetchers.statuses);
export const useFields = (ws?: string) => useTable(ws, 'custom_fields', fetchers.custom_fields);
export const useViews = (ws?: string) => useTable(ws, 'views', fetchers.views);
export const useGroups = (ws?: string) => useTable(ws, 'list_groups', fetchers.list_groups);
export const useTags = (ws?: string) => useTable(ws, 'tags', fetchers.tags);
export const useFavorites = (ws?: string) => useTable(ws, 'favorites', fetchers.favorites);
export const useMembers = (ws?: string) => useTable(ws, 'workspace_members', fetchers.workspace_members);
export const useInvites = (ws?: string) => useTable(ws, 'invites', fetchers.invites);

export function useProfiles(ws?: string) {
  const members = useMembers(ws);
  const ids = useMemo(() => (members.data ?? []).map((m) => m.user_id).sort(), [members.data]);
  return useQuery({
    queryKey: ['ws', ws ?? '', 'profiles', ids.join(',')],
    enabled: !!ws && ids.length > 0,
    queryFn: () => rows<Profile>(supabase.from('profiles').select('*').in('id', ids)),
    staleTime: 5 * 60_000,
    // A membership change re-keys this query; keep showing people meanwhile.
    placeholderData: keepPreviousData,
  });
}

/** Members joined with their profiles, sorted by name. */
export function usePeople(ws?: string) {
  const members = useMembers(ws);
  const profiles = useProfiles(ws);
  return useMemo(() => {
    const byId = new Map((profiles.data ?? []).map((p) => [p.id, p]));
    return (members.data ?? [])
      .map((m) => ({ ...m, profile: byId.get(m.user_id) }))
      .filter((m) => m.profile)
      .sort((a, b) => a.profile!.display_name.localeCompare(b.profile!.display_name)) as (Member & { profile: Profile })[];
  }, [members.data, profiles.data]);
}

// ---------------------------------------------------------------------------------------------
// Tree helpers
// ---------------------------------------------------------------------------------------------

export type Tree = {
  byId: Map<string, OrbitNode>;
  children: Map<string | null, OrbitNode[]>;
  roots: OrbitNode[];
};

/** Roots are nodes whose parent I cannot see: spaces, or (for guests) whatever was shared. */
export function buildTree(nodes: readonly OrbitNode[]): Tree {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string | null, OrbitNode[]>();
  const roots: OrbitNode[] = [];
  for (const n of nodes) {
    if (n.parent_id && byId.has(n.parent_id)) {
      const list = children.get(n.parent_id) ?? [];
      list.push(n);
      children.set(n.parent_id, list);
    } else roots.push(n);
  }
  for (const list of children.values()) list.sort(compareRank);
  roots.sort(compareRank);
  return { byId, children, roots };
}

export function useTree(ws?: string): Tree & { loading: boolean } {
  const nodes = useNodes(ws);
  const loading = nodes.isLoading;
  return useMemo(() => ({ ...buildTree(nodes.data ?? []), loading }), [nodes.data, loading]);
}

/** Every list at or below a node (a list returns itself). */
export function listsUnder(tree: Tree, nodeId: string | null): string[] {
  if (!nodeId) return [...tree.byId.values()].filter((n) => n.kind === 'list').map((n) => n.id);
  const node = tree.byId.get(nodeId);
  if (!node) return [];
  if (node.kind === 'list') return [node.id];
  const out: string[] = [];
  const walk = (id: string) => {
    for (const c of tree.children.get(id) ?? []) {
      if (c.kind === 'list') out.push(c.id);
      else walk(c.id);
    }
  };
  walk(nodeId);
  return out;
}

export function pathOf(tree: Tree, nodeId: string): OrbitNode[] {
  const node = tree.byId.get(nodeId);
  if (!node) return [];
  return [...node.ancestor_ids.map((id) => tree.byId.get(id)).filter((n): n is OrbitNode => !!n), node];
}

/** The statuses a list (or folder) uses, in workflow order. */
export function statusesFor(nodeId: string, tree: Tree, statuses: readonly Status[]): Status[] {
  const node = tree.byId.get(nodeId);
  if (!node) return [];
  const chain = [...node.ancestor_ids, node.id].reverse();
  const scope = chain.find((id) => {
    const n = tree.byId.get(id);
    return n && (n.kind === 'space' || n.settings?.own_statuses);
  });
  const cat = { todo: 0, active: 1, done: 2, closed: 3 } as const;
  return statuses.filter((s) => s.scope_id === scope).sort((a, b) => cat[a.category] - cat[b.category] || (a.rank < b.rank ? -1 : 1));
}

export function spaceOf(tree: Tree, nodeId: string): OrbitNode | undefined {
  const node = tree.byId.get(nodeId);
  if (!node) return undefined;
  return node.kind === 'space' ? node : tree.byId.get(node.ancestor_ids[0] ?? '');
}

/** My permission on a node, mirroring private.node_perms() for UI affordances. */
export function permOn(nodeId: string | null | undefined, ctx: { role: WorkspaceRole; me: string }, tree: Tree, grants: { node_id: string; user_id: string; perm: number }[] = []): number {
  if (ctx.role === 'owner' || ctx.role === 'admin') return 4;
  if (!nodeId) return ctx.role === 'guest' ? 0 : 3;
  const node = tree.byId.get(nodeId);
  if (!node) return 0;
  const path = new Set([...node.ancestor_ids, node.id]);
  const mine = grants.filter((g) => g.user_id === ctx.me && path.has(g.node_id));
  const best = mine.reduce((m, g) => Math.max(m, g.perm), 0);
  if (ctx.role === 'member') return Math.max(3, best);
  return best || 1;
}

export function useGrants(ws?: string) {
  return useQuery({
    queryKey: ['ws', ws ?? '', 'grants'],
    enabled: !!ws,
    queryFn: () => rows<{ id: string; node_id: string; user_id: string; perm: number; workspace_id: string }>(supabase.from('access_grants').select('*').eq('workspace_id', ws!)),
    staleTime: 5 * 60_000,
  });
}
