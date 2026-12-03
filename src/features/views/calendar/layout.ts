/**
 * Calendar geometry, kept pure so it can be tested without a DOM: which days a month or week
 * shows, how multi-day bars share lanes, how overlapping timed tasks sit side by side, and the
 * labels for ranges and times. Days are day keys; times are minutes after midnight in the viewer's
 * zone.
 */
import { addDays, addMonths, isoWeekday, monthShort, parseDayKey, startOfMonth, startOfWeek, WEEKDAY_NAMES, type DayKey } from '../../../lib/dates';

export type CalendarMode = 'month' | 'week';

export const DAY_MIN = 1440;
/** Drags and resizes in the time grid land on quarter hours. */
export const SNAP_MIN = 15;

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ---------------------------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------------------------

export function isWeekend(key: DayKey): boolean {
  return isoWeekday(key) >= 6;
}

/** Six full weeks starting on the viewer's week start, so every month has the same shape. */
export function monthWeeks(anchor: DayKey, weekStart: number): DayKey[][] {
  const first = startOfWeek(startOfMonth(anchor), weekStart);
  return Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(first, w * 7 + d)));
}

export function weekDays(anchor: DayKey, weekStart: number): DayKey[] {
  const first = startOfWeek(anchor, weekStart);
  return Array.from({ length: 7 }, (_, d) => addDays(first, d));
}

export function visibleDays(days: readonly DayKey[], showWeekends: boolean): DayKey[] {
  return showWeekends ? [...days] : days.filter((d) => !isWeekend(d));
}

/** The anchor one period earlier or later. Months keep the day of the month where they can. */
export function stepAnchor(mode: CalendarMode, anchor: DayKey, dir: -1 | 1): DayKey {
  return mode === 'month' ? addMonths(anchor, dir) : addDays(anchor, dir * 7);
}

export function sameMonth(a: DayKey, b: DayKey): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

/** "October 2026" for a month; "Oct 5 – 11, 2026", "Sep 28 – Oct 4, 2026" or "Dec 28, 2026 – Jan 3, 2027" for a week. */
export function rangeTitle(mode: CalendarMode, anchor: DayKey, days: readonly DayKey[]): string {
  if (mode === 'month' || !days.length) {
    const { y, m } = parseDayKey(anchor);
    return `${MONTH_NAMES[m]} ${y}`;
  }
  const a = parseDayKey(days[0]!);
  const b = parseDayKey(days[days.length - 1]!);
  if (a.y !== b.y) return `${monthShort(a.m)} ${a.d}, ${a.y} – ${monthShort(b.m)} ${b.d}, ${b.y}`;
  if (a.m !== b.m) return `${monthShort(a.m)} ${a.d} – ${monthShort(b.m)} ${b.d}, ${b.y}`;
  if (a.d === b.d) return `${monthShort(a.m)} ${a.d}, ${a.y}`;
  return `${monthShort(a.m)} ${a.d} – ${b.d}, ${b.y}`;
}

/** "Thursday, October 8" — for headings and screen readers. */
export function longDayLabel(key: DayKey): string {
  const { m, d } = parseDayKey(key);
  return `${WEEKDAY_NAMES[isoWeekday(key) - 1]}, ${MONTH_NAMES[m]} ${d}`;
}

// ---------------------------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------------------------

/** "12am", "9am", "12pm", "5pm". */
export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${h < 12 ? 'am' : 'pm'}`;
}

/** "9am", "9:15am"; 1440 (the end of the day) reads as "12am". */
export function minuteLabel(min: number): string {
  const m = ((Math.round(min) % DAY_MIN) + DAY_MIN) % DAY_MIN;
  const minute = m % 60;
  const base = hourLabel(Math.floor(m / 60));
  return minute === 0 ? base : `${base.slice(0, -2)}:${String(minute).padStart(2, '0')}${base.slice(-2)}`;
}

/** "9 – 9:30am", "11:30am – 12:15pm". */
export function timeRangeLabel(start: number, end: number): string {
  const a = minuteLabel(start);
  const b = minuteLabel(end);
  const sameHalf = (start < 720) === (end < 720) && end < DAY_MIN;
  return sameHalf ? `${a.slice(0, -2)} – ${b}` : `${a} – ${b}`;
}

/** Nearest step, kept inside the day so a block of `length` minutes still fits. */
export function snapMinutes(min: number, length = SNAP_MIN, step = SNAP_MIN): number {
  const snapped = Math.round(min / step) * step;
  return Math.max(0, Math.min(DAY_MIN - Math.max(step, Math.min(length, DAY_MIN)), snapped));
}

/** The start of the slot a click lands in (clicking at 9:20 creates at 9:00 with 30-minute slots). */
export function slotStart(min: number, step = 30): number {
  return Math.max(0, Math.min(DAY_MIN - step, Math.floor(min / step) * step));
}

// ---------------------------------------------------------------------------------------------
// Lanes: tasks across a row of days (a month week, or the all-day strip of the week view)
// ---------------------------------------------------------------------------------------------

export type RowItem = {
  id: string;
  /** First and last column covered (inclusive). */
  start: number;
  end: number;
  /** The task carries on past this row's edge (an earlier week, or a hidden weekend). */
  contBefore: boolean;
  contAfter: boolean;
  /** Minutes after midnight for timed tasks, -1 for all-day: all-day tasks come first in a day. */
  minute: number;
  /** Position in the view's sort order, so ties follow the user's sort. */
  order: number;
};

export type RowSegment = { id: string; lane: number; start: number; end: number; contBefore: boolean; contAfter: boolean };

export type RowLayout = {
  segments: RowSegment[];
  /** Tasks per column that did not fit and sit behind "+N more". */
  more: number[];
  /** Lanes actually used by visible segments. */
  lanes: number;
};

/** Earlier start first, then longer spans (so bars stack predictably), then all-day before timed, then by time. */
export function compareRowItems(a: RowItem, b: RowItem): number {
  return a.start - b.start || b.end - b.start - (a.end - a.start) || a.minute - b.minute || a.order - b.order;
}

/**
 * Greedy lane packing: each task takes the lowest lane free across all its columns. With a lane
 * budget, tasks that do not fit are counted per column, and any column that has some gives up its
 * last lane to the "+N more" label (a bar running through that lane is split around it).
 */
export function packRow(input: readonly RowItem[], cols: number, maxLanes = Infinity): RowLayout {
  const budget = Math.max(1, maxLanes);
  const items = [...input].sort(compareRowItems);
  const occupied: boolean[][] = [];
  const placed: { item: RowItem; lane: number }[] = [];
  const overflow: number[] = Array.from({ length: cols }, () => 0);

  for (const item of items) {
    const s = Math.max(0, item.start);
    const e = Math.min(cols - 1, item.end);
    if (e < s) continue;
    let lane = -1;
    const tries = Math.min(occupied.length + 1, budget);
    for (let l = 0; l < tries; l++) {
      const row = occupied[l];
      if (!row) {
        lane = l;
        break;
      }
      let free = true;
      for (let c = s; c <= e; c++) {
        if (row[c]) {
          free = false;
          break;
        }
      }
      if (free) {
        lane = l;
        break;
      }
    }
    if (lane < 0) {
      for (let c = s; c <= e; c++) overflow[c]!++;
      continue;
    }
    const row = (occupied[lane] ??= Array.from({ length: cols }, () => false));
    for (let c = s; c <= e; c++) row[c] = true;
    placed.push({ item: { ...item, start: s, end: e }, lane });
  }

  const limit = overflow.map((n) => (n > 0 ? budget - 1 : budget));
  const more = [...overflow];
  const segments: RowSegment[] = [];
  let lanes = 0;
  for (const { item, lane } of placed) {
    let runStart = -1;
    for (let c = item.start; c <= item.end + 1; c++) {
      const inside = c <= item.end;
      const visible = inside && lane < limit[c]!;
      if (inside && !visible) more[c]!++;
      if (visible && runStart < 0) runStart = c;
      if (!visible && runStart >= 0) {
        segments.push({
          id: item.id,
          lane,
          start: runStart,
          end: c - 1,
          contBefore: runStart > item.start || item.contBefore,
          contAfter: c - 1 < item.end || item.contAfter,
        });
        lanes = Math.max(lanes, lane + 1);
        runStart = -1;
      }
    }
  }
  return { segments, more, lanes };
}

/**
 * Clip a task's days to a row. Columns are the row's visible days (weekends may be hidden), so a
 * Friday-to-Monday task still reads as one bar across the gap.
 */
export function clipToRow(start: DayKey, end: DayKey, days: readonly DayKey[]): { start: number; end: number; contBefore: boolean; contAfter: boolean } | null {
  let first = -1;
  let last = -1;
  for (let i = 0; i < days.length; i++) {
    const d = days[i]!;
    if (d >= start && d <= end) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) return null;
  return { start: first, end: last, contBefore: start < days[first]!, contAfter: end > days[last]! };
}

/** How many task lanes fit in a cell of this height under a header of `top` pixels. */
export function lanesThatFit(height: number, top: number, slot: number, bottom = 4): number {
  return Math.max(1, Math.floor((height - top - bottom) / slot));
}

// ---------------------------------------------------------------------------------------------
// Timed tasks in a day column
// ---------------------------------------------------------------------------------------------

export type TimedItem = { id: string; start: number; end: number };
/** Column within its overlap cluster, how many columns the cluster has, and how many it may widen into. */
export type TimedBox = { col: number; cols: number; span: number };

/**
 * Overlapping tasks share the column width. Tasks that overlap (directly or through a chain) form
 * a cluster; each takes the first column free at its start, and then widens to the right across
 * columns that stay free for its whole duration.
 */
export function layoutTimed(input: readonly TimedItem[]): Map<string, TimedBox> {
  const items = [...input].sort((a, b) => a.start - b.start || b.end - a.end || (a.id < b.id ? -1 : 1));
  const out = new Map<string, TimedBox>();
  let cluster: { item: TimedItem; col: number }[] = [];
  let columnEnds: number[] = [];
  let clusterEnd = -Infinity;

  const flush = () => {
    const n = columnEnds.length;
    const byCol: TimedItem[][] = Array.from({ length: n }, () => []);
    for (const { item, col } of cluster) byCol[col]!.push(item);
    for (const { item, col } of cluster) {
      let span = 1;
      while (col + span < n && !byCol[col + span]!.some((o) => o.start < item.end && item.start < o.end)) span++;
      out.set(item.id, { col, cols: n, span });
    }
    cluster = [];
    columnEnds = [];
    clusterEnd = -Infinity;
  };

  for (const item of items) {
    if (item.start >= clusterEnd) flush();
    let col = columnEnds.findIndex((end) => end <= item.start);
    if (col < 0) {
      col = columnEnds.length;
      columnEnds.push(item.end);
    } else columnEnds[col] = item.end;
    cluster.push({ item, col });
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  flush();
  return out;
}
