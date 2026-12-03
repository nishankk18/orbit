/**
 * The Table view's row layout and keyboard model, kept free of React: the flat list of things the
 * virtualiser renders (group headers, task rows, add rows, group summaries), and where the active
 * cell goes for each navigation key.
 */
import type { EngineContext } from '../../../engine/context';
import type { FieldDef } from '../../../engine/fields';
import { flattenRows, type GroupModel, type RowNode } from '../../../engine/pipeline';
import { rankBetween } from '../../../lib/rank';
import type { TaskRow } from '../../../lib/types';

export type TableItem =
  | { kind: 'group'; key: string; group: GroupModel }
  | { kind: 'row'; key: string; group: GroupModel; row: RowNode; number: number }
  | { kind: 'subadd'; key: string; group: GroupModel; parent: TaskRow; depth: number }
  | { kind: 'add'; key: string; group: GroupModel }
  | { kind: 'summary'; key: string; group: GroupModel };

export const ITEM_HEIGHT: Record<TableItem['kind'], number> = { group: 44, row: 36, subadd: 36, add: 36, summary: 36 };

export type ItemOptions = {
  grouped: boolean;
  collapsed: ReadonlySet<string>;
  /** Parents whose subtasks are open (only meaningful when subtasks nest). */
  expanded: ReadonlySet<string>;
  /** The task an inline "add subtask" row is open under. */
  subAdding: string | null;
  /** Per-group footer rows with column calculations. */
  summaries: boolean;
  canAdd: (group: GroupModel) => boolean;
};

export function buildItems(groups: readonly GroupModel[], opts: ItemOptions): TableItem[] {
  const out: TableItem[] = [];
  let number = 0;
  for (const g of groups) {
    const gk = g.key;
    if (opts.grouped) {
      out.push({ kind: 'group', key: `g:${gk}`, group: g });
      if (opts.collapsed.has(g.key)) continue;
    }
    for (const row of flattenRows(g.rows, (id) => opts.expanded.has(id))) {
      number += 1;
      // A task can sit in several groups (one per assignee or tag), so the key carries the group.
      out.push({ kind: 'row', key: `r:${gk}:${row.task.id}`, group: g, row, number });
      if (opts.subAdding === row.task.id) out.push({ kind: 'subadd', key: `s:${gk}:${row.task.id}`, group: g, parent: row.task, depth: row.depth + 1 });
    }
    if (opts.canAdd(g)) out.push({ kind: 'add', key: `a:${gk}`, group: g });
    if (opts.grouped && opts.summaries && g.rows.length) out.push({ kind: 'summary', key: `t:${gk}`, group: g });
  }
  return out;
}

/** Every task in a group, subtasks included, for its footer calculations. */
export function groupTasks(group: GroupModel): TaskRow[] {
  return flattenRows(group.rows, () => true).map((r) => r.task);
}

/** The highest rank among a task's live subtasks, so a new subtask lands after them, not first. */
export function lastChildRank(tasks: readonly TaskRow[], parentId: string): string | null {
  let last: string | null = null;
  for (const t of tasks) if (t.parent_id === parentId && !t.deleted_at && !t.archived_at && (last === null || t.rank > last)) last = t.rank;
  return last;
}

// ---------------------------------------------------------------------------------------------
// Dropping rows
// ---------------------------------------------------------------------------------------------

/**
 * Ascending ranks for `n` tasks dropped between two neighbours. Neighbours can share a rank (two
 * people dropped into the same gap at once); fractional keys cannot go between equal keys, so the
 * tasks then land just after them, where the id tie-break would have put them anyway.
 */
export function ranksInGap(before: string | null, after: string | null, n: number): string[] {
  const hi = before !== null && after !== null && before >= after ? null : after;
  const out: string[] = [];
  let lo = before;
  for (let k = 0; k < n; k++) {
    lo = rankBetween(lo, hi);
    out.push(lo);
  }
  return out;
}

/** True when making `parentId` the parent of `taskId` would put the task under itself. */
export function wouldCycle(taskId: string, parentId: string | null, parentOf: (id: string) => string | null | undefined): boolean {
  const seen = new Set<string>();
  for (let p = parentId; p; p = parentOf(p) ?? null) {
    // A loop that is already there (corrupt data) is refused too rather than walked forever.
    if (p === taskId || seen.has(p)) return true;
    seen.add(p);
  }
  return false;
}

/** Dragged tasks in the order they show on screen, not the order they were selected in. */
export function inDisplayOrder(ids: readonly string[], flat: readonly Pick<TaskRow, 'id'>[]): string[] {
  const pos = new Map(flat.map((t, i) => [t.id, i]));
  const at = (id: string) => pos.get(id) ?? Number.MAX_SAFE_INTEGER;
  return [...ids].sort((a, b) => at(a) - at(b));
}

// ---------------------------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------------------------

/** A cell: an index into the items (or HEADER), and a column (0 is Name). */
export type Cell = { item: number; col: number };

/**
 * The header row, as an item index. Arrow keys reach the column headers too (Enter opens the
 * column's menu), so the grid stays a single Tab stop without hiding the menus from the keyboard.
 * The header has one more column than the rows: the trailing "+".
 */
export const HEADER = -1;
const HEADER_KEY = 'h';

/**
 * The active cell as remembered between renders. Indices shift whenever a task is added, moved or
 * regrouped above it (by anyone), so it follows its row's key, then its task (an edit can move a
 * task to another group), and only falls back to the old index when the task has gone.
 */
export type ActiveCell = Cell & { key: string; taskId: string | null };

export type ItemIndex = { byKey: ReadonlyMap<string, number>; byTask: ReadonlyMap<string, number> };

export function indexItems(items: readonly TableItem[]): ItemIndex {
  const byKey = new Map<string, number>();
  const byTask = new Map<string, number>();
  items.forEach((it, i) => {
    byKey.set(it.key, i);
    if (it.kind === 'row' && !byTask.has(it.row.task.id)) byTask.set(it.row.task.id, i);
  });
  return { byKey, byTask };
}

export function toActive(items: readonly TableItem[], cell: Cell): ActiveCell | null {
  if (cell.item === HEADER) return { ...cell, key: HEADER_KEY, taskId: null };
  const it = items[cell.item];
  return it ? { ...cell, key: it.key, taskId: it.kind === 'row' ? it.row.task.id : null } : null;
}

export function resolveActive(active: ActiveCell | null, index: ItemIndex, count: number, colCount: number): Cell | null {
  if (active?.key === HEADER_KEY) return { item: HEADER, col: Math.max(0, Math.min(active.col, colCount)) };
  if (!active || count < 1) return null;
  const item = index.byKey.get(active.key) ?? (active.taskId === null ? undefined : index.byTask.get(active.taskId)) ?? Math.min(active.item, count - 1);
  return { item, col: Math.max(0, Math.min(active.col, colCount - 1)) };
}

export const NAV_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

/** Position of `item` among the row items, or of the nearest row above it if it is no longer a row. */
function rowPosition(rowItems: readonly number[], item: number): number {
  let lo = 0;
  let hi = rowItems.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (rowItems[mid]! <= item) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return best;
}

/**
 * Where the active cell moves for a navigation key. `rowItems` are the item indices of task rows,
 * ascending; `colCount` includes the Name column. `jump` is Cmd/Ctrl held: Home/End then go to the
 * first/last row as well, and arrows go to the edge. Up from the first row reaches the header.
 */
export function moveCell(cell: Cell | null, key: string, rowItems: readonly number[], colCount: number, opts: { page: number; jump: boolean }): Cell | null {
  if (!rowItems.length || colCount < 1) return null;
  const lastCol = colCount - 1;
  if (!cell) return { item: rowItems[0]!, col: 0 };
  const at = (p: number) => rowItems[Math.min(rowItems.length - 1, Math.max(0, p))]!;
  if (cell.item === HEADER) {
    const hcol = Math.min(Math.max(cell.col, 0), colCount);
    switch (key) {
      case 'ArrowDown':
      case 'PageDown':
        return { item: at(opts.jump ? rowItems.length - 1 : 0), col: Math.min(hcol, lastCol) };
      case 'ArrowRight':
        return { item: HEADER, col: opts.jump ? colCount : Math.min(colCount, hcol + 1) };
      case 'ArrowLeft':
        return { item: HEADER, col: opts.jump ? 0 : Math.max(0, hcol - 1) };
      case 'Home':
        return opts.jump ? { item: at(0), col: 0 } : { item: HEADER, col: 0 };
      case 'End':
        return opts.jump ? { item: at(rowItems.length - 1), col: lastCol } : { item: HEADER, col: colCount };
    }
    return { item: HEADER, col: hcol };
  }
  const pos = rowPosition(rowItems, cell.item);
  const col = Math.min(Math.max(cell.col, 0), lastCol);
  switch (key) {
    case 'ArrowDown':
      return { item: at(opts.jump ? rowItems.length - 1 : pos + 1), col };
    case 'ArrowUp':
      if (!opts.jump && pos === 0) return { item: HEADER, col };
      return { item: at(opts.jump ? 0 : pos - 1), col };
    case 'ArrowRight':
      return { item: at(pos), col: opts.jump ? lastCol : Math.min(lastCol, col + 1) };
    case 'ArrowLeft':
      return { item: at(pos), col: opts.jump ? 0 : Math.max(0, col - 1) };
    case 'Home':
      return { item: opts.jump ? at(0) : at(pos), col: 0 };
    case 'End':
      return { item: opts.jump ? at(rowItems.length - 1) : at(pos), col: lastCol };
    case 'PageDown':
      return { item: at(pos + Math.max(1, opts.page)), col };
    case 'PageUp':
      return { item: at(pos - Math.max(1, opts.page)), col };
  }
  return { item: at(pos), col };
}

/**
 * Tree-grid keys on the Name column of nested rows: Right opens a closed parent, Left closes an
 * open one or goes up to the parent row. Anything else moves the cell as usual.
 */
export function treeAction(key: string, row: { depth: number; hasChildren: boolean; expanded: boolean }): 'expand' | 'collapse' | 'parent' | null {
  if (key === 'ArrowRight') return row.hasChildren && !row.expanded ? 'expand' : null;
  if (key === 'ArrowLeft') return row.hasChildren && row.expanded ? 'collapse' : row.depth > 0 ? 'parent' : null;
  return null;
}

/** The item index of a nested row's parent row, or -1. */
export function parentItem(items: readonly TableItem[], index: number): number {
  const it = items[index];
  if (it?.kind !== 'row' || it.row.depth === 0) return -1;
  for (let i = index - 1; i >= 0; i--) {
    const p = items[i]!;
    if (p.kind === 'group') return -1;
    if (p.kind === 'row' && p.row.depth < it.row.depth) return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------------------------
// Render stability
// ---------------------------------------------------------------------------------------------

/** Field types whose cells read other tasks (through `ctx.tasksById`). */
const READS_OTHER_TASKS = new Set(['formula', 'rollup', 'relationship']);

export function readsOtherTasks(fields: readonly FieldDef[]): boolean {
  return fields.some((f) => READS_OTHER_TASKS.has(f.type));
}

/**
 * True when two contexts render cells identically. Every task edit builds a new context (its
 * task index changes), and rows only care about that when a column reads other tasks; skipping it
 * otherwise means an edit re-renders one row instead of every row on screen.
 */
export function sameForCells(a: EngineContext, b: EngineContext, readsTasks: boolean): boolean {
  if (a === b) return true;
  return (
    (!readsTasks || a.tasksById === b.tasksById) &&
    a.now === b.now &&
    a.tz === b.tz &&
    a.me === b.me &&
    a.weekStart === b.weekStart &&
    a.statuses === b.statuses &&
    a.members === b.members &&
    a.tags === b.tags &&
    a.groups === b.groups &&
    a.nodes === b.nodes &&
    a.fields === b.fields
  );
}
