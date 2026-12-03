/**
 * Gantt geometry: how wide a day is at each zoom, which days the timeline spans, where a day sits
 * on it and what the two header tiers say. Everything works in day keys, so a timeline means the
 * same calendar days for every viewer, and everything is pure so the view can recompute it freely.
 */
import { addDays, addMonths, diffDays, formatDayKey, isoWeekday, monthShort, parseDayKey, startOfMonth, startOfWeek, type DayKey } from '../../../lib/dates';
import type { Span } from './spans';

export type Zoom = 'day' | 'week' | 'month' | 'quarter';

export const PX_PER_DAY: Record<Zoom, number> = { day: 40, week: 20, month: 6, quarter: 2 };

/** Whole days, inclusive at both ends. */
export type Range = { start: DayKey; end: DayKey; days: number };

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Breathing room around the earliest and latest task, so bars never touch the edge. */
const PAD_DAYS: Record<Zoom, number> = { day: 7, week: 14, month: 31, quarter: 62 };

/** A typo like 20266 must not make a timeline millions of pixels wide. */
const LIMIT_MONTHS = 25 * 12;

const minKey = (a: DayKey, b: DayKey) => (a < b ? a : b);
const maxKey = (a: DayKey, b: DayKey) => (a > b ? a : b);

export function startOfQuarter(key: DayKey): DayKey {
  const { y, m } = parseDayKey(key);
  return `${y}-${String(Math.floor(m / 3) * 3 + 1).padStart(2, '0')}-01`;
}

function startOfYear(key: DayKey): DayKey {
  return `${key.slice(0, 4)}-01-01`;
}

export type RangeInput = {
  today: DayKey;
  zoom: Zoom;
  /** Earliest and latest scheduled day in view; null when nothing has dates. */
  min: DayKey | null;
  max: DayKey | null;
  /** How many days fit on screen at this zoom. */
  viewportDays: number;
  /** Days the timeline grew to when the viewer scrolled to an edge. */
  extend?: { min?: DayKey | null; max?: DayKey | null };
};

/**
 * The days the timeline covers: every task (padded), at least two months back and four ahead of
 * today, and a few screens either side so there is always somewhere to scroll. Starts on a month
 * (a quarter when zoomed out that far) so the header never opens on a sliver.
 */
export function computeRange({ today, zoom, min, max, viewportDays, extend }: RangeInput): Range {
  const pad = PAD_DAYS[zoom];
  const floor = addMonths(today, -LIMIT_MONTHS);
  const ceil = addMonths(today, LIMIT_MONTHS);
  // Clamp before padding: past year 9999 day keys stop comparing as strings.
  const clamp = (k: DayKey) => minKey(maxKey(k, floor), ceil);
  let lo = minKey(addMonths(today, -2), addDays(today, -Math.ceil(viewportDays * 1.5)));
  let hi = maxKey(addMonths(today, 4), addDays(today, Math.ceil(viewportDays * 2)));
  if (min) lo = minKey(lo, addDays(clamp(min), -pad));
  if (max) hi = maxKey(hi, addDays(clamp(max), pad));
  if (extend?.min) lo = minKey(lo, clamp(extend.min));
  if (extend?.max) hi = maxKey(hi, clamp(extend.max));
  lo = maxKey(lo, floor);
  hi = minKey(hi, ceil);
  const quarter = zoom === 'quarter';
  const start = quarter ? startOfQuarter(lo) : startOfMonth(lo);
  const end = addDays(addMonths(quarter ? startOfQuarter(hi) : startOfMonth(hi), quarter ? 3 : 1), -1);
  return { start, end, days: diffDays(end, start) + 1 };
}

/** Left edge of a day, in timeline pixels. */
export function dayX(range: Range, ppd: number, key: DayKey): number {
  return diffDays(key, range.start) * ppd;
}

/** The day under a timeline x. */
export function dayAtX(range: Range, ppd: number, x: number): DayKey {
  return addDays(range.start, Math.floor(x / ppd));
}

/**
 * A bar's box. A milestone's is its diamond, centred on the day; very short bars keep a minimum
 * width so they stay visible (and grabbable) when zoomed far out.
 */
export function barBox(range: Range, ppd: number, span: Pick<Span, 'start' | 'end' | 'kind'>, opts: { diamond: number; minWidth: number } = { diamond: 14, minWidth: 6 }): { x: number; w: number } {
  if (span.kind === 'milestone') return { x: dayX(range, ppd, span.end) + ppd / 2 - opts.diamond / 2, w: opts.diamond };
  return { x: dayX(range, ppd, span.start), w: Math.max(opts.minWidth, (diffDays(span.end, span.start) + 1) * ppd) };
}

/** Where "now" is: today's column plus how far through the day it is. */
export function nowX(range: Range, ppd: number, today: DayKey, minutesIntoDay: number): number {
  return dayX(range, ppd, today) + (Math.min(1440, Math.max(0, minutesIntoDay)) / 1440) * ppd;
}

// ---------------------------------------------------------------------------------------------
// Header tiers
// ---------------------------------------------------------------------------------------------

export type HeaderCell = { key: DayKey; x: number; w: number; label: string; sub?: string; weekend?: boolean; today?: boolean };
export type HeaderTiers = { top: HeaderCell[]; bottom: HeaderCell[] };

type Unit = 'day' | 'week' | 'month' | 'quarter' | 'year';

const TIERS: Record<Zoom, [Unit, Unit]> = {
  day: ['month', 'day'],
  week: ['month', 'week'],
  month: ['year', 'month'],
  quarter: ['quarter', 'month'],
};

function unitStart(unit: Unit, key: DayKey, weekStart: number): DayKey {
  switch (unit) {
    case 'day':
      return key;
    case 'week':
      return startOfWeek(key, weekStart);
    case 'month':
      return startOfMonth(key);
    case 'quarter':
      return startOfQuarter(key);
    case 'year':
      return startOfYear(key);
  }
}

function nextUnit(unit: Unit, key: DayKey): DayKey {
  switch (unit) {
    case 'day':
      return addDays(key, 1);
    case 'week':
      return addDays(key, 7);
    case 'month':
      return addMonths(key, 1);
    case 'quarter':
      return addMonths(key, 3);
    case 'year':
      return addMonths(key, 12);
  }
}

function unitLabel(unit: Unit, key: DayKey, zoom: Zoom): Pick<HeaderCell, 'label' | 'sub' | 'weekend'> {
  const { y, m, d } = parseDayKey(key);
  switch (unit) {
    case 'year':
      return { label: String(y) };
    case 'quarter':
      return { label: `Q${Math.floor(m / 3) + 1} ${y}` };
    case 'month':
      if (zoom === 'day' || zoom === 'week') return { label: `${MONTH_NAMES[m]} ${y}` };
      return { label: zoom === 'month' ? MONTH_NAMES[m]! : monthShort(m) };
    case 'week':
      return { label: formatDayKey(key) };
    case 'day': {
      const wd = isoWeekday(key);
      return { label: String(d), sub: 'MTWTFSS'[wd - 1], weekend: wd >= 6 };
    }
  }
}

/**
 * The header cells that overlap timeline pixels [fromX, toX], clipped to the range. Only the
 * visible slice is built, so a ten-year timeline at day zoom costs the same as a ten-day one.
 */
export function headerTiers(range: Range, zoom: Zoom, ppd: number, opts: { weekStart: number; today: DayKey; fromX: number; toX: number }): HeaderTiers {
  const first = Math.max(0, Math.floor(opts.fromX / ppd));
  const last = Math.min(range.days - 1, Math.ceil(opts.toX / ppd));
  if (last < first) return { top: [], bottom: [] };
  const from = addDays(range.start, first);
  const to = addDays(range.start, last);
  const build = (unit: Unit): HeaderCell[] => {
    const out: HeaderCell[] = [];
    for (let k = unitStart(unit, from, opts.weekStart); k <= to; k = nextUnit(unit, k)) {
      const lastDay = addDays(nextUnit(unit, k), -1);
      const a = maxKey(k, range.start);
      const b = minKey(lastDay, range.end);
      out.push({ key: k, x: dayX(range, ppd, a), w: (diffDays(b, a) + 1) * ppd, ...unitLabel(unit, k, zoom), today: opts.today >= k && opts.today <= lastDay });
    }
    return out;
  };
  const [top, bottom] = TIERS[zoom];
  return { top: build(top), bottom: build(bottom) };
}

/** Weekend shading for the visible slice: one band per Saturday–Sunday run. */
export function weekendBands(range: Range, ppd: number, fromX: number, toX: number): { x: number; w: number }[] {
  const first = Math.max(0, Math.floor(fromX / ppd));
  const last = Math.min(range.days - 1, Math.ceil(toX / ppd));
  const out: { x: number; w: number }[] = [];
  if (last < first) return out;
  // Walk weekday numbers arithmetically rather than re-parsing a key per day.
  let wd = isoWeekday(addDays(range.start, first));
  for (let i = first; i <= last; i++, wd = wd === 7 ? 1 : wd + 1) {
    if (wd < 6) continue;
    const prev = out[out.length - 1];
    if (prev && prev.x + prev.w === i * ppd) prev.w += ppd;
    else out.push({ x: i * ppd, w: ppd });
  }
  return out;
}
