/**
 * The Table view's header: the sticky Name header with select-all, one header per column (drag to
 * reorder, drag the right edge to resize, a menu to sort, group, calculate, move, edit or hide),
 * and the trailing "+" that adds a column or creates a field.
 */
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { attachClosestEdge, extractClosestEdge, type Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { Command } from 'cmdk';
import {
  ArrowDown,
  ArrowUp,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronDown,
  CircleDot,
  EyeOff,
  Flag,
  Hash,
  History,
  List,
  Minus,
  MoveLeft,
  MoveRight,
  Pencil,
  Plus,
  Rows3,
  Sigma,
  Tag,
  Target,
  Timer,
  Type,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { createElement, memo, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import type { FieldDef } from '../../../engine/fields';
import { cn } from '../../../lib/cn';
import { Menu, MenuCheckItem, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger, SubMenu } from '../../../ui/Menu';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/Popover';
import { fieldTypeIcon } from '../../fields/FieldEditorDialog';
import { CALCS, isNumericField, MAX_WIDTH, MIN_WIDTH, NAME_ID, NAME_MIN_WIDTH, widthVar, type Calc } from './columns';

const BUILTIN_ICONS: Record<string, LucideIcon> = {
  title: Type,
  status: CircleDot,
  assignees: Users,
  due_at: CalendarDays,
  start_at: CalendarClock,
  priority: Flag,
  tags: Tag,
  estimate: Timer,
  points: Target,
  created_at: CalendarPlus,
  updated_at: History,
  completed_at: CalendarCheck,
  created_by: UserRound,
  list: List,
  group: Rows3,
  number: Hash,
};

export function fieldIcon(field: FieldDef): LucideIcon {
  return field.custom ? fieldTypeIcon(field.custom.type) : (BUILTIN_ICONS[field.id] ?? Type);
}

export function FieldIcon({ field, size, className }: { field: FieldDef; size: number; className?: string }) {
  return createElement(fieldIcon(field), { size, className, 'aria-hidden': true });
}

export type SortDir = 'asc' | 'desc';

export type HeaderApi = {
  sort(fieldId: string, dir: SortDir | null): void;
  group(fieldId: string | null): void;
  hide(fieldId: string): void;
  shift(fieldId: string, delta: -1 | 1): void;
  edit(field: FieldDef): void;
  setCalc(fieldId: string, calc: Calc): void;
  startResize(e: PointerEvent<HTMLElement>, fieldId: string): void;
  resetWidth(fieldId: string): void;
  nudgeWidth(fieldId: string, delta: number): void;
  /** Open or close a column's menu (NAME_ID for Name), so the keyboard can open it too. */
  menu(fieldId: string, open: boolean): void;
};

/** The active-cell outline, drawn as an overlay so cell contents (inputs, hover fills) never hide it. */
export const ACTIVE_CELL = "after:pointer-events-none after:absolute after:inset-0 after:z-[2] after:border-2 after:border-accent after:content-['']";

/** A row or select-all checkbox. `mixed` is the select-all state when only some rows are selected. */
export function SelectBox({ state, label, onToggle, visible }: { state: boolean | 'mixed'; label: string; onToggle: (e: MouseEvent) => void; visible: boolean }) {
  const on = state !== false;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(e);
      }}
      className={cn(
        // The pseudo-element pads the 16px box out to a finger-sized target.
        "relative flex size-4 shrink-0 items-center justify-center rounded border transition-opacity before:absolute before:-inset-2 before:content-['']",
        on ? 'border-accent bg-accent text-white' : 'border-line-strong bg-panel',
        on || visible ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100',
      )}
    >
      {state === 'mixed' ? <Minus size={10} strokeWidth={3} /> : state ? <Check size={10} strokeWidth={3} /> : null}
    </button>
  );
}

function ResizeHandle({ fieldId, label, width, active, api }: { fieldId: string; label: string; width: number; active: boolean; api: HeaderApi }) {
  const min = fieldId === NAME_ID ? NAME_MIN_WIDTH : MIN_WIDTH;
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${label} column`}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={MAX_WIDTH}
      tabIndex={0}
      title="Drag to resize, double-click to reset"
      onPointerDown={(e) => api.startResize(e, fieldId)}
      onDoubleClick={() => api.resetWidth(fieldId)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        e.stopPropagation();
        api.nudgeWidth(fieldId, e.key === 'ArrowLeft' ? -16 : 16);
      }}
      className="group/resize absolute top-0 -right-[5px] z-20 flex h-full w-[9px] cursor-col-resize touch-none justify-center outline-none"
    >
      <span className={cn('h-full w-0.5 transition-colors group-hover/resize:bg-accent group-focus-visible/resize:bg-accent', active && 'bg-accent')} />
    </div>
  );
}

function SortItems({ fieldId, sort, api, text }: { fieldId: string; sort: SortDir | null; api: HeaderApi; text?: boolean }) {
  return (
    <>
      <MenuItem icon={<ArrowUp size={14} />} onSelect={() => api.sort(fieldId, 'asc')}>
        {text ? 'Sort A → Z' : 'Sort ascending'}
      </MenuItem>
      <MenuItem icon={<ArrowDown size={14} />} onSelect={() => api.sort(fieldId, 'desc')}>
        {text ? 'Sort Z → A' : 'Sort descending'}
      </MenuItem>
      {sort && (
        <MenuItem icon={<X size={14} />} onSelect={() => api.sort(fieldId, null)}>
          Clear sort
        </MenuItem>
      )}
    </>
  );
}

const SortArrow = ({ sort }: { sort: SortDir | null }) =>
  sort === 'asc' ? <ArrowUp size={12} className="shrink-0 text-accent" aria-hidden /> : sort === 'desc' ? <ArrowDown size={12} className="shrink-0 text-accent" aria-hidden /> : null;

type LabelProps = { onPointerDown: () => void; onClick: () => void };

/**
 * A column menu that also opens from a click on the column's label. The label is not the menu's
 * trigger (it is the drag handle), so a click on it while the menu is open would close the menu
 * (outside click) and reopen it at once; a press that began with the menu open just closes it.
 * (A time window here also swallowed a quick click right after picking an item.)
 */
function useLabelMenu(fieldId: string, open: boolean, api: HeaderApi): [(open: boolean) => void, LabelProps] {
  const setOpen = (next: boolean) => api.menu(fieldId, next);
  const pressedWhileOpen = useRef(false);
  const label: LabelProps = {
    onPointerDown: () => {
      pressedWhileOpen.current = open;
    },
    onClick: () => {
      if (!pressedWhileOpen.current) setOpen(true);
      pressedWhileOpen.current = false;
    },
  };
  return [setOpen, label];
}

const ariaSort = (sort: SortDir | null) => (sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined);

const menuButton =
  'mr-1 flex size-5 shrink-0 items-center justify-center rounded text-ink-4 opacity-0 group-hover/col:opacity-100 hover:bg-hover hover:text-ink focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100';

/**
 * A column's menu button floats over the end of its label (fading the text out) rather than
 * taking room from it, so short columns show their whole name until hovered.
 */
const floatingMenuButton = cn(
  menuButton,
  "absolute top-1/2 right-0 -translate-y-1/2 bg-subtle before:pointer-events-none before:absolute before:inset-y-0 before:right-full before:w-3 before:bg-linear-to-l before:from-subtle before:to-transparent before:content-['']",
);

export const NameHeader = memo(function NameHeader({
  id,
  sort,
  selectAll,
  onSelectAll,
  compact,
  width,
  resizing,
  active,
  menuOpen,
  api,
}: {
  id: string;
  sort: SortDir | null;
  selectAll: boolean | 'mixed';
  onSelectAll: () => void;
  compact: boolean;
  width: number;
  resizing: boolean;
  /** The keyboard's active cell is on this header. */
  active: boolean;
  menuOpen: boolean;
  api: HeaderApi;
}) {
  const [setMenu, label] = useLabelMenu(NAME_ID, menuOpen, api);
  return (
    <div
      role="columnheader"
      id={id}
      aria-colindex={1}
      aria-sort={ariaSort(sort)}
      className={cn('group/col sticky left-0 z-30 flex h-full shrink-0 items-center border-r border-line bg-inherit', active && ACTIVE_CELL)}
      style={{ width: 'var(--lead-w)' }}
    >
      <div className="flex w-8 shrink-0 justify-center">
        <SelectBox state={selectAll} label={selectAll === true ? 'Deselect all tasks' : 'Select all tasks'} onToggle={onSelectAll} visible />
      </div>
      {!compact && <div className="w-10 shrink-0 text-center text-ink-4" aria-hidden>#</div>}
      <Menu open={menuOpen} onOpenChange={setMenu}>
        <div className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 pl-2" {...label}>
          <span className="truncate">Name</span>
          <SortArrow sort={sort} />
        </div>
        <MenuTrigger asChild>
          <button type="button" aria-label="Name column options" className={cn(menuButton, active && 'opacity-100')}>
            <ChevronDown size={13} />
          </button>
        </MenuTrigger>
        <MenuContent align="end" className="w-52">
          <SortItems fieldId={NAME_ID} sort={sort} api={api} text />
        </MenuContent>
      </Menu>
      {!compact && <ResizeHandle fieldId={NAME_ID} label="Name" width={width} active={resizing} api={api} />}
    </div>
  );
});

export type HeaderCellProps = {
  id: string;
  field: FieldDef;
  col: number;
  width: number;
  sort: SortDir | null;
  groupedBy: boolean;
  groupable: boolean;
  calc: Calc;
  canEditField: boolean;
  first: boolean;
  last: boolean;
  resizing: boolean;
  active: boolean;
  menuOpen: boolean;
  api: HeaderApi;
};

export const HeaderCell = memo(function HeaderCell({ id, field, col, width, sort, groupedBy, groupable, calc, canEditField, first, last, resizing, active, menuOpen, api }: HeaderCellProps) {
  const ref = useRef<HTMLDivElement>(null);
  const dragRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState<Edge | null>(null);
  const [dragging, setDragging] = useState(false);
  const [setMenu, label] = useLabelMenu(field.id, menuOpen, api);

  // The label drags; the resize handle sits outside the draggable part so a resize never starts a drag.
  useEffect(() => {
    const el = ref.current;
    const source = dragRef.current;
    const handle = handleRef.current;
    if (!el || !source || !handle) return;
    return combine(
      draggable({
        element: source,
        dragHandle: handle,
        getInitialData: () => ({ type: 'table-column', id: field.id }),
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element: el,
        canDrop: ({ source }) => source.data.type === 'table-column' && source.data.id !== field.id,
        getData: ({ input, element }) => attachClosestEdge({ type: 'table-column', id: field.id }, { input, element, allowedEdges: ['left', 'right'] }),
        onDrag: ({ self }) => setEdge(extractClosestEdge(self.data)),
        onDragLeave: () => setEdge(null),
        onDrop: () => setEdge(null),
      }),
    );
  }, [field.id]);

  return (
    <div
      ref={ref}
      role="columnheader"
      id={id}
      aria-colindex={col + 1}
      aria-sort={ariaSort(sort)}
      className={cn('group/col relative flex h-full shrink-0 items-center border-r border-line', dragging && 'opacity-40', active && ACTIVE_CELL)}
      style={{ width: `var(${widthVar(field.id)})` }}
    >
      {edge && <div className={cn('pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-accent', edge === 'left' ? '-left-px' : '-right-px')} />}
      <div ref={dragRef} className="relative flex h-full min-w-0 flex-1 items-center bg-subtle">
        <Menu open={menuOpen} onOpenChange={setMenu}>
          <div ref={handleRef} title={field.name} className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 pr-2 pl-2 active:cursor-grabbing pointer-coarse:pr-7" {...label}>
            <FieldIcon field={field} size={13} className="shrink-0 text-ink-4" />
            <span className="truncate">{field.name}</span>
            <SortArrow sort={sort} />
          </div>
          <MenuTrigger asChild>
            <button type="button" aria-label={`${field.name} column options`} className={cn(floatingMenuButton, active && 'opacity-100')}>
              <ChevronDown size={13} />
            </button>
          </MenuTrigger>
          <MenuContent align="end" className="w-56">
            <SortItems fieldId={field.id} sort={sort} api={api} />
            {groupable && (
              <MenuItem icon={<Rows3 size={14} />} onSelect={() => api.group(groupedBy ? null : field.id)}>
                {groupedBy ? 'Remove grouping' : 'Group by this field'}
              </MenuItem>
            )}
            {isNumericField(field) && (
              <SubMenu label="Calculate" icon={<Sigma size={14} />}>
                <MenuLabel>Footer shows</MenuLabel>
                {CALCS.map((c) => (
                  <MenuCheckItem key={c.id} checked={calc === c.id} onCheckedChange={() => api.setCalc(field.id, c.id)}>
                    {c.label}
                  </MenuCheckItem>
                ))}
              </SubMenu>
            )}
            <MenuSeparator />
            {!first && (
              <MenuItem icon={<MoveLeft size={14} />} onSelect={() => api.shift(field.id, -1)}>
                Move left
              </MenuItem>
            )}
            {!last && (
              <MenuItem icon={<MoveRight size={14} />} onSelect={() => api.shift(field.id, 1)}>
                Move right
              </MenuItem>
            )}
            {canEditField && (
              <MenuItem icon={<Pencil size={14} />} onSelect={() => api.edit(field)}>
                Edit field
              </MenuItem>
            )}
            <MenuItem icon={<EyeOff size={14} />} onSelect={() => api.hide(field.id)}>
              Hide column
            </MenuItem>
          </MenuContent>
        </Menu>
      </div>
      <ResizeHandle fieldId={field.id} label={field.name} width={width} active={resizing} api={api} />
    </div>
  );
});

const itemClass = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] outline-none data-[selected=true]:bg-hover';

/** The trailing "+" header: add a field that is not shown yet, or create a new one. */
export function AddColumn({
  id,
  col,
  candidates,
  active,
  open,
  setOpen,
  onAdd,
  onCreate,
}: {
  id: string;
  col: number;
  candidates: readonly FieldDef[];
  active: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  onAdd: (fieldId: string) => void;
  onCreate?: () => void;
}) {
  return (
    <div role="columnheader" id={id} aria-colindex={col} className={cn('relative flex shrink-0', active && ACTIVE_CELL)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-label="Add column" title="Add column" className="flex h-full w-11 shrink-0 items-center justify-center border-r border-line text-ink-3 hover:bg-hover hover:text-ink data-[state=open]:bg-hover">
            <Plus size={14} />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="p-0">
          <Command loop className="w-64 max-w-[calc(100vw-16px)]">
            <Command.Input autoFocus placeholder="Add a column…" className="h-9 w-full border-b border-line bg-transparent px-3 text-[13px] outline-none placeholder:text-ink-4" />
            <Command.List className="max-h-72 overflow-y-auto p-1">
              <Command.Empty className="px-2 py-3 text-xs text-ink-3">{candidates.length ? 'No matching field' : 'Every field is already a column'}</Command.Empty>
              {candidates.map((f) => (
                <Command.Item
                  key={f.id}
                  value={`${f.name} ${f.id}`}
                  onSelect={() => {
                    setOpen(false);
                    onAdd(f.id);
                  }}
                  className={itemClass}
                >
                  <FieldIcon field={f} size={14} className="shrink-0 text-ink-3" />
                  <span className="flex-1 truncate">{f.name}</span>
                  {!f.builtin && <span className="text-[10px] text-ink-4 uppercase">{f.type.replace('_', ' ')}</span>}
                </Command.Item>
              ))}
            </Command.List>
            {onCreate && (
              <div className="border-t border-line p-1">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onCreate();
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-accent-ink hover:bg-hover"
                >
                  <Plus size={14} /> New field…
                </button>
              </div>
            )}
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
