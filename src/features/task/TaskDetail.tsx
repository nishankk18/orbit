/**
 * One task, in full: shared by the side panel and the full page. The row a list already holds
 * paints the task at once while the full record (with its description) loads; after that both
 * caches stay live through the task's and its list's realtime channels.
 */
import { Archive, ArchiveRestore, ArrowRightLeft, Check, ChevronDown, ChevronRight, Copy, CornerDownRight, CornerLeftUp, FileX2, Link2, Maximize2, MoreHorizontal, Repeat, Sparkles, Trash2, X } from 'lucide-react';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { useEngineContext } from '../../data/engine';
import { duplicateTask, trashTasks, updateTasks } from '../../data/mutations';
import { queryClient } from '../../data/queryClient';
import { useChannels, useListChannels, usePresence } from '../../data/realtime';
import { useMyProfile } from '../../data/session';
import { findCachedTask, taskKeys, useTask, useTasks, useTasksById } from '../../data/tasks';
import { pathOf } from '../../data/workspace';
import { isDone } from '../../engine/context';
import { formatTaskDate } from '../../lib/dates';
import { cn } from '../../lib/cn';
import { describeRecurrence, nextOccurrence } from '../../lib/recurrence';
import type { Status, Task, TaskRow } from '../../lib/types';
import { useUi } from '../../stores/ui';
import { AvatarStack } from '../../ui/Avatar';
import { Button, IconButton } from '../../ui/Button';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../../ui/Menu';
import { EmptyState } from '../../ui/misc';
import { Popover, PopoverAnchor, PopoverContent } from '../../ui/Popover';
import { Tooltip } from '../../ui/Tooltip';
import { useFieldEnv } from '../fields/env';
import { useAiDialogs } from '../ai/AiDialogs';
import { TaskSummary } from '../ai/TaskSummary';
import { ListChooser } from '../fields/LocationPicker';
import { StatusPicker, StatusPill } from '../fields/pickers';
import { TaskSearch } from '../fields/TaskPicker';
import { NodeIcon } from '../nodes/NodeIcon';
import { Approvals } from '../portal/Approvals';
import { TaskActivity } from './Activity';
import { Attachments } from './Attachments';
import { Checklists } from './Checklists';
import { TaskDescription } from './Description';
import { formatTaskRef, taskPath, taskUrl, useOpenTask } from './open';
import { Properties } from './Properties';
import { MuteMenuItem } from '../notifications/MuteMenuItem';
import { Relations } from './Relations';
import { Subtasks } from './Subtasks';
import { TimeSection } from '../time/TimeSection';

export type TaskDetailMode = 'panel' | 'page';

// The editor and the feed only care about this task; a list of 10,000 changing around it (other
// people's edits arrive over Realtime) should not re-render them.
const Description = memo(TaskDescription);
const Activity = memo(TaskActivity);

// ---------------------------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------------------------

/** Where "Mark complete" goes: the list's first done status, or back to its first to-do. */
export function completionTarget(statuses: readonly Status[], done: boolean): Status | undefined {
  if (done) return statuses.find((s) => s.category === 'todo') ?? statuses.find((s) => s.category === 'active');
  return statuses.find((s) => s.category === 'done') ?? statuses.find((s) => s.category === 'closed');
}

/** The date the next occurrence of a recurring task will get when this one is completed, if any. */
export function nextOnComplete(task: Pick<TaskRow, 'recurrence' | 'due_at' | 'due_all_day' | 'start_at' | 'start_all_day'>): { iso: string; allDay: boolean } | null {
  const rec = task.recurrence;
  if (!rec || rec.mode === 'on_schedule' || rec.spawned) return null;
  if (rec.count !== undefined && rec.count <= 1) return null;
  const base = task.due_at ?? task.start_at;
  if (!base) return null;
  const allDay = task.due_at ? task.due_all_day : task.start_all_day;
  const iso = nextOccurrence(rec, base, allDay);
  if (rec.until && iso > rec.until) return null;
  return { iso, allDay };
}

/** Ids of a task and everything nested under it (it cannot become a subtask of those). */
export function selfAndDescendants(taskId: string, tasks: readonly Pick<TaskRow, 'id' | 'parent_id'>[]): string[] {
  const children = new Map<string, string[]>();
  for (const t of tasks) {
    if (!t.parent_id) continue;
    const list = children.get(t.parent_id) ?? [];
    list.push(t.id);
    children.set(t.parent_id, list);
  }
  const out = [taskId];
  for (let i = 0; i < out.length; i++) for (const c of children.get(out[i]!) ?? []) if (!out.includes(c)) out.push(c);
  return out;
}

/** No such row (or not one I may read), or an id that is not even a uuid: retrying cannot help. */
export function isNotFound(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === 'PGRST116' || code === '22P02';
}

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error('Could not copy. Your browser blocked clipboard access.');
  }
}

function fitHeight(el: HTMLTextAreaElement) {
  el.style.height = '0px';
  el.style.height = `${el.scrollHeight}px`;
}

const NO_TASKS: TaskRow[] = [];
const NO_IDS: string[] = [];

// ---------------------------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------------------------

function Breadcrumb({ listId }: { listId: string }) {
  const env = useFieldEnv();
  const path = pathOf(env.tree, listId);
  if (!path.length) return <span className="truncate text-ink-4">…</span>;
  return (
    <ol className="flex min-w-0 items-center gap-0.5">
      {path.map((n, i) => {
        const last = i === path.length - 1;
        return (
          <li key={n.id} className={cn('flex min-w-0 items-center gap-0.5', !last && 'hidden sm:flex')}>
            <Link to={`/w/${env.slug}/n/${n.id}`} className={cn('flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 hover:bg-hover hover:text-ink', last && 'text-ink-2')} aria-current={last ? 'location' : undefined}>
              <NodeIcon node={n} size="sm" />
              <span className="truncate">{n.name}</span>
            </Link>
            {!last && <ChevronRight size={12} className="shrink-0 text-ink-4" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}

function MoreMenu({ task, listTasks, mode, onClose }: { task: TaskRow; listTasks: readonly TaskRow[]; mode: TaskDetailMode; onClose?: () => void }) {
  const env = useFieldEnv();
  const open = useOpenTask();
  const navigate = useNavigate();
  const [picker, setPicker] = useState<'move' | 'parent' | null>(null);
  const exclude = useMemo(() => (picker === 'parent' ? selfAndDescendants(task.id, listTasks) : []), [picker, task.id, listTasks]);
  const anchorRef = useRef<HTMLSpanElement>(null);
  // A picker chosen from the menu opens once the menu has fully gone (it then also keeps the menu
  // from handing focus back to its button). Opened any sooner, a menu still on its way out could
  // take the focus (the pointer leaving one of its items does that), and the picker read it as a
  // click away and closed under your typing.
  const pending = useRef<'move' | 'parent' | null>(null);
  const openPicker = (which: 'move' | 'parent') => () => {
    pending.current = which;
  };

  async function duplicate() {
    const made = await duplicateTask(task, { me: env.me, workspaceId: env.wsId });
    if (made) toast.success('Task duplicated', { action: { label: 'Open', onClick: () => open(made.id) } });
  }

  async function remove() {
    const listId = task.list_id;
    if (mode === 'panel') onClose?.();
    else navigate(`/w/${env.slug}/n/${listId}`);
    await trashTasks([task.id]);
  }

  return (
    <Popover open={!!picker} onOpenChange={(o) => !o && setPicker(null)}>
      <PopoverAnchor asChild>
        <span ref={anchorRef} className="flex">
          <Menu modal={false}>
            <MenuTrigger asChild>
              <IconButton label="More actions">
                <MoreHorizontal size={16} />
              </IconButton>
            </MenuTrigger>
            <MenuContent
              align="end"
              className="w-56"
              onCloseAutoFocus={(e) => {
                const next = pending.current;
                if (!next) return;
                pending.current = null;
                e.preventDefault();
                setPicker(next);
              }}
            >
              <MenuItem icon={<Copy size={14} />} onSelect={() => void duplicate()}>
                Duplicate
              </MenuItem>
              <MenuItem icon={<ArrowRightLeft size={14} />} onSelect={openPicker('move')}>
                Move to list…
              </MenuItem>
              <MenuItem icon={<CornerDownRight size={14} />} onSelect={openPicker('parent')}>
                {task.parent_id ? 'Move under another task…' : 'Make subtask of…'}
              </MenuItem>
              <MenuItem icon={<Sparkles size={14} />} onSelect={() => useAiDialogs.getState().show({ type: 'breakdown', taskId: task.id, listId: task.list_id, title: task.title })}>
                Break into subtasks…
              </MenuItem>
              {task.parent_id && (
                <MenuItem icon={<CornerLeftUp size={14} />} onSelect={() => void updateTasks([task.id], { parent_id: null }, { undo: 'Converted to a top-level task' })}>
                  Convert to top-level task
                </MenuItem>
              )}
              <MuteMenuItem workspaceId={env.wsId} target={{ type: 'task', id: task.id }} />
              <MenuSeparator />
              {task.archived_at ? (
                <MenuItem icon={<ArchiveRestore size={14} />} onSelect={() => void updateTasks([task.id], { archived: false }, { undo: 'Task unarchived' })}>
                  Unarchive
                </MenuItem>
              ) : (
                <MenuItem icon={<Archive size={14} />} onSelect={() => void updateTasks([task.id], { archived: true }, { undo: 'Task archived' })}>
                  Archive
                </MenuItem>
              )}
              <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => void remove()}>
                Delete
              </MenuItem>
            </MenuContent>
          </Menu>
        </span>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        className="p-0"
        // Focus coming back to the More button is the menu closing, not someone leaving the picker.
        onFocusOutside={(e) => anchorRef.current?.contains(e.target as Node) && e.preventDefault()}
      >
        {picker === 'move' && (
          <ListChooser
            value={task.list_id}
            onSelect={(listId) => {
              setPicker(null);
              if (listId !== task.list_id) void updateTasks([task.id], { list_id: listId }, { undo: `Moved to ${env.tree.byId.get(listId)?.name ?? 'another list'}` });
            }}
          />
        )}
        {picker === 'parent' && (
          <TaskSearch
            selected={task.parent_id ? [task.parent_id] : []}
            exclude={exclude}
            placeholder="Make it a subtask of…"
            onSelect={(hit) => {
              setPicker(null);
              if (hit.id === task.parent_id) return;
              // The server files a subtask in its parent's list; say so up front so the move shows at once.
              const listPatch = hit.list_id && hit.list_id !== task.list_id ? { list_id: hit.list_id } : {};
              void updateTasks([task.id], { parent_id: hit.id, ...listPatch }, { undo: 'Made a subtask' });
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

/** On the full page the shell's sidebar button sits over the top-left corner whenever it shows. */
function usePageGutter(mode: TaskDetailMode): string | false {
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  return mode === 'page' && cn('pl-12', !sidebarCollapsed && 'md:pl-4');
}

function Header({ task, listTasks, mode, onClose, canEdit, viewers }: { task: TaskRow; listTasks: readonly TaskRow[]; mode: TaskDetailMode; onClose?: () => void; canEdit: boolean; viewers: ReactNode }) {
  const env = useFieldEnv();
  const navigate = useNavigate();
  const gutter = usePageGutter(mode);
  const ref = formatTaskRef(env.prefix, task.number);
  return (
    <header className={cn('flex h-12 shrink-0 items-center gap-1 border-b border-line px-2 sm:px-3', gutter)}>
      <nav aria-label="Task location" className="flex min-w-0 flex-1 items-center gap-1 text-[13px] text-ink-3">
        <Breadcrumb listId={task.list_id} />
        <ChevronRight size={12} className="shrink-0 text-ink-4" aria-hidden />
        <Tooltip content="Copy task ID">
          <button
            onClick={() => task.number > 0 && void copy(ref, `Copied ${ref}`)}
            className="shrink-0 rounded px-1 py-0.5 font-mono text-xs text-ink-3 hover:bg-hover hover:text-ink"
            aria-label={`Task ${ref}. Copy ID`}
          >
            {ref}
          </button>
        </Tooltip>
      </nav>
      {viewers}
      {mode === 'panel' && (
        <IconButton label="Open full page" onClick={() => navigate(taskPath(env.slug, env.prefix, task.number, task.id))}>
          <Maximize2 size={15} />
        </IconButton>
      )}
      <IconButton label="Copy link" onClick={() => void copy(taskUrl(env.slug, env.prefix, task.number, task.id), 'Link copied')}>
        <Link2 size={15} />
      </IconButton>
      {canEdit && <MoreMenu task={task} listTasks={listTasks} mode={mode} onClose={onClose} />}
      {mode === 'panel' && (
        <IconButton label="Close" onClick={onClose}>
          <X size={16} />
        </IconButton>
      )}
    </header>
  );
}

function BareHeader({ mode, onClose }: { mode: TaskDetailMode; onClose?: () => void }) {
  const gutter = usePageGutter(mode);
  return (
    <header className={cn('flex h-12 shrink-0 items-center gap-2 border-b border-line px-3', gutter)}>
      <span className="h-4 w-40 animate-pulse rounded bg-muted" aria-hidden />
      <span className="flex-1" />
      {mode === 'panel' && (
        <IconButton label="Close" onClick={onClose}>
          <X size={16} />
        </IconButton>
      )}
    </header>
  );
}

// ---------------------------------------------------------------------------------------------
// Title and status
// ---------------------------------------------------------------------------------------------

function Title({ task, canEdit, mode }: { task: TaskRow; canEdit: boolean; mode: TaskDetailMode }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [seenTitle, setSeenTitle] = useState(task.title);
  const cancelled = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  // When the stored title changes (my save landing, or someone else renaming it) the draft gives
  // way to it, unless I am in the middle of typing.
  if (task.title !== seenTitle) {
    setSeenTitle(task.title);
    if (!focused) setDraft(null);
  }
  const value = draft ?? task.title;

  useLayoutEffect(() => {
    if (ref.current) fitHeight(ref.current);
  }, [value]);
  // A narrower panel or a rotated phone wraps the title onto more lines. Only width changes refit:
  // the refit itself changes the height, which must not trigger another round.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // The refit waits for the next frame: resizing the observed element inside its own callback
    // makes the browser report a "ResizeObserver loop" error.
    let width = el.clientWidth;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitHeight(el));
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  function commit() {
    const next = value.replace(/\s+/g, ' ').trim();
    const save = !cancelled.current && !!next && next !== task.title;
    cancelled.current = false;
    // Keep showing the new title until the cache reports it, so the old one never flashes back.
    setDraft(save ? next : null);
    if (save) void updateTasks([task.id], { title: next });
  }

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      readOnly={!canEdit}
      aria-label="Task title"
      placeholder="Task name"
      spellCheck
      onFocus={() => {
        // An Escape with nothing typed never reaches commit(); it must not cancel the next edit.
        cancelled.current = false;
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        if (canEdit && draft !== null) commit();
      }}
      onChange={(e) => setDraft(e.target.value.replace(/[\r\n]+/g, ' '))}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          cancelled.current = true;
          e.currentTarget.blur();
        }
      }}
      className={cn(
        '-mx-1.5 block w-[calc(100%+12px)] resize-none overflow-hidden rounded-md border border-transparent bg-transparent px-1.5 py-0.5 leading-snug font-semibold tracking-tight text-ink outline-none placeholder:text-ink-4',
        mode === 'page' ? 'text-2xl' : 'text-xl',
        canEdit && 'hover:bg-hover/70 focus:border-line focus:bg-panel',
      )}
    />
  );
}

function StatusRow({ task, canEdit }: { task: TaskRow; canEdit: boolean }) {
  const env = useFieldEnv();
  const statuses = env.statusesForList(task.list_id);
  const status = env.statusById.get(task.status_id ?? '');
  const done = isDone(task);
  const target = completionTarget(statuses, done);

  /** Sets the status; completing a repeating task also fetches the occurrence the server files. */
  async function setStatus(status: Status, undo?: string) {
    const completes = !done && (status.category === 'done' || status.category === 'closed') && !!task.recurrence;
    const ok = await updateTasks([task.id], { status_id: status.id }, undo ? { undo } : {});
    // Realtime would bring it too, but a busy connection can take a while and the toast has
    // just promised it.
    if (ok && completes) void queryClient.invalidateQueries({ queryKey: taskKeys.list(task.list_id) });
  }

  function toggleComplete() {
    if (!target) {
      toast.error(done ? 'This list has no open status to move the task back to.' : 'This list has no “done” status yet. Add one in its status settings.');
      return;
    }
    let label = done ? 'Task reopened' : 'Task completed';
    const next = done ? null : nextOnComplete(task);
    if (next) label = `Completed. The next one is due ${formatTaskDate(next.iso, next.allDay, env.tz)}`;
    void setStatus(target, label);
  }

  const pill = (
    <button
      disabled={!canEdit}
      aria-label={`Status: ${status?.name ?? 'none'}${canEdit ? '. Change status' : ''}`}
      className="flex h-8 items-center gap-1 rounded-lg pr-1.5 hover:bg-hover disabled:hover:bg-transparent"
    >
      <StatusPill status={status} className="h-7 rounded-lg px-2.5 text-[13px]" />
      {canEdit && <ChevronDown size={13} className="text-ink-4" aria-hidden />}
    </button>
  );

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canEdit ? (
        <StatusPicker
          statuses={statuses}
          value={task.status_id}
          onChange={(id) => {
            const next = statuses.find((st) => st.id === id);
            if (next && id !== task.status_id) void setStatus(next);
          }}
        >
          {pill}
        </StatusPicker>
      ) : (
        pill
      )}
      {canEdit && (
        <Button
          size="sm"
          variant={done ? 'subtle' : 'secondary'}
          aria-pressed={done}
          onClick={toggleComplete}
          icon={<Check size={14} className={done ? 'text-ok' : 'text-ink-3'} strokeWidth={done ? 3 : 2} />}
          className={cn(done && 'text-ok hover:text-ok')}
        >
          {done ? 'Completed' : 'Mark complete'}
        </Button>
      )}
      {task.recurrence && (
        <span className="flex min-w-0 items-center gap-1 text-xs text-ink-3">
          <Repeat size={12} className="shrink-0 text-accent" aria-hidden />
          <span className="truncate">{describeRecurrence(task.recurrence)}</span>
        </span>
      )}
    </div>
  );
}

function ParentLink({ task, listTasks }: { task: TaskRow; listTasks: readonly TaskRow[] }) {
  const env = useFieldEnv();
  const open = useOpenTask();
  const parent = useMemo(() => (task.parent_id ? listTasks.find((t) => t.id === task.parent_id) : undefined), [task.parent_id, listTasks]);
  if (!task.parent_id) return null;
  return (
    <button onClick={() => open(task.parent_id)} className="-ml-1 mb-1 flex max-w-full items-center gap-1.5 rounded px-1 py-0.5 text-xs text-ink-3 hover:bg-hover hover:text-ink">
      <CornerLeftUp size={12} className="shrink-0" aria-hidden />
      <span className="shrink-0">Subtask of</span>
      {parent && <span className="shrink-0 font-mono text-[11px] text-ink-4">{formatTaskRef(env.prefix, parent.number)}</span>}
      <span className="truncate font-medium text-ink-2">{parent?.title ?? 'parent task'}</span>
    </button>
  );
}

function ArchivedBanner({ task, canEdit }: { task: TaskRow; canEdit: boolean }) {
  if (!task.archived_at) return null;
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-warn-soft px-4 py-2 text-[13px] text-ink-2 sm:px-6">
      <Archive size={14} className="shrink-0 text-warn" aria-hidden />
      <span className="min-w-0 flex-1">This task is archived. It is hidden from lists and views.</span>
      {canEdit && (
        <Button size="xs" variant="secondary" icon={<ArchiveRestore size={12} />} onClick={() => void updateTasks([task.id], { archived: false }, { undo: 'Task unarchived' })}>
          Unarchive
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// States
// ---------------------------------------------------------------------------------------------

function Skeleton() {
  return (
    <div className="space-y-5 px-4 py-5 sm:px-6" aria-busy="true" aria-label="Loading task">
      <div className="h-7 w-3/4 animate-pulse rounded-md bg-muted" />
      <div className="flex gap-2">
        <div className="h-7 w-28 animate-pulse rounded-lg bg-muted" />
        <div className="h-7 w-32 animate-pulse rounded-lg bg-muted" />
      </div>
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="h-4 w-24 animate-pulse rounded bg-muted" />
            <div className="h-4 flex-1 animate-pulse rounded bg-muted/70" />
          </div>
        ))}
      </div>
      <div className="h-28 animate-pulse rounded-lg bg-muted/70" />
    </div>
  );
}

function Gone({ mode, onClose, inTrash }: { mode: TaskDetailMode; onClose?: () => void; inTrash?: boolean }) {
  const env = useFieldEnv();
  return (
    <EmptyState
      icon={<FileX2 size={20} />}
      title="This task was deleted or you no longer have access"
      action={
        <div className="flex items-center gap-2">
          {inTrash && (
            <Link to={`/w/${env.slug}/trash`} className="inline-flex h-8 items-center rounded-lg border border-line px-3 text-[13px] font-medium hover:bg-hover">
              Open Trash
            </Link>
          )}
          {mode === 'panel' ? (
            <Button variant="primary" onClick={onClose}>
              Close
            </Button>
          ) : (
            <Link to={`/w/${env.slug}/home`} className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-[13px] font-medium text-white hover:bg-accent-hover">
              Go home
            </Link>
          )}
        </div>
      }
    >
      {inTrash ? 'It is in Trash, where it can be restored.' : 'It may have been deleted, or the list it lives in is no longer shared with you.'}
    </EmptyState>
  );
}

// ---------------------------------------------------------------------------------------------
// The task
// ---------------------------------------------------------------------------------------------

export function TaskDetail({ taskId, mode, onClose }: { taskId: string; mode: TaskDetailMode; onClose?: () => void }) {
  const env = useFieldEnv();
  const detail = useTask(taskId);
  // Whatever a view already holds, so the panel paints before the full record arrives.
  const [seed] = useState(() => findCachedTask(taskId));
  const listId = detail.data?.list_id ?? seed?.list_id ?? null;
  const listIds = useMemo(() => (listId ? [listId] : []), [listId]);
  const { tasks: listTasks, loading: listLoading } = useTasks(listIds);
  const liveRow = useMemo(() => listTasks.find((t) => t.id === taskId), [listTasks, taskId]);

  const task: TaskRow | undefined = useMemo(() => {
    const full = detail.data;
    const row = liveRow ?? (full ? undefined : seed);
    if (full && row && row.version > full.version) return { ...full, ...row };
    return full ?? row;
  }, [detail.data, liveRow, seed]);
  const full = detail.data ? (task as Task) : null;

  // A row that leaves its list (trashed, archived, moved, access revoked) is re-read in full so
  // the panel shows what happened instead of a stale copy.
  const seenInList = useRef(false);
  useEffect(() => {
    if (liveRow) seenInList.current = true;
    else if (seenInList.current && !listLoading) {
      seenInList.current = false;
      void queryClient.invalidateQueries({ queryKey: taskKeys.detail(taskId), exact: true });
    }
  }, [liveRow, listLoading, taskId]);

  const topics = useMemo(() => [`task:${taskId}`], [taskId]);
  useChannels(topics);
  useListChannels(listIds);

  const profile = useMyProfile().data;
  const me = useMemo(() => (profile ? { id: env.me, name: profile.display_name, color: profile.color } : null), [env.me, profile]);
  const viewers = usePresence(`task:${taskId}`, me);

  // Tasks in other lists that this task's relationship fields point at (titles and rollups).
  const custom = task?.custom;
  const relatedIds = useMemo(() => {
    const wanted = new Set<string>();
    for (const v of Object.values(custom ?? {})) if (Array.isArray(v)) for (const id of v) if (typeof id === 'string' && id.length === 36) wanted.add(id);
    if (!wanted.size) return NO_IDS;
    for (const t of listTasks) wanted.delete(t.id);
    return [...wanted];
  }, [custom, listTasks]);
  const related = useTasksById(relatedIds).data;
  const ctx = useEngineContext(listTasks, related ?? NO_TASKS);
  const detailsId = useId();

  // In the panel, focus starts on the task (it may arrive after a loading placeholder that had it,
  // or replace a subtask row that was just clicked), so keyboard and paste work straight away.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (mode !== 'panel') return;
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) rootRef.current?.focus({ preventScroll: true });
  }, [mode]);

  const pageTitle = mode === 'page' && task ? `${formatTaskRef(env.prefix, task.number)} ${task.title} · Orbit` : null;
  useEffect(() => {
    if (!pageTitle) return;
    const previous = document.title;
    document.title = pageTitle;
    return () => {
      document.title = previous;
    };
  }, [pageTitle]);

  const perm = task ? env.perm(task.list_id) : 0;
  const canEdit = perm >= 3;
  const canComment = perm >= 2;

  let body: ReactNode;
  let header: ReactNode = <BareHeader mode={mode} onClose={onClose} />;
  if (!task) {
    // A missing row says so on the first attempt; waiting out the retries would only delay it.
    if (isNotFound(detail.error ?? detail.failureReason)) {
      body = <Gone mode={mode} onClose={onClose} />;
    } else if (detail.error && !detail.isFetching) {
      body = (
        <EmptyState icon={<FileX2 size={20} />} title="Could not load this task" action={<Button onClick={() => void detail.refetch()}>Try again</Button>}>
          Check your connection and try again.
        </EmptyState>
      );
    } else body = <Skeleton />;
  } else if (task.deleted_at) {
    body = <Gone mode={mode} onClose={onClose} inTrash />;
  } else {
    const viewerNames = viewers.map((v) => v.name).join(', ');
    const viewerStack = viewers.length ? (
      <Tooltip content={`Also viewing: ${viewerNames}`}>
        <span role="group" className="mr-1 flex items-center gap-1.5" aria-label={`Also viewing: ${viewerNames}`}>
          <span className="hidden text-xs text-ink-4 sm:inline" aria-hidden>
            Also viewing
          </span>
          <AvatarStack people={viewers.map((v) => ({ id: v.user_id, display_name: v.name, color: v.color }))} size="sm" max={3} />
        </span>
      </Tooltip>
    ) : null;
    header = <Header task={task} listTasks={listTasks} mode={mode} onClose={onClose} canEdit={canEdit} viewers={viewerStack} />;
    const properties = <Properties task={task} ctx={ctx} canEdit={canEdit} />;
    const description = full ? (
      <Description task={full} canEdit={canEdit} />
    ) : detail.error && !detail.isFetching ? (
      <div className="flex items-center gap-2 text-xs text-ink-3">
        Could not load the description.
        <button className="text-accent-ink hover:underline" onClick={() => void detail.refetch()}>
          Retry
        </button>
      </div>
    ) : (
      <div className="space-y-2" aria-busy="true" aria-label="Loading description">
        <div className="h-4 w-11/12 animate-pulse rounded bg-muted" />
        <div className="h-4 w-4/5 animate-pulse rounded bg-muted" />
      </div>
    );
    const sections = (
      <>
        {description}
        <Subtasks task={task} canEdit={canEdit} ctx={ctx} />
        <Checklists task={task} canEdit={canEdit} />
        <Relations task={task} canEdit={canEdit} />
        <Approvals task={task} canEdit={canEdit} canComment={canComment} />
        <Attachments task={task} canEdit={canEdit} />
        <TimeSection task={task} canEdit={canEdit} />
        <div className="border-t border-line pt-5">
          <TaskSummary key={task.id} taskId={task.id} />
          <Activity task={task} canComment={canComment} />
        </div>
      </>
    );
    const top = (
      <div>
        <ParentLink task={task} listTasks={listTasks} />
        <Title task={task} canEdit={canEdit} mode={mode} />
        <div className="mt-2.5">
          <StatusRow task={task} canEdit={canEdit} />
        </div>
      </div>
    );
    // The page goes two-column on the room it actually has (the sidebar takes its share), not on
    // the window: a container query. Properties render once and the grid moves them, so nothing
    // remounts when the sidebar opens or the window is resized.
    body =
      mode === 'page' ? (
        <div className="@container">
          <div className="mx-auto grid w-full max-w-[1100px] grid-cols-1 gap-7 px-4 pt-6 pb-16 sm:px-8 @min-[960px]:grid-cols-[minmax(0,1fr)_320px] @min-[960px]:grid-rows-[auto_1fr] @min-[960px]:gap-x-10">
            <div className="min-w-0 @min-[960px]:col-start-1 @min-[960px]:row-start-1">{top}</div>
            <aside aria-labelledby={detailsId} className="min-w-0 @min-[960px]:sticky @min-[960px]:top-6 @min-[960px]:col-start-2 @min-[960px]:row-span-2 @min-[960px]:row-start-1 @min-[960px]:self-start">
              <div className="@min-[960px]:max-h-[calc(100dvh-7rem)] @min-[960px]:overflow-y-auto @min-[960px]:rounded-xl @min-[960px]:border @min-[960px]:border-line @min-[960px]:bg-subtle/60 @min-[960px]:p-3">
                <h2 id={detailsId} className="hidden px-1 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase @min-[960px]:block">
                  Details
                </h2>
                {properties}
              </div>
            </aside>
            <div className="min-w-0 space-y-7 @min-[960px]:col-start-1 @min-[960px]:row-start-2">{sections}</div>
          </div>
        </div>
      ) : (
        <div className="space-y-7 px-4 pt-4 pb-12 sm:px-6">
          {top}
          {properties}
          {sections}
        </div>
      );
  }

  return (
    <div ref={rootRef} data-task-root tabIndex={-1} className="relative flex h-full min-h-0 flex-1 flex-col outline-none">
      {header}
      {task && !task.deleted_at && <ArchivedBanner task={task} canEdit={canEdit} />}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{body}</div>
    </div>
  );
}
