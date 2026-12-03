/**
 * Where a task sits on the calendar, and the patches that move it there. Pure: task dates plus the
 * viewer's zone in, day keys and minutes out (and back), so every drag lands where the tests say.
 *
 * A task is plotted by the view's date field. When it has both a start and a due date it spans
 * from one to the other; moving it shifts both, so the span keeps its length. Timed dates keep
 * their wall-clock time in the viewer's zone when they move between days, across DST changes too.
 */
import type { TaskPatch } from '../../../data/reconcile';
import { addDays, allDayISO, dayKeyOf, diffDays, zonedISO, zonedParts, type DayKey } from '../../../lib/dates';
import type { TaskRow } from '../../../lib/types';
import { DAY_MIN, isWeekend, SNAP_MIN } from './layout';

export type DateField = 'due_at' | 'start_at';

/** How long a timed task without an estimate looks. */
export const DEFAULT_DURATION = 30;

export type TaskDates = Pick<TaskRow, 'start_at' | 'start_all_day' | 'due_at' | 'due_all_day' | 'estimate_min'>;

export type Placement = {
  /** First and last day covered; equal for a single-day task. */
  start: DayKey;
  end: DayKey;
  /** A single-day task at a time of day; the week view puts these in the time grid. */
  timed: boolean;
  /** Minutes after midnight (viewer's zone) and length, for timed tasks. */
  startMin: number;
  durMin: number;
  /** The block runs from start_at to due_at, so stretching it moves the due date rather than the estimate. */
  ranged: boolean;
};

export const allDayKey = (field: DateField) => (field === 'due_at' ? 'due_all_day' : 'start_all_day') as 'due_all_day' | 'start_all_day';

function minuteOf(iso: string, tz: string): number {
  const { hour, minute } = zonedParts(iso, tz);
  return hour * 60 + minute;
}

/** Null when the task has no date in the view's field: it belongs in the Unscheduled panel. */
export function placeTask(task: TaskDates, field: DateField, tz: string): Placement | null {
  const primary = task[field];
  if (!primary) return null;
  const { start_at: s, due_at: d } = task;
  if (s && d) {
    const sk = dayKeyOf(s, task.start_all_day, tz)!;
    const dk = dayKeyOf(d, task.due_all_day, tz)!;
    if (!task.start_all_day && !task.due_all_day) {
      const a = minuteOf(s, tz);
      const b = minuteOf(d, tz);
      if (sk === dk && b > a) return { start: sk, end: sk, timed: true, startMin: a, durMin: b - a, ranged: true };
      // Ending exactly at midnight is the end of the start's day (10pm–12am), not a two-day span;
      // otherwise stretching or dragging a block down to midnight would turn it into an all-day bar.
      if (b === 0 && dk === addDays(sk, 1)) return { start: sk, end: sk, timed: true, startMin: a, durMin: DAY_MIN - a, ranged: true };
    }
    if (sk < dk) return { start: sk, end: dk, timed: false, startMin: 0, durMin: 0, ranged: true };
    // Same day with a mix of all-day and timed, or a start after the due date: plot the field alone.
  }
  const allDay = task[allDayKey(field)];
  const key = dayKeyOf(primary, allDay, tz)!;
  if (allDay) return { start: key, end: key, timed: false, startMin: 0, durMin: 0, ranged: false };
  return { start: key, end: key, timed: true, startMin: minuteOf(primary, tz), durMin: task.estimate_min || DEFAULT_DURATION, ranged: false };
}

/** The instant for `minute` minutes after midnight on `day`, rolling into following days past midnight. */
export function instantAt(day: DayKey, minute: number, tz: string): string {
  const carry = Math.floor(minute / DAY_MIN);
  const m = minute - carry * DAY_MIN;
  return zonedISO(addDays(day, carry), Math.floor(m / 60), m % 60, tz);
}

function shiftValue(iso: string, allDay: boolean, days: number, minutes: number, tz: string): string {
  if (allDay) return allDayISO(addDays(iso.slice(0, 10), days));
  return instantAt(addDays(dayKeyOf(iso, false, tz)!, days), minuteOf(iso, tz) + minutes, tz);
}

/** Move a task by whole days and/or minutes; start and due move together. */
export function shiftPatch(task: TaskDates, days: number, minutes: number, tz: string): TaskPatch {
  const patch: TaskPatch = {};
  if (!days && !minutes) return patch;
  if (task.start_at) patch.start_at = shiftValue(task.start_at, task.start_all_day, days, minutes, tz);
  if (task.due_at) patch.due_at = shiftValue(task.due_at, task.due_all_day, days, minutes, tz);
  return patch;
}

/** Give an unscheduled task a date: all day when `minute` is null, otherwise at that time. */
export function schedulePatch(field: DateField, day: DayKey, minute: number | null, tz: string): TaskPatch {
  const patch: TaskPatch = {};
  patch[field] = minute === null ? allDayISO(day) : instantAt(day, minute, tz);
  patch[allDayKey(field)] = minute === null;
  return patch;
}

export function unschedulePatch(field: DateField): TaskPatch {
  const patch: TaskPatch = {};
  patch[field] = null;
  return patch;
}

/**
 * A timed task dropped on the all-day strip: every date it has becomes all day, keeping their
 * distance. A start→due block lives on one day, so both land on the drop day (a block ending at
 * midnight would otherwise grow into a two-day span).
 */
export function toAllDayPatch(task: TaskDates, placement: Placement, day: DayKey, tz: string): TaskPatch {
  const days = diffDays(day, placement.start);
  const patch: TaskPatch = {};
  const onDay = (iso: string, allDay: boolean) => allDayISO(placement.ranged ? day : addDays(dayKeyOf(iso, allDay, tz)!, days));
  if (task.start_at) {
    patch.start_at = onDay(task.start_at, task.start_all_day);
    patch.start_all_day = true;
  }
  if (task.due_at) {
    patch.due_at = onDay(task.due_at, task.due_all_day);
    patch.due_all_day = true;
  }
  return patch;
}

/**
 * A keyboard move (Alt+arrows), as days and minutes for shiftPatch. Day moves hop over hidden
 * weekends so the task stays on screen; minute moves stay inside the day, like a drag in the time
 * grid, so a start→due block never crosses midnight. Null when the move cannot happen.
 */
export function nudgeMove(placement: Placement, days: number, minutes: number, skipWeekends: boolean): { days: number; minutes: number } | null {
  if (minutes) {
    if (!placement.timed) return null;
    const start = placement.startMin + minutes;
    const length = placement.ranged ? placement.durMin : SNAP_MIN;
    return start >= 0 && start + length <= DAY_MIN ? { days: 0, minutes } : null;
  }
  if (!days) return null;
  let target = addDays(placement.start, days);
  if (skipWeekends) while (isWeekend(target)) target = addDays(target, Math.sign(days));
  return { days: diffDays(target, placement.start), minutes: 0 };
}

/**
 * An all-day task dropped into the time grid. A single date becomes that time; a start and due on
 * the same day become a block from that time, as long as its estimate.
 */
export function toTimedPatch(task: TaskDates, field: DateField, placement: Placement, day: DayKey, minute: number, tz: string): TaskPatch {
  const patch = shiftPatch(task, diffDays(day, placement.start), 0, tz);
  const sameDay = !!task.start_at && !!task.due_at && dayKeyOf(task.start_at, task.start_all_day, tz) === dayKeyOf(task.due_at, task.due_all_day, tz);
  if (sameDay) {
    patch.start_at = instantAt(day, minute, tz);
    patch.start_all_day = false;
    patch.due_at = instantAt(day, Math.min(DAY_MIN - 1, minute + (task.estimate_min || DEFAULT_DURATION)), tz);
    patch.due_all_day = false;
  } else {
    patch[field] = instantAt(day, minute, tz);
    patch[allDayKey(field)] = false;
  }
  return patch;
}

/** Stretch a timed block so it ends at `endMin`: the due date for a start→due block, the estimate otherwise. */
export function resizePatch(placement: Placement, endMin: number, tz: string): TaskPatch {
  if (placement.ranged) return { due_at: instantAt(placement.start, endMin, tz), due_all_day: false };
  return { estimate_min: Math.max(1, endMin - placement.startMin) };
}
