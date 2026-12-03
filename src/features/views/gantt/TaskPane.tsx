/**
 * The Gantt's left pane: task names (with nested subtasks under collapsible parents and group
 * sections), assignees and duration, plus the header corner and the handle that resizes the pane.
 */
import { ChevronRight, LocateFixed, MoreHorizontal, Plus } from 'lucide-react';
import { memo, useRef } from 'react';

import type { EngineContext } from '../../../engine/context';
import type { FieldDef } from '../../../engine/fields';
import type { GroupModel } from '../../../engine/pipeline';
import { cn } from '../../../lib/cn';
import type { TaskRow } from '../../../lib/types';
import { AvatarStack } from '../../../ui/Avatar';
import { useFieldEnv } from '../../fields/env';
import { StatusIcon } from '../../fields/pickers';
import { GroupLabel, InlineAdd, TaskMenu } from '../common';
import { defaultsForGroup } from '../grouping';
import { GROUP_H, ROW_H, TIER_BOTTOM_H, TIER_TOP_H } from './layout';
import { durationText, spanText, type Span } from './spans';

export const ASSIGNEE_W = 64;
export const DURATION_W = 52;

export type PaneColumns = { assignees: boolean; duration: boolean };

/** Callbacks rows share; one stable object so memoised rows skip re-rendering. */
export type PaneApi = {
  rowClick(e: React.MouseEvent, index: number): void;
  hoverRow(index: number | null): void;
  toggleFold(taskId: string): void;
  startAdd(groupKey: string): void;
  stopAdd(): void;
};

export const paneColumns = (width: number): PaneColumns => ({ assignees: width >= 300, duration: width >= 220 });

/**
 * Events from portalled content (the task menu, the dependency popover) bubble through the React
 * tree as if they happened inside the row; only events whose target really is inside count.
 */
export const fromInside = (e: React.SyntheticEvent) => e.currentTarget.contains(e.target as Node);

export function PaneCorner({ width, cols, scheduled, total, onToday }: { width: number; cols: PaneColumns; scheduled: number; total: number; onToday: () => void }) {
  return (
    <div className="sticky left-0 z-10 flex shrink-0 flex-col border-r border-b border-line bg-canvas" style={{ width }}>
      <div className="flex items-center gap-1 pr-1 pl-3" style={{ height: TIER_TOP_H }}>
        <span className="min-w-0 truncate text-[11px] text-ink-4">{total > 0 && width >= 200 ? `${scheduled} of ${total} scheduled` : ''}</span>
        <div className="flex-1" />
        <button
          type="button"
          onClick={onToday}
          title="Scroll to today (T)"
          className="flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-ink-2 hover:bg-hover hover:text-ink"
        >
          <LocateFixed size={12} aria-hidden /> Today
        </button>
      </div>
      <div className="flex items-center border-t border-line/60 text-[11px] font-medium text-ink-3" style={{ height: TIER_BOTTOM_H }} aria-hidden>
        <span className="min-w-0 flex-1 truncate pl-3">Name</span>
        {cols.assignees && (
          <span className="shrink-0 text-center" style={{ width: ASSIGNEE_W }}>
            Assignee
          </span>
        )}
        {cols.duration && (
          <span className="shrink-0 pr-2 text-right" style={{ width: DURATION_W }}>
            Duration
          </span>
        )}
      </div>
    </div>
  );
}

type TaskCellProps = {
  index: number;
  top: number;
  task: TaskRow;
  depth: number;
  /** Tree level for assistive tech: sections are level 1 when the view is grouped. */
  level: number;
  hasChildren: boolean;
  folded: boolean;
  selected: boolean;
  focused: boolean;
  hovered: boolean;
  matched: boolean;
  span: Span | null;
  thisYear: number;
  cols: PaneColumns;
  api: PaneApi;
};

export const TaskCell = memo(function TaskCell({ index, top, task, depth, level, hasChildren, folded, selected, focused, hovered, matched, span, thisYear, cols, api }: TaskCellProps) {
  const env = useFieldEnv();
  const status = env.statusById.get(task.status_id ?? '');
  const done = task.status_category === 'done' || task.status_category === 'closed';
  const people = task.assignee_ids.map((id) => env.peopleById.get(id));
  const title = task.title || 'Untitled';
  return (
    <div
      id={`gantt-row-${index}`}
      role="row"
      aria-rowindex={index + 1}
      aria-level={level}
      aria-expanded={hasChildren ? !folded : undefined}
      aria-selected={selected}
      aria-label={`${title}, ${span ? spanText(span, thisYear) : 'no dates'}`}
      data-gantt-task={task.id}
      onClick={(e) => fromInside(e) && api.rowClick(e, index)}
      onPointerEnter={() => api.hoverRow(index)}
      className={cn(
        'group/row absolute inset-x-0 flex cursor-default items-center border-b border-line/50 text-[13px]',
        // One background or the other: cn doesn't resolve conflicts, so both would leave the winner to CSS order.
        selected ? 'bg-accent-soft' : hovered && 'bg-hover/70',
        focused && 'outline outline-1 -outline-offset-1 outline-accent/60',
        !matched && 'opacity-60',
      )}
      style={{ top, height: ROW_H }}
    >
      <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-1 pl-1.5">
        <div className="shrink-0" style={{ width: depth * 16 }} />
        <button
          type="button"
          tabIndex={-1}
          aria-label={folded ? 'Show subtasks' : 'Hide subtasks'}
          onClick={(e) => {
            e.stopPropagation();
            api.toggleFold(task.id);
          }}
          className={cn('flex size-5 shrink-0 items-center justify-center rounded text-ink-4 hover:bg-active hover:text-ink', !hasChildren && 'invisible')}
        >
          <ChevronRight size={13} className={cn('transition-transform', !folded && 'rotate-90')} />
        </button>
        <StatusIcon status={status} />
        <span className={cn('min-w-0 flex-1 truncate pl-1', done && 'text-ink-3 line-through decoration-ink-4', !task.title && 'text-ink-4')}>{title}</span>
        <TaskMenu task={task}>
          {/* Out of the Tab order: the grid moves between rows itself, and Enter opens the task with
              the same actions. Hidden on touch, where there is no hover to reveal it. */}
          <button
            type="button"
            tabIndex={-1}
            aria-label="Task actions"
            onClick={(e) => e.stopPropagation()}
            className="flex size-6 shrink-0 items-center justify-center rounded text-ink-3 opacity-0 group-hover/row:opacity-100 hover:bg-active hover:text-ink data-[state=open]:opacity-100 pointer-coarse:hidden"
          >
            <MoreHorizontal size={14} />
          </button>
        </TaskMenu>
      </div>
      {cols.assignees && (
        <div role="gridcell" className="flex shrink-0 justify-center" style={{ width: ASSIGNEE_W }}>
          {people.length > 0 && <AvatarStack people={people} size="sm" max={2} />}
        </div>
      )}
      {cols.duration && (
        <div role="gridcell" className="shrink-0 pr-2.5 text-right text-xs text-ink-3 tabular-nums" style={{ width: DURATION_W }}>
          {span?.kind === 'milestone' ? (
            <span className="inline-block size-2 rotate-45 rounded-[2px] bg-ink-4" title="Milestone" />
          ) : (
            durationText(span) || <span className="text-ink-4">—</span>
          )}
        </div>
      )}
    </div>
  );
});

type GroupCellProps = {
  index: number;
  top: number;
  group: GroupModel;
  field: FieldDef | null;
  ctx: EngineContext;
  collapsed: boolean;
  focused: boolean;
  hovered: boolean;
  api: PaneApi;
};

export const GroupCell = memo(function GroupCell({ index, top, group, field, ctx, collapsed, focused, hovered, api }: GroupCellProps) {
  return (
    <div
      id={`gantt-row-${index}`}
      role="row"
      aria-rowindex={index + 1}
      aria-level={1}
      aria-expanded={!collapsed}
      aria-label={`${group.label}, ${group.count} task${group.count === 1 ? '' : 's'}`}
      onClick={(e) => api.rowClick(e, index)}
      onPointerEnter={() => api.hoverRow(index)}
      className={cn('absolute inset-x-0 flex cursor-default items-end border-b border-line/50 px-2 pb-1.5', hovered && 'bg-hover/50', focused && 'outline outline-1 -outline-offset-1 outline-accent/60')}
      style={{ top, height: GROUP_H }}
    >
      {/* The row sits its content on the bottom edge; within it, the chevron, label and count share a centre line. */}
      <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="flex size-5 shrink-0 items-center justify-center rounded text-ink-3" aria-hidden>
          <ChevronRight size={14} className={cn('transition-transform', !collapsed && 'rotate-90')} />
        </span>
        <SectionLabel field={field} group={group} ctx={ctx} />
        <span className="shrink-0 text-xs text-ink-4">{group.count}</span>
      </div>
    </div>
  );
});

/**
 * A section's name, as the other views show it but able to end in an ellipsis: the pane can be
 * 150px wide, where GroupLabel's status pill (which never shrinks) would be cut off mid-word.
 */
function SectionLabel({ field, group, ctx }: { field: FieldDef | null; group: GroupModel; ctx: EngineContext }) {
  if (field?.type === 'status') {
    const s = ctx.statuses.get(group.key);
    return (
      <span
        title={group.label}
        className="inline-flex h-6 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs font-semibold tracking-wide uppercase"
        style={{ background: s ? `color-mix(in srgb, ${s.color} 18%, transparent)` : 'var(--muted)', color: s ? `color-mix(in srgb, ${s.color} 45%, var(--ink))` : 'var(--ink-3)' }}
      >
        <StatusIcon status={s} size={12} />
        <span className="truncate">{group.label}</span>
      </span>
    );
  }
  // GroupLabel lays the name out as a flex item, which an ellipsis on this wrapper can't reach; a
  // colour dot ahead of it must not be squeezed either.
  return (
    <span title={group.label} className="min-w-0 truncate text-[13px] [&>span]:min-w-0 [&>span>span:first-child:not(:last-child)]:shrink-0 [&>span>span:last-child]:truncate">
      <GroupLabel field={field} group={group} ctx={ctx} />
    </span>
  );
}

type AddCellProps = {
  index: number;
  top: number;
  group: GroupModel;
  field: FieldDef | null;
  listId: string;
  isOpen: boolean;
  lastRank: string | null;
  api: PaneApi;
};

export const AddCell = memo(function AddCell({ index, top, group, field, listId, isOpen, lastRank, api }: AddCellProps) {
  const env = useFieldEnv();
  const defaults = defaultsForGroup(field, group.key, env.me, env.tz);
  return (
    <div role="row" aria-rowindex={index + 1} className="absolute inset-x-0 flex items-center border-b border-line/50 pr-2 pl-[30px]" style={{ top, height: ROW_H }} onPointerEnter={() => api.hoverRow(null)}>
      <div role="gridcell" className="flex min-w-0 flex-1 items-center">
        {isOpen ? (
          <InlineAdd listId={listId} defaults={defaults} rankAfterKey={lastRank} onDone={api.stopAdd} placeholder="Task name, then Enter" />
        ) : (
          <button type="button" onClick={() => api.startAdd(group.key)} className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] text-ink-4 hover:bg-hover hover:text-ink-2">
            <Plus size={13} aria-hidden /> Add task
          </button>
        )}
      </div>
    </div>
  );
});

/** The pane's right edge: drag (or use the arrow keys) to resize, double-click to reset. */
export function PaneResizer({ left, value, min, max, onResize, onReset }: { left: number; value: number; min: number; max: number; onResize: (width: number) => void; onReset: () => void }) {
  const start = useRef<{ x: number; width: number } | null>(null);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize task list"
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, width: value };
      }}
      onPointerMove={(e) => {
        if (start.current) onResize(start.current.width + e.clientX - start.current.x);
      }}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          onResize(value + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 64 : 16));
        }
      }}
      className="group/resize absolute top-0 bottom-0 z-30 flex w-3 -translate-x-1/2 cursor-col-resize touch-none justify-center outline-none"
      style={{ left }}
    >
      <div className="h-full w-px bg-transparent transition-colors group-hover/resize:bg-accent group-focus-visible/resize:bg-accent group-active/resize:bg-accent" />
    </div>
  );
}
