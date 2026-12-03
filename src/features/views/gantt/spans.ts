/**
 * A task on the timeline: which days its bar covers, what dragging it would make them, and the
 * patch that writes that back. Timed dates keep their time of day when they move; all-day dates
 * stay all-day. Pure, so every drag rule is pinned down by tests.
 */
import type { TaskPatch } from '../../../data/reconcile';
import { addDays, allDayISO, dayKeyOf, dayKeyOfInstant, diffDays, formatDayKey, zonedISO, zonedParts, type DayKey } from '../../../lib/dates';
import type { TaskRow } from '../../../lib/types';

const MS_DAY = 86_400_000;

/**
 * - range: start and due, drawn as a bar between them
 * - milestone: only a due date, drawn as a diamond
 * - start: only a start date, drawn as a one-day bar
 */
export type SpanKind = 'range' | 'milestone' | 'start';

export type Span = {
  start: DayKey;
  end: DayKey;
  kind: SpanKind;
  /** Instants, present only when that end is a timed date: dependencies compare them exactly. */
  startAt?: number;
  endAt?: number;
};

export type DragMode = 'move' | 'start' | 'end';

type Dated = Pick<TaskRow, 'start_at' | 'start_all_day' | 'due_at' | 'due_all_day'>;

export function taskSpan(task: Dated, tz: string): Span | null {
  const s = dayKeyOf(task.start_at, task.start_all_day, tz);
  const d = dayKeyOf(task.due_at, task.due_all_day, tz);
  const sAt = task.start_at && !task.start_all_day ? Date.parse(task.start_at) : undefined;
  const dAt = task.due_at && !task.due_all_day ? Date.parse(task.due_at) : undefined;
  if (s && d) {
    // Due before start is bad data, but the bar should still show the days it touches.
    return s <= d ? { start: s, end: d, kind: 'range', startAt: sAt, endAt: dAt } : { start: d, end: s, kind: 'range', startAt: dAt, endAt: sAt };
  }
  if (d) return { start: d, end: d, kind: 'milestone', startAt: dAt, endAt: dAt };
  if (s) return { start: s, end: s, kind: 'start', startAt: sAt, endAt: undefined };
  return null;
}

/** Days a span covers; a milestone is a point in time. */
export function spanDays(span: Span): number {
  return span.kind === 'milestone' ? 0 : diffDays(span.end, span.start) + 1;
}

const shiftAt = (at: number | undefined, days: number) => (at === undefined ? undefined : at + days * MS_DAY);

/** What a span becomes after dragging by `delta` days. Ends never cross. */
export function applyDrag(span: Span, mode: DragMode, delta: number): Span {
  if (!delta) return span;
  if (mode === 'move' || span.kind === 'milestone') {
    return { ...span, start: addDays(span.start, delta), end: addDays(span.end, delta), startAt: shiftAt(span.startAt, delta), endAt: shiftAt(span.endAt, delta) };
  }
  if (mode === 'start') {
    const moved = addDays(span.start, delta);
    const start = moved <= span.end ? moved : span.end;
    const shift = diffDays(start, span.start);
    // A start-only task stretched to the left gains a due date where its start was.
    const kind = span.kind === 'start' && start === span.end ? 'start' : 'range';
    return { ...span, start, kind, startAt: shiftAt(span.startAt, shift), endAt: span.kind === 'start' && kind === 'range' ? span.startAt : span.endAt };
  }
  const moved = addDays(span.end, delta);
  const end = moved >= span.start ? moved : span.start;
  const shift = diffDays(end, span.end);
  const kind = span.kind === 'start' && end === span.start ? 'start' : 'range';
  return { ...span, end, kind, endAt: span.kind === 'start' ? (kind === 'range' ? shiftAt(span.startAt, shift) : undefined) : shiftAt(span.endAt, shift) };
}

/** Move a stored date by whole days: all-day stays UTC midnight, timed keeps its wall-clock time. */
export function shiftISO(iso: string, allDay: boolean, days: number, tz: string): string {
  if (!days) return iso;
  if (allDay) return allDayISO(addDays(iso.slice(0, 10), days));
  const { hour, minute } = zonedParts(iso, tz);
  return zonedISO(addDays(dayKeyOfInstant(iso, tz), days), hour, minute, tz);
}

/** The patch that turns a task's dates from span `from` into span `to`. Empty when nothing moved. */
export function spanPatch(task: Dated, from: Span, to: Span, tz: string): TaskPatch {
  const ds = diffDays(to.start, from.start);
  const de = diffDays(to.end, from.end);
  const patch: TaskPatch = {};
  if (from.kind === 'milestone') {
    if (de && task.due_at) patch.due_at = shiftISO(task.due_at, task.due_all_day, de, tz);
    return patch;
  }
  if (from.kind === 'start') {
    if (!task.start_at) return patch;
    if (ds) patch.start_at = shiftISO(task.start_at, task.start_all_day, ds, tz);
    if (to.end !== to.start) {
      // Stretched: the due date grows out of the start date, at the same time of day.
      patch.due_at = shiftISO(task.start_at, task.start_all_day, de, tz);
      patch.due_all_day = task.start_all_day;
    }
    return patch;
  }
  if (!task.start_at || !task.due_at) return patch;
  const swapped = dayKeyOf(task.start_at, task.start_all_day, tz)! > dayKeyOf(task.due_at, task.due_all_day, tz)!;
  // The bar's left end is whichever date is earlier; writing it back as the start repairs bad data.
  const left = swapped ? { iso: task.due_at, allDay: task.due_all_day } : { iso: task.start_at, allDay: task.start_all_day };
  const right = swapped ? { iso: task.start_at, allDay: task.start_all_day } : { iso: task.due_at, allDay: task.due_all_day };
  if (ds || swapped) {
    patch.start_at = shiftISO(left.iso, left.allDay, ds, tz);
    if (swapped) patch.start_all_day = left.allDay;
  }
  if (de || swapped) {
    patch.due_at = shiftISO(right.iso, right.allDay, de, tz);
    if (swapped) patch.due_all_day = right.allDay;
  }
  return patch;
}

/** Dates for a task scheduled by dragging across its empty row. */
export function createPatch(a: DayKey, b: DayKey): TaskPatch {
  const [start, end] = a <= b ? [a, b] : [b, a];
  return { start_at: allDayISO(start), start_all_day: true, due_at: allDayISO(end), due_all_day: true };
}

export function createSpan(a: DayKey, b: DayKey): Span {
  return a <= b ? { start: a, end: b, kind: 'range' } : { start: b, end: a, kind: 'range' };
}

export function undoLabel(span: Span, mode: DragMode): string {
  if (span.kind === 'milestone') return 'Due date moved';
  if (mode === 'start') return 'Start date changed';
  if (mode === 'end') return span.kind === 'start' ? 'Due date set' : 'Due date changed';
  return 'Dates moved';
}

/** How far along a task is: its subtasks if it has any, else its checklists. */
export function taskProgress(task: Pick<TaskRow, 'checklist_done' | 'checklist_total' | 'status_category'>, subtasks?: { done: number; total: number }): number {
  if (subtasks && subtasks.total > 0) return subtasks.done / subtasks.total;
  if (task.checklist_total > 0) return Math.min(1, task.checklist_done / task.checklist_total);
  return task.status_category === 'done' || task.status_category === 'closed' ? 1 : 0;
}

/** "Oct 5 – Oct 12", "Due Oct 5", "Starts Oct 5"; years only when they differ from `thisYear`. */
export function spanText(span: Span, thisYear: number): string {
  const fmt = (k: DayKey) => formatDayKey(k, { year: Number(k.slice(0, 4)) !== thisYear });
  if (span.kind === 'milestone') return `Due ${fmt(span.end)}`;
  if (span.kind === 'start') return `Starts ${fmt(span.start)}`;
  if (span.start === span.end) return fmt(span.start);
  return `${fmt(span.start)} – ${fmt(span.end)}`;
}

/** The duration column: "5d", "1d", a milestone has none. */
export function durationText(span: Span | null): string {
  if (!span) return '';
  if (span.kind === 'milestone') return '0d';
  return `${spanDays(span)}d`;
}
