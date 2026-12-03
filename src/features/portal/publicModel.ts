/** The public share page's grouping, as pure functions. */
import type { PublicStatus, PublicTask } from '../../data/portal';

export type StatusColumn = { key: string; status: PublicStatus | null; tasks: PublicTask[] };

const CATEGORY_ORDER = { todo: 0, active: 1, done: 2, closed: 3 } as const;

/**
 * One column per status name, in workflow order. A shared space can hold lists with their own
 * statuses; "In review" in two of them is still one column. Tasks whose status is unknown go to a
 * "No status" column at the front. Empty columns are kept (a board shows its whole workflow).
 */
export function statusColumns(statuses: readonly PublicStatus[], tasks: readonly PublicTask[]): StatusColumn[] {
  const byId = new Map(statuses.map((s) => [s.id, s]));
  const columns = new Map<string, StatusColumn>();
  // Statuses arrive in category, then rank order.
  const ordered = [...statuses].sort((a, b) => CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category]);
  for (const s of ordered) {
    const key = s.name.trim().toLowerCase();
    if (!columns.has(key)) columns.set(key, { key, status: s, tasks: [] });
  }
  const none: StatusColumn = { key: '', status: null, tasks: [] };
  for (const t of tasks) {
    const s = t.status_id ? byId.get(t.status_id) : undefined;
    const column = s ? columns.get(s.name.trim().toLowerCase()) : undefined;
    (column ?? none).tasks.push(t);
  }
  return none.tasks.length ? [none, ...columns.values()] : [...columns.values()];
}

/** "3 of 8 done". Closed counts as done. */
export function progressOf(tasks: readonly PublicTask[]): { done: number; total: number } {
  return { done: tasks.filter((t) => t.status_category === 'done' || t.status_category === 'closed').length, total: tasks.length };
}
