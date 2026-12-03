/**
 * Checklists on a task: several named lists of to-dos, each item with an optional owner. Ticking,
 * adding, renaming and deleting show at once, because people work through checklists quickly and
 * should never wait on the network; the data layer refetches to settle.
 */
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements, monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { attachClosestEdge, extractClosestEdge, type Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { Check, GripVertical, ListChecks, MoreHorizontal, Pencil, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { queryClient } from '../../data/queryClient';
import { addChecklist, addChecklistItem, deleteChecklist, deleteChecklistItem, renameChecklist, updateChecklistItem } from '../../data/taskParts';
import { taskKeys, useChecklists, type ChecklistWithItems } from '../../data/tasks';
import { cn } from '../../lib/cn';
import { compareRank, rankAfter, rankForIndex } from '../../lib/rank';
import type { ChecklistItem, TaskRow } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { ConfirmDialog } from '../../ui/Dialog';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../../ui/Menu';
import { useFieldEnv } from '../fields/env';
import { PeoplePicker } from '../fields/pickers';
import { Progress, SectionHeader, sectionClass } from './Subtasks';

type Lists = ChecklistWithItems[];

function editCache(taskId: string, fn: (lists: Lists) => Lists): void {
  const key = taskKeys.part(taskId, 'checklists');
  const prev = queryClient.getQueryData<Lists>(key);
  if (prev) queryClient.setQueryData(key, fn(prev));
}

/**
 * Items of every checklist, by checklist, in rank order (an optimistic move may not be filed yet),
 * with any items still being added slotted in.
 */
export function itemsByChecklist(lists: readonly ChecklistWithItems[], extra: readonly ChecklistItem[] = []): Map<string, ChecklistItem[]> {
  const out = new Map<string, ChecklistItem[]>(lists.map((c) => [c.id, []]));
  for (const c of lists) for (const item of c.items) out.get(item.checklist_id)?.push(item);
  for (const item of extra) out.get(item.checklist_id)?.push(item);
  for (const items of out.values()) items.sort(compareRank);
  return out;
}

/** An item typed in but not yet seen in the cache: `known` is what the checklist held at the time. */
export type PendingItem = { item: ChecklistItem; known: ReadonlySet<string>; settled: boolean };

/**
 * The pending items whose row has not shown up yet. A row "is" a pending item when it is new since
 * the item was typed, in the same checklist, with the same title; each row answers for one item,
 * oldest first, so typing the same thing twice still shows two.
 */
export function stillPending(pending: readonly PendingItem[], lists: readonly ChecklistWithItems[]): PendingItem[] {
  if (!pending.length) return [];
  const rows = lists.flatMap((c) => c.items).filter((i) => !i.id.startsWith('tmp-'));
  const claimed = new Set<string>();
  return pending.filter((p) => {
    const row = rows.find((r) => !claimed.has(r.id) && !p.known.has(r.id) && r.checklist_id === p.item.checklist_id && r.title === p.item.title);
    if (!row) return true;
    claimed.add(row.id);
    return false;
  });
}

/** Split pasted text into checklist items: one per non-empty line, bullets and boxes stripped. */
export function pastedItems(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ xX]?\])\s*/, '').trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------------------------
// Inline text editing
// ---------------------------------------------------------------------------------------------

function InlineText({ value, onSave, onCancel, className, label }: { value: string; onSave: (v: string) => void; onCancel: () => void; className?: string; label: string }) {
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);
  return (
    <input
      autoFocus
      aria-label={label}
      value={draft}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (cancelled.current) return onCancel();
        const v = draft.trim();
        if (v && v !== value) onSave(v);
        else onCancel();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          cancelled.current = true;
          e.currentTarget.blur();
        }
      }}
      className={cn('h-7 min-w-0 flex-1 rounded-md border border-accent bg-panel px-1.5 text-[13px] outline-none', className)}
    />
  );
}

// ---------------------------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------------------------

const Item = memo(function Item({ taskId, item, canEdit }: { taskId: string; item: ChecklistItem; canEdit: boolean }) {
  const env = useFieldEnv();
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState<Edge | null>(null);
  const [dragging, setDragging] = useState(false);
  const pending = item.id.startsWith('tmp-');
  const assignee = item.assignee_id ? env.peopleById.get(item.assignee_id) : undefined;

  useEffect(() => {
    const el = ref.current;
    if (!el || !canEdit || pending) return;
    return combine(
      draggable({
        element: el,
        dragHandle: handleRef.current ?? undefined,
        getInitialData: () => ({ type: 'checklist-item', id: item.id, taskId }),
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element: el,
        canDrop: ({ source }) => source.data.type === 'checklist-item' && source.data.taskId === taskId && source.data.id !== item.id,
        getData: ({ input, element }) => attachClosestEdge({ type: 'checklist-item', id: item.id, checklistId: item.checklist_id }, { input, element, allowedEdges: ['top', 'bottom'] }),
        onDrag: ({ self }) => setEdge(extractClosestEdge(self.data)),
        onDragLeave: () => setEdge(null),
        onDrop: () => setEdge(null),
      }),
    );
  }, [item.id, item.checklist_id, taskId, canEdit, pending]);

  return (
    <div ref={ref} role="listitem" className={cn('group/item relative flex min-h-8 items-center gap-1.5 rounded-md pr-1 hover:bg-hover/70', dragging && 'opacity-40', pending && 'opacity-70')}>
      {edge && <div className={cn('pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded bg-accent', edge === 'top' ? '-top-px' : '-bottom-px')} />}
      <div ref={handleRef} className={cn('flex w-4 shrink-0 items-center justify-center text-ink-4 opacity-0', canEdit && 'cursor-grab group-hover/item:opacity-100')} aria-hidden>
        {canEdit && <GripVertical size={12} />}
      </div>
      <button
        role="checkbox"
        aria-checked={item.done}
        aria-label={item.title}
        disabled={!canEdit || pending}
        onClick={() => void updateChecklistItem(taskId, item.id, { done: !item.done })}
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded border transition-colors disabled:cursor-default',
          item.done ? 'border-ok bg-ok text-white' : 'border-line-strong hover:border-ink-3',
        )}
      >
        {item.done && <Check size={11} strokeWidth={3} />}
      </button>
      {editing ? (
        <InlineText
          label="Item title"
          value={item.title}
          onCancel={() => setEditing(false)}
          onSave={(title) => {
            setEditing(false);
            void updateChecklistItem(taskId, item.id, { title });
          }}
        />
      ) : (
        <span
          role={canEdit && !pending ? 'button' : undefined}
          tabIndex={canEdit && !pending ? 0 : undefined}
          aria-label={canEdit && !pending ? `Edit “${item.title}”` : undefined}
          className={cn('min-w-0 flex-1 rounded py-1.5 text-[13px] break-words outline-none focus-visible:ring-2 focus-visible:ring-accent/40', item.done && 'text-ink-3 line-through decoration-ink-4', canEdit && !pending && 'cursor-text')}
          onClick={() => canEdit && !pending && setEditing(true)}
          onKeyDown={(e) => {
            if (canEdit && !pending && (e.key === 'Enter' || e.key === 'F2')) {
              e.preventDefault();
              setEditing(true);
            }
          }}
        >
          {item.title}
        </span>
      )}
      {!editing && (
        <span className="flex shrink-0 items-center gap-0.5">
          {canEdit && !pending ? (
            <PeoplePicker people={env.people} me={env.me} multiple={false} value={item.assignee_id ? [item.assignee_id] : []} onChange={(ids) => void updateChecklistItem(taskId, item.id, { assignee_id: ids[0] ?? null })}>
              <button
                aria-label={assignee ? `Assigned to ${assignee.display_name}. Change` : 'Assign item'}
                className={cn('flex size-6 items-center justify-center rounded text-ink-4 hover:bg-active hover:text-ink', !assignee && 'pointer-fine:opacity-0 pointer-fine:group-hover/item:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100')}
              >
                {assignee ? <Avatar person={assignee} size="sm" tooltip={false} /> : <UserPlus size={13} />}
              </button>
            </PeoplePicker>
          ) : (
            assignee && <Avatar person={assignee} size="sm" />
          )}
          {canEdit && !pending && (
            <button
              aria-label="Delete item"
              onClick={() => {
                editCache(taskId, (lists) => lists.map((c) => ({ ...c, items: c.items.filter((i) => i.id !== item.id) })));
                void deleteChecklistItem(taskId, item.id);
              }}
              className="flex size-6 items-center justify-center rounded text-ink-4 hover:bg-active hover:text-danger focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/item:opacity-100"
            >
              <X size={13} />
            </button>
          )}
        </span>
      )}
    </div>
  );
});

type AddItems = (checklistId: string, titles: string[], lastRank: string | null) => void;

function AddItem({ checklistId, lastRank, focus, onAdd }: { checklistId: string; lastRank: string | null; focus?: boolean; onAdd: AddItems }) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  // A checklist just created arrives already mounted, so autoFocus would be too late for it.
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);

  function add(titles: string[]) {
    onAdd(checklistId, titles, lastRank);
  }

  return (
    <div className="flex items-center gap-1.5 pl-[22px]">
      <Plus size={14} className="shrink-0 text-ink-4" aria-hidden />
      <input
        ref={ref}
        aria-label="Add a checklist item"
        placeholder="Add an item"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          const lines = pastedItems(e.clipboardData.getData('text'));
          if (lines.length < 2) return;
          e.preventDefault();
          add(lines);
          setText('');
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            const title = text.trim();
            if (!title) return;
            add([title]);
            setText('');
          }
          if (e.key === 'Escape') {
            setText('');
            e.currentTarget.blur();
          }
        }}
        className="h-8 min-w-0 flex-1 rounded-md bg-transparent px-1 text-[13px] outline-none placeholder:text-ink-4 focus:bg-subtle"
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// One checklist
// ---------------------------------------------------------------------------------------------

function ChecklistBlock({ taskId, list, items, canEdit, focusAdd, onAdd }: { taskId: string; list: ChecklistWithItems; items: ChecklistItem[]; canEdit: boolean; focusAdd: boolean; onAdd: AddItems }) {
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const done = items.filter((i) => i.done).length;
  const headingId = useId();

  // Dropping on the checklist itself (not on an item) files the item at its end.
  useEffect(() => {
    const el = ref.current;
    if (!el || !canEdit) return;
    return dropTargetForElements({
      element: el,
      canDrop: ({ source }) => source.data.type === 'checklist-item' && source.data.taskId === taskId,
      getData: () => ({ type: 'checklist', id: list.id }),
      onDragEnter: () => setOver(true),
      onDragLeave: () => setOver(false),
      onDrop: () => setOver(false),
    });
  }, [list.id, taskId, canEdit]);

  const remove = () => {
    editCache(taskId, (lists) => lists.filter((c) => c.id !== list.id));
    void deleteChecklist(taskId, list.id);
  };

  return (
    <div ref={ref} role="group" aria-labelledby={headingId} className={cn('rounded-lg border border-line p-2 transition-colors', over && 'border-accent/50 bg-accent-soft/40')}>
      <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 pl-1">
        {renaming ? (
          <InlineText
            label="Checklist name"
            value={list.name}
            className="max-w-xs font-medium"
            onCancel={() => setRenaming(false)}
            onSave={(name) => {
              setRenaming(false);
              editCache(taskId, (lists) => lists.map((c) => (c.id === list.id ? { ...c, name } : c)));
              void renameChecklist(taskId, list.id, name);
            }}
          />
        ) : (
          <h3 id={headingId} className="min-w-0 truncate text-[13px] font-medium">
            {canEdit ? (
              <button onClick={() => setRenaming(true)} title="Rename" className="max-w-full truncate rounded px-1 text-left hover:bg-hover">
                {list.name}
              </button>
            ) : (
              <span className="px-1">{list.name}</span>
            )}
          </h3>
        )}
        <Progress done={done} total={items.length} label={`${list.name} progress`} />
        {canEdit && !renaming && (
          <Menu modal={false}>
            <MenuTrigger asChild>
              <button aria-label={`${list.name} actions`} className="ml-auto flex size-7 items-center justify-center rounded-md text-ink-3 hover:bg-hover hover:text-ink">
                <MoreHorizontal size={15} />
              </button>
            </MenuTrigger>
            <MenuContent align="end" className="w-44">
              <MenuItem icon={<Pencil size={14} />} onSelect={() => setRenaming(true)}>
                Rename
              </MenuItem>
              <MenuSeparator />
              <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => (items.length ? setTimeout(() => setConfirm(true), 0) : remove())}>
                Delete checklist
              </MenuItem>
            </MenuContent>
          </Menu>
        )}
      </div>
      <div role="list" aria-label={list.name} className="mt-0.5">
        {items.map((item) => (
          <Item key={item.id} taskId={taskId} item={item} canEdit={canEdit} />
        ))}
      </div>
      {canEdit && <AddItem checklistId={list.id} lastRank={items[items.length - 1]?.rank ?? null} focus={focusAdd} onAdd={onAdd} />}
      {!canEdit && !items.length && <div className="px-2 py-1 text-xs text-ink-4">No items</div>}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete this checklist?"
        description={`“${list.name}” and its ${items.length} item${items.length === 1 ? '' : 's'} will be deleted. This cannot be undone.`}
        confirmLabel="Delete checklist"
        danger
        onConfirm={remove}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------------------------

export const Checklists = memo(function Checklists({ task, canEdit }: { task: TaskRow; canEdit: boolean }) {
  const query = useChecklists(task.id);
  const lists = useMemo(() => [...(query.data ?? [])].sort(compareRank), [query.data]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const headingId = useId();

  // New items live here rather than in the cache until their row arrives: every add refetches the
  // checklists, and a refetch that lands before a later insert would otherwise wipe that item out
  // and bring it back (a pasted list of ten would flicker line by line). An insert that fails
  // drops out once its refetch is in, with the error already toasted by the data layer.
  const [pending, setPending] = useState<PendingItem[]>([]);
  const fetching = query.isFetching;
  const waiting = useMemo(() => stillPending(pending, lists).filter((p) => !(p.settled && !fetching)), [pending, lists, fetching]);
  const byList = useMemo(() => itemsByChecklist(lists, waiting.map((p) => p.item)), [lists, waiting]);
  // Read by the add and drop handlers, which should not be rebuilt on every refetch.
  const latest = useRef({ lists, fetching, byList });
  useLayoutEffect(() => {
    latest.current = { lists, fetching, byList };
  });

  const taskId = task.id;
  const addItems = useCallback<AddItems>(
    (checklistId, titles, lastRank) => {
      const known = new Set(latest.current.lists.flatMap((c) => c.items.map((i) => i.id)));
      const now = new Date().toISOString();
      // Each new item goes after the one before it, including items still on their way.
      let after = lastRank;
      const added: PendingItem[] = [];
      for (const title of titles) {
        const item: ChecklistItem = { id: `tmp-${crypto.randomUUID()}`, checklist_id: checklistId, task_id: taskId, list_id: '', workspace_id: '', title, done: false, assignee_id: null, rank: rankAfter(after), created_at: now, updated_at: now };
        added.push({ item, known, settled: false });
        const id = item.id;
        void addChecklistItem(taskId, checklistId, title, after).finally(() => setPending((ps) => ps.map((p) => (p.item.id === id ? { ...p, settled: true } : p))));
        after = item.rank;
      }
      // Entries whose row arrived, or whose failed insert has been refetched, have done their job.
      setPending((ps) => {
        const { lists: now, fetching: busy } = latest.current;
        return [...stillPending(ps, now).filter((p) => !(p.settled && !busy)), ...added];
      });
    },
    [taskId],
  );

  useEffect(() => {
    if (!canEdit) return;
    return monitorForElements({
      canMonitor: ({ source }) => source.data.type === 'checklist-item' && source.data.taskId === task.id,
      onDrop({ source, location }) {
        const target = location.current.dropTargets[0];
        if (!target) return;
        const id = source.data.id as string;
        let checklistId: string;
        let index: number;
        let siblings: ChecklistItem[];
        if (target.data.type === 'checklist-item') {
          checklistId = target.data.checklistId as string;
          siblings = (latest.current.byList.get(checklistId) ?? []).filter((i) => i.id !== id);
          const i = siblings.findIndex((s) => s.id === target.data.id);
          if (i < 0) return;
          index = extractClosestEdge(target.data) === 'bottom' ? i + 1 : i;
        } else if (target.data.type === 'checklist') {
          checklistId = target.data.id as string;
          siblings = (latest.current.byList.get(checklistId) ?? []).filter((i) => i.id !== id);
          index = siblings.length;
        } else return;
        void updateChecklistItem(task.id, id, { rank: rankForIndex(siblings, index), checklist_id: checklistId });
      },
    });
  }, [canEdit, task.id]);

  async function create() {
    setCreating(true);
    const id = await addChecklist(task.id, lists.length ? `Checklist ${lists.length + 1}` : 'Checklist', lists[lists.length - 1]?.rank ?? null);
    setCreating(false);
    if (id) setFocusId(id);
  }

  const total = lists.reduce((s, c) => s + (byList.get(c.id)?.length ?? 0), 0);
  if (!canEdit && !lists.length) return null;

  return (
    <section aria-labelledby={headingId} className={sectionClass}>
      <SectionHeader
        id={headingId}
        icon={<ListChecks size={14} />}
        title="Checklists"
        count={total || undefined}
        actions={
          canEdit ? (
            <button disabled={creating} onClick={() => void create()} className="flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-3 hover:bg-hover hover:text-ink disabled:opacity-50">
              <Plus size={13} /> {creating ? 'Adding…' : 'Add checklist'}
            </button>
          ) : null
        }
      />
      {query.isLoading ? (
        <div className="h-16 animate-pulse rounded-lg bg-muted" aria-busy="true" aria-label="Loading checklists" />
      ) : query.error ? (
        <div className="flex items-center gap-2 text-xs text-danger">
          Could not load checklists.
          <button className="text-accent-ink hover:underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </div>
      ) : lists.length ? (
        <div className="space-y-2">
          {lists.map((c) => (
            <ChecklistBlock key={c.id} taskId={task.id} list={c} items={byList.get(c.id) ?? []} canEdit={canEdit} focusAdd={focusId === c.id} onAdd={addItems} />
          ))}
        </div>
      ) : (
        <button onClick={() => void create()} disabled={creating} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-ink-4 hover:bg-hover hover:text-ink-2 disabled:opacity-60">
          <Plus size={14} /> {creating ? 'Adding a checklist…' : 'Add a checklist to track the steps'}
        </button>
      )}
    </section>
  );
});
