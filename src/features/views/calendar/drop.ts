/**
 * What a drop on the calendar means. Pure: the drop target, where the pointer is inside it and
 * the dragged task's placement in; the move (with a preview to draw while hovering) and the patch
 * out. Keeping this out of the components means hover previews and the final drop never disagree.
 */
import type { TaskPatch } from '../../../data/reconcile';
import { addDays, diffDays, type DayKey } from '../../../lib/dates';
import type { TaskRow } from '../../../lib/types';
import { DAY_MIN, snapMinutes, SNAP_MIN } from './layout';
import { schedulePatch, shiftPatch, toAllDayPatch, toTimedPatch, unschedulePatch, DEFAULT_DURATION, type DateField, type Placement } from './placement';

export type DropTarget =
  /** A row of days: a month week, or the week view's all-day strip (`allDay`). */
  | { type: 'cal-days'; days: DayKey[]; allDay: boolean }
  /** The week view's time grid. */
  | { type: 'cal-time'; days: DayKey[] }
  | { type: 'cal-unscheduled' };

export type DragSource = {
  /** The day under the pointer when the drag began (a bar covers several); null from the Unscheduled panel. */
  anchorDay: DayKey | null;
  /** For timed blocks: how far below the block's top it was grabbed, in minutes. */
  grabMin: number;
};

/** What to draw while hovering: highlighted days, or a ghost block in the time grid (titled by the caller). */
export type Preview = { kind: 'days'; from: DayKey; to: DayKey } | { kind: 'time'; day: DayKey; start: number; dur: number; title?: string } | { kind: 'unscheduled' } | null;

export type Drop =
  | { kind: 'shift'; days: number; minutes: number; preview: Preview }
  | { kind: 'allDay'; day: DayKey; preview: Preview }
  | { kind: 'timed'; day: DayKey; minute: number; preview: Preview }
  | { kind: 'schedule'; day: DayKey; minute: number | null; preview: Preview }
  | { kind: 'unschedule'; preview: Preview };

export type Pointer = { x: number; y: number; rect: { left: number; top: number; width: number }; pxPerMin: number };

export function dayAt(days: readonly DayKey[], x: number, rect: { left: number; width: number }): DayKey {
  const i = Math.floor(((x - rect.left) / Math.max(1, rect.width)) * days.length);
  return days[Math.max(0, Math.min(days.length - 1, i))]!;
}

/** The move a drop would make, or null when it would change nothing (or is not allowed). */
export function resolveDrop(target: DropTarget, pointer: Pointer, source: DragSource, placement: Placement | null): Drop | null {
  if (target.type === 'cal-unscheduled') return placement ? { kind: 'unschedule', preview: { kind: 'unscheduled' } } : null;
  if (!target.days.length) return null;
  const day = dayAt(target.days, pointer.x, pointer.rect);

  if (target.type === 'cal-days') {
    if (!placement) return { kind: 'schedule', day, minute: null, preview: { kind: 'days', from: day, to: day } };
    if (target.allDay && placement.timed) return { kind: 'allDay', day, preview: { kind: 'days', from: day, to: day } };
    const days = diffDays(day, source.anchorDay ?? placement.start);
    return { kind: 'shift', days, minutes: 0, preview: { kind: 'days', from: addDays(placement.start, days), to: addDays(placement.end, days) } };
  }

  const pointerMin = (pointer.y - pointer.rect.top) / pointer.pxPerMin;
  if (!placement) {
    const minute = snapMinutes(pointerMin - SNAP_MIN / 2, DEFAULT_DURATION);
    return { kind: 'schedule', day, minute, preview: { kind: 'time', day, start: minute, dur: DEFAULT_DURATION } };
  }
  if (placement.timed) {
    // Only a start→due block has a real end that must stay inside the day; an estimate-sized block
    // may run past midnight (it is drawn clipped), so a long task due at 8pm can still be moved to 9pm.
    const start = snapMinutes(pointerMin - source.grabMin, placement.ranged ? Math.min(placement.durMin, DAY_MIN) : SNAP_MIN);
    const days = diffDays(day, placement.start);
    return { kind: 'shift', days, minutes: start - placement.startMin, preview: { kind: 'time', day, start, dur: placement.durMin } };
  }
  if (placement.start === placement.end) {
    const minute = snapMinutes(pointerMin - SNAP_MIN / 2, DEFAULT_DURATION);
    return { kind: 'timed', day, minute, preview: { kind: 'time', day, start: minute, dur: DEFAULT_DURATION } };
  }
  // A multi-day task cannot become a time of day; over the grid it still moves by days.
  const days = diffDays(day, source.anchorDay ?? placement.start);
  return { kind: 'shift', days, minutes: 0, preview: { kind: 'days', from: addDays(placement.start, days), to: addDays(placement.end, days) } };
}

/** The patch for a drop and the label its Undo toast shows, or null when nothing would change. */
export function patchForDrop(drop: Drop, task: TaskRow, placement: Placement | null, field: DateField, tz: string): { patch: TaskPatch; label: string } | null {
  switch (drop.kind) {
    case 'shift': {
      const patch = shiftPatch(task, drop.days, drop.minutes, tz);
      return Object.keys(patch).length ? { patch, label: 'Task rescheduled' } : null;
    }
    case 'allDay':
      return placement ? { patch: toAllDayPatch(task, placement, drop.day, tz), label: 'Task rescheduled' } : null;
    case 'timed':
      return placement ? { patch: toTimedPatch(task, field, placement, drop.day, drop.minute, tz), label: 'Task rescheduled' } : null;
    case 'schedule':
      return { patch: schedulePatch(field, drop.day, drop.minute, tz), label: 'Task scheduled' };
    case 'unschedule':
      return { patch: unschedulePatch(field), label: 'Task unscheduled' };
  }
}

export function samePreview(a: Preview, b: Preview): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'days' && b.kind === 'days') return a.from === b.from && a.to === b.to;
  if (a.kind === 'time' && b.kind === 'time') return a.day === b.day && a.start === b.start && a.dur === b.dur;
  return true;
}
