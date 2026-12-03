/**
 * Pieces shared by List, Board and Table: group labels, inline task creation, the task menu,
 * per-view collapsed state and column widths.
 */
import { Archive, ArrowRightLeft, Copy, CornerDownRight, ExternalLink, Link2, MoreHorizontal, Trash2 } from 'lucide-react';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { createTasks, duplicateTask, trashTasks, updateTasks, type NewTask } from '../../data/mutations';
import type { EngineContext } from '../../engine/context';
import { NONE_KEY, type FieldDef, type GroupInfo } from '../../engine/fields';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { parseQuickAdd } from '../../lib/nlp';
import { rankAfter } from '../../lib/rank';
import type { TaskRow } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../../ui/Menu';
import { useFieldEnv } from '../fields/env';
import { ListChooser } from '../fields/LocationPicker';
import { PriorityFlag, StatusIcon } from '../fields/pickers';
import { Popover, PopoverAnchor, PopoverContent } from '../../ui/Popover';
import { useViewDrafts } from '../../stores/viewDrafts';
import { useOpenTask } from '../task/open';

// ---------------------------------------------------------------------------------------------
// Group label
// ---------------------------------------------------------------------------------------------

/** `hint` tells apart groups that share a label, like the "To do" of two spaces in Everything. */
export function GroupLabel({ field, group, ctx, hint }: { field: FieldDef | null; group: GroupInfo; ctx: EngineContext; hint?: string }) {
  if (!field) return <span className="font-semibold">All tasks</span>;
  if (field.type === 'status') {
    const s = ctx.statuses.get(group.key);
    return (
      <span className="flex min-w-0 items-center gap-2">
        <span className="inline-flex h-6 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs font-semibold tracking-wide uppercase" style={{ background: s ? `color-mix(in srgb, ${s.color} 18%, transparent)` : 'var(--muted)', color: s ? `color-mix(in srgb, ${s.color} 72%, var(--ink))` : 'var(--ink-3)' }}>
          <StatusIcon status={s} size={12} />
          <span className="truncate">{group.label}</span>
        </span>
        {hint && <span className="truncate text-xs text-ink-3">{hint}</span>}
      </span>
    );
  }
  if (field.type === 'priority') {
    return (
      <span className="flex min-w-0 items-center gap-1.5 font-semibold">
        <PriorityFlag priority={Number(group.key) || 0} /> <span className="truncate">{group.label}</span>
      </span>
    );
  }
  if (field.kind === 'people' && group.key !== NONE_KEY) {
    return (
      <span className="flex min-w-0 items-center gap-2 font-semibold">
        <Avatar person={ctx.members.get(group.key)} size="md" tooltip={false} /> <span className="truncate">{group.label}</span>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-2 font-semibold">
      {group.color && <span className="size-2.5 shrink-0 rounded-full" style={{ background: group.color }} />}
      <span className="truncate" style={group.color && field.type === 'group' ? { color: group.color } : undefined}>
        {group.label}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Inline add
// ---------------------------------------------------------------------------------------------

/** Type a task name (with optional "tomorrow @sam !high #tag") and press Enter; stays open for the next. */
export function InlineAdd({ listId, defaults, onDone, rankAfterKey, placeholder = 'Task name', className, autoFocus = true }: { listId: string; defaults?: Partial<NewTask>; onDone: () => void; rankAfterKey?: string | null; placeholder?: string; className?: string; autoFocus?: boolean }) {
  const env = useFieldEnv();
  const [text, setText] = useState('');
  const [lastRank, setLastRank] = useState<string | null | undefined>(rankAfterKey);

  async function submit() {
    try {
      await create();
    } catch (e) {
      toast.error(errorMessage(e, 'Could not add that task.'));
    }
  }

  async function create() {
    const raw = text.trim();
    if (!raw) return onDone();
    const parsed = parseQuickAdd(raw, {
      tz: env.tz,
      me: env.me,
      members: env.people.map((p) => ({ id: p.id, name: p.display_name, email: p.email })),
      tags: env.tagsForList(listId).map((t) => ({ id: t.id, name: t.name })),
    });
    const newTagIds: string[] = [];
    for (const name of parsed.newTags) {
      const id = await env.createTagIn(listId, name);
      if (id) newTagIds.push(id);
    }
    const rank = rankAfter(lastRank ?? null);
    setLastRank(rank);
    setText('');
    await createTasks(
      [
        {
          ...defaults,
          list_id: defaults?.list_id ?? listId,
          title: parsed.title || raw,
          rank,
          ...(parsed.dueAt ? { due_at: parsed.dueAt, due_all_day: parsed.dueAllDay } : {}),
          ...(parsed.startAt ? { start_at: parsed.startAt, start_all_day: parsed.startAllDay } : {}),
          ...(parsed.priority ? { priority: parsed.priority } : {}),
          ...(parsed.estimateMin ? { estimate_min: parsed.estimateMin } : {}),
          ...(parsed.recurrence ? { recurrence: parsed.recurrence } : {}),
          assignee_ids: [...new Set([...(defaults?.assignee_ids ?? []), ...parsed.assigneeIds])],
          tag_ids: [...new Set([...(defaults?.tag_ids ?? []), ...parsed.tagIds, ...newTagIds])],
        },
      ],
      { me: env.me, workspaceId: env.wsId },
    );
  }

  return (
    <input
      autoFocus={autoFocus}
      className={cn('h-8 w-full min-w-0 rounded-md border border-accent bg-panel px-2 text-[13px] outline-none placeholder:text-ink-4', className)}
      placeholder={placeholder}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => !text.trim() && onDone()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') void submit();
        if (e.key === 'Escape') onDone();
      }}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Task menu
// ---------------------------------------------------------------------------------------------

export function TaskMenu({ task, children, onAddSubtask, align = 'end' }: { task: TaskRow; children: ReactNode; onAddSubtask?: () => void; align?: 'start' | 'end' }) {
  const env = useFieldEnv();
  const open = useOpenTask();
  const navigate = useNavigate();
  const [moving, setMoving] = useState(false);
  const movePending = useRef(false);
  const canEdit = env.perm(task.list_id) >= 3;
  const url = `${window.location.origin}/w/${env.slug}/t/${env.prefix}-${task.number}`;
  return (
    <Popover open={moving} onOpenChange={setMoving}>
      {/* An anchor, not a trigger: the menu opens "Move to…", and a trigger would add popup ARIA to a span. */}
      <PopoverAnchor asChild>
        <span>
          <Menu modal={false}>
            <MenuTrigger asChild>{children}</MenuTrigger>
            <MenuContent
              align={align}
              className="w-52"
              onClick={(e) => e.stopPropagation()}
              onCloseAutoFocus={(e) => {
                // "Move to…" opens its popover only after the menu has handed focus back; opening it
                // earlier lets that focus change dismiss it straight away.
                if (!movePending.current) return;
                movePending.current = false;
                e.preventDefault();
                setMoving(true);
              }}
            >
              <MenuItem icon={<ExternalLink size={14} />} onSelect={() => open(task.id)}>
                Open
              </MenuItem>
              <MenuItem icon={<ExternalLink size={14} />} onSelect={() => navigate(`/w/${env.slug}/t/${env.prefix}-${task.number}`)}>
                Open full page
              </MenuItem>
              <MenuItem
                icon={<Link2 size={14} />}
                onSelect={() => {
                  void navigator.clipboard.writeText(url);
                  toast.success('Link copied');
                }}
              >
                Copy link
              </MenuItem>
              {canEdit && (
                <>
                  <MenuSeparator />
                  {onAddSubtask && (
                    <MenuItem icon={<CornerDownRight size={14} />} onSelect={onAddSubtask}>
                      Add subtask
                    </MenuItem>
                  )}
                  <MenuItem icon={<Copy size={14} />} onSelect={() => void duplicateTask(task, { me: env.me, workspaceId: env.wsId })}>
                    Duplicate
                  </MenuItem>
                  <MenuItem icon={<ArrowRightLeft size={14} />} onSelect={() => (movePending.current = true)}>
                    Move to…
                  </MenuItem>
                  <MenuItem icon={<Archive size={14} />} onSelect={() => void updateTasks([task.id], { archived: true }, { undo: 'Task archived' })}>
                    Archive
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => void trashTasks([task.id])}>
                    Delete
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>
        </span>
      </PopoverAnchor>
      <PopoverContent className="p-0" onClick={(e) => e.stopPropagation()}>
        <ListChooser
          value={task.list_id}
          onSelect={(listId) => {
            setMoving(false);
            if (listId !== task.list_id) void updateTasks([task.id], { list_id: listId }, { undo: `Moved to ${env.tree.byId.get(listId)?.name}` });
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function RowMenuButton({ task, onAddSubtask }: { task: TaskRow; onAddSubtask?: () => void }) {
  return (
    <TaskMenu task={task} onAddSubtask={onAddSubtask}>
      <button aria-label="Task actions" onClick={(e) => e.stopPropagation()} className="flex size-6 items-center justify-center rounded text-ink-3 opacity-0 group-hover/row:opacity-100 hover:bg-active hover:text-ink focus-visible:opacity-100 pointer-coarse:opacity-100 data-[state=open]:opacity-100">
        <MoreHorizontal size={14} />
      </button>
    </TaskMenu>
  );
}

// ---------------------------------------------------------------------------------------------
// Local, per-view UI state
// ---------------------------------------------------------------------------------------------

function readSet(storageKey: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(storageKey) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** A per-view set of ids (collapsed groups, expanded rows) kept in localStorage. */
export function useLocalSet(key: string): [Set<string>, (id: string, on?: boolean) => void] {
  const storageKey = `orbit.set.${key}`;
  const [state, setState] = useState(() => ({ key: storageKey, set: readSet(storageKey) }));
  // A view component reused for another saved view of the same type must load that view's set.
  const current = state.key === storageKey ? state : { key: storageKey, set: readSet(storageKey) };
  if (current !== state) setState(current);
  const toggle = useCallback(
    (id: string, on?: boolean) => {
      setState((prev) => {
        const base = prev.key === storageKey ? prev.set : readSet(storageKey);
        const next = new Set(base);
        if (on ?? !next.has(id)) next.add(id);
        else next.delete(id);
        try {
          localStorage.setItem(storageKey, JSON.stringify([...next]));
        } catch {
          /* ignore */
        }
        return { key: storageKey, set: next };
      });
    },
    [storageKey],
  );
  return [current.set, toggle];
}

/**
 * A default view becomes a saved one with a new id the first time anything is saved: bring along
 * what this browser kept under the old id (collapsed groups, expanded rows, unsaved changes).
 */
export function carryViewState(fromId: string, toId: string): void {
  try {
    const suffix = `.${fromId}`;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith('orbit.set.') && k.endsWith(suffix)) keys.push(k);
    }
    for (const k of keys) localStorage.setItem(k.slice(0, -fromId.length) + toId, localStorage.getItem(k) ?? '[]');
  } catch {
    /* storage unavailable: nothing to carry */
  }
  const drafts = useViewDrafts.getState();
  const draft = drafts.drafts[fromId];
  if (draft) {
    drafts.set(toId, draft);
    drafts.clear(fromId);
  }
}

export function columnWidth(field: FieldDef): number {
  switch (field.type) {
    case 'status':
      return 140;
    case 'assignees':
    case 'people':
    case 'created_by':
      return 110;
    case 'due_at':
    case 'start_at':
    case 'date':
    case 'created_at':
    case 'updated_at':
    case 'completed_at':
      return 120;
    case 'priority':
      return 104;
    case 'tags':
    case 'labels':
    case 'relationship':
      return 170;
    case 'estimate':
    case 'points':
    case 'rating':
      return 100;
    case 'progress':
      return 130;
    case 'checkbox':
      return 84;
    case 'number':
      return 90;
    case 'list':
    case 'group':
    case 'dropdown':
      return 130;
    case 'currency':
    case 'percent':
      return 110;
    case 'long_text':
      return 220;
    default:
      return 150;
  }
}
