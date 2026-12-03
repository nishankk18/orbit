/**
 * Intake forms: editors manage a list's forms here; the public page reads and submits through the
 * public_form / submit_form RPCs (they work signed out).
 */
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';

import type { FormQuestionSetting, PublicForm } from '../features/forms/model';
import { errorMessage } from '../lib/errors';
import { db, supabase } from '../lib/supabase';
import { queryClient } from './queryClient';

export type IntakeForm = {
  id: string;
  workspace_id: string;
  list_id: string;
  name: string;
  description: string;
  fields: FormQuestionSetting[];
  public_token: string;
  enabled: boolean;
  default_assignee: string | null;
  default_status: string | null;
  submit_message: string;
  created_by: string | null;
  created_at: string;
};

export type FormInput = Pick<IntakeForm, 'name' | 'description' | 'fields' | 'enabled' | 'default_assignee' | 'default_status' | 'submit_message'>;

const formsKey = (listId: string) => ['forms', listId] as const;

export function useForms(listId: string) {
  return useQuery({
    queryKey: formsKey(listId),
    queryFn: async (): Promise<IntakeForm[]> => {
      const { data, error } = await supabase.from('forms').select('*').eq('list_id', listId).order('created_at');
      if (error) throw error;
      return (data ?? []) as unknown as IntakeForm[];
    },
  });
}

export function formUrl(token: string): string {
  return `${window.location.origin}/f/${token}`;
}

async function done(listId: string, error: unknown): Promise<boolean> {
  if (error) {
    toast.error(errorMessage(error));
    return false;
  }
  await queryClient.invalidateQueries({ queryKey: formsKey(listId) });
  return true;
}

export async function createForm(listId: string, input: FormInput): Promise<IntakeForm | null> {
  const { data, error } = await db.from('forms').insert({ list_id: listId, ...input } as never).select('*').single();
  return (await done(listId, error)) ? (data as unknown as IntakeForm) : null;
}

export async function updateForm(listId: string, id: string, patch: Partial<FormInput>): Promise<boolean> {
  const key = formsKey(listId);
  const prev = queryClient.getQueryData<IntakeForm[]>(key);
  if (prev) queryClient.setQueryData(key, prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  const { error } = await supabase.from('forms').update(patch as never).eq('id', id);
  if (error && prev) queryClient.setQueryData(key, prev);
  return done(listId, error);
}

export async function deleteForm(listId: string, id: string): Promise<boolean> {
  const { error } = await supabase.from('forms').delete().eq('id', id);
  return done(listId, error);
}

export async function fetchPublicForm(token: string): Promise<PublicForm | null> {
  const { data, error } = await supabase.rpc('public_form', { p_token: token });
  if (error) throw error;
  return (data as unknown as PublicForm) ?? null;
}

/** Resolves with the thank-you message (null for the default one); throws with a readable message. */
export async function submitForm(token: string, values: Record<string, unknown>, honeypot: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('submit_form', { p_token: token, p_payload: { values, website: honeypot } as never });
  if (error) throw new Error(errorMessage(error));
  return (data as { message?: string | null } | null)?.message ?? null;
}
