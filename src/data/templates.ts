/**
 * Templates: the workspace's saved ones (save, rename, delete) and building from a saved template
 * or a gallery payload. Both writes are RPCs (see the templates migration); a build refetches the
 * structure tables it touched, and Realtime tells everyone else.
 */
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';

import { samplePayload, type TemplatePayload } from '../features/templates/gallery';
import { todayKey } from '../lib/dates';
import { errorMessage } from '../lib/errors';
import { rankAfter } from '../lib/rank';
import { supabase } from '../lib/supabase';
import type { OrbitNode } from '../lib/types';

export type TemplateKind = 'space' | 'folder' | 'list';
import { queryClient } from './queryClient';
import { trashNodes } from './structure';
import { wsKeys } from './workspace';

export type Template = {
  id: string;
  workspace_id: string;
  kind: TemplateKind;
  name: string;
  description: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

const refresh = (ws: string) => queryClient.invalidateQueries({ queryKey: wsKeys.table(ws, 'templates') });

/** Saved templates, newest first (without their payloads, which can be large). */
export function useTemplates(ws: string | undefined, enabled = true) {
  return useQuery({
    queryKey: wsKeys.table(ws ?? '', 'templates'),
    enabled: !!ws && enabled,
    queryFn: async (): Promise<Template[]> => {
      const { data, error } = await supabase
        .from('templates')
        .select('id, workspace_id, kind, name, description, created_by, created_at, updated_at')
        .eq('workspace_id', ws!)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as Template[];
    },
    staleTime: 60_000,
  });
}

export async function saveTemplate(ws: string, input: { nodeId: string; name: string; description: string; keepAssignees: boolean; tz: string }): Promise<string> {
  const { data, error } = await supabase.rpc('save_template', {
    p_node: input.nodeId,
    p_name: input.name,
    p_description: input.description,
    p_keep_assignees: input.keepAssignees,
    p_today: todayKey(input.tz),
  });
  if (error) throw error;
  void refresh(ws);
  return data as unknown as string;
}

/** Build a template at parentId (null for a space). Returns the new node's id. */
export async function instantiateTemplate(
  ws: string,
  input: { template?: string; payload?: TemplatePayload; parentId: string | null; name?: string; isPrivate?: boolean; rank: string; tz: string },
): Promise<string> {
  const { data, error } = await supabase.rpc('instantiate_template', {
    p_workspace: ws,
    p_parent: input.parentId as string,
    p_template: input.template as string,
    p_payload: input.payload as never,
    p_name: input.name as string,
    p_private: input.isPrivate ?? false,
    p_rank: input.rank,
    p_today: todayKey(input.tz),
  });
  if (error) throw error;
  // Nodes, statuses, fields, views, groups and tags may all have changed.
  await queryClient.invalidateQueries({ queryKey: ['ws', ws] });
  return data as unknown as string;
}

export async function updateTemplate(ws: string, id: string, patch: { name?: string; description?: string }): Promise<boolean> {
  const { error } = await supabase.from('templates').update(patch).eq('id', id);
  if (error) {
    toast.error(errorMessage(error));
    return false;
  }
  await refresh(ws);
  return true;
}

export async function deleteTemplate(ws: string, id: string): Promise<void> {
  const key = wsKeys.table(ws, 'templates');
  const prev = queryClient.getQueryData<Template[]>(key);
  if (prev) queryClient.setQueryData(key, prev.filter((t) => t.id !== id));
  const { error } = await supabase.from('templates').delete().eq('id', id);
  if (error) {
    if (prev) queryClient.setQueryData(key, prev);
    toast.error(errorMessage(error));
    return;
  }
  void refresh(ws);
}

export const isSample = (n: OrbitNode) => n.kind === 'space' && (n.settings as { sample?: boolean }).sample === true;

/** Sample projects go to Trash (with Undo), like any deleted space. */
export function removeSampleProjects(ws: string, nodes: readonly OrbitNode[]): Promise<void> {
  return trashNodes(ws, nodes.filter(isSample).map((n) => n.id), 'Sample project removed');
}

/** Add the sample project as a new space after the existing ones. Returns its id. */
export function addSampleProject(ws: string, me: string, tz: string, afterRank: string | null): Promise<string> {
  let rank = 'a0';
  try {
    rank = rankAfter(afterRank);
  } catch {
    /* a malformed sibling rank: the space still lands, just not last */
  }
  return instantiateTemplate(ws, { payload: samplePayload(me), parentId: null, rank, tz });
}
