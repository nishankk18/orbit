/**
 * Overview dashboard maths: everything the Overview tab shows, from the tasks already loaded for the
 * page. Pure and React-free. Counts use the view engine's own filter rules, so "3 overdue" here
 * is exactly the 3 tasks the List view shows when you follow the link.
 */
import { isDone, type EngineContext } from '../../engine/context';
import { matchRule } from '../../engine/filter';
import { addDays, dayKeyOfInstant, startOfWeek, todayKey, type DayKey } from '../../lib/dates';
import { PRIORITIES, type FilterGroup, type FilterRule, type StatusCategory, type TaskRow } from '../../lib/types';
import { UNASSIGNED } from '../views/workload/compute';

export { UNASSIGNED };

/** The Overview tab's place in the URL where a saved view id would go (n/:nodeId/overview). */
export const OVERVIEW_ID = 'overview';

export type QuickFilter = 'overdue' | 'due_this_week' | 'no_due_date' | 'unassigned';

const rule = (key: QuickFilter, field: string, op: string): FilterRule => ({ kind: 'rule', id: `overview-${key}`, field, op });

export const QUICK_RULES: Record<QuickFilter, FilterRule> = {
  overdue: rule('overdue', 'due_at', 'overdue'),
  due_this_week: rule('due_this_week', 'due_at', 'this_week'),
  no_due_date: rule('no_due_date', 'due_at', 'is_not_set'),
  unassigned: rule('unassigned', 'assignees', 'is_not_set'),
};

/** The List view filter behind each count. */
export function quickFilter(key: QuickFilter): FilterGroup {
  return { kind: 'group', id: `overview-${key}`, join: 'and', rules: [QUICK_RULES[key]] };
}

export type HealthLevel = 'on_track' | 'at_risk' | 'off_track';
export type Health = { level: HealthLevel; reasons: string[] };

/** Days back a pushed-out due date counts as slipping. */
export const SLIP_DAYS = 14;

export const HEALTH_RULE =
  'Off track when 25% or more of open tasks are overdue. At risk when 10% or more are overdue, or 20% or more had their due date pushed back in the last 14 days. Otherwise on track.';

export function projectHealth({ open, overdue, slipping }: { open: number; overdue: number; slipping: number }): Health {
  if (open === 0) return { level: 'on_track', reasons: ['No open tasks.'] };
  const pct = (n: number) => Math.round((n / open) * 100);
  const reasons = [
    overdue ? `${overdue} of ${open} open ${open === 1 ? 'task is' : 'tasks are'} overdue (${pct(overdue)}%).` : 'Nothing is overdue.',
    slipping
      ? `${slipping} open ${slipping === 1 ? 'task had its' : 'tasks had their'} due date pushed back in the last ${SLIP_DAYS} days (${pct(slipping)}%).`
      : `No due dates pushed back in the last ${SLIP_DAYS} days.`,
  ];
  const overdueShare = overdue / open;
  const level: HealthLevel = overdueShare >= 0.25 ? 'off_track' : overdueShare >= 0.1 || slipping / open >= 0.2 ? 'at_risk' : 'on_track';
  return { level, reasons };
}

export type PersonLoad = { id: string; open: number; overdue: number };
export type WeekCount = { start: DayKey; count: number };
export type PriorityCount = { value: number; label: string; color: string | null; count: number };

export type Overview = {
  total: number;
  open: number;
  byCategory: Record<StatusCategory, number>;
  /** Done and closed tasks as a whole percentage of all tasks. */
  percentDone: number;
  /** Open tasks only, like the List view with closed tasks hidden. */
  counts: Record<QuickFilter, number>;
  /** Most open work first; nobody's tasks are under UNASSIGNED. */
  people: PersonLoad[];
  /** Oldest week first, the current week last. */
  weeks: WeekCount[];
  /** Open tasks by priority, Urgent first, "No priority" last. */
  priorities: PriorityCount[];
  slipping: number;
  health: Health;
  /** Every task, open or done: minutes tracked, minutes estimated, tasks that ran over. */
  time: { trackedMin: number; estimateMin: number; overEstimate: number };
};

export function computeOverview(tasks: readonly TaskRow[], ctx: EngineContext, slipped: ReadonlySet<string> = new Set(), weekCount = 8): Overview {
  const byCategory: Record<StatusCategory, number> = { todo: 0, active: 0, done: 0, closed: 0 };
  const counts: Record<QuickFilter, number> = { overdue: 0, due_this_week: 0, no_due_date: 0, unassigned: 0 };
  const people = new Map<string, PersonLoad>();
  const byPriority = new Map<number, number>();
  const thisWeek = startOfWeek(todayKey(ctx.tz, ctx.now), ctx.weekStart);
  const firstWeek = addDays(thisWeek, -7 * (weekCount - 1));
  const weeks: WeekCount[] = Array.from({ length: weekCount }, (_, i) => ({ start: addDays(firstWeek, 7 * i), count: 0 }));
  let open = 0;
  let slipping = 0;
  const time = { trackedMin: 0, estimateMin: 0, overEstimate: 0 };

  for (const t of tasks) {
    byCategory[t.status_category] += 1;
    const tracked = t.time_tracked_min ?? 0;
    time.trackedMin += tracked;
    time.estimateMin += t.estimate_min ?? 0;
    if (t.estimate_min && tracked > t.estimate_min) time.overEstimate += 1;
    if (isDone(t)) {
      if (t.completed_at) {
        const week = startOfWeek(dayKeyOfInstant(t.completed_at, ctx.tz), ctx.weekStart);
        if (week >= firstWeek && week <= thisWeek) weeks.find((w) => w.start === week)!.count += 1;
      }
      continue;
    }
    open += 1;
    if (slipped.has(t.id)) slipping += 1;
    byPriority.set(t.priority, (byPriority.get(t.priority) ?? 0) + 1);
    for (const key of Object.keys(QUICK_RULES) as QuickFilter[]) if (matchRule(QUICK_RULES[key], t, ctx)) counts[key] += 1;
    const late = matchRule(QUICK_RULES.overdue, t, ctx);
    for (const id of t.assignee_ids.length ? t.assignee_ids : [UNASSIGNED]) {
      const p = people.get(id) ?? { id, open: 0, overdue: 0 };
      p.open += 1;
      if (late) p.overdue += 1;
      people.set(id, p);
    }
  }

  const priorities: PriorityCount[] = [
    ...PRIORITIES.map((p) => ({ value: p.value as number, label: p.label as string, color: p.color as string | null, count: byPriority.get(p.value) ?? 0 })),
    { value: 0, label: 'No priority', color: null, count: byPriority.get(0) ?? 0 },
  ];
  const total = tasks.length;
  return {
    total,
    open,
    byCategory,
    percentDone: total ? Math.round(((byCategory.done + byCategory.closed) / total) * 100) : 0,
    counts,
    people: [...people.values()].sort((a, b) => b.open - a.open || b.overdue - a.overdue || a.id.localeCompare(b.id)),
    weeks,
    priorities,
    slipping,
    health: projectHealth({ open, overdue: counts.overdue, slipping }),
    time,
  };
}
