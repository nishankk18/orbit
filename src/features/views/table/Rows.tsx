/**
 * Everything the Table view's virtualiser renders below the header: task rows, group headers,
 * add rows and calculation rows. Task rows are memoised on primitive props (and widths come from
 * CSS variables), so scrolling, selecting, resizing or editing one task touches only the rows
 * that changed.
 */
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { pointerOutsideOfPreview } from '@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview';
import { setCustomNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview';
import { attachClosestEdge, extractClosestEdge, type Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { ChevronRight, CornerDownRight, ListTree, Plus } from 'lucide-react';
import { memo, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';

import { updateTasks } from '../../../data/mutations';
import type { EngineContext } from '../../../engine/context';
import type { FieldDef } from '../../../engine/fields';
import type { GroupModel } from '../../../engine/pipeline';
import { cn } from '../../../lib/cn';
import type { TaskRow } from '../../../lib/types';
import { useSelection } from '../../../stores/selection';
import { Menu, MenuCheckItem, MenuContent, MenuLabel, MenuTrigger } from '../../../ui/Menu';
import { FieldCell } from '../../fields/FieldCell';
import { useFieldEnv } from '../../fields/env';
import { StatusIcon, StatusPicker } from '../../fields/pickers';
import { GroupLabel, InlineAdd, RowMenuButton } from '../common';
import { canDropInGroup, defaultsForGroup } from '../grouping';
import { alignsRight, CALCS, isNumericField, NAME_ID, widthVar, type Calc } from './columns';
import { ACTIVE_CELL, SelectBox } from './Header';

/** What decides how a click opens a task: a modified click selects instead. */
export type ClickMods = Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'shiftKey'>;

export type RowApi = {
  open(taskId: string, mods: ClickMods): void;
  activate(item: number, col: number): void;
  toggleSelect(taskId: string, shift: boolean): void;
  toggleExpand(taskId: string): void;
  addSubtask(taskId: string): void;
  rename(key: string | null): void;
};

export const INDENT = 20;

const NO_MODS: ClickMods = { metaKey: false, ctrlKey: false, shiftKey: false };

/**
 * How long a click on a task's name waits for a second click before opening the task. The task
 * panel's overlay would otherwise take the second click of a double-click (and close the panel),
 * so double-click to rename could never work.
 */
const DOUBLE_CLICK_MS = 250;

export function cellId(gridId: string, item: number, col: number): string {
  return `${gridId}-${item}-${col}`;
}

/** A compact chip that follows the pointer while a row is dragged (themed through the CSS tokens). */
function renderDragPreview(container: HTMLElement, label: string) {
  const chip = document.createElement('div');
  chip.textContent = label;
  Object.assign(chip.style, {
    maxWidth: '260px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    padding: '6px 10px',
    borderRadius: '8px',
    border: '1px solid var(--line)',
    background: 'var(--panel)',
    color: 'var(--ink)',
    font: '500 13px/1.3 Inter, ui-sans-serif, system-ui, sans-serif',
    boxShadow: '0 4px 12px rgb(0 0 0 / 0.12)',
  });
  container.appendChild(chip);
}

const nameVar = `var(${widthVar(NAME_ID)})`;

function TitleEditor({ task, onDone }: { task: TaskRow; onDone: () => void }) {
  const [value, setValue] = useState(task.title);
  // Enter and Escape unmount the input, and browsers that blur a removed element would then
  // finish a second time: saving twice, or saving the edit Escape just cancelled.
  const finished = useRef(false);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    onDone();
    const next = value.trim();
    if (save && next && next !== task.title) void updateTasks([task.id], { title: next });
  };
  return (
    <input
      autoFocus
      aria-label="Task name"
      className="h-7 min-w-0 flex-1 rounded-md border border-accent bg-panel px-1.5 text-[13px] outline-none"
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
      }}
    />
  );
}

export type TableRowProps = {
  gridId: string;
  item: number;
  rowKey: string;
  number: number;
  task: TaskRow;
  /** Shown as separate rows, a subtask names its parent (read here, as cells get a context that skips task edits). */
  parentTitle: string | undefined;
  depth: number;
  matched: boolean;
  hasChildren: boolean;
  childCount: number;
  expanded: boolean;
  nested: boolean;
  groupKey: string;
  fields: readonly FieldDef[];
  colStart: number;
  colEnd: number;
  padLeft: number;
  ctx: EngineContext;
  selected: boolean;
  selecting: boolean;
  activeCol: number;
  renaming: boolean;
  compact: boolean;
  /** No sort applied, so a drop between rows sets the order. */
  manual: boolean;
  api: RowApi;
};

export const TableRow = memo(function TableRow(props: TableRowProps) {
  const { gridId, item, rowKey, number, task, parentTitle, depth, matched, hasChildren, childCount, expanded, nested, groupKey, fields, colStart, colEnd, padLeft, ctx, selected, selecting, activeCol, renaming, compact, manual, api } = props;
  const env = useFieldEnv();
  const ref = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const openTimer = useRef(0);
  const [edge, setEdge] = useState<Edge | null>(null);
  const [dragging, setDragging] = useState(false);
  const canEdit = env.perm(task.list_id) >= 3;
  const status = env.statusById.get(task.status_id ?? '');
  const done = task.status_category === 'done' || task.status_category === 'closed';
  const title = task.title || 'Untitled';
  const dnd = canEdit && !compact;

  useEffect(() => () => window.clearTimeout(openTimer.current), []);

  // Drag a row by its number: reorder, move to another group, or drop it on a list in the sidebar.
  // Only the number is draggable (not the row), so text selection in a cell's input still works.
  // It is not a <button>: Firefox will not start a native drag from one.
  useEffect(() => {
    const el = ref.current;
    const handle = handleRef.current;
    if (!el || !handle || !dnd) return;
    return combine(
      draggable({
        element: handle,
        getInitialData: () => {
          const sel = useSelection.getState().ids;
          const ids = sel.has(task.id) && sel.size > 1 ? [...sel] : [task.id];
          return { type: 'task', id: task.id, ids, groupKey, listId: task.list_id, parentId: task.parent_id };
        },
        onGenerateDragPreview: ({ nativeSetDragImage }) => {
          const sel = useSelection.getState().ids;
          const count = sel.has(task.id) ? sel.size : 1;
          setCustomNativeDragPreview({
            nativeSetDragImage,
            getOffset: pointerOutsideOfPreview({ x: '12px', y: '8px' }),
            render: ({ container }) => renderDragPreview(container, count > 1 ? `${count} tasks` : task.title || 'Untitled'),
          });
        },
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element: el,
        canDrop: ({ source }) => source.data.type === 'task' && source.data.id !== task.id,
        getData: ({ input, element }) => attachClosestEdge({ type: 'task-row', id: task.id, groupKey, parentId: task.parent_id }, { input, element, allowedEdges: ['top', 'bottom'] }),
        onDrag: ({ self }) => setEdge(extractClosestEdge(self.data)),
        onDragLeave: () => setEdge(null),
        onDrop: () => setEdge(null),
      }),
    );
  }, [task.id, task.title, task.list_id, task.parent_id, groupKey, dnd]);

  return (
    <div
      ref={ref}
      role="row"
      aria-rowindex={item + 2}
      aria-selected={selected}
      className={cn('group/row relative flex h-full border-b border-line text-[13px]', selected ? 'bg-accent-soft' : 'bg-canvas hover:bg-hover', dragging && 'opacity-40', !matched && 'text-ink-3')}
    >
      {edge && manual && <div className={cn('pointer-events-none absolute inset-x-0 z-20 h-0.5 bg-accent', edge === 'top' ? '-top-px' : '-bottom-px')} />}
      <div
        role="rowheader"
        id={cellId(gridId, item, 0)}
        aria-colindex={1}
        onMouseDown={() => api.activate(item, 0)}
        onFocus={() => api.activate(item, 0)}
        className="sticky left-0 z-10 flex shrink-0 items-center border-r border-line bg-inherit"
        style={{ width: 'var(--lead-w)' }}
      >
        <div className="flex w-8 shrink-0 justify-center">
          <SelectBox state={selected} label={selected ? `Deselect ${title}` : `Select ${title}`} visible={selecting} onToggle={(e) => api.toggleSelect(task.id, e.shiftKey)} />
        </div>
        {!compact && (
          <div
            ref={handleRef}
            role="button"
            tabIndex={-1}
            aria-label={`Open ${title}`}
            title={dnd ? 'Open, or drag to move' : 'Open'}
            onClick={(e) => api.open(task.id, e)}
            className={cn('flex h-full w-10 shrink-0 items-center justify-center text-[11px] text-ink-4 tabular-nums select-none hover:text-ink-2', dnd ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer')}
          >
            {number}
          </div>
        )}
        <div className={cn('relative flex h-full min-w-0 items-center gap-1 pr-1 pl-1.5', activeCol === 0 && ACTIVE_CELL)} style={{ width: nameVar }}>
          {nested && (
            <>
              <div className="shrink-0" style={{ width: depth * INDENT }} />
              <button
                type="button"
                tabIndex={-1}
                aria-label={expanded ? 'Hide subtasks' : 'Show subtasks'}
                aria-expanded={hasChildren ? expanded : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  api.toggleExpand(task.id);
                }}
                className={cn('flex size-5 shrink-0 items-center justify-center rounded text-ink-4 hover:bg-active hover:text-ink', !hasChildren && 'invisible')}
              >
                <ChevronRight size={13} className={cn('transition-transform', expanded && 'rotate-90')} />
              </button>
            </>
          )}
          {canEdit ? (
            <StatusPicker statuses={env.statusesForList(task.list_id)} value={task.status_id} onChange={(id) => void updateTasks([task.id], { status_id: id })}>
              <button type="button" aria-label={`Status: ${status?.name ?? 'none'}`} onClick={(e) => e.stopPropagation()} className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-active">
                <StatusIcon status={status} />
              </button>
            </StatusPicker>
          ) : (
            <span className="flex size-6 shrink-0 items-center justify-center" title={status?.name}>
              <StatusIcon status={status} />
            </span>
          )}
          {!nested && task.parent_id && (
            <span className="flex shrink-0 text-ink-4" title={`Subtask of ${parentTitle || 'another task'}`}>
              <CornerDownRight size={12} aria-label="Subtask" />
            </span>
          )}
          {renaming ? (
            <TitleEditor task={task} onDone={() => api.rename(null)} />
          ) : (
            <button
              type="button"
              title={title}
              onClick={(e) => {
                window.clearTimeout(openTimer.current);
                // The second click of a double-click renames instead.
                if (e.detail > 1) return;
                // Keyboard activation (detail 0), modified clicks and read-only rows act at once.
                if (!canEdit || e.detail === 0 || e.metaKey || e.ctrlKey || e.shiftKey) return api.open(task.id, e);
                openTimer.current = window.setTimeout(() => api.open(task.id, NO_MODS), DOUBLE_CLICK_MS);
              }}
              onDoubleClick={() => {
                window.clearTimeout(openTimer.current);
                if (canEdit) api.rename(rowKey);
              }}
              className={cn('min-w-0 truncate rounded px-0.5 text-left', done ? 'text-ink-3 line-through decoration-ink-4' : 'underline-offset-2 hover:underline', !task.title && 'text-ink-4')}
            >
              {title}
            </button>
          )}
          {!renaming && nested && childCount > 0 && (
            <span className="flex shrink-0 items-center gap-0.5 text-[11px] text-ink-4" title={`${childCount} subtasks`}>
              <ListTree size={12} aria-hidden /> {childCount}
            </span>
          )}
          <div className="min-w-0 flex-1" />
          {!renaming && canEdit && (
            <button
              type="button"
              aria-label="Add subtask"
              title="Add subtask"
              onClick={(e) => {
                e.stopPropagation();
                api.addSubtask(task.id);
              }}
              className="hidden size-6 shrink-0 items-center justify-center rounded text-ink-4 group-hover/row:flex hover:bg-active hover:text-ink"
            >
              <Plus size={13} />
            </button>
          )}
          {!renaming && (
            <span className="flex shrink-0 pointer-coarse:[&_button]:opacity-100 [&_button:focus-visible]:opacity-100">
              <RowMenuButton task={task} onAddSubtask={canEdit ? () => api.addSubtask(task.id) : undefined} />
            </span>
          )}
        </div>
      </div>
      {padLeft > 0 && <div aria-hidden className="shrink-0" style={{ width: padLeft }} />}
      {fields.slice(colStart, colEnd).map((f, k) => {
        const col = colStart + k + 1;
        return (
          <div
            key={f.id}
            role="gridcell"
            id={cellId(gridId, item, col)}
            aria-colindex={col + 1}
            aria-readonly={!f.editable || !canEdit || undefined}
            onMouseDown={() => api.activate(item, col)}
            onFocus={() => api.activate(item, col)}
            className={cn('relative flex shrink-0 items-stretch overflow-hidden border-r border-line', activeCol === col && ACTIVE_CELL)}
            style={{ width: `var(${widthVar(f.id)})` }}
          >
            <FieldCell field={f} task={task} ctx={ctx} variant="cell" tabbable={false} />
          </div>
        );
      })}
    </div>
  );
});

/** Lead-column wrapper for rows that only have content under Name (headers, add rows). */
function Lead({ children, className, indent = 0 }: { children: ReactNode; className?: string; indent?: number }) {
  return (
    <div role="gridcell" className={cn('sticky left-0 z-10 flex shrink-0 items-center bg-inherit pr-2', className)} style={{ width: 'var(--lead-w)', paddingLeft: indent }}>
      {children}
    </div>
  );
}

export function GroupRow({
  group,
  field,
  ctx,
  collapsed,
  canAdd,
  rowIndex,
  onToggle,
  onAdd,
}: {
  group: GroupModel;
  field: FieldDef | null;
  ctx: EngineContext;
  collapsed: boolean;
  canAdd: boolean;
  rowIndex: number;
  onToggle: () => void;
  onAdd: () => void;
}) {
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
    <div ref={ref} role="row" aria-rowindex={rowIndex} className={cn('group/header flex h-full items-end border-b border-line', over ? 'bg-accent-soft' : 'bg-canvas')}>
      <Lead className="h-9 gap-2" indent={8}>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${group.label}` : `Collapse ${group.label}`}
          onClick={onToggle}
          className="flex size-6 shrink-0 items-center justify-center rounded text-ink-3 hover:bg-hover hover:text-ink"
        >
          <ChevronRight size={14} className={cn('transition-transform', !collapsed && 'rotate-90')} />
        </button>
        <span className="min-w-0 truncate text-[13px]">
          <GroupLabel field={field} group={group} ctx={ctx} />
        </span>
        <span className="shrink-0 text-xs text-ink-4 tabular-nums">
          <span aria-hidden>{group.count}</span>
          <span className="sr-only">{group.count === 1 ? '1 task' : `${group.count} tasks`}</span>
        </span>
        {canAdd && (
          <button
            type="button"
            aria-label={`Add task to ${group.label}`}
            onClick={onAdd}
            className="flex size-6 shrink-0 items-center justify-center rounded text-ink-4 opacity-0 group-hover/header:opacity-100 hover:bg-hover hover:text-ink focus-visible:opacity-100 pointer-coarse:opacity-100"
          >
            <Plus size={13} />
          </button>
        )}
      </Lead>
    </div>
  );
}

/**
 * Where content under Name starts, so an add row's "+" lines up with the status icons: past the
 * checkbox and row number, the name cell's padding, and (nested) the expand toggle and its gap.
 */
const leadIndent = (compact: boolean, nested: boolean) => (compact ? 32 : 72) + 6 + (nested ? 24 : 0);

export function AddRow({
  group,
  field,
  listId,
  open,
  compact,
  nested,
  rowIndex,
  onOpen,
  onClose,
}: {
  group: GroupModel;
  field: FieldDef | null;
  listId: string;
  open: boolean;
  compact: boolean;
  nested: boolean;
  rowIndex: number;
  onOpen: () => void;
  onClose: () => void;
}) {
  const env = useFieldEnv();
  const defaults = defaultsForGroup(field, group.key, env.me, env.tz);
  const lastRank = group.rows[group.rows.length - 1]?.task.rank ?? null;
  return (
    <div role="row" aria-rowindex={rowIndex} className="flex h-full border-b border-line bg-canvas">
      <Lead indent={leadIndent(compact, nested)}>
        {open ? (
          <InlineAdd listId={listId} defaults={defaults} rankAfterKey={lastRank} onDone={onClose} placeholder="Task name, then Enter" />
        ) : (
          <button type="button" onClick={onOpen} className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[13px] text-ink-4 hover:bg-hover hover:text-ink-2">
            <Plus size={13} /> Add task
          </button>
        )}
      </Lead>
    </div>
  );
}

export function SubAddRow({
  parent,
  depth,
  nested,
  compact,
  rowIndex,
  lastRank,
  onDone,
}: {
  parent: TaskRow;
  depth: number;
  nested: boolean;
  compact: boolean;
  rowIndex: number;
  /** The parent's last subtask, so new ones go after the existing ones. */
  lastRank: string | null;
  onDone: () => void;
}) {
  return (
    <div role="row" aria-rowindex={rowIndex} className="flex h-full border-b border-line bg-canvas">
      <Lead indent={leadIndent(compact, nested) + (nested ? depth * INDENT : INDENT)}>
        <InlineAdd listId={parent.list_id} defaults={{ parent_id: parent.id }} rankAfterKey={lastRank} onDone={onDone} placeholder={`Subtask of “${parent.title || 'Untitled'}”`} />
      </Lead>
    </div>
  );
}

function CalcMenu({ field, calc, onChange, children }: { field: FieldDef; calc: Calc; onChange: (fieldId: string, calc: Calc) => void; children: ReactNode }) {
  return (
    <Menu>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent align="end" className="w-48">
        <MenuLabel>{field.name}</MenuLabel>
        {CALCS.map((c) => (
          <MenuCheckItem key={c.id} checked={calc === c.id} onCheckedChange={() => onChange(field.id, c.id)}>
            {c.label}
          </MenuCheckItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

/** Column calculations for a group, or (pinned) for everything in the view. */
export const SummaryRow = memo(function SummaryRow({
  label,
  values,
  fields,
  calcs,
  colStart,
  colEnd,
  padLeft,
  pinned,
  rowIndex,
  onCalc,
}: {
  label: ReactNode;
  values: readonly string[];
  fields: readonly FieldDef[];
  calcs: readonly Calc[];
  colStart: number;
  colEnd: number;
  padLeft: number;
  pinned?: boolean;
  rowIndex: number;
  onCalc: (fieldId: string, calc: Calc) => void;
}) {
  return (
    <div role="row" aria-rowindex={rowIndex} className={cn('flex bg-subtle text-xs', pinned ? 'sticky bottom-0 z-20 -mt-9 h-9 border-t border-line' : 'h-full border-b border-line')}>
      <div role="rowheader" className="sticky left-0 z-10 flex shrink-0 items-center border-r border-line bg-inherit px-3 font-medium text-ink-3" style={{ width: 'var(--lead-w)' }}>
        {label}
      </div>
      {padLeft > 0 && <div aria-hidden className="shrink-0" style={{ width: padLeft }} />}
      {fields.slice(colStart, colEnd).map((f, k) => {
        const i = colStart + k;
        const calc = calcs[i] ?? 'none';
        const value = values[i] ?? '';
        const short = CALCS.find((c) => c.id === calc)?.short;
        return (
          <div key={f.id} role="gridcell" className="flex shrink-0 items-stretch overflow-hidden border-r border-line" style={{ width: `var(${widthVar(f.id)})` }}>
            {isNumericField(f) && (
              <CalcMenu field={f} calc={calc} onChange={onCalc}>
                <button
                  type="button"
                  aria-label={`${f.name}: ${calc === 'none' ? 'no calculation' : `${short} ${value || 'empty'}`}. Change calculation`}
                  className={cn('group/calc flex w-full min-w-0 items-center gap-1.5 px-2 hover:bg-hover', alignsRight(f) ? 'justify-end' : 'justify-start')}
                >
                  {calc !== 'none' ? (
                    <>
                      <span className="shrink-0 text-[10px] tracking-wide text-ink-4 uppercase">{short}</span>
                      <span className="truncate font-medium text-ink-2 tabular-nums">{value || '–'}</span>
                    </>
                  ) : (
                    <span className="text-ink-4 opacity-0 group-hover/calc:opacity-100 pointer-coarse:opacity-100">Calculate</span>
                  )}
                </button>
              </CalcMenu>
            )}
          </div>
        );
      })}
    </div>
  );
});
