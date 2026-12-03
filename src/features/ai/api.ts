/**
 * Calls to the Orbit AI routes on the Worker (worker/ai.ts). Errors come back as AiError with a
 * message that is safe to show as is.
 */
import { supabase } from '../../lib/supabase';

export type BreakdownItem = { title: string; due_in_days?: number; notes?: string };
export type AiErrorCode = 'not_configured' | 'rate_limited' | 'other';

export class AiError extends Error {
  readonly code: AiErrorCode;
  constructor(code: AiErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export const NOT_CONFIGURED = 'Orbit AI is not set up on this server yet. Ask whoever runs Orbit for your team to add an AI key.';

async function post<T>(path: string, body: unknown): Promise<T> {
  const access = (await supabase.auth.getSession()).data.session?.access_token;
  if (!access) throw new AiError('other', 'Your session expired. Sign in again.');
  let response: Response;
  try {
    response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${access}` }, body: JSON.stringify(body) });
  } catch {
    throw new AiError('other', 'You seem to be offline. Check your connection and try again.');
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: string; code?: string }) | null;
  if (response.ok && data) return data;
  // No Worker in front of the app (plain `npm run dev`) answers like an unconfigured one.
  // A 404 with a code is the Worker saying the task or list is gone, not a missing Worker.
  if (data?.code === 'not_configured' || (response.status === 404 && !data?.code) || (response.status >= 500 && !data)) throw new AiError('not_configured', NOT_CONFIGURED);
  throw new AiError(response.status === 429 ? 'rate_limited' : 'other', data?.error || 'Orbit AI could not answer right now. Please try again.');
}

export const summarizeTask = (taskId: string) => post<{ text: string }>('/api/ai/summarize', { task_id: taskId });
export const statusReport = (nodeId: string) => post<{ text: string }>('/api/ai/summarize', { node_id: nodeId });
export const breakdownTask = (taskId: string) => post<{ items: BreakdownItem[] }>('/api/ai/breakdown', { task_id: taskId });
export const planGoal = (goal: string, listId: string) => post<{ items: BreakdownItem[] }>('/api/ai/breakdown', { goal, list_id: listId });
