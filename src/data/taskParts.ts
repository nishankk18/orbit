/**
 * Writes to the things that hang off a task: checklists, comments and reactions, dependencies and
 * links, attachments. Each refreshes the part of the task it touched (and Realtime tells everyone
 * else); checklist toggles are optimistic because people click through them quickly.
 */
import { toast } from 'sonner';

import { errorMessage } from '../lib/errors';
import { rankAfter } from '../lib/rank';
import { db, supabase } from '../lib/supabase';
import type { RichDoc, TaskRelation } from '../lib/types';
import { sendInOrder } from './pending';
import { queryClient } from './queryClient';
import { taskKeys, type ChecklistWithItems } from './tasks';

function refreshPart(taskId: string, part: string) {
  return queryClient.invalidateQueries({ queryKey: taskKeys.part(taskId, part) });
}

/**
 * Run a write and report problems. Success is decided by the error alone: an insert or delete
 * without .select() succeeds with data: null.
 */
async function run<T>(promise: PromiseLike<{ data: T; error: unknown }>): Promise<{ ok: true; data: T } | { ok: false; data: null }> {
  const { data, error } = await promise;
  if (error) {
    toast.error(errorMessage(error));
    return { ok: false, data: null };
  }
  return { ok: true, data };
}

// ---------------------------------------------------------------------------------------------
// Checklists
// ---------------------------------------------------------------------------------------------

export async function addChecklist(taskId: string, name = 'Checklist', afterRank?: string | null): Promise<string | null> {
  const result = await run(db.from('checklists').insert({ task_id: taskId, name, rank: rankAfter(afterRank) } as never).select('id').single());
  await refreshPart(taskId, 'checklists');
  return (result.data as { id: string } | null)?.id ?? null;
}

export async function renameChecklist(taskId: string, id: string, name: string): Promise<void> {
  await run(supabase.from('checklists').update({ name }).eq('id', id));
  await refreshPart(taskId, 'checklists');
}

export async function deleteChecklist(taskId: string, id: string): Promise<void> {
  await run(supabase.from('checklists').delete().eq('id', id));
  await refreshPart(taskId, 'checklists');
}

/** Pass a client-generated id to reconcile an optimistic item with the row that comes back. */
export async function addChecklistItem(taskId: string, checklistId: string, title: string, afterRank?: string | null, id?: string): Promise<boolean> {
  const { ok } = await run(db.from('checklist_items').insert({ ...(id ? { id } : {}), checklist_id: checklistId, title, rank: rankAfter(afterRank) } as never));
  await refreshPart(taskId, 'checklists');
  return ok;
}

/** Optimistic checklist writes in flight, per task: the list is re-read once they have all landed. */
const checklistWrites = new Map<string, number>();

/**
 * Ticking items is optimistic and people click through them quickly. Writes to one item go out in
 * order (a quick check and uncheck must not land the other way round), and the checklist is re-read
 * only after the last write for the task lands: a re-read in between would show the first click's
 * result over the second's.
 */
export async function updateChecklistItem(taskId: string, id: string, patch: { title?: string; done?: boolean; assignee_id?: string | null; rank?: string; checklist_id?: string }): Promise<void> {
  const key = taskKeys.part(taskId, 'checklists');
  const apply = (lists: ChecklistWithItems[]) => lists.map((c) => ({ ...c, items: c.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  const prev = queryClient.getQueryData<ChecklistWithItems[]>(key);
  if (prev) {
    // A re-read already on its way predates this write: its answer must not replace it.
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    queryClient.setQueryData(key, apply(queryClient.getQueryData<ChecklistWithItems[]>(key) ?? prev));
  }
  checklistWrites.set(taskId, (checklistWrites.get(taskId) ?? 0) + 1);
  try {
    const { error } = await sendInOrder([id], async () => await supabase.from('checklist_items').update(patch).eq('id', id));
    if (error) toast.error(errorMessage(error));
  } finally {
    const left = (checklistWrites.get(taskId) ?? 1) - 1;
    if (left > 0) checklistWrites.set(taskId, left);
    else checklistWrites.delete(taskId);
    if (left <= 0) await refreshPart(taskId, 'checklists');
  }
}

export async function deleteChecklistItem(taskId: string, id: string): Promise<void> {
  await run(supabase.from('checklist_items').delete().eq('id', id));
  await refreshPart(taskId, 'checklists');
}

// ---------------------------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------------------------

/** Mentioned people are read out of the document's mention nodes. */
export function mentionsIn(doc: RichDoc | null | undefined): string[] {
  const out = new Set<string>();
  const walk = (n: RichDoc | undefined) => {
    if (!n) return;
    if (n.type === 'mention' && typeof n.attrs?.id === 'string') out.add(n.attrs.id);
    n.content?.forEach(walk);
  };
  walk(doc ?? undefined);
  return [...out];
}

export function plainText(doc: RichDoc | null | undefined): string {
  const parts: string[] = [];
  const walk = (n: RichDoc | undefined, block: boolean) => {
    if (!n) return;
    if (n.type === 'text') parts.push(n.text ?? '');
    else if (n.type === 'mention') parts.push(`@${String(n.attrs?.label ?? '')}`);
    else if (n.type === 'hardBreak') parts.push('\n');
    n.content?.forEach((c) => walk(c, false));
    if (block && n.type !== 'doc') parts.push('\n');
  };
  for (const block of doc?.content ?? []) walk(block, true);
  return parts.join('').replace(/\n{3,}/g, '\n\n').trim();
}

export async function addComment(taskId: string, body: RichDoc, opts: { parentId?: string | null; assigneeId?: string | null } = {}): Promise<boolean> {
  const text = plainText(body);
  if (!text) return false;
  const { ok } = await run(
    db.from('comments').insert({ task_id: taskId, body, body_text: text, mentions: mentionsIn(body), parent_id: opts.parentId ?? null, assignee_id: opts.assigneeId ?? null } as never),
  );
  await refreshPart(taskId, 'comments');
  return ok;
}

export async function editComment(taskId: string, id: string, body: RichDoc): Promise<void> {
  await run(supabase.from('comments').update({ body: body as never, body_text: plainText(body), mentions: mentionsIn(body) }).eq('id', id));
  await refreshPart(taskId, 'comments');
}

/** Updates a comment; false when it failed or row level security turned it away (0 rows). */
async function updateComment(taskId: string, id: string, patch: Record<string, unknown>): Promise<boolean> {
  const { ok, data: rows } = await run(supabase.from('comments').update(patch as never).eq('id', id).select('id'));
  await refreshPart(taskId, 'comments');
  if (!ok) return false;
  if (!(rows as unknown[]).length) {
    toast.error('You do not have permission to change that comment.');
    return false;
  }
  return true;
}

export function deleteComment(taskId: string, id: string): Promise<boolean> {
  return updateComment(taskId, id, { deleted_at: new Date().toISOString() });
}

export function resolveComment(taskId: string, id: string, resolved: boolean): Promise<boolean> {
  return updateComment(taskId, id, { resolved_at: resolved ? new Date().toISOString() : null });
}

export function assignComment(taskId: string, id: string, assigneeId: string | null): Promise<boolean> {
  return updateComment(taskId, id, { assignee_id: assigneeId });
}

export async function toggleReaction(taskId: string, commentId: string, emoji: string, mine: boolean, me: string): Promise<void> {
  if (mine) await run(supabase.from('comment_reactions').delete().eq('comment_id', commentId).eq('user_id', me).eq('emoji', emoji));
  else await run(db.from('comment_reactions').insert({ comment_id: commentId, emoji } as never));
  await refreshPart(taskId, 'comments');
}

// ---------------------------------------------------------------------------------------------
// Dependencies and links
// ---------------------------------------------------------------------------------------------

/** `from` blocks `to` (to waits on from), or the two are simply related. */
export async function addRelation(fromTaskId: string, toTaskId: string, kind: TaskRelation['kind']): Promise<boolean> {
  if (fromTaskId === toTaskId) return false;
  const { ok } = await run(db.from('task_relations').insert({ from_task_id: fromTaskId, to_task_id: toTaskId, kind } as never));
  await Promise.all([refreshPart(fromTaskId, 'task_relations'), refreshPart(toTaskId, 'task_relations'), queryClient.invalidateQueries({ queryKey: ['relations'] })]);
  return ok;
}

export async function removeRelation(relation: Pick<TaskRelation, 'id' | 'from_task_id' | 'to_task_id'>): Promise<boolean> {
  const { ok, data: rows } = await run(supabase.from('task_relations').delete().eq('id', relation.id).select('id'));
  await Promise.all([refreshPart(relation.from_task_id, 'task_relations'), refreshPart(relation.to_task_id, 'task_relations'), queryClient.invalidateQueries({ queryKey: ['relations'] })]);
  return ok && (rows as unknown[]).length > 0;
}

// ---------------------------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------------------------

const MAX_BYTES = 50 * 1024 * 1024;

/**
 * Files a browser would run as a page (HTML, SVG, XML, scripts) are stored as plain binary, so
 * opening one downloads it instead of rendering it on the storage origin (a phishing vector).
 */
const ACTIVE_TYPES = /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/javascript|application\/javascript|application\/x-javascript)\b/i;

export function storedContentType(mime: string): string {
  if (!mime || ACTIVE_TYPES.test(mime)) return 'application/octet-stream';
  return mime;
}

export function isActiveContent(mime: string): boolean {
  return ACTIVE_TYPES.test(mime);
}

function safeName(name: string): string {
  return name.replace(/[^\w.\- ]+/g, '_').slice(-120) || 'file';
}

export async function uploadAttachment(task: { id: string; workspace_id: string }, file: File, opts: { commentId?: string | null; fieldId?: string | null } = {}): Promise<boolean> {
  if (file.size > MAX_BYTES) {
    toast.error(`${file.name} is larger than 50 MB.`);
    return false;
  }
  const path = `${task.workspace_id}/${task.id}/${crypto.randomUUID()}-${safeName(file.name)}`;
  const upload = await supabase.storage.from('attachments').upload(path, file, { contentType: storedContentType(file.type), upsert: false });
  if (upload.error) {
    toast.error(errorMessage(upload.error, `Could not upload ${file.name}.`));
    return false;
  }
  const { ok } = await run(
    db.from('attachments').insert({ task_id: task.id, comment_id: opts.commentId ?? null, field_id: opts.fieldId ?? null, name: file.name.slice(0, 255), mime: file.type || 'application/octet-stream', size: file.size, storage_path: path } as never),
  );
  if (!ok) await supabase.storage.from('attachments').remove([path]);
  await refreshPart(task.id, 'attachments');
  return ok;
}

export async function deleteAttachment(taskId: string, attachment: { id: string; storage_path: string }): Promise<void> {
  const { ok } = await run(supabase.from('attachments').delete().eq('id', attachment.id));
  if (ok) await supabase.storage.from('attachments').remove([attachment.storage_path]);
  await refreshPart(taskId, 'attachments');
}

/** A short-lived link to download or preview a private attachment. `quiet` skips the error toast (thumbnails). */
export async function attachmentUrl(storagePath: string, download?: string, opts: { quiet?: boolean } = {}): Promise<string | null> {
  const { data, error } = await supabase.storage.from('attachments').createSignedUrl(storagePath, 3600, download ? { download } : undefined);
  if (error) {
    if (!opts.quiet) toast.error(errorMessage(error));
    return null;
  }
  return data.signedUrl;
}
