/**
 * Pure helpers behind the List view's selection, inline add and drag rules, kept apart from the
 * component so they can be tested without a DOM.
 */
import type { GroupModel } from '../../../engine/pipeline';

/**
 * The task ids a Shift-click selects: everything on screen between the anchor and the clicked row.
 * `visible` is the rows in screen order (a task can show more than once, say under two assignees),
 * `at` the index of the clicked row in it. Returns null when the anchor is not on screen.
 */
export function rangeSelection(visible: readonly string[], anchor: string | null, at: number): string[] | null {
  if (!anchor || at < 0 || at >= visible.length) return null;
  // The anchor may show in several groups: measure from its nearest copy.
  let from = -1;
  visible.forEach((id, i) => {
    if (id === anchor && (from < 0 || Math.abs(i - at) < Math.abs(from - at))) from = i;
  });
  if (from < 0) return null;
  return [...new Set(visible.slice(Math.min(from, at), Math.max(from, at) + 1))];
}

/** New tasks go after every task in the group, whatever order a sort shows them in. */
export function lastRankOf(group: Pick<GroupModel, 'rows'>): string | null {
  let last: string | null = null;
  for (const r of group.rows) if (last === null || r.task.rank > last) last = r.task.rank;
  return last;
}

/**
 * A task and every task above it. Dropping any of these under the task would make it a subtask
 * of itself, which the database refuses.
 */
export function lineageOf(parentOf: ReadonlyMap<string, string | null>, id: string | null): Set<string> {
  const out = new Set<string>();
  for (let cur = id; cur && !out.has(cur); cur = parentOf.get(cur) ?? null) out.add(cur);
  return out;
}
