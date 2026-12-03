/**
 * Automations on a space, folder or list, and their run history. They run in Postgres (see the
 * automations migration); the client only reads and edits the rules.
 */
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';

import type { AutomationAction, AutomationCondition, AutomationTrigger } from '../features/automations/model';
import { errorMessage } from '../lib/errors';
import { db, supabase } from '../lib/supabase';
import { queryClient } from './queryClient';

export type Automation = {
  id: string;
  workspace_id: string;
  scope_node_id: string;
  name: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  conditions: AutomationCondition[];
  actions: AutomationAction[];
  created_by: string | null;
  created_at: string;
  run_count: number;
  last_run_at: string | null;
};

export type AutomationRun = {
  id: number;
  ok: boolean;
  error: string | null;
  created_at: string;
  task_id: string | null;
  task: { id: string; title: string; number: number } | null;
};

export type AutomationInput = Pick<Automation, 'name' | 'trigger' | 'conditions' | 'actions'>;

const keys = {
  scope: (ws: string) => ['ws', ws, 'automations'] as const,
  runs: (id: string) => ['automation-runs', id] as const,
};

/** Automations on these nodes (a node and its ancestors). */
export function useAutomations(ws: string, nodeIds: string[]) {
  return useQuery({
    queryKey: [...keys.scope(ws), nodeIds.join(',')],
    queryFn: async () => {
      const { data, error } = await supabase.from('automations').select('*').in('scope_node_id', nodeIds).order('created_at');
      if (error) throw error;
      return data as unknown as Automation[];
    },
    // Run counts change on the server as tasks change; refresh them while the panel is open.
    refetchInterval: 30_000,
  });
}

export function useAutomationRuns(id: string) {
  return useQuery({
    queryKey: keys.runs(id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('automation_runs')
        .select('id, ok, error, created_at, task_id, task:tasks(id, title, number)')
        .eq('automation_id', id)
        .order('id', { ascending: false })
        .limit(100);
      if (error) throw error;
      return data as unknown as AutomationRun[];
    },
  });
}

const refresh = (ws: string) => queryClient.invalidateQueries({ queryKey: keys.scope(ws) });

async function run(ws: string, promise: PromiseLike<{ error: unknown }>): Promise<boolean> {
  const { error } = await promise;
  if (error) {
    toast.error(errorMessage(error));
    return false;
  }
  await refresh(ws);
  return true;
}

export const createAutomation = (ws: string, scopeNodeId: string, input: AutomationInput) =>
  run(ws, db.from('automations').insert({ scope_node_id: scopeNodeId, ...input } as never));

export const updateAutomation = (ws: string, id: string, patch: Partial<AutomationInput & { enabled: boolean }>) =>
  run(ws, supabase.from('automations').update(patch as never).eq('id', id));

export const deleteAutomation = (ws: string, id: string) => run(ws, supabase.from('automations').delete().eq('id', id));
