/**
 * Docs: the pages of a doc node, one page's content, and writes to them.
 *
 * Saves are optimistic: each page remembers the version its open content was loaded at (`base`),
 * and a save only lands `where version = base`. A save that matches nothing means someone else
 * saved first; the caller shows that and reloads. Realtime announces page changes on ws:<id> as
 * table 'doc_pages', which refetches every query under ['ws', ws, 'doc_pages'].
 */
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';

import { errorMessage } from '../lib/errors';
import { db, supabase } from '../lib/supabase';
import type { RichDoc } from '../lib/types';
import { useUndo } from '../stores/undo';
import { queryClient } from './queryClient';

export type DocPageMeta = { id: string; node_id: string; parent_page_id: string | null; title: string; rank: string; version: number; updated_by: string | null; updated_at: string };
export type DocPage = DocPageMeta & { content: RichDoc; content_text: string };

const META = 'id, node_id, parent_page_id, title, rank, version, updated_by, updated_at';

export const docKeys = {
  all: (ws: string) => ['ws', ws, 'doc_pages'] as const,
  pages: (ws: string, nodeId: string) => ['ws', ws, 'doc_pages', 'node', nodeId] as const,
  page: (ws: string, id: string) => ['ws', ws, 'doc_pages', 'page', id] as const,
};

export function usePages(ws: string, nodeId: string) {
  return useQuery({
    queryKey: docKeys.pages(ws, nodeId),
    queryFn: async (): Promise<DocPageMeta[]> => {
      const { data, error } = await supabase.from('doc_pages').select(META).eq('node_id', nodeId).is('deleted_at', null).order('rank').order('id');
      if (error) throw error;
      return data as DocPageMeta[];
    },
  });
}

export function usePage(ws: string, id: string | null) {
  return useQuery({
    queryKey: docKeys.page(ws, id ?? ''),
    enabled: !!id,
    queryFn: async (): Promise<DocPage | null> => {
      const { data, error } = await supabase.from('doc_pages').select(`${META}, content, content_text`).eq('id', id!).is('deleted_at', null).maybeSingle();
      if (error) throw error;
      return data as DocPage | null;
    },
  });
}

/** The version each page's open content was loaded at (or last saved by me). */
const base = new Map<string, number>();
export const baseVersion = (id: string): number | undefined => base.get(id);
export const setBaseVersion = (id: string, version: number): void => void base.set(id, version);

function patchCaches(ws: string, id: string, patch: Partial<DocPage>) {
  const page = queryClient.getQueryData<DocPage | null>(docKeys.page(ws, id));
  if (page) queryClient.setQueryData(docKeys.page(ws, id), { ...page, ...patch });
  for (const [key, list] of queryClient.getQueriesData<DocPageMeta[]>({ queryKey: [...docKeys.all(ws), 'node'] })) {
    if (list?.some((p) => p.id === id)) queryClient.setQueryData(key, list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }
}

export type SaveResult = 'saved' | 'conflict' | 'failed';

/** Save a page's title and/or content against the version it was loaded at. */
export async function savePage(ws: string, id: string, patch: { title?: string; content?: RichDoc; content_text?: string }): Promise<SaveResult> {
  const version =
    base.get(id) ??
    queryClient.getQueryData<DocPage | null>(docKeys.page(ws, id))?.version ??
    queryClient
      .getQueriesData<DocPageMeta[]>({ queryKey: [...docKeys.all(ws), 'node'] })
      .flatMap(([, list]) => list ?? [])
      .find((p) => p.id === id)?.version;
  if (version === undefined) return 'failed';
  const { data, error } = await db.from('doc_pages').update(patch as never).eq('id', id).eq('version', version).select('version, updated_at, updated_by');
  if (error) {
    toast.error(errorMessage(error, 'Could not save this page.'));
    return 'failed';
  }
  const row = (data as { version: number; updated_at: string; updated_by: string | null }[] | null)?.[0];
  if (!row) return 'conflict';
  base.set(id, row.version);
  patchCaches(ws, id, { ...patch, ...row });
  return 'saved';
}

export async function createPage(ws: string, nodeId: string, input: { parent_page_id: string | null; rank: string; title?: string }): Promise<string | null> {
  const id = crypto.randomUUID();
  const { error } = await db.from('doc_pages').insert({ id, node_id: nodeId, parent_page_id: input.parent_page_id, rank: input.rank, title: input.title ?? '' } as never);
  if (error) {
    toast.error(errorMessage(error, 'Could not add a page.'));
    return null;
  }
  await queryClient.invalidateQueries({ queryKey: docKeys.pages(ws, nodeId) });
  return id;
}

/** Reorder or nest a page. Neither changes its version, so open editors keep saving. */
export async function movePage(ws: string, nodeId: string, id: string, patch: { parent_page_id: string | null; rank: string }): Promise<void> {
  const key = docKeys.pages(ws, nodeId);
  const prev = queryClient.getQueryData<DocPageMeta[]>(key);
  if (prev) queryClient.setQueryData(key, prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const { error } = await db.from('doc_pages').update(patch as never).eq('id', id);
  if (error) {
    if (prev) queryClient.setQueryData(key, prev);
    toast.error(errorMessage(error, 'Could not move that page.'));
  }
  void queryClient.invalidateQueries({ queryKey: key });
}

/** Delete a page and its subpages (Undo brings them back). */
export async function deletePage(ws: string, nodeId: string, id: string, label: string): Promise<boolean> {
  const key = docKeys.pages(ws, nodeId);
  const { error } = await db.from('doc_pages').update({ deleted_at: new Date().toISOString() } as never).eq('id', id);
  if (error) {
    toast.error(errorMessage(error, 'Could not delete that page.'));
    return false;
  }
  await queryClient.invalidateQueries({ queryKey: key });
  useUndo.getState().push(label, async () => {
    const { error: e } = await db.from('doc_pages').update({ deleted_at: null } as never).eq('id', id);
    if (e) throw e;
    await queryClient.invalidateQueries({ queryKey: key });
  });
  return true;
}
