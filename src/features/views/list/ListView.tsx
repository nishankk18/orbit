/**
 * List view: tasks in collapsible sections (one per group), with configurable columns, nested
 * subtasks, inline editing and drag to reorder or move between sections. Rows are virtualised, so
 * a list of ten thousand tasks scrolls like a list of ten.
 */
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements, monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { attachClosestEdge, extractClosestEdge, type Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { useVirtualizer } from '@tanstack/react-virtual';
import { AlignLeft, ChevronRight, GripVertical, ListChecks, MessageSquare, Paperclip, Plus, Repeat } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { PlanWithAiButton } from '../../ai/PlanWithAiButton';
import { updateTasks } from '../../../data/mutations';
import type { EngineContext } from '../../../engine/context';
import { getField, type FieldDef } from '../../../engine/fields';
import { flattenRows, type GroupModel, type RowNode } from '../../../engine/pipeline';
import { cn } from '../../../lib/cn';
import { formatMinutes } from '../../../lib/dates';
import { rankBetween } from '../../../lib/rank';
import type { TaskRow } from '../../../lib/types';
import { useSelection } from '../../../stores/selection';
import { EmptyState, Spinner } from '../../../ui/misc';
import { FieldCell } from '../../fields/FieldCell';
import { useFieldEnv } from '../../fields/env';
import { StatusPicker, StatusIcon } from '../../fields/pickers';
import { useOpenTask } from '../../task/open';
import { columnWidth, GroupLabel, InlineAdd, RowMenuButton, useLocalSet } from '../common';
import { canDropInGroup, defaultsForGroup, patchForGroupMove } from '../grouping';
import { defaultConfig } from '../config';
import type { ViewProps } from '../types';
import { lastRankOf, lineageOf, rangeSelection } from './rows';

type Item =
  | { kind: 'header'; group: GroupModel }
  | { kind: 'row'; row: RowNode; group: GroupModel }
  | { kind: 'add'; group: GroupModel }
  | { kind: 'subadd'; parent: TaskRow; depth: number; group: GroupModel };

const NAME_MIN = 300;

/**
 * A stable identity for each virtual item. Keying by index would hand one row's state (an open
 * rename, a drop indicator) to whichever task slides into its slot when rows arrive above it.
 */
function itemKey(it: Item): string {
  switch (it.kind) {
    case 'header':
      return `h:${it.group.key}`;
    case 'row':
      return `r:${it.group.key}:${it.row.task.id}`;
    case 'add':
      return `a:${it.group.key}`;
    case 'subadd':
      return `s:${it.group.key}:${it.parent.id}`;
  }
}

function TitleEditor({ task, onDone }: { task: TaskRow; onDone: () => void }) {
  const [value, setValue] = useState(task.title);
  // Escape unmounts the input, which fires blur: finish only once so a cancelled rename never saves.
  const finished = useRef(false);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    onDone();
    if (save && value.trim() && value !== task.title) void updateTasks([task.id], { title: value.trim() });
  };
  const commit = () => finish(true);
  return (
    <input
      autoFocus
      className="h-7 min-w-0 flex-1 rounded-md border border-accent bg-panel px-1.5 text-[13px] outline-none"
      value={value}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') finish(false);
      }}
    />
  );
}

type RowProps = {
  row: RowNode;
  group: GroupModel;
  columns: FieldDef[];
  ctx: EngineContext;
  childCount: number;
  expanded: boolean;
  selected: boolean;
  focused: boolean;
  /** Stable callbacks (they take the task), so memo can skip rows that did not change. */
  onToggleExpand: (id: string) => void;
  onAddSubtask: (id: string) => void;
  onActivate: (e: React.MouseEvent, task: TaskRow, rowKey: string) => void;
  rowKey: string;
  manual: boolean;
  /** The ids from this row's parent up to the top: dropping any of them here would make a loop. */
  lineage: (id: string | null) => Set<string>;
};

const Row = memo(function Row({ row, group, columns, ctx, childCount, expanded, selected, focused, onToggleExpand, onAddSubtask, onActivate, rowKey, manual, lineage }: RowProps) {
  const env = useFieldEnv();
  const task = row.task;
  const ref = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState<Edge | null>(null);
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState(false);
  const canEdit = env.perm(task.list_id) >= 3;
  const status = env.statusById.get(task.status_id ?? '');
  const done = task.status_category === 'done' || task.status_category === 'closed';
  // Read at drag time, so the drag registration does not churn on every task change.
  const lineageRef = useRef(lineage);
  useEffect(() => {
    lineageRef.current = lineage;
  }, [lineage]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !canEdit) return;
    return combine(
      draggable({
        element: el,
        dragHandle: handleRef.current ?? undefined,
        getInitialData: () => {
          const sel = useSelection.getState().ids;
          const ids = sel.has(task.id) && sel.size > 1 ? [...sel] : [task.id];
          return { type: 'task', id: task.id, ids, groupKey: group.key, listId: task.list_id, parentId: task.parent_id };
        },
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element: el,
        canDrop: ({ source }) => {
          if (source.data.type !== 'task' || source.data.id === task.id) return false;
          const above = lineageRef.current(task.parent_id);
          return !((source.data.ids as string[] | undefined) ?? [source.data.id as string]).some((id) => above.has(id));
        },
        getData: ({ input, element }) => attachClosestEdge({ type: 'task-row', id: task.id, groupKey: group.key, parentId: task.parent_id }, { input, element, allowedEdges: ['top', 'bottom'] }),
        onDrag: ({ self }) => setEdge(extractClosestEdge(self.data)),
        onDragLeave: () => setEdge(null),
        onDrop: () => setEdge(null),
      }),
    );
  }, [task.id, task.list_id, task.parent_id, group.key, canEdit]);

  return (
    <div
      ref={ref}
      role="row"
      aria-selected={selected}
      onClick={(e) => onActivate(e, task, rowKey)}
      className={cn(
        // Opaque colours only: the sticky name cell inherits this, and columns scroll beneath it.
        'group/row relative flex h-9 cursor-default items-stretch border-b border-line/70 bg-canvas text-[13px] hover:bg-[color-mix(in_srgb,var(--hover)_60%,var(--canvas))]',
        selected && 'bg-accent-soft hover:bg-accent-soft',
        dragging && 'opacity-40',
        !row.matched && 'opacity-60',
      )}
    >
      {edge && manual && <div className={cn('pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-accent', edge === 'top' ? '-top-px' : '-bottom-px')} />}
      {/* Drawn over the sticky name cell, which would otherwise cover an outline on the row itself. */}
      {focused && <div className="pointer-events-none absolute inset-0 z-[2] ring-1 ring-accent/60 ring-inset" aria-hidden />}
      <div role="gridcell" className="sticky left-0 z-[1] flex min-w-0 flex-1 items-center gap-1 bg-inherit pr-1 pl-1 sm:min-w-[300px] sm:pr-2 sm:pl-0">
        <div ref={handleRef} className="hidden w-4 shrink-0 cursor-grab items-center justify-center text-ink-4 opacity-0 group-hover/row:opacity-100 sm:flex" aria-hidden>
          {canEdit && <GripVertical size={13} />}
        </div>
        <button
          aria-label={selected ? 'Deselect' : 'Select'}
          onClick={(e) => {
            // Shift-click on a checkbox selects a range: the row's click handler does that.
            if (e.shiftKey) return;
            e.stopPropagation();
            useSelection.getState().toggle(task.id);
          }}
          className={cn('flex size-4 shrink-0 items-center justify-center rounded border transition-opacity', selected ? 'border-accent bg-accent text-white opacity-100' : 'border-line-strong opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100')}
        >
          {selected && <svg viewBox="0 0 12 12" className="size-2.5"><path d="M2.5 6.5l2.2 2.2 4.8-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
        </button>
        <div style={{ width: row.depth * 22 }} className="shrink-0" />
        <button
          aria-label={expanded ? 'Hide subtasks' : 'Show subtasks'}
          onClick={(e) => {
            e.stopPropagation();
            onToggleExpand(task.id);
          }}
          className={cn('flex size-5 shrink-0 items-center justify-center rounded text-ink-4 hover:bg-active hover:text-ink', !row.children.length && 'invisible')}
        >
          <ChevronRight size={13} className={cn('transition-transform', expanded && 'rotate-90')} />
        </button>
        {canEdit ? (
          <StatusPicker statuses={env.statusesForList(task.list_id)} value={task.status_id} onChange={(id) => void updateTasks([task.id], { status_id: id })}>
            <button aria-label={`Status: ${status?.name ?? 'none'}`} onClick={(e) => e.stopPropagation()} className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-active">
              <StatusIcon status={status} />
            </button>
          </StatusPicker>
        ) : (
          <span className="flex size-6 shrink-0 items-center justify-center">
            <StatusIcon status={status} />
          </span>
        )}
        {editing ? (
          <TitleEditor task={task} onDone={() => setEditing(false)} />
        ) : (
          <span
            data-row-title
            className={cn('min-w-0 truncate px-0.5', done && 'text-ink-3 line-through decoration-ink-4')}
            onDoubleClick={(e) => {
              if (!canEdit) return;
              e.stopPropagation();
              setEditing(true);
            }}
          >
            {task.title || <span className="text-ink-4">Untitled</span>}
          </span>
        )}
        {!editing && (
          <span className="flex shrink-0 items-center gap-1.5 pl-1 text-[11px] text-ink-4">
            {childCount > 0 && (
              <span className="flex items-center gap-0.5" title={`${childCount} subtasks`}>
                <ListTreeMini /> {childCount}
              </span>
            )}
            {task.checklist_total > 0 && (
              <span className={cn('flex items-center gap-0.5', task.checklist_done === task.checklist_total && 'text-ok')}>
                <ListChecks size={12} /> {task.checklist_done}/{task.checklist_total}
              </span>
            )}
            {task.has_description && <AlignLeft size={12} aria-label="Has description" />}
            {task.comment_count > 0 && (
              <span className="flex items-center gap-0.5">
                <MessageSquare size={12} /> {task.comment_count}
              </span>
            )}
            {task.attachment_count > 0 && (
              <span className="flex items-center gap-0.5">
                <Paperclip size={12} /> {task.attachment_count}
              </span>
            )}
            {task.recurrence && <Repeat size={12} aria-label="Repeats" />}
          </span>
        )}
        {!editing && canEdit && (
          <button
            aria-label="Add subtask"
            title="Add subtask"
            onClick={(e) => {
              e.stopPropagation();
              onAddSubtask(task.id);
            }}
            className="ml-0.5 hidden size-5 shrink-0 items-center justify-center rounded text-ink-4 group-hover/row:flex hover:bg-active hover:text-ink"
          >
            <Plus size={12} />
          </button>
        )}
        <div className="flex-1" />
        <div className="flex shrink-0 items-center gap-1 sm:hidden">
          {columns.slice(0, 2).map((f) => (
            <FieldCell key={f.id} field={f} task={task} ctx={ctx} variant="card" />
          ))}
        </div>
      </div>
      {columns.map((f) => (
        <div key={f.id} role="gridcell" className="hidden shrink-0 items-center border-l border-line/50 sm:flex" style={{ width: columnWidth(f) }}>
          <FieldCell field={f} task={task} ctx={ctx} />
        </div>
      ))}
      <div role="gridcell" className="flex w-9 shrink-0 items-center justify-center">
        <RowMenuButton task={task} onAddSubtask={canEdit ? () => onAddSubtask(task.id) : undefined} />
      </div>
    </div>
  );
});

function ListTreeMini() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden>
      <path d="M2 2v6.5a1 1 0 0 0 1 1h3M2 5h4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="8.5" cy="5" r="1.4" fill="currentColor" />
      <circle cx="8.5" cy="9.5" r="1.4" fill="currentColor" />
    </svg>
  );
}

/** Minutes tracked on a group's tasks, subtasks included (the "Time tracked" column's group sum). */
const trackedIn = (rows: readonly RowNode[]): number => rows.reduce((s, r) => s + r.task.time_tracked_min + trackedIn(r.children), 0);

function GroupHeader({ group, field, ctx, collapsed, onToggle, onAdd, canAdd, hint, tracked }: { group: GroupModel; field: FieldDef | null; ctx: EngineContext; collapsed: boolean; onToggle: () => void; onAdd: () => void; canAdd: boolean; hint?: string; tracked?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return dropTargetForElements({
      element: el,
      canDrop: ({ source }) => source.data.type === 'task' && canDropInGroup(field, group.key),
      getData: () => ({ type: 'task-group', groupKey: group.key }),
      onDragEnter: () => setOver(true),
      onDragLeave: () => setOver(false),
      onDrop: () => setOver(false),
    });
  }, [group.key, field]);
  return (
    <div ref={ref} role="row" className={cn('group/header h-11 bg-canvas', over && 'bg-accent-soft')}>
      {/* Pinned left, so a list scrolled sideways to its far columns still shows which section this is. */}
      <div role="gridcell" className="sticky left-0 flex h-full w-max max-w-[100cqw] items-end gap-2 px-2 pb-1.5">
        <button aria-label={collapsed ? 'Expand group' : 'Collapse group'} onClick={onToggle} className="flex size-6 shrink-0 items-center justify-center rounded text-ink-3 hover:bg-hover hover:text-ink">
          <ChevronRight size={14} className={cn('transition-transform', !collapsed && 'rotate-90')} />
        </button>
        <span className="flex h-6 min-w-0 items-center overflow-hidden text-[13px]">
          <GroupLabel field={field} group={group} ctx={ctx} hint={hint} />
        </span>
        <span className="text-xs leading-6 text-ink-4 tabular-nums">{group.count}</span>
        {!!tracked && (
          <span className="text-xs leading-6 text-ink-3 tabular-nums" title="Time tracked in this group">
            {formatMinutes(tracked)} tracked
          </span>
        )}
        {canAdd && (
          <button aria-label="Add task to group" onClick={onAdd} className="flex size-6 shrink-0 items-center justify-center rounded text-ink-4 opacity-0 group-hover/header:opacity-100 focus-visible:opacity-100 hover:bg-hover hover:text-ink pointer-coarse:opacity-100">
            <Plus size={13} />
          </button>
        )}
      </div>
    </div>
  );
}

function AddRow({ group, field, onOpen, isOpen, listId, onClose, lastRank, ctx }: { group: GroupModel; field: FieldDef | null; onOpen: () => void; isOpen: boolean; listId: string | null; onClose: () => void; lastRank: string | null; ctx: EngineContext }) {
  const env = useFieldEnv();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return dropTargetForElements({
      element: el,
      canDrop: ({ source }) => source.data.type === 'task' && canDropInGroup(field, group.key),
      getData: () => ({ type: 'task-group', groupKey: group.key }),
    });
  }, [group.key, field]);
  const defaults = defaultsForGroup(field, group.key, env.me, env.tz);
  const targetList = (defaults.list_id as string | undefined) ?? listId;
  void ctx;
  if (!targetList || env.perm(targetList) < 3) return <div ref={ref} className="h-2" />;
  return (
    <div ref={ref} role="row" className="h-9 border-b border-line/70">
      <div role="gridcell" className="sticky left-0 flex h-full w-[100cqw] items-center pl-11 sm:pl-[52px]">
        {isOpen ? (
          <InlineAdd listId={targetList} defaults={defaults} rankAfterKey={lastRank} onDone={onClose} placeholder="Task name — try “Call Sam tomorrow 3pm !high”" className="mr-9" />
        ) : (
          <button onClick={onOpen} className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] text-ink-4 hover:bg-hover hover:text-ink-2">
            <Plus size={13} /> Add task
          </button>
        )}
      </div>
    </div>
  );
}

export default function ListView({ view, config, model, ctx, tasks, listIds, defaultListId, loading, canEdit }: ViewProps) {
  const env = useFieldEnv();
  const open = useOpenTask();
  const [collapsed, toggleCollapsed] = useLocalSet(`collapsed.${view.id}`);
  const [expanded, toggleExpanded] = useLocalSet(`expanded.${view.id}`);
  const [adding, setAdding] = useState<string | null>(null);
  const [subAdding, setSubAdding] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const selected = useSelection((s) => s.ids);
  const parentRef = useRef<HTMLDivElement>(null);
  const manual = !(config.sorts?.length);

  const columns = useMemo(
    () => (config.columns ?? defaultConfig('list').columns ?? []).filter((c) => !c.hidden).map((c) => getField(c.field, ctx)).filter((f): f is FieldDef => !!f && f.id !== 'title'),
    [config.columns, ctx],
  );

  const lineage = useMemo(() => {
    const parentOf = new Map(tasks.map((t) => [t.id, t.parent_id]));
    return (id: string | null) => lineageOf(parentOf, id);
  }, [tasks]);

  const childCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of tasks) if (t.parent_id && !t.deleted_at) m.set(t.parent_id, (m.get(t.parent_id) ?? 0) + 1);
    return m;
  }, [tasks]);

  const items = useMemo(() => {
    const out: Item[] = [];
    for (const g of model.groups) {
      if (model.groupField) out.push({ kind: 'header', group: g });
      if (collapsed.has(g.key)) continue;
      for (const row of flattenRows(g.rows, (id) => expanded.has(id))) {
        out.push({ kind: 'row', row, group: g });
        if (subAdding === row.task.id) out.push({ kind: 'subadd', parent: row.task, depth: row.depth + 1, group: g });
      }
      out.push({ kind: 'add', group: g });
    }
    return out;
  }, [model, collapsed, expanded, subAdding]);

  const keys = useMemo(() => items.map(itemKey), [items]);
  const rowKeys = useMemo(() => keys.filter((_, i) => items[i]!.kind === 'row'), [keys, items]);

  // Not memoised by a compiler here; the virtualizer's functions are read fresh each render.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (i) => (items[i]!.kind === 'header' ? 44 : 36),
    getItemKey: (i) => keys[i]!,
    overscan: 16,
  });

  // Where a task added under a group goes. Across spaces each status belongs to one space, so
  // "To do" of the Marketing space means a Marketing list.
  const listForGroup = (g: GroupModel): string | null => {
    if (model.groupField?.id === 'list') return g.key;
    if (model.groupField?.type === 'status' && listIds.length > 1) {
      const fits = listIds.filter((l) => env.statusesForList(l).some((s) => s.id === g.key));
      return fits.find((l) => env.perm(l) >= 3) ?? fits[0] ?? defaultListId;
    }
    return defaultListId;
  };

  // Statuses from different spaces can share a name; say which space each group is from.
  const hints = useMemo(() => {
    const out = new Map<string, string>();
    if (model.groupField?.type !== 'status') return out;
    const seen = new Map<string, number>();
    for (const g of model.groups) seen.set(g.label.toLowerCase(), (seen.get(g.label.toLowerCase()) ?? 0) + 1);
    for (const g of model.groups) {
      if ((seen.get(g.label.toLowerCase()) ?? 0) < 2) continue;
      const scope = ctx.statuses.get(g.key)?.scope_id;
      const name = scope ? env.tree.byId.get(scope)?.name : undefined;
      if (name) out.set(g.key, name);
    }
    return out;
  }, [model, ctx.statuses, env.tree]);

  // Drag and drop: reorder, regroup, or (via the sidebar) move to another list.
  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;
    return combine(
      autoScrollForElements({ element: el }),
      monitorForElements({
        canMonitor: ({ source }) => source.data.type === 'task',
        onDrop({ source, location }) {
          const target = location.current.dropTargets[0];
          if (!target || (target.data.type !== 'task-row' && target.data.type !== 'task-group')) return;
          const ids = (source.data.ids as string[]) ?? [source.data.id as string];
          const fromKey = source.data.groupKey as string;
          const toKey = target.data.groupKey as string;
          const field = model.groupField;
          if (!canDropInGroup(field, toKey)) return;
          const group = model.groups.find((g) => g.key === toKey);
          if (!group) return;
          // Siblings at the drop point: same parent as the target row (top level for group drops).
          const targetParent = target.data.type === 'task-row' ? ((target.data.parentId as string | null) ?? null) : null;
          if (targetParent && ids.some((id) => lineage(targetParent).has(id))) return;
          const siblings = (targetParent ? flattenRows(group.rows, () => true).map((r) => r.task).filter((t) => t.parent_id === targetParent) : group.rows.map((r) => r.task)).filter(
            (t) => !ids.includes(t.id),
          );
          let index = siblings.length;
          if (target.data.type === 'task-row') {
            const i = siblings.findIndex((t) => t.id === target.data.id);
            const edge = extractClosestEdge(target.data);
            if (i >= 0) index = edge === 'bottom' ? i + 1 : i;
          }
          const before = siblings[index - 1]?.rank ?? null;
          const after = siblings[index]?.rank ?? null;
          let lo = before;
          const ranks: string[] = [];
          for (let k = 0; k < ids.length; k++) {
            const r = rankBetween(lo, after);
            ranks.push(r);
            lo = r;
          }
          const byId = new Map(tasks.map((t) => [t.id, t]));
          ids.forEach((id, k) => {
            const task = byId.get(id);
            if (!task) return;
            const groupPatch = patchForGroupMove(field, fromKey, toKey, task, env.tz) ?? {};
            const patch = manual ? { ...groupPatch, rank: ranks[k]!, ...(targetParent !== (task.parent_id ?? null) && targetParent !== task.id ? { parent_id: targetParent } : {}) } : groupPatch;
            if (Object.keys(patch).length) void updateTasks([id], patch, { undo: fromKey !== toKey ? 'Task moved' : undefined });
          });
        },
      }),
    );
  }, [model, tasks, manual, env.tz, lineage]);

  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (openTimer.current) clearTimeout(openTimer.current);
  }, []);

  function onRowClick(e: React.MouseEvent, task: TaskRow, key: string) {
    // Clicks inside portalled menus and pickers bubble through React to the row: ignore them.
    if (!(e.currentTarget as Node).contains(e.target as Node)) return;
    setFocused(key);
    if (openTimer.current) {
      clearTimeout(openTimer.current);
      openTimer.current = null;
    }
    const sel = useSelection.getState();
    if (e.metaKey || e.ctrlKey) return sel.toggle(task.id);
    if (e.shiftKey) {
      // A range covers the rows on screen only: never subtasks folded away or collapsed groups.
      const visible = items.flatMap((it) => (it.kind === 'row' ? [it.row.task.id] : []));
      const range = rangeSelection(visible, sel.anchor, rowKeys.indexOf(key));
      return range ? sel.set(range, sel.anchor) : sel.set([...sel.ids, task.id], task.id);
    }
    // A click on an editable title waits a moment, so a double-click can rename instead of opening.
    const onTitle = (e.target as HTMLElement).closest('[data-row-title]');
    if (onTitle && env.perm(task.list_id) >= 3) {
      if (e.detail > 1) return;
      openTimer.current = setTimeout(() => {
        openTimer.current = null;
        open(task.id);
      }, 250);
      return;
    }
    open(task.id);
  }

  // Rows get stable handlers that read the latest state through a ref, so memo(Row) can skip
  // every row that did not change (otherwise each scroll frame re-rendered all mounted rows).
  const latest = useRef({ toggleExpanded, setSubAdding, onRowClick });
  // No dependency list on purpose: the ref must hold this render's handlers (it sets no state).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    latest.current = { toggleExpanded, setSubAdding, onRowClick };
  });
  const onToggleExpand = useCallback((id: string) => latest.current.toggleExpanded(id), []);
  const onAddSubtask = useCallback((id: string) => {
    latest.current.toggleExpanded(id, true);
    latest.current.setSubAdding(id);
  }, []);
  const onActivate = useCallback((e: React.MouseEvent, task: TaskRow, rowKey: string) => latest.current.onRowClick(e, task, rowKey), []);

  function onKeyDown(e: React.KeyboardEvent) {
    // Keys from portalled layers (menus, pickers, the task panel) bubble here through React.
    if (e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
    if ((e.target as HTMLElement).closest('input, textarea, [contenteditable=true]')) return;
    const pos = focused ? rowKeys.indexOf(focused) : -1;
    const move = (to: number) => {
      const key = rowKeys[Math.max(0, Math.min(rowKeys.length - 1, to))];
      if (key === undefined) return;
      setFocused(key);
      virtualizer.scrollToIndex(keys.indexOf(key), { align: 'auto' });
    };
    const item = focused ? items[keys.indexOf(focused)] : undefined;
    if (e.key === 'ArrowDown' || e.key === 'j') {
      e.preventDefault();
      move(pos < 0 ? 0 : pos + 1);
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      e.preventDefault();
      move(pos < 0 ? 0 : pos - 1);
    } else if (e.key === 'Enter' && item?.kind === 'row') {
      open(item.row.task.id);
    } else if (e.key === 'x' && item?.kind === 'row') {
      useSelection.getState().toggle(item.row.task.id);
    } else if (e.key === 'Escape') {
      useSelection.getState().clear();
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && item?.kind === 'row' && item.row.children.length) {
      toggleExpanded(item.row.task.id, e.key === 'ArrowRight');
    }
  }

  if (loading && !tasks.length) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  const totalWidth = NAME_MIN + columns.reduce((s, f) => s + columnWidth(f), 0) + 36;

  if (!model.total && !model.groupField && !tasks.length) {
    return (
      <div className="h-full overflow-auto">
        <EmptyState title="No tasks yet" action={defaultListId && canEdit ? <div className="w-80 max-w-full"><InlineAdd listId={defaultListId} onDone={() => undefined} placeholder="Add your first task and press Enter" /><div className="mt-3 flex justify-center"><PlanWithAiButton listId={defaultListId} /></div></div> : undefined}>
          Type a task name with a date or person, like “Send the proposal friday @me”.
        </EmptyState>
      </div>
    );
  }

  return (
    // A size container, so rows can pin full-width pieces (add rows, messages) to the visible width.
    <div ref={parentRef} tabIndex={0} onKeyDown={onKeyDown} className="@container h-full overflow-auto outline-none" role="grid" aria-label={`${view.name} tasks`}>
      {/* Columns only show from sm up; on a phone the row fits the screen and shows compact chips. */}
      <div className="sm:min-w-(--list-w)" style={{ '--list-w': `${totalWidth}px` } as React.CSSProperties}>
        <div role="row" className="sticky top-0 z-[3] hidden h-8 items-stretch border-b border-line bg-canvas text-xs font-medium text-ink-3 sm:flex">
          <div role="columnheader" className="sticky left-0 flex flex-1 items-center bg-canvas pl-[94px]" style={{ minWidth: NAME_MIN }}>
            Name
          </div>
          {columns.map((f) => (
            <div key={f.id} role="columnheader" className="flex shrink-0 items-center border-l border-line/50 px-2" style={{ width: columnWidth(f) }}>
              <span className="truncate">{f.name}</span>
            </div>
          ))}
          <div role="columnheader" className="w-9 shrink-0">
            <span className="sr-only">Actions</span>
          </div>
        </div>
        {model.total === 0 && tasks.length > 0 && (
          <div role="row" className="sticky left-0 w-[100cqw] px-6 py-10 text-center text-[13px] text-ink-3">
            <div role="gridcell">No tasks match the current search and filters.</div>
          </div>
        )}
        {!tasks.length && defaultListId && canEdit && (
          <div role="row" className="sticky left-0 border-b border-line">
            <div role="gridcell" className="flex w-[100cqw] flex-wrap items-center justify-center gap-x-2 gap-y-1 px-4 py-3 text-[13px] text-ink-3">
              This list has no tasks yet. <PlanWithAiButton listId={defaultListId} />
            </div>
          </div>
        )}
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((v) => {
            const item = items[v.index]!;
            return (
              <div key={v.key} data-index={v.index} ref={virtualizer.measureElement} className="absolute inset-x-0" style={{ transform: `translateY(${v.start}px)` }}>
                {item.kind === 'header' && (
                  <GroupHeader
                    group={item.group}
                    field={model.groupField}
                    ctx={ctx}
                    collapsed={collapsed.has(item.group.key)}
                    onToggle={() => toggleCollapsed(item.group.key)}
                    canAdd={canEdit}
                    hint={hints.get(item.group.key)}
                    tracked={columns.some((f) => f.id === 'time_tracked') ? trackedIn(item.group.rows) : undefined}
                    onAdd={() => {
                      toggleCollapsed(item.group.key, false);
                      setAdding(item.group.key);
                    }}
                  />
                )}
                {item.kind === 'row' && (
                  <Row
                    row={item.row}
                    group={item.group}
                    columns={columns}
                    ctx={ctx}
                    childCount={childCount.get(item.row.task.id) ?? 0}
                    expanded={expanded.has(item.row.task.id)}
                    selected={selected.has(item.row.task.id)}
                    focused={focused === v.key}
                    manual={manual}
                    lineage={lineage}
                    onToggleExpand={onToggleExpand}
                    onAddSubtask={onAddSubtask}
                    onActivate={onActivate}
                    rowKey={String(v.key)}
                  />
                )}
                {item.kind === 'subadd' && (
                  <div role="row" className="sticky left-0 flex h-9 w-[100cqw] items-center border-b border-line/70 pl-(--pad) sm:pl-(--pad-sm)" style={{ '--pad': `${44 + item.depth * 22}px`, '--pad-sm': `${60 + item.depth * 22}px` } as React.CSSProperties}>
                    <div role="gridcell" className="contents">
                      <InlineAdd
                        listId={item.parent.list_id}
                        defaults={{ parent_id: item.parent.id }}
                        rankAfterKey={tasks.filter((t) => t.parent_id === item.parent.id).reduce<string | null>((m, t) => (m === null || t.rank > m ? t.rank : m), null)}
                        onDone={() => setSubAdding(null)}
                        placeholder="Subtask name"
                        className="mr-9"
                      />
                    </div>
                  </div>
                )}
                {item.kind === 'add' && (
                  <AddRow
                    group={item.group}
                    field={model.groupField}
                    ctx={ctx}
                    listId={listForGroup(item.group)}
                    isOpen={adding === item.group.key}
                    onOpen={() => setAdding(item.group.key)}
                    onClose={() => setAdding(null)}
                    lastRank={lastRankOf(item.group)}
                  />
                )}
              </div>
            );
          })}
        </div>
        <div className="h-24" />
      </div>
    </div>
  );
}

