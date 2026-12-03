/**
 * The calendar's reading of the row model: every task that passed the view's filters, placed on
 * its days, plus the ones with no date in the chosen field (the Unscheduled panel).
 */
import type { RowModel, RowNode } from '../../../engine/pipeline';
import type { DayKey } from '../../../lib/dates';
import type { TaskRow } from '../../../lib/types';
import { placeTask, type DateField, type Placement } from './placement';

export type CalItem = { task: TaskRow; p: Placement; order: number };

// An edit replaces only the edited row object, so caching by row keeps a drag from re-placing
// (and re-formatting the dates of) every other task in a ten-thousand-task view.
const cache = new WeakMap<TaskRow, { key: string; p: Placement | null }>();

function placementOf(task: TaskRow, field: DateField, tz: string): Placement | null {
  const key = `${field}|${tz}`;
  const hit = cache.get(task);
  if (hit && hit.key === key) return hit.p;
  const p = placeTask(task, field, tz);
  cache.set(task, { key, p });
  return p;
}

/** Tasks in view order. Parents shown only because a subtask matched are left out: they did not match. */
export function collectItems(model: RowModel, field: DateField, tz: string): { placed: CalItem[]; unscheduled: TaskRow[] } {
  const placed: CalItem[] = [];
  const unscheduled: TaskRow[] = [];
  const seen = new Set<string>();
  let order = 0;
  const walk = (nodes: RowNode[]) => {
    for (const n of nodes) {
      if (n.matched && !seen.has(n.task.id)) {
        seen.add(n.task.id);
        const p = placementOf(n.task, field, tz);
        if (p) placed.push({ task: n.task, p, order: order++ });
        else unscheduled.push(n.task);
      }
      walk(n.children);
    }
  };
  for (const g of model.groups) walk(g.rows);
  return { placed, unscheduled };
}

export function overlapping(items: readonly CalItem[], from: DayKey, to: DayKey): CalItem[] {
  return items.filter((i) => i.p.end >= from && i.p.start <= to);
}

export const isMultiDay = (i: CalItem) => i.p.start !== i.p.end;

/** Multi-day first (longest first), then all-day, then timed by time, then the view's order. */
export function compareItems(a: CalItem, b: CalItem): number {
  const ma = isMultiDay(a);
  const mb = isMultiDay(b);
  if (ma !== mb) return ma ? -1 : 1;
  if (ma) {
    if (a.p.start !== b.p.start) return a.p.start < b.p.start ? -1 : 1;
    if (a.p.end !== b.p.end) return a.p.end > b.p.end ? -1 : 1;
  }
  if (a.p.timed !== b.p.timed) return a.p.timed ? 1 : -1;
  return a.p.startMin - b.p.startMin || a.order - b.order;
}

export function itemsOnDay(items: readonly CalItem[], day: DayKey): CalItem[] {
  return items.filter((i) => i.p.start <= day && i.p.end >= day).sort(compareItems);
}

/** Highest rank in a list, so tasks created from the calendar land at the end of it. */
export function lastRankIn(tasks: readonly TaskRow[], listId: string | null): string | null {
  if (!listId) return null;
  let max: string | null = null;
  for (const t of tasks) if (t.list_id === listId && (max === null || t.rank > max)) max = t.rank;
  return max;
}
