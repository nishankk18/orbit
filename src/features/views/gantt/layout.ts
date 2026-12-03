/**
 * The Gantt's rows: group sections, tasks with their nested subtasks and "Add task" rows, each at
 * a fixed height so any row's position (and so any dependency arrow) is known without measuring.
 */
import { flattenRows, type GroupModel, type RowModel, type RowNode } from '../../../engine/pipeline';

export const ROW_H = 36;
export const GROUP_H = 40;
/** Two header tiers. */
export const TIER_TOP_H = 24;
export const TIER_BOTTOM_H = 28;
export const HEADER_H = TIER_TOP_H + TIER_BOTTOM_H;

export type Item = { kind: 'group'; group: GroupModel } | { kind: 'task'; row: RowNode; group: GroupModel } | { kind: 'add'; group: GroupModel };

export function buildItems(model: RowModel, opts: { collapsed: ReadonlySet<string>; folded: ReadonlySet<string>; addable: (group: GroupModel) => boolean }): Item[] {
  const out: Item[] = [];
  for (const group of model.groups) {
    if (model.groupField) {
      out.push({ kind: 'group', group });
      if (opts.collapsed.has(group.key)) continue;
    }
    // Subtasks show unless their parent was folded: a timeline reads best with everything out.
    for (const row of flattenRows(group.rows, (id) => !opts.folded.has(id))) out.push({ kind: 'task', row, group });
    if (opts.addable(group)) out.push({ kind: 'add', group });
  }
  return out;
}

export function itemHeight(item: Item): number {
  return item.kind === 'group' ? GROUP_H : ROW_H;
}

/** The top of every item, with the total height appended. */
export function itemTops(items: readonly Item[]): number[] {
  const tops: number[] = [];
  let y = 0;
  for (const it of items) {
    tops.push(y);
    y += itemHeight(it);
  }
  tops.push(y);
  return tops;
}

/** The item at a body y, or -1 outside every item. */
export function indexAtY(tops: readonly number[], y: number): number {
  const n = tops.length - 1;
  if (n <= 0 || y < 0 || y >= tops[n]!) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid]! <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Where each task first appears (grouping by a multi-valued field can show a task twice). */
export function firstRows(items: readonly Item[]): Map<string, number> {
  const out = new Map<string, number>();
  items.forEach((it, i) => {
    if (it.kind === 'task' && !out.has(it.row.task.id)) out.set(it.row.task.id, i);
  });
  return out;
}

/** The next keyboard-focusable row (tasks and group headers) from `from` in direction `dir`. */
export function nextFocusable(items: readonly Item[], from: number, dir: 1 | -1): number {
  for (let i = from + dir; i >= 0 && i < items.length; i += dir) if (items[i]!.kind !== 'add') return i;
  return from;
}

/**
 * A stable identity for an item. Keyboard focus follows this rather than an index, so it stays on
 * the same task when rows arrive, leave or fold above it.
 */
export function itemKey(item: Item): string {
  return item.kind === 'task' ? `t:${item.group.key}:${item.row.task.id}` : `${item.kind}:${item.group.key}`;
}

/** The focusable row nearest to `index` (it, then above, then below), or -1 when there is none. */
export function nearestFocusable(items: readonly Item[], index: number): number {
  if (!items.length || index < 0) return -1;
  const at = Math.min(index, items.length - 1);
  if (items[at]!.kind !== 'add') return at;
  const up = nextFocusable(items, at, -1);
  if (up !== at) return up;
  const down = nextFocusable(items, at, 1);
  return down !== at ? down : -1;
}

/** The row of a subtask's parent, or `index` itself for a top-level task or a section. */
export function parentRow(items: readonly Item[], index: number): number {
  const it = items[index];
  if (it?.kind !== 'task' || it.row.depth === 0) return index;
  for (let i = index - 1; i >= 0; i--) {
    const up = items[i]!;
    if (up.kind !== 'task' || up.group !== it.group) break;
    if (up.row.depth === it.row.depth - 1) return i;
  }
  return index;
}
