/**
 * Workload maths: how much work each person has on each day of a span, and how that compares with
 * what they can do. Pure and React-free, so it is tested on its own and stays fast with 10k tasks.
 *
 * A task occupies the days from its start (or its due date, when it has no start) to its due date,
 * read the Orbit way: all-day dates by their UTC calendar day, timed dates in the viewer's zone.
 * Its estimate or points are spread evenly over the weekdays in that range (or over every day when
 * the range is all weekend), then split evenly between its assignees. Counting tasks instead puts
 * the task (or each assignee's share of it) on every one of those days.
 */
import type { TaskPatch } from '../../../data/reconcile';
import type { RowModel, RowNode } from '../../../engine/pipeline';
import { addDays, dayKeyOf, dayKeyOfInstant, diffDays, formatDayKey, isoWeekday, parseDayKey, parseDuration, type DayKey } from '../../../lib/dates';
import type { Capacity, TaskRow } from '../../../lib/types';

export type WorkloadMetric = 'estimate' | 'points' | 'count';
export type WorkloadSpan = 'week' | 'two_weeks' | 'month';

export const SPAN_DAYS: Record<WorkloadSpan, number> = { week: 7, two_weeks: 14, month: 28 };

/** The row key for tasks nobody is assigned to. */
export const UNASSIGNED = '__unassigned';

/** Float noise from splitting (480 / 3 / 7 ...) must not tip a full day into "over". */
const EPS = 1e-6;

type Dated = Pick<TaskRow, 'start_at' | 'start_all_day' | 'due_at' | 'due_all_day'>;

// ---------------------------------------------------------------------------------------------
// Days
// ---------------------------------------------------------------------------------------------

export function isWeekend(key: DayKey): boolean {
  return isoWeekday(key) >= 6;
}

/** Monday to Friday days from `from` to `to`, inclusive; constant time however long the range. */
export function countWeekdays(from: DayKey, to: DayKey): number {
  const n = diffDays(to, from) + 1;
  if (n <= 0) return 0;
  let count = Math.floor(n / 7) * 5;
  // Whole weeks hold five weekdays wherever they start; only the remainder needs walking.
  let wd = isoWeekday(from);
  for (let i = 0; i < n % 7; i++) {
    if (wd <= 5) count++;
    wd = wd === 7 ? 1 : wd + 1;
  }
  return count;
}

/** The days a workload span shows. */
export function spanDays(start: DayKey, span: WorkloadSpan): DayKey[] {
  const out: DayKey[] = [];
  for (let i = 0; i < SPAN_DAYS[span]; i++) out.push(addDays(start, i));
  return out;
}

/** "Oct 5 – 18, 2026", "Sep 28 – Oct 11, 2026", "Dec 28, 2026 – Jan 10, 2027". */
export function spanLabel(days: readonly DayKey[]): string {
  if (!days.length) return '';
  const a = parseDayKey(days[0]!);
  const b = parseDayKey(days[days.length - 1]!);
  if (a.y !== b.y) return `${formatDayKey(days[0]!, { year: true })} – ${formatDayKey(days[days.length - 1]!, { year: true })}`;
  if (a.m === b.m) return `${formatDayKey(days[0]!)} – ${b.d}, ${b.y}`;
  return `${formatDayKey(days[0]!)} – ${formatDayKey(days[days.length - 1]!)}, ${b.y}`;
}

// ---------------------------------------------------------------------------------------------
// Where a task falls
// ---------------------------------------------------------------------------------------------

export type TaskDays = {
  start: DayKey;
  end: DayKey;
  /** True when the range has no weekday, so the work happens on the weekend days themselves. */
  weekends: boolean;
  /** How many days the task's work is spread over. */
  activeDays: number;
};

/** A timed instant at exactly midnight in `tz`: as an end, it closes the day before. */
function isLocalMidnight(iso: string, tz: string): boolean {
  const t = new Date(iso).getTime();
  return dayKeyOfInstant(t - 1, tz) !== dayKeyOfInstant(t, tz);
}

/** The calendar days a task's work covers, or null when it has no dates (it is unscheduled). */
export function taskDays(task: Dated, tz: string): TaskDays | null {
  const due = dayKeyOf(task.due_at, task.due_all_day, tz);
  const begin = dayKeyOf(task.start_at, task.start_all_day, tz);
  if (!due && !begin) return null;
  let end = due ?? begin!;
  let start = begin ?? end;
  // A start after the due date is a typo somewhere; the due date is the commitment.
  if (start > end) start = end;
  // "9pm until midnight" is one evening's work, not two days'.
  else if (start < end && task.due_at && !task.due_all_day && isLocalMidnight(task.due_at, tz)) end = addDays(end, -1);
  const weekdays = countWeekdays(start, end);
  return weekdays > 0 ? { start, end, weekends: false, activeDays: weekdays } : { start, end, weekends: true, activeDays: diffDays(end, start) + 1 };
}

// An edit replaces only the edited row object, so caching by row keeps a keystroke from re-reading
// the dates of every other task (timed dates go through Intl, the slow part) in a 10k-task view.
type CachedDays = TaskDays & { from: number; to: number };
const daysCache = new WeakMap<object, { tz: string; days: CachedDays | null }>();

/** Days since 1970-01-01, so placing a task in a span is integer maths rather than string parsing. */
function dayNumber(key: DayKey): number {
  return diffDays(key, '1970-01-01');
}

function cachedTaskDays(task: TaskRow, tz: string): CachedDays | null {
  const hit = daysCache.get(task);
  if (hit && hit.tz === tz) return hit.days;
  const range = taskDays(task, tz);
  const days = range && { ...range, from: dayNumber(range.start), to: dayNumber(range.end) };
  daysCache.set(task, { tz, days });
  return days;
}

/**
 * The tasks a workload measures: every one that passed the view's filters, once. `model.flat`
 * also holds parents shown only because a subtask matched; they did not match, so their
 * estimates (and their assignees) stay out of the load.
 */
export function workloadTasks(model: Pick<RowModel, 'groups'>): TaskRow[] {
  const out: TaskRow[] = [];
  const seen = new Set<string>();
  const walk = (nodes: readonly RowNode[]) => {
    for (const n of nodes) {
      if (n.matched && !seen.has(n.task.id)) {
        seen.add(n.task.id);
        out.push(n.task);
      }
      walk(n.children);
    }
  };
  for (const g of model.groups) walk(g.rows);
  return out;
}

/** What one task weighs in a metric: minutes of estimate, story points, or one task. */
export function metricValue(task: Pick<TaskRow, 'estimate_min' | 'points'>, metric: WorkloadMetric): number {
  if (metric === 'count') return 1;
  const v = metric === 'estimate' ? task.estimate_min : task.points;
  return typeof v === 'number' && v > 0 ? v : 0;
}

// ---------------------------------------------------------------------------------------------
// Loads
// ---------------------------------------------------------------------------------------------

export type Allocation = {
  task: TaskRow;
  /** This person's share of the task on each day it is active. */
  perDay: number;
  /** First and last span index the task touches (clamped to the span). */
  first: number;
  last: number;
  weekends: boolean;
};

export type Unscheduled = { task: TaskRow; share: number };

export type PersonLoad = {
  id: string;
  /** Load on each day of the span, in the metric's unit (minutes, points or tasks). */
  days: number[];
  /** Tasks active on each day, whole, so a day of unestimated work does not look free. */
  counts: number[];
  /** Load over the whole span. */
  total: number;
  /** Tasks with at least one active day inside the span, in the order they were given. */
  allocations: Allocation[];
  unscheduled: Unscheduled[];
  unscheduledTotal: number;
};

function emptyLoad(id: string, n: number): PersonLoad {
  return { id, days: Array.from({ length: n }, () => 0), counts: Array.from({ length: n }, () => 0), total: 0, allocations: [], unscheduled: [], unscheduledTotal: 0 };
}

export type WorkloadOptions = {
  /** Consecutive days, oldest first. */
  days: readonly DayKey[];
  metric: WorkloadMetric;
  tz: string;
};

/**
 * Every person's load over a span, keyed by user id (UNASSIGNED for tasks with nobody on them).
 * Only people with work in the span (or unscheduled work) get an entry.
 */
export function computeWorkload(tasks: readonly TaskRow[], { days, metric, tz }: WorkloadOptions): Map<string, PersonLoad> {
  const out = new Map<string, PersonLoad>();
  const n = days.length;
  if (!n) return out;
  const first = dayNumber(days[0]!);
  const weekend = days.map(isWeekend);
  const load = (id: string) => {
    let l = out.get(id);
    if (!l) {
      l = emptyLoad(id, n);
      out.set(id, l);
    }
    return l;
  };

  for (const task of tasks) {
    const people = task.assignee_ids.length > 1 ? [...new Set(task.assignee_ids)] : task.assignee_ids.length ? task.assignee_ids : [UNASSIGNED];
    const share = metricValue(task, metric) / people.length;
    const range = cachedTaskDays(task, tz);

    if (!range) {
      for (const id of people) {
        const l = load(id);
        l.unscheduled.push({ task, share });
        l.unscheduledTotal += share;
      }
      continue;
    }

    const lo = Math.max(0, range.from - first);
    const hi = Math.min(n - 1, range.to - first);
    if (lo > hi) continue;
    // A weekday task seen only through a weekend (Thu–Mon viewed from Saturday) has nothing here.
    let touches = range.weekends;
    for (let i = lo; i <= hi && !touches; i++) if (!weekend[i]) touches = true;
    if (!touches) continue;

    // Counting asks "how many tasks are on my plate today": each day gets the whole share, unspread.
    const perDay = metric === 'count' ? share : share / range.activeDays;
    for (const id of people) {
      const l = load(id);
      l.allocations.push({ task, perDay, first: lo, last: hi, weekends: range.weekends });
      for (let i = lo; i <= hi; i++) {
        if (weekend[i] && !range.weekends) continue;
        l.days[i]! += perDay;
        l.counts[i]! += 1;
        l.total += perDay;
      }
    }
  }
  return out;
}

/** A person's tasks on one day of the span, with their share of each that day. */
export function tasksOnDay(load: PersonLoad | undefined, index: number, day: DayKey): { task: TaskRow; amount: number }[] {
  if (!load) return [];
  const weekend = isWeekend(day);
  const out: { task: TaskRow; amount: number }[] = [];
  for (const a of load.allocations) {
    if (index < a.first || index > a.last || (weekend && !a.weekends)) continue;
    out.push({ task: a.task, amount: a.perDay });
  }
  return out;
}

export function hasWork(load: PersonLoad | undefined): boolean {
  return !!load && (load.allocations.length > 0 || load.unscheduled.length > 0);
}

/**
 * Moving a task off one row's person onto another, as add/remove so a concurrent edit to the
 * task's other assignees survives. No target means "take it off this person". Null: nothing to do.
 */
export function reassignPatch(from: string, to: string | null): TaskPatch | null {
  if (to === from) return null;
  if (!to) return from === UNASSIGNED ? null : { assignee_ids_remove: [from] };
  return from === UNASSIGNED ? { assignee_ids_add: [to] } : { assignee_ids_add: [to], assignee_ids_remove: [from] };
}

// ---------------------------------------------------------------------------------------------
// Capacity
// ---------------------------------------------------------------------------------------------

/** What a new member gets: eight hours Monday to Friday (mirrors the column default). */
export const DEFAULT_CAPACITY: Capacity = { '1': 480, '2': 480, '3': 480, '4': 480, '5': 480, '6': 0, '7': 0 };

export type CapacityPrefs = { points: number; count: number };
export const DEFAULT_PREFS: CapacityPrefs = { points: 2, count: 3 };

/** Minutes someone works on an ISO weekday (1 = Monday). A day missing from their capacity is off. */
export function minutesOnWeekday(capacity: Capacity | null | undefined, weekday: number): number {
  const v = Number((capacity ?? DEFAULT_CAPACITY)[String(weekday)]);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Minutes someone works on a calendar day. */
export function minutesOn(capacity: Capacity | null | undefined, day: DayKey): number {
  return minutesOnWeekday(capacity, isoWeekday(day));
}

export function weeklyMinutes(capacity: Capacity | null | undefined): number {
  let total = 0;
  for (let wd = 1; wd <= 7; wd++) total += minutesOnWeekday(capacity, wd);
  return total;
}

/** ISO weekdays in the order the viewer's week runs. */
export function weekdayOrder(weekStart: number): number[] {
  return Array.from({ length: 7 }, (_, i) => ((weekStart - 1 + i) % 7) + 1);
}

/**
 * Hours typed into the capacity editor: "8", "7.5", "7,5", "7h30m" → minutes, and blank is a day
 * off. Null when it is not a number of hours that fits in a day.
 */
export function parseHours(text: string): number | null {
  const t = text.trim().toLowerCase().replace(',', '.').replace(/\s+/g, '');
  if (!t) return 0;
  // A bare number means hours here, where parseDuration would read it as minutes.
  const minutes = /^\d+(\.\d+)?$/.test(t) ? Math.round(Number(t) * 60) : /[dhm]/.test(t) ? parseDuration(t) : null;
  return minutes !== null && minutes <= 24 * 60 ? minutes : null;
}

/** Minutes as plain hours for an input: 480 → "8", 450 → "7.5", 20 → "0.33". */
export function formatHours(minutes: number): string {
  const h = Math.round((minutes / 60) * 100) / 100;
  return String(h);
}

/** Preferences come back from storage as anything at all. */
export function parsePrefs(raw: unknown): CapacityPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 999 ? v : fallback);
  return { points: num(r.points, DEFAULT_PREFS.points), count: num(r.count, DEFAULT_PREFS.count) };
}

/**
 * Capacity on a day in the metric's unit. Points and tasks use the viewer's per-day preference, but
 * only on days the person works at all, so a weekend stays a weekend whatever the metric.
 */
export function dayCapacity(metric: WorkloadMetric, capacity: Capacity | null | undefined, day: DayKey, prefs: CapacityPrefs): number {
  const minutes = minutesOn(capacity, day);
  if (metric === 'estimate') return minutes;
  if (minutes <= 0) return 0;
  return metric === 'points' ? prefs.points : prefs.count;
}

export type LoadLevel = 'empty' | 'ok' | 'warn' | 'over';

/** Under 80% is calm, 80–100% is getting full, over 100% (or any work on a day off) is too much. */
export function loadLevel(load: number, capacity: number): LoadLevel {
  if (load <= EPS) return 'empty';
  if (capacity <= 0) return 'over';
  const ratio = load / capacity;
  if (ratio > 1 + EPS) return 'over';
  return ratio >= 0.8 - EPS ? 'warn' : 'ok';
}

/** How full a bar is drawn, 0..1. */
export function fillRatio(load: number, capacity: number): number {
  if (load <= EPS) return 0;
  if (capacity <= 0) return 1;
  return Math.min(1, load / capacity);
}

// ---------------------------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------------------------

function trim1(v: number): string {
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** Compact amounts for cells: "6h", "6.5h", "45m" for estimates; "2.5" for points and tasks. */
export function formatAmount(value: number, metric: WorkloadMetric): string {
  if (metric !== 'estimate') return trim1(value);
  if (value <= EPS) return '0h';
  if (value < 59.5) return `${Math.max(1, Math.round(value))}m`;
  return `${trim1(value / 60)}h`;
}

/** Amounts spelled out for screen readers and tooltips: "6.5 hours", "1 point", "3 tasks". */
export function describeAmount(value: number, metric: WorkloadMetric): string {
  if (metric === 'estimate') {
    if (value > EPS && value < 59.5) {
      const m = Math.max(1, Math.round(value));
      return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
    }
    const h = trim1(value / 60);
    return `${h} ${h === '1' ? 'hour' : 'hours'}`;
  }
  const v = trim1(value);
  const unit = metric === 'points' ? 'point' : 'task';
  return `${v} ${v === '1' ? unit : `${unit}s`}`;
}

/** What a screen reader hears for a day cell. Unassigned work has no capacity to compare with. */
export function describeCell(o: { name: string; date: string; load: number; capacity: number; count: number; metric: WorkloadMetric; unassigned: boolean }): string {
  const head = `${o.name}, ${o.date}`;
  if (!o.count) {
    if (o.unassigned) return `${head}: nothing`;
    return o.capacity > 0 ? `${head}: no work, ${describeAmount(o.capacity, o.metric)} free` : `${head}: day off`;
  }
  const tasks = `${o.count} ${o.count === 1 ? 'task' : 'tasks'}`;
  if (o.metric === 'count' && o.unassigned) return `${head}: ${tasks}`;
  const amount = describeAmount(o.load, o.metric);
  // Counting whole tasks already says how many there are; only a shared task makes them differ.
  const tail = o.metric === 'count' && Math.abs(o.load - o.count) <= EPS ? '' : `, ${tasks}`;
  if (o.unassigned) return `${head}: ${amount}${tail}`;
  if (o.capacity <= 0) return `${head}: ${amount} on a day off${tail}`;
  return `${head}: ${amount} of ${describeAmount(o.capacity, o.metric)} (${formatPercent(o.load, o.capacity)})${tail}`;
}

/** "75%", or "" with no capacity to measure against. */
export function formatPercent(load: number, capacity: number): string {
  if (capacity <= 0) return '';
  return `${Math.round((load / capacity) * 100)}%`;
}
