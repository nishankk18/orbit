/**
 * Table view: a spreadsheet of every field (Monday's main table, ClickUp's table). A sticky Name
 * column, then one column per field, each cell edited in place through FieldCell. Columns resize,
 * reorder, sort, group, hide and total; arrow keys move a cell cursor and Enter edits. Rows are
 * virtualised, and so are columns past a couple of dozen, so 10,000 tasks by 30 fields stays smooth.
 */
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { extractClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { useVirtualizer } from '@tanstack/react-virtual';
import { SearchX, Table2 } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';

import { updateTasks } from '../../../data/mutations';
import type { TaskPatch } from '../../../data/reconcile';
import { isGroupable, type FieldDef } from '../../../engine/fields';
import { flattenRows, type GroupModel } from '../../../engine/pipeline';
import { cn } from '../../../lib/cn';
import type { ColumnSetting, CustomField } from '../../../lib/types';
import { useSelection } from '../../../stores/selection';
import { EmptyState, Spinner } from '../../../ui/misc';
import { FieldEditorDialog } from '../../fields/FieldEditorDialog';
import { useFieldEnv } from '../../fields/env';
import { useOpenTask } from '../../task/open';
import { columnWidth, InlineAdd, useLocalSet } from '../common';
import { canDropInGroup, defaultsForGroup, patchForGroupMove } from '../grouping';
import type { ViewProps } from '../types';
import {
  calcFor,
  clampWidth,
  columnOffsets,
  defaultColumnSettings,
  hideColumn,
  isNumericField,
  MIN_WIDTH,
  MOBILE_NAME_WIDTH,
  moveColumn,
  NAME_ID,
  NAME_MIN_WIDTH,
  nameWidth,
  resolveColumns,
  revealScrollLeft,
  setColumnWidth,
  shiftColumn,
  showColumn,
  summarize,
  VIRTUALIZE_COLUMNS_AFTER,
  widthVar,
  type Calc,
} from './columns';
import {
  buildItems,
  groupTasks,
  HEADER,
  inDisplayOrder,
  indexItems,
  ITEM_HEIGHT,
  lastChildRank,
  moveCell,
  NAV_KEYS,
  parentItem,
  ranksInGap,
  readsOtherTasks,
  resolveActive,
  toActive,
  treeAction,
  wouldCycle,
  type ActiveCell,
  type Cell,
  type TableItem,
} from './grid';
import { AddColumn, HeaderCell, NameHeader, type SortDir } from './Header';
import { useCellContext, useLocalRecord, useMediaQuery, useStableArray, useStableHandlers } from './hooks';
import { AddRow, cellId, GroupRow, SubAddRow, SummaryRow, TableRow, type ClickMods } from './Rows';

const HEADER_H = 36;
const FOOTER_H = 36;
const ADD_COLUMN_W = 44;
/** The trailing "+" header's menu, alongside the columns' own (keyed by field id). */
const ADD_MENU = '+';
const NO_IDS: ReadonlySet<string> = new Set();
const NO_VALUES: readonly string[] = [];
/** j/k move like the List view's rows do. */
const KEY_ALIASES: Record<string, string> = { j: 'ArrowDown', k: 'ArrowUp' };

const TABBABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]';

/**
 * The Tab stop after (1) or before (-1) `el` and everything inside it, wrapping around the page
 * like the browser does.
 */
function tabbableNear(el: HTMLElement, dir: 1 | -1): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (n) => n.tabIndex >= 0 && !el.contains(n) && !n.hasAttribute('data-grid-return') && n.getClientRects().length > 0 && !n.closest('[inert], [aria-hidden="true"]'),
  );
  if (dir === 1) return all.find((n) => el.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) ?? all[0] ?? null;
  return all.findLast((n) => el.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_PRECEDING) ?? all.at(-1) ?? null;
}

export default function TableView(props: ViewProps) {
  // Keyed so collapsed groups, calculations and the cell cursor never carry over between table views.
  return <Table key={props.view.id} {...props} />;
}

function Table({ view, config, setConfig, model, ctx, fields, tasks, listIds, node, defaultListId, loading, canEdit }: ViewProps) {
  const env = useFieldEnv();
  const openTask = useOpenTask();
  const gridId = useId();
  const compact = useMediaQuery('(max-width: 639px)');
  const [collapsed, toggleCollapsed] = useLocalSet(`collapsed.${view.id}`);
  const [expanded, toggleExpanded] = useLocalSet(`expanded.${view.id}`);
  const [calcPrefs, setCalcPref] = useLocalRecord(`table.calc.${view.id}`);
  const [adding, setAdding] = useState<string | null>(null);
  const [subAdding, setSubAdding] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [active, setActive] = useState<ActiveCell | null>(null);
  const [resizing, setResizing] = useState<string | null>(null);
  const [fieldDialog, setFieldDialog] = useState<{ field?: CustomField } | null>(null);
  const [headerMenu, setHeaderMenu] = useState<string | null>(null);
  const selected = useSelection((s) => s.ids);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null);
  const gridRef = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
    setGridEl(el);
  }, []);
  /** A column just added from the "+" header, to scroll into view once it renders. */
  const revealRef = useRef<string | null>(null);

  const groupField = model.groupField;
  const nested = (config.showSubtasks ?? 'nested') === 'nested';
  const isAdmin = env.role === 'owner' || env.role === 'admin';
  // Field writes follow the database policy: workspace-wide fields are for admins, scoped ones for
  // whoever can edit the scope. A new field defaults to this node (or its list).
  const fieldScope = node?.id ?? defaultListId;
  const canCreateField = (fieldScope !== null && env.perm(fieldScope) >= 3) || isAdmin;
  const canEditFieldDef = (f: FieldDef) => !!f.custom && (f.custom.scope_id === null ? isAdmin : env.perm(f.custom.scope_id) >= 3);
  const manual = !config.sorts?.length;
  const sortRule = config.sorts?.[0];

  // Columns -------------------------------------------------------------------------------------

  const settings = useMemo(() => config.columns ?? defaultColumnSettings(fields), [config.columns, fields]);
  const fieldById = useMemo(() => new Map(fields.map((f) => [f.id, f])), [fields]);
  const columns = useMemo(() => resolveColumns(settings, (id) => fieldById.get(id), columnWidth), [settings, fieldById]);
  const colFields = useStableArray(useMemo(() => columns.map((c) => c.field), [columns]));
  const widths = useMemo(() => columns.map((c) => c.width), [columns]);
  const offsets = useMemo(() => columnOffsets(widths), [widths]);
  const nameW = compact ? MOBILE_NAME_WIDTH : nameWidth(settings);
  const leadW = (compact ? 32 : 72) + nameW;
  const columnsW = offsets[offsets.length - 1]!;
  const totalW = leadW + columnsW + ADD_COLUMN_W;
  // Widths live in CSS variables on the grid, so a live resize repaints without re-rendering rows.
  const cssVars = useMemo(() => {
    const vars: Record<string, string> = { '--lead-w': `${leadW}px`, '--table-w': `${totalW}px`, [widthVar(NAME_ID)]: `${nameW}px` };
    for (const c of columns) vars[widthVar(c.field.id)] = `${c.width}px`;
    return vars as CSSProperties;
  }, [columns, leadW, totalW, nameW]);

  const cellCtx = useCellContext(ctx, readsOtherTasks(colFields));
  const calcs = useStableArray(useMemo(() => colFields.map((f) => calcFor(f, calcPrefs)), [colFields, calcPrefs]));
  const hasNumeric = colFields.some(isNumericField);

  // Rows ----------------------------------------------------------------------------------------

  /** The list a task added in this group lands in, or null when tasks cannot be added there. */
  const addTarget = useCallback(
    (g: GroupModel): string | null => {
      if (!canDropInGroup(groupField, g.key)) return null;
      const target = defaultsForGroup(groupField, g.key, env.me, env.tz).list_id ?? defaultListId;
      return target && env.perm(target) >= 3 ? target : null;
    },
    [groupField, env, defaultListId],
  );

  const items = useMemo(
    () => buildItems(model.groups, { grouped: !!groupField, collapsed, expanded: nested ? expanded : NO_IDS, subAdding, summaries: hasNumeric, canAdd: (g) => addTarget(g) !== null }),
    [model.groups, groupField, collapsed, nested, expanded, subAdding, hasNumeric, addTarget],
  );
  const rowItems = useMemo(() => items.flatMap((it, i) => (it.kind === 'row' ? [i] : [])), [items]);
  const itemIndex = useMemo(() => indexItems(items), [items]);
  const activeCell = resolveActive(active, itemIndex, items.length, colFields.length + 1);
  const headerCol = activeCell?.item === HEADER ? activeCell.col : -1;
  const lastSubRank = useMemo(() => (subAdding ? lastChildRank(tasks, subAdding) : null), [tasks, subAdding]);

  const childCount = useMemo(() => {
    const m = new Map<string, number>();
    if (!nested) return m;
    for (const t of tasks) if (t.parent_id && !t.deleted_at && !t.archived_at) m.set(t.parent_id, (m.get(t.parent_id) ?? 0) + 1);
    return m;
  }, [tasks, nested]);

  // Footers walk every task (formulas and rollups included), so they trail an edit by a frame
  // rather than slowing the edit itself down on a big table.
  const summaryModel = useDeferredValue(model);
  const summaryCtx = useDeferredValue(ctx);
  const groupSummaries = useMemo(() => {
    const out = new Map<string, string[]>();
    if (!summaryModel.groupField || !hasNumeric) return out;
    for (const g of summaryModel.groups) if (g.rows.length && !collapsed.has(g.key)) out.set(g.key, summarize(groupTasks(g), colFields, calcs, summaryCtx));
    return out;
  }, [summaryModel, hasNumeric, collapsed, colFields, calcs, summaryCtx]);
  const totals = useMemo(() => (hasNumeric ? summarize(summaryModel.flat, colFields, calcs, summaryCtx) : NO_VALUES), [hasNumeric, summaryModel.flat, colFields, calcs, summaryCtx]);

  const selectAll = useMemo<boolean | 'mixed'>(() => {
    if (!selected.size || !model.flat.length) return false;
    let n = 0;
    for (const t of model.flat) if (selected.has(t.id)) n += 1;
    return n === model.flat.length ? true : n > 0 ? 'mixed' : false;
  }, [selected, model.flat]);

  // Virtualisation ------------------------------------------------------------------------------

  const showFooter = model.total > 0;
  const getItemKey = useCallback((i: number) => items[i]?.key ?? i, [items]);
  const estimateSize = useCallback((i: number) => ITEM_HEIGHT[items[i]?.kind ?? 'row'], [items]);
  // Not memoised by a compiler here; the virtualizer's functions are read fresh each render.
  // oxlint-disable-next-line react/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => gridEl,
    estimateSize,
    getItemKey,
    overscan: 10,
    // The list starts below the sticky header, and the pinned footer covers the bottom.
    scrollMargin: HEADER_H,
    scrollPaddingStart: HEADER_H,
    scrollPaddingEnd: showFooter ? FOOTER_H : 0,
    // Room for the pinned footer (it overlaps this padding), so the last row can scroll clear of it.
    paddingEnd: showFooter ? FOOTER_H : 0,
  });

  const virtualCols = colFields.length > VIRTUALIZE_COLUMNS_AFTER;
  const colKey = useCallback((i: number) => `${colFields[i]?.id}:${widths[i]}`, [colFields, widths]);
  const colSize = useCallback((i: number) => widths[i] ?? MIN_WIDTH, [widths]);
  const colVirtualizer = useVirtualizer({
    horizontal: true,
    count: virtualCols ? colFields.length : 0,
    getScrollElement: () => gridEl,
    estimateSize: colSize,
    getItemKey: colKey,
    overscan: 3,
    scrollMargin: leadW,
  });
  let colStart = 0;
  let colEnd = colFields.length;
  if (virtualCols) {
    const visible = colVirtualizer.getVirtualItems();
    if (visible.length) {
      colStart = visible[0]!.index;
      colEnd = visible[visible.length - 1]!.index + 1;
    }
  }
  const padLeft = offsets[colStart] ?? 0;
  const padRight = columnsW - (offsets[colEnd] ?? columnsW);

  // Actions -------------------------------------------------------------------------------------

  const updateColumns = (fn: (s: ColumnSetting[]) => ColumnSetting[]) => setConfig({ ...config, columns: fn(config.columns ?? defaultColumnSettings(fields)) });

  const selectRange = (taskId: string) => {
    const sel = useSelection.getState();
    const ids = model.flat.map((t) => t.id);
    const a = sel.anchor ? ids.indexOf(sel.anchor) : -1;
    const b = ids.indexOf(taskId);
    if (a < 0 || b < 0) return sel.toggle(taskId);
    sel.set(new Set([...sel.ids, ...ids.slice(Math.min(a, b), Math.max(a, b) + 1)]), sel.anchor);
  };

  const revealColumn = (col: number, from: number | undefined) => {
    const grid = scrollRef.current;
    if (!grid || col < 0 || col > colFields.length + 1) return;
    // Name is pinned, so it is always in view; moving onto it (Home, Left) goes back to the first
    // columns, while moving up and down it leaves the sideways scroll alone.
    if (col === 0) {
      if (from !== 0) grid.scrollLeft = 0;
      return;
    }
    // Past the last column is the header's "+".
    const start = leadW + (col > colFields.length ? columnsW : offsets[col - 1]!);
    const end = col > colFields.length ? start + ADD_COLUMN_W : leadW + offsets[col]!;
    const x = revealScrollLeft(start, end, grid.scrollLeft, grid.clientWidth, leadW);
    if (x !== null) grid.scrollLeft = x;
  };

  const goTo = (cell: Cell) => {
    setActive(toActive(items, cell));
    // The header is sticky, so it never needs scrolling to.
    if (cell.item !== HEADER) rowVirtualizer.scrollToIndex(cell.item, { align: 'auto' });
    revealColumn(cell.col, activeCell?.col);
    const grid = scrollRef.current;
    // Focus may be on a cell's button (a picker just closed); arrows hand it back to the grid.
    if (grid && document.activeElement !== grid) grid.focus({ preventScroll: true });
  };

  const editCell = (cell: Cell, retry = true) => {
    const it = items[cell.item];
    if (it?.kind !== 'row') return;
    const task = it.row.task;
    if (cell.col === 0) {
      if (env.perm(task.list_id) >= 3) setRenaming(it.key);
      else openTask(task.id);
      return;
    }
    const el = document.getElementById(cellId(gridId, cell.item, cell.col));
    if (!el) {
      // Scrolled out of the rendered window (rows or columns): bring it back, then try once more
      // (by key, in case rows shifted in between).
      if (!retry) return;
      goTo(cell);
      const target = toActive(items, cell);
      requestAnimationFrame(() => requestAnimationFrame(() => api.editActive(target)));
      return;
    }
    const control = el.querySelector<HTMLElement>('button:not(:disabled), input, textarea');
    if (!control) return;
    control.focus();
    // A rating is a row of star buttons: clicking the first would set one star, so focus is enough.
    if (colFields[cell.col - 1]?.type !== 'rating') control.click();
  };

  const api = useStableHandlers({
    // Rows
    open(taskId: string, mods: ClickMods) {
      if (mods.metaKey || mods.ctrlKey) return useSelection.getState().toggle(taskId);
      if (mods.shiftKey) return selectRange(taskId);
      openTask(taskId);
    },
    activate(item: number, col: number) {
      const next = toActive(items, { item, col });
      setActive((prev) => (prev && next && prev.key === next.key && prev.col === col ? prev : next));
    },
    toggleSelect(taskId: string, shift: boolean) {
      if (shift) selectRange(taskId);
      else useSelection.getState().toggle(taskId);
    },
    toggleExpand(taskId: string) {
      toggleExpanded(taskId);
    },
    addSubtask(taskId: string) {
      if (nested) toggleExpanded(taskId, true);
      setSubAdding(taskId);
    },
    rename(key: string | null) {
      setRenaming(key);
    },
    editActive(target: ActiveCell | null) {
      const cell = resolveActive(target, itemIndex, items.length, colFields.length + 1);
      if (cell) editCell(cell, false);
    },
    selectAll() {
      const sel = useSelection.getState();
      if (selectAll === true) sel.clear();
      else sel.set(model.flat.map((t) => t.id));
    },
    // Columns
    sort(fieldId: string, dir: SortDir | null) {
      setConfig({ ...config, sorts: dir ? [{ field: fieldId, dir }] : undefined });
    },
    group(fieldId: string | null) {
      setConfig({ ...config, groupBy: fieldId ?? 'none', collapsedGroups: [] });
    },
    hide(fieldId: string) {
      updateColumns((s) => hideColumn(s, fieldId));
    },
    shift(fieldId: string, delta: -1 | 1) {
      const visible = colFields.map((f) => f.id);
      updateColumns((s) => shiftColumn(s, visible, fieldId, delta));
    },
    edit(field: FieldDef) {
      // After the menu has closed and handed focus back, or it would steal focus from the dialog.
      if (field.custom) setTimeout(() => setFieldDialog({ field: field.custom }), 0);
    },
    setCalc(fieldId: string, calc: Calc) {
      setCalcPref(fieldId, calc);
    },
    startResize(e: PointerEvent<HTMLElement>, fieldId: string) {
      const grid = scrollRef.current;
      if (!grid || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const handle = e.currentTarget;
      handle.setPointerCapture(e.pointerId);
      const isName = fieldId === NAME_ID;
      const startW = isName ? nameW : (widths[colFields.findIndex((f) => f.id === fieldId)] ?? MIN_WIDTH);
      const startX = e.clientX;
      let width = startW;
      setResizing(fieldId);
      // Write the CSS variables directly while dragging; the view config is updated once, on release.
      const onMove = (ev: globalThis.PointerEvent) => {
        width = clampWidth(startW + ev.clientX - startX, isName ? NAME_MIN_WIDTH : MIN_WIDTH);
        grid.style.setProperty(widthVar(fieldId), `${width}px`);
        grid.style.setProperty('--table-w', `${totalW + width - startW}px`);
        if (isName) grid.style.setProperty('--lead-w', `${leadW + width - startW}px`);
      };
      const onEnd = () => {
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onEnd);
        handle.removeEventListener('pointercancel', onEnd);
        setResizing(null);
        // Through `api`, so the write starts from the config as it is now, not at pointer-down.
        if (width !== startW) api.setWidth(fieldId, width);
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onEnd);
      handle.addEventListener('pointercancel', onEnd);
    },
    setWidth(fieldId: string, width: number) {
      updateColumns((s) => setColumnWidth(s, fieldId, width));
    },
    resetWidth(fieldId: string) {
      updateColumns((s) => setColumnWidth(s, fieldId, null));
    },
    menu(fieldId: string, open: boolean) {
      setHeaderMenu((current) => (open ? fieldId : current === fieldId ? null : current));
    },
    nudgeWidth(fieldId: string, delta: number) {
      const current = fieldId === NAME_ID ? nameW : (widths[colFields.findIndex((f) => f.id === fieldId)] ?? MIN_WIDTH);
      updateColumns((s) => setColumnWidth(s, fieldId, current + delta));
    },
    addColumn(fieldId: string) {
      revealRef.current = fieldId;
      updateColumns((s) => showColumn(s, fieldId));
    },
    newField() {
      setTimeout(() => setFieldDialog({}), 0);
    },
    addMenu(open: boolean) {
      api.menu(ADD_MENU, open);
    },
    fieldSaved(made: CustomField) {
      if (fieldDialog?.field) return;
      revealRef.current = made.id;
      updateColumns((s) => showColumn(s, made.id));
    },
    // Drag and drop
    dropColumn(fieldId: string, targetId: string, edge: 'left' | 'right') {
      updateColumns((s) => moveColumn(s, fieldId, targetId, edge));
    },
    dropTask(source: Record<string | symbol, unknown>, target: Record<string | symbol, unknown> | undefined) {
      if (!target || (target.type !== 'task-row' && target.type !== 'task-group')) return;
      // A multi-row drag keeps the order the rows had on screen.
      const ids = inDisplayOrder((source.ids as string[] | undefined) ?? [source.id as string], model.flat);
      const dragged = new Set(ids);
      const fromKey = source.groupKey as string;
      const toKey = target.groupKey as string;
      if (!canDropInGroup(groupField, toKey)) return;
      const group = model.groups.find((g) => g.key === toKey);
      if (!group) return;
      // Nested, a drop lands among the target's siblings (and can re-parent); otherwise rows are flat.
      const targetParent = nested && target.type === 'task-row' ? ((target.parentId as string | null) ?? null) : null;
      const siblings = (targetParent ? flattenRows(group.rows, () => true).map((r) => r.task).filter((t) => t.parent_id === targetParent) : group.rows.map((r) => r.task)).filter((t) => !dragged.has(t.id));
      let index = siblings.length;
      if (target.type === 'task-row') {
        const i = siblings.findIndex((t) => t.id === target.id);
        if (i >= 0) index = extractClosestEdge(target) === 'bottom' ? i + 1 : i;
      }
      const ranks = ranksInGap(siblings[index - 1]?.rank ?? null, siblings[index]?.rank ?? null, ids.length);
      const byId = new Map(tasks.map((t) => [t.id, t]));
      const parentOf = (id: string) => byId.get(id)?.parent_id;
      ids.forEach((id, k) => {
        const task = byId.get(id);
        if (!task) return;
        const reparent = manual && nested && targetParent !== (task.parent_id ?? null);
        // Dropping a parent among its own subtasks would make it its own ancestor.
        if (reparent && wouldCycle(task.id, targetParent, parentOf)) return;
        const groupPatch: TaskPatch = patchForGroupMove(groupField, fromKey, toKey, task, env.tz) ?? {};
        const patch: TaskPatch = manual ? { ...groupPatch, rank: ranks[k]!, ...(reparent ? { parent_id: targetParent } : {}) } : groupPatch;
        if (Object.keys(patch).length) void updateTasks([id], patch, { undo: fromKey !== toKey ? 'Task moved' : undefined });
      });
    },
  });

  // Drag and drop: columns reorder; rows reorder, regroup, or (via the sidebar) move to another list.
  useEffect(() => {
    if (!gridEl) return;
    return combine(
      autoScrollForElements({ element: gridEl, canScroll: ({ source }) => source.data.type === 'task' || source.data.type === 'table-column' }),
      monitorForElements({
        canMonitor: ({ source }) => source.data.type === 'table-column',
        onDrop({ source, location }) {
          const target = location.current.dropTargets[0];
          const edge = target ? extractClosestEdge(target.data) : null;
          if (!target || target.data.type !== 'table-column' || (edge !== 'left' && edge !== 'right')) return;
          api.dropColumn(source.data.id as string, target.data.id as string, edge);
        },
      }),
      monitorForElements({
        canMonitor: ({ source }) => source.data.type === 'task',
        onDrop: ({ source, location }) => api.dropTask(source.data, location.current.dropTargets[0]?.data),
      }),
    );
  }, [gridEl, api]);

  // Keep an open add row in view as each new task lands above it. Keyed on its position (not on
  // every change to the items) so an edit elsewhere never yanks the scroll back to it.
  const addAt = adding === null ? -1 : (itemIndex.byKey.get(`a:${adding}`) ?? -1);
  const subAddAt = subAdding === null ? -1 : items.findIndex((it) => it.kind === 'subadd');
  useEffect(() => {
    if (addAt >= 0) rowVirtualizer.scrollToIndex(addAt, { align: 'auto' });
  }, [addAt, rowVirtualizer]);
  useEffect(() => {
    if (subAddAt >= 0) rowVirtualizer.scrollToIndex(subAddAt, { align: 'auto' });
  }, [subAddAt, rowVirtualizer]);

  // Scroll a newly added column into view once its field has loaded and it renders.
  useEffect(() => {
    const id = revealRef.current;
    const grid = scrollRef.current;
    if (!id || !grid) return;
    const i = colFields.findIndex((f) => f.id === id);
    if (i < 0) return;
    revealRef.current = null;
    const x = revealScrollLeft(leadW + offsets[i]!, leadW + offsets[i + 1]!, grid.scrollLeft, grid.clientWidth, leadW);
    if (x !== null) grid.scrollTo({ left: x, behavior: 'smooth' });
  }, [colFields, offsets, leadW]);

  // Committing or cancelling an inline editor (a cell, a rename, an add row) unmounts its input,
  // which drops focus to the page. Hand it back to the grid so the arrow keys carry on.
  function onKeyDownCapture(e: KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if ((e.key !== 'Enter' && e.key !== 'Escape') || !target.matches('input, textarea')) return;
    requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (!focused || focused === document.body) scrollRef.current?.focus({ preventScroll: true });
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const grid = scrollRef.current;
    const target = e.target as HTMLElement;
    // Keys from portalled menus and pickers bubble here through React, but they are not ours.
    if (!grid || e.defaultPrevented || !grid.contains(target)) return;
    if (target.closest('input, textarea, select, [contenteditable="true"], [role="separator"]')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === 'Tab' && !mod && !e.altKey) {
      // The grid is one Tab stop (arrows move between its cells and headers), so Tab carries on
      // past it rather than through every button inside it; Shift+Tab from inside leaves it too.
      const next = e.shiftKey ? (target === grid ? null : tabbableNear(grid, -1)) : tabbableNear(grid, 1);
      if (next) {
        e.preventDefault();
        next.focus();
      }
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      useSelection.getState().set(model.flat.map((t) => t.id));
      return;
    }
    const key = !mod && !e.altKey ? (KEY_ALIASES[e.key] ?? e.key) : e.key;
    const current = activeCell ? items[activeCell.item] : undefined;
    if (nested && !mod && !e.shiftKey && activeCell?.col === 0 && current?.kind === 'row') {
      const { row } = current;
      const action = treeAction(key, { depth: row.depth, hasChildren: row.children.length > 0, expanded: expanded.has(row.task.id) });
      const parent = action === 'parent' ? parentItem(items, activeCell.item) : -1;
      if (action === 'expand' || action === 'collapse') {
        e.preventDefault();
        toggleExpanded(row.task.id, action === 'expand');
        return;
      }
      if (parent >= 0) {
        e.preventDefault();
        goTo({ item: parent, col: 0 });
        return;
      }
    }
    if (NAV_KEYS.has(key)) {
      e.preventDefault();
      const page = Math.max(1, Math.floor((grid.clientHeight - HEADER_H - FOOTER_H) / ITEM_HEIGHT.row));
      const next = moveCell(activeCell, key, rowItems, colFields.length + 1, { page, jump: mod });
      if (next) goTo(next);
      return;
    }
    if (e.key === 'Escape') {
      setActive(null);
      useSelection.getState().clear();
      if (target !== grid) grid.focus({ preventScroll: true });
      return;
    }
    // On a focused control (a cell, a header button) Enter and Space keep their native meaning.
    if (target !== grid || !activeCell) return;
    if (activeCell.item === HEADER) {
      if (e.key !== 'Enter' && e.key !== 'F2' && e.key !== ' ') return;
      e.preventDefault();
      const col = activeCell.col;
      api.menu(col === 0 ? NAME_ID : (colFields[col - 1]?.id ?? ADD_MENU), true);
      return;
    }
    const it = items[activeCell.item];
    if (it?.kind !== 'row') return;
    if (e.key === 'Enter' || e.key === 'F2') {
      e.preventDefault();
      editCell(activeCell);
    } else if (e.key === ' ' || e.key === 'o') {
      e.preventDefault();
      openTask(it.row.task.id);
    } else if (e.key === 'x') {
      e.preventDefault();
      useSelection.getState().toggle(it.row.task.id);
    }
  }

  // Render --------------------------------------------------------------------------------------

  if (loading && !tasks.length) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  // Grouped by a field with no fixed groups (assignee, tag...), no tasks means nothing to show either.
  if (!tasks.length && (!groupField || !model.groups.length)) {
    const addList = defaultListId && canEdit && env.perm(defaultListId) >= 3 ? defaultListId : null;
    return (
      <div className="h-full overflow-auto">
        <EmptyState
          icon={<Table2 size={20} />}
          title="No tasks yet"
          action={
            addList ? (
              <div className="w-80 max-w-[calc(100vw-48px)]">
                <InlineAdd listId={addList} onDone={() => undefined} placeholder="Add your first task and press Enter" />
              </div>
            ) : undefined
          }
        >
          Every field becomes a column you can edit in place, like a spreadsheet.
        </EmptyState>
      </div>
    );
  }

  const colCount = colFields.length + 1;
  const selecting = selected.size > 0;
  const virtualRows = rowVirtualizer.getVirtualItems();
  // Only point assistive tech at the active cell while it is rendered (it may be scrolled away).
  const colRendered = (col: number) => col === 0 || (col > colStart && col <= colEnd) || col > colFields.length;
  const activeId =
    activeCell && (activeCell.item === HEADER || virtualRows.some((v) => v.index === activeCell.item)) && colRendered(activeCell.col)
      ? cellId(gridId, activeCell.item, activeCell.col)
      : undefined;
  const shown = new Set(colFields.map((f) => f.id));
  const candidates = fields.filter((f) => f.id !== NAME_ID && !shown.has(f.id));

  const renderItem = (it: TableItem, index: number) => {
    switch (it.kind) {
      case 'group':
        return (
          <GroupRow
            group={it.group}
            field={groupField}
            ctx={ctx}
            collapsed={collapsed.has(it.group.key)}
            canAdd={addTarget(it.group) !== null}
            rowIndex={index + 2}
            onToggle={() => toggleCollapsed(it.group.key)}
            onAdd={() => {
              toggleCollapsed(it.group.key, false);
              setAdding(it.group.key);
            }}
          />
        );
      case 'row': {
        const { row } = it;
        const t = row.task;
        return (
          <TableRow
            gridId={gridId}
            item={index}
            rowKey={it.key}
            number={it.number}
            task={t}
            parentTitle={!nested && t.parent_id ? ctx.tasksById.get(t.parent_id)?.title : undefined}
            depth={row.depth}
            matched={row.matched}
            hasChildren={row.children.length > 0}
            childCount={childCount.get(t.id) ?? 0}
            expanded={expanded.has(t.id)}
            nested={nested}
            groupKey={it.group.key}
            fields={colFields}
            colStart={colStart}
            colEnd={colEnd}
            padLeft={padLeft}
            ctx={cellCtx}
            selected={selected.has(t.id)}
            selecting={selecting}
            activeCol={activeCell?.item === index ? activeCell.col : -1}
            renaming={renaming === it.key}
            compact={compact}
            manual={manual}
            api={api}
          />
        );
      }
      case 'subadd':
        return <SubAddRow parent={it.parent} depth={it.depth} nested={nested} compact={compact} rowIndex={index + 2} lastRank={lastSubRank} onDone={() => setSubAdding(null)} />;
      case 'add': {
        const target = addTarget(it.group);
        if (!target) return null;
        return (
          <AddRow
            group={it.group}
            field={groupField}
            listId={target}
            open={adding === it.group.key}
            compact={compact}
            nested={nested}
            rowIndex={index + 2}
            onOpen={() => setAdding(it.group.key)}
            onClose={() => setAdding(null)}
          />
        );
      }
      case 'summary':
        return <SummaryRow label="" values={groupSummaries.get(it.group.key) ?? NO_VALUES} fields={colFields} calcs={calcs} colStart={colStart} colEnd={colEnd} padLeft={padLeft} rowIndex={index + 2} onCalc={api.setCalc} />;
    }
  };

  return (
    <div className="h-full">
      <p id={`${gridId}-help`} className="sr-only">
        Arrow keys move between cells, and up into the column headers; on a task name, Right and Left also open and close its subtasks. Enter edits the cell (on a header, opens the
        column&apos;s menu), Space opens the task, X selects it, Escape clears. Tab leaves the table.
      </p>
      <div
        ref={gridRef}
        role="grid"
        aria-label={`${view.name} table`}
        aria-rowcount={items.length + (showFooter ? 2 : 1)}
        aria-colcount={colCount + 1}
        aria-multiselectable
        aria-activedescendant={activeId}
        aria-describedby={`${gridId}-help`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onKeyDownCapture={onKeyDownCapture}
        className={cn('h-full overflow-auto overscroll-contain outline-none', !activeCell && 'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent/50')}
        style={cssVars}
      >
        <div className="relative min-w-full" style={{ width: 'var(--table-w)' }}>
          <div role="row" aria-rowindex={1} className="group/row sticky top-0 z-20 flex border-b border-line bg-subtle text-xs font-medium text-ink-3" style={{ height: HEADER_H }}>
            <NameHeader
              id={cellId(gridId, HEADER, 0)}
              sort={sortRule?.field === NAME_ID ? sortRule.dir : null}
              selectAll={selectAll}
              onSelectAll={api.selectAll}
              compact={compact}
              width={nameW}
              resizing={resizing === NAME_ID}
              active={headerCol === 0}
              menuOpen={headerMenu === NAME_ID}
              api={api}
            />
            {padLeft > 0 && <div aria-hidden className="shrink-0" style={{ width: padLeft }} />}
            {colFields.slice(colStart, colEnd).map((f, k) => {
              const i = colStart + k;
              return (
                <HeaderCell
                  key={f.id}
                  id={cellId(gridId, HEADER, i + 1)}
                  field={f}
                  col={i + 1}
                  width={widths[i]!}
                  sort={sortRule?.field === f.id ? sortRule.dir : null}
                  groupedBy={groupField?.id === f.id}
                  groupable={isGroupable(f) && (f.id !== 'list' || listIds.length > 1)}
                  calc={calcs[i] ?? 'none'}
                  canEditField={canEditFieldDef(f)}
                  first={i === 0}
                  last={i === colFields.length - 1}
                  resizing={resizing === f.id}
                  active={headerCol === i + 1}
                  menuOpen={headerMenu === f.id}
                  api={api}
                />
              );
            })}
            {padRight > 0 && <div aria-hidden className="shrink-0" style={{ width: padRight }} />}
            <AddColumn
              id={cellId(gridId, HEADER, colCount)}
              col={colCount + 1}
              candidates={candidates}
              active={headerCol === colCount}
              open={headerMenu === ADD_MENU}
              setOpen={api.addMenu}
              onAdd={api.addColumn}
              onCreate={canCreateField ? api.newField : undefined}
            />
            <div className="flex-1" />
          </div>

          <div role="rowgroup" className="relative" style={{ height: rowVirtualizer.getTotalSize() }}>
            {virtualRows.map((v) => (
              <div key={v.key} className="absolute inset-x-0 top-0" style={{ height: v.size, transform: `translateY(${v.start - HEADER_H}px)` }}>
                {renderItem(items[v.index]!, v.index)}
              </div>
            ))}
          </div>

          {model.total === 0 && tasks.length > 0 && (
            <div role="row">
              <div role="gridcell" className="sticky left-0 flex w-fit items-center gap-2 px-4 py-8 text-[13px] text-ink-3">
                <SearchX size={15} className="shrink-0" /> No tasks match the current search and filters.
              </div>
            </div>
          )}

          {showFooter && (
            <SummaryRow
              pinned
              label={`${model.total.toLocaleString()} ${model.total === 1 ? 'task' : 'tasks'}`}
              values={totals}
              fields={colFields}
              calcs={calcs}
              colStart={colStart}
              colEnd={colEnd}
              padLeft={padLeft}
              rowIndex={items.length + 2}
              onCalc={api.setCalc}
            />
          )}
        </div>
      </div>
      {/* Shift+Tab from after the table lands here and goes back to the grid, not into its buttons. */}
      <span tabIndex={0} data-grid-return onFocus={() => scrollRef.current?.focus({ preventScroll: true })} className="sr-only" />
      {fieldDialog && (
        <FieldEditorDialog
          open
          onOpenChange={(o) => {
            if (!o) setFieldDialog(null);
          }}
          field={fieldDialog.field}
          defaultScope={fieldScope}
          onSaved={api.fieldSaved}
        />
      )}
    </div>
  );
}
