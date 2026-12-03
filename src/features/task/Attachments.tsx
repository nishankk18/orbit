/**
 * Files on a task. Drop them anywhere on the task, paste a screenshot, or browse; each upload
 * shows as a pending tile straight away. Images get lazy thumbnails from short-lived signed URLs
 * (fetched only once the tile scrolls into view) and open in a preview; other files open in a new
 * tab or download. Files attached to a "Files" custom field are shown in that field instead.
 */
import { useQuery } from '@tanstack/react-query';
import {
  Download,
  ExternalLink,
  File as FileIcon,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Paperclip,
  Plus,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { queryClient } from '../../data/queryClient';
import { attachmentUrl, deleteAttachment, isActiveContent, uploadAttachment } from '../../data/taskParts';
import { taskKeys, useAttachments } from '../../data/tasks';
import { relativeTime, zonedParts } from '../../lib/dates';
import { cn } from '../../lib/cn';
import type { Attachment, CustomField, TaskRow } from '../../lib/types';
import { Button } from '../../ui/Button';
import { ConfirmDialog, Dialog } from '../../ui/Dialog';
import { Spinner } from '../../ui/misc';
import { useFieldEnv } from '../fields/env';
import { SectionHeader, sectionClass } from './Subtasks';

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 10 ? Math.round(n) : Math.round(n * 10) / 10} ${units[i]}`;
}

export type FileKind = 'image' | 'video' | 'audio' | 'pdf' | 'sheet' | 'doc' | 'archive' | 'code' | 'other';

export function fileKind(mime: string, name: string): FileKind {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  if (/^image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)$/.test(mime) || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg'].includes(ext)) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (/spreadsheet|excel|csv/.test(mime) || ['xls', 'xlsx', 'csv', 'numbers', 'ods'].includes(ext)) return 'sheet';
  if (/zip|compressed|tar|rar|7z|gzip/.test(mime) || ['zip', 'rar', '7z', 'tar', 'gz', 'tgz'].includes(ext)) return 'archive';
  if (['js', 'ts', 'tsx', 'jsx', 'json', 'html', 'css', 'py', 'rb', 'go', 'rs', 'java', 'sql', 'sh', 'yml', 'yaml', 'xml'].includes(ext)) return 'code';
  if (mime.startsWith('text/') || /word|document|rtf|presentation|powerpoint|keynote/.test(mime) || ['doc', 'docx', 'txt', 'md', 'rtf', 'pages', 'ppt', 'pptx', 'key', 'odt'].includes(ext)) return 'doc';
  return 'other';
}

const KIND_ICONS: Record<FileKind, LucideIcon> = {
  image: FileImage,
  video: FileVideo,
  audio: FileAudio,
  pdf: FileText,
  sheet: FileSpreadsheet,
  doc: FileText,
  archive: FileArchive,
  code: FileCode,
  other: FileIcon,
};

/** Clipboard images arrive as "image.png"; give them a name worth keeping, stamped in the person's zone. */
export function pastedFileName(file: { name: string; type: string }, tz: string, now: Date = new Date()): string {
  if (file.name && !/^image\.(png|jpe?g|gif|webp)$/i.test(file.name)) return file.name;
  const ext = (/^image\/([a-z0-9]+)/i.exec(file.type)?.[1] ?? 'png').replace('jpeg', 'jpg');
  const pad = (n: number) => String(n).padStart(2, '0');
  const p = zonedParts(now, tz);
  const stamp = `${p.y}-${pad(p.m + 1)}-${pad(p.d)} ${pad(p.hour)}.${pad(p.minute)}.${pad(p.second)}`;
  return `Pasted image ${stamp}.${ext}`;
}

/**
 * Whether a paste is files for the task. Outside text fields any file is (a screenshot, a file
 * copied in Finder). Inside one, only a paste with no text to go with it: a screenshot in the
 * description or a comment would otherwise vanish, while a copy from Word or a spreadsheet (text
 * plus a picture of it) must still paste as text.
 */
export function pasteIsFiles(types: readonly string[], inTextField: boolean): boolean {
  if (!types.includes('Files')) return false;
  return !inTextField || !types.includes('text/plain');
}

function hasFiles(e: DragEvent): boolean {
  return !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
}

// ---------------------------------------------------------------------------------------------
// Opening files
// ---------------------------------------------------------------------------------------------

function useSignedUrl(path: string, enabled: boolean) {
  return useQuery({
    queryKey: ['attachmentUrl', path],
    // Quiet: a thumbnail or preview that cannot load shows a file icon or "Preview unavailable"
    // where it is; a toast for each tile on the task would only pile up.
    queryFn: () => attachmentUrl(path, undefined, { quiet: true }),
    enabled,
    // Signed for an hour; refresh well before that.
    staleTime: 45 * 60_000,
    gcTime: 50 * 60_000,
    retry: false,
  });
}

async function downloadFile(a: Pick<Attachment, 'storage_path' | 'name'>): Promise<void> {
  const url = await attachmentUrl(a.storage_path, a.name);
  if (!url) return;
  const link = document.createElement('a');
  link.href = url;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function openFile(a: Pick<Attachment, 'storage_path' | 'name' | 'mime'>): Promise<void> {
  // Files a browser would run as a page (HTML, SVG, scripts) are downloaded, never opened.
  if (isActiveContent(a.mime)) return downloadFile(a);
  // Open the tab inside the click so popup blockers allow it, then point it at the signed URL.
  const win = window.open('', '_blank');
  const url = await attachmentUrl(a.storage_path);
  if (!url) {
    win?.close();
    return;
  }
  if (win) {
    win.opener = null;
    win.location.href = url;
  } else window.open(url, '_blank', 'noopener');
}

// ---------------------------------------------------------------------------------------------
// Storing files
// ---------------------------------------------------------------------------------------------

const storeAttachment = (task: { id: string; workspace_id: string }, file: File, fieldId: string | null) => uploadAttachment(task, file, { fieldId });
const deleteStored = (taskId: string, a: Pick<Attachment, 'id' | 'storage_path'>) => deleteAttachment(taskId, a);

function removeFromCache(taskId: string, id: string) {
  const key = taskKeys.part(taskId, 'attachments');
  const prev = queryClient.getQueryData<Attachment[]>(key);
  if (prev) queryClient.setQueryData(key, prev.filter((a) => a.id !== id));
}

function useInView<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setSeen(true);
        io.disconnect();
      }
    }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

// ---------------------------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------------------------

type Pending = { key: string; name: string; size: number; mime: string; preview?: string };

function Thumb({ kind, url, name }: { kind: FileKind; url?: string | null; name: string }) {
  const Icon = KIND_ICONS[kind];
  const [broken, setBroken] = useState(false);
  if (kind === 'image' && url && !broken) {
    return <img src={url} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className="size-full object-cover" draggable={false} />;
  }
  const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toUpperCase();
  return (
    <span className="flex flex-col items-center gap-1 text-ink-3">
      <Icon size={26} strokeWidth={1.5} aria-hidden />
      {ext && <span className="text-[10px] font-semibold tracking-wide text-ink-4">{ext}</span>}
    </span>
  );
}

function Tile({ a, canDelete, onPreview, onDelete }: { a: Attachment; canDelete: boolean; onPreview: (a: Attachment) => void; onDelete: (a: Attachment) => void }) {
  const env = useFieldEnv();
  const kind = fileKind(a.mime, a.name);
  const [ref, seen] = useInView<HTMLDivElement>();
  const url = useSignedUrl(a.storage_path, kind === 'image' && seen);
  const author = a.created_by ? env.peopleById.get(a.created_by)?.display_name : undefined;
  return (
    <div ref={ref} role="listitem" className="group/tile relative overflow-hidden rounded-lg border border-line bg-panel transition-shadow hover:shadow-card">
      <button
        onClick={() => (kind === 'image' ? onPreview(a) : void openFile(a))}
        className="block w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        aria-label={`${kind === 'image' ? 'Preview' : 'Open'} ${a.name}`}
        title={`${a.name}${author ? ` · added by ${author}` : ''}`}
      >
        <span className="flex aspect-[4/3] items-center justify-center overflow-hidden bg-subtle">
          {kind === 'image' && seen && url.isLoading ? <span className="size-full animate-pulse bg-muted" /> : <Thumb kind={kind} url={url.data} name={a.name} />}
        </span>
        <span className="block border-t border-line px-2 py-1.5">
          <span className="block truncate text-xs font-medium text-ink">{a.name}</span>
          <span className="block truncate text-[11px] text-ink-4">
            {formatBytes(a.size)} · {relativeTime(a.created_at)}
          </span>
        </span>
      </button>
      <div className="absolute top-1.5 right-1.5 flex gap-1 transition-opacity focus-within:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/tile:opacity-100">
        <button aria-label={`Download ${a.name}`} onClick={() => void downloadFile(a)} className="flex size-7 items-center justify-center rounded-md bg-panel/95 text-ink-2 shadow-card hover:text-ink">
          <Download size={14} />
        </button>
        {canDelete && (
          <button aria-label={`Delete ${a.name}`} onClick={() => onDelete(a)} className="flex size-7 items-center justify-center rounded-md bg-panel/95 text-ink-2 shadow-card hover:text-danger">
            <Trash2 size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

function PendingTile({ p }: { p: Pending }) {
  const kind = fileKind(p.mime, p.name);
  return (
    <div role="listitem" aria-busy="true" className="relative overflow-hidden rounded-lg border border-dashed border-line-strong bg-panel">
      <span className="relative flex aspect-[4/3] items-center justify-center overflow-hidden bg-subtle">
        {p.preview ? <img src={p.preview} alt="" className="size-full object-cover opacity-60" /> : <Thumb kind={kind} name={p.name} />}
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex items-center gap-1.5 rounded-full bg-panel/95 px-2 py-1 text-[11px] font-medium text-ink-2 shadow-card">
            <Spinner className="size-3" /> Uploading
          </span>
        </span>
      </span>
      <span className="block border-t border-line px-2 py-1.5">
        <span className="block truncate text-xs font-medium text-ink-3">{p.name}</span>
        <span className="mt-1 block h-1 overflow-hidden rounded-full bg-muted">
          <span className="block h-full w-full animate-pulse rounded-full bg-accent/60" />
        </span>
      </span>
    </div>
  );
}

function ImagePreview({ a, onClose, canDelete, onDelete }: { a: Attachment | null; onClose: () => void; canDelete: boolean; onDelete: (a: Attachment) => void }) {
  const url = useSignedUrl(a?.storage_path ?? '', !!a);
  return (
    <Dialog
      open={!!a}
      onOpenChange={(o) => !o && onClose()}
      title={a?.name ?? ''}
      description={a ? `${formatBytes(a.size)} · ${relativeTime(a.created_at)}` : undefined}
      className="max-w-4xl"
      footer={
        a && (
          <>
            {canDelete && (
              <Button variant="ghost" className="mr-auto text-danger" icon={<Trash2 size={14} />} onClick={() => onDelete(a)}>
                Delete
              </Button>
            )}
            <Button variant="ghost" icon={<ExternalLink size={14} />} onClick={() => void openFile(a)}>
              Open original
            </Button>
            <Button variant="primary" icon={<Download size={14} />} onClick={() => void downloadFile(a)}>
              Download
            </Button>
          </>
        )
      }
    >
      <div className="flex min-h-48 items-center justify-center rounded-lg bg-subtle">
        {url.data ? <img src={url.data} alt={a?.name ?? ''} className="max-h-[62vh] max-w-full rounded-md object-contain" /> : url.isLoading ? <Spinner /> : <span className="text-xs text-ink-3">Preview unavailable</span>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
// Uploading
// ---------------------------------------------------------------------------------------------

function useUploader(task: Pick<TaskRow, 'id' | 'workspace_id'>, fieldId?: string) {
  const [pending, setPending] = useState<Pending[]>([]);
  const taskId = task.id;
  const workspaceId = task.workspace_id;
  const upload = useCallback(
    (files: File[]) => {
      for (const file of files) {
        const key = crypto.randomUUID();
        const preview = fileKind(file.type, file.name) === 'image' && file.size < 15 * 1024 * 1024 ? URL.createObjectURL(file) : undefined;
        setPending((p) => [...p, { key, name: file.name, size: file.size, mime: file.type, preview }]);
        void storeAttachment({ id: taskId, workspace_id: workspaceId }, file, fieldId ?? null).finally(() => {
          setPending((p) => p.filter((x) => x.key !== key));
          if (preview) URL.revokeObjectURL(preview);
        });
      }
    },
    [taskId, workspaceId, fieldId],
  );
  return { pending, upload };
}

// ---------------------------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------------------------

export const Attachments = memo(function Attachments({ task, canEdit }: { task: TaskRow; canEdit: boolean }) {
  const env = useFieldEnv();
  const query = useAttachments(task.id);
  const files = useMemo(() => (query.data ?? []).filter((a) => !a.comment_id && !a.field_id), [query.data]);
  const { pending, upload } = useUploader(task);
  const sectionRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<Attachment | null>(null);
  const [confirm, setConfirm] = useState<Attachment | null>(null);
  const headingId = useId();

  // The task's root element (panel or page) hosts the drop zone and the paste listener.
  const attachSection = useCallback((el: HTMLElement | null) => {
    sectionRef.current = el;
    if (el) setRoot(el.closest<HTMLElement>('[data-task-root]'));
  }, []);

  const reveal = useCallback(() => sectionRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), []);

  // The whole task is the drop zone: files dropped anywhere on it (and not taken by the editor)
  // attach here, and the browser never navigates away to the file. Someone who cannot attach gets
  // a "no drop" cursor instead, rather than losing the app to the file the browser would open.
  useEffect(() => {
    if (!root) return;
    if (!canEdit) {
      const refuse = (e: DragEvent) => {
        if (!hasFiles(e) || e.defaultPrevented) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
      };
      root.addEventListener('dragover', refuse);
      root.addEventListener('drop', refuse);
      return () => {
        root.removeEventListener('dragover', refuse);
        root.removeEventListener('drop', refuse);
      };
    }
    let depth = 0;
    let idle: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      depth = 0;
      clearTimeout(idle);
      setDragging(false);
    };
    // Browsers do not always pair dragenter with dragleave (Escape mid-drag, Safari's missing
    // relatedTarget), so a drag that stops sending dragover is over too.
    const watch = () => {
      clearTimeout(idle);
      idle = setTimeout(stop, 900);
    };
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth += 1;
      setDragging(true);
      watch();
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      watch();
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) stop();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      stop();
      if (e.defaultPrevented) return;
      e.preventDefault();
      const list = [...(e.dataTransfer?.files ?? [])];
      if (list.length) {
        upload(list);
        reveal();
      }
    };
    root.addEventListener('dragenter', enter);
    root.addEventListener('dragover', over);
    root.addEventListener('dragleave', leave);
    root.addEventListener('drop', drop);
    return () => {
      clearTimeout(idle);
      root.removeEventListener('dragenter', enter);
      root.removeEventListener('dragover', over);
      root.removeEventListener('dragleave', leave);
      root.removeEventListener('drop', drop);
    };
  }, [root, canEdit, upload, reveal]);

  // Paste a screenshot while the task has focus. A field that handles files itself (a comment
  // composer attaching to its comment) claims the paste first by preventing its default.
  const tz = env.tz;
  useEffect(() => {
    if (!root || !canEdit) return;
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || !e.clipboardData) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || !root.contains(target)) return;
      const list = [...e.clipboardData.files];
      if (!list.length) return;
      const types = [...e.clipboardData.types, 'Files'];
      const inTextField = !!target.closest('input, textarea, [contenteditable="true"], [contenteditable=""]');
      if (!pasteIsFiles(types, inTextField)) return;
      e.preventDefault();
      upload(list.map((f) => new File([f], pastedFileName(f, tz), { type: f.type })));
      reveal();
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [root, canEdit, upload, reveal, tz]);

  const canDelete = (a: Attachment) => canEdit || a.created_by === env.me;

  function remove(a: Attachment) {
    setPreview(null);
    removeFromCache(task.id, a.id);
    void deleteStored(task.id, a);
  }

  const count = files.length + pending.length;
  // Nothing to show, but the task root is still found through here so stray drops stay harmless.
  if (!canEdit && !files.length && !query.isLoading) return <span ref={attachSection} hidden />;

  return (
    <section ref={attachSection} aria-labelledby={headingId} className={sectionClass}>
      <SectionHeader
        id={headingId}
        icon={<Paperclip size={14} />}
        title="Attachments"
        count={count || undefined}
        actions={
          canEdit ? (
            <button onClick={() => inputRef.current?.click()} className="flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-3 hover:bg-hover hover:text-ink">
              <Upload size={13} /> Upload
            </button>
          ) : null
        }
      />
      {canEdit && (
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const list = [...(e.target.files ?? [])];
            e.target.value = '';
            if (list.length) upload(list);
          }}
        />
      )}
      {query.isLoading ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4" aria-busy="true" aria-label="Loading attachments">
          {[0, 1].map((i) => (
            <div key={i} className="aspect-[4/3] animate-pulse rounded-lg bg-muted" />
          ))}
        </div>
      ) : query.error ? (
        <div className="flex items-center gap-2 text-xs text-danger">
          Could not load attachments.
          <button className="text-accent-ink hover:underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </div>
      ) : count ? (
        <div role="list" className={cn('grid grid-cols-2 gap-2 rounded-lg transition-colors sm:grid-cols-3 md:grid-cols-4', dragging && 'bg-accent-soft/40 ring-2 ring-accent/40 ring-offset-4 ring-offset-panel')}>
          {files.map((a) => (
            <Tile key={a.id} a={a} canDelete={canDelete(a)} onPreview={setPreview} onDelete={setConfirm} />
          ))}
          {pending.map((p) => (
            <PendingTile key={p.key} p={p} />
          ))}
        </div>
      ) : (
        canEdit && (
          <button
            onClick={() => inputRef.current?.click()}
            className={cn(
              'flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed px-4 py-6 text-center transition-colors',
              dragging ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line-strong text-ink-3 hover:border-ink-4 hover:bg-subtle',
            )}
          >
            <Upload size={18} aria-hidden />
            <span className="text-[13px] font-medium">{dragging ? 'Drop to attach' : 'Drop files here, paste a screenshot, or browse'}</span>
            <span className="text-[11px] text-ink-4">Up to 50 MB per file</span>
          </button>
        )
      )}
      {dragging &&
        root &&
        createPortal(
          <div className="pointer-events-none absolute inset-2 z-30 flex items-end justify-center rounded-xl border-2 border-dashed border-accent bg-accent/5 pb-8 animate-in">
            <span className="flex items-center gap-2 rounded-full bg-accent px-3 py-1.5 text-[13px] font-medium text-white shadow-pop">
              <Upload size={14} aria-hidden /> Drop to attach to this task
            </span>
          </div>,
          root,
        )}
      <ImagePreview a={preview} onClose={() => setPreview(null)} canDelete={!!preview && canDelete(preview)} onDelete={(a) => setConfirm(a)} />
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete this file?"
        description={confirm ? `“${confirm.name}” will be removed from the task for everyone. This cannot be undone.` : ''}
        confirmLabel="Delete file"
        danger
        onConfirm={() => confirm && remove(confirm)}
      />
    </section>
  );
});

// ---------------------------------------------------------------------------------------------
// A "Files" custom field, shown in the properties grid
// ---------------------------------------------------------------------------------------------

export function FieldFiles({ task, field, canEdit }: { task: TaskRow; field: CustomField; canEdit: boolean }) {
  const env = useFieldEnv();
  const query = useAttachments(task.id);
  const files = useMemo(() => (query.data ?? []).filter((a) => a.field_id === field.id), [query.data, field.id]);
  const { pending, upload } = useUploader(task, field.id);
  const inputRef = useRef<HTMLInputElement>(null);
  const [confirm, setConfirm] = useState<Attachment | null>(null);

  return (
    <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-1 px-2 py-1">
      {files.map((a) => {
        const Icon = KIND_ICONS[fileKind(a.mime, a.name)];
        return (
          <span key={a.id} className="group/chip inline-flex h-6 max-w-[180px] items-center gap-1 rounded-md border border-line bg-subtle pr-0.5 pl-1.5 text-xs text-ink-2">
            <button onClick={() => void openFile(a)} className="flex min-w-0 items-center gap-1 hover:text-ink" title={`${a.name} · ${formatBytes(a.size)}`}>
              <Icon size={12} className="shrink-0 text-ink-3" aria-hidden />
              <span className="truncate">{a.name}</span>
            </button>
            {(canEdit || a.created_by === env.me) && (
              <button aria-label={`Remove ${a.name}`} onClick={() => setConfirm(a)} className="flex size-4 shrink-0 items-center justify-center rounded text-ink-4 hover:text-danger">
                <X size={11} />
              </button>
            )}
          </span>
        );
      })}
      {pending.map((p) => (
        <span key={p.key} className="inline-flex h-6 max-w-[180px] items-center gap-1 rounded-md border border-dashed border-line-strong px-1.5 text-xs text-ink-3">
          <Spinner className="size-3" /> <span className="truncate">{p.name}</span>
        </span>
      ))}
      {canEdit ? (
        <>
          <button onClick={() => inputRef.current?.click()} className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-ink-4 hover:bg-hover hover:text-ink-2">
            <Plus size={12} /> {files.length || pending.length ? 'Add' : 'Add files'}
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const list = [...(e.target.files ?? [])];
              e.target.value = '';
              if (list.length) upload(list);
            }}
          />
        </>
      ) : (
        !files.length && <span className="text-[13px] text-ink-4">Empty</span>
      )}
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Remove this file?"
        description={confirm ? `“${confirm.name}” will be deleted. This cannot be undone.` : ''}
        confirmLabel="Remove file"
        danger
        onConfirm={() => {
          if (!confirm) return;
          removeFromCache(task.id, confirm.id);
          void deleteStored(task.id, confirm);
        }}
      />
    </div>
  );
}
