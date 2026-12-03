/**
 * Column sizes for the workload grid. Day columns share whatever width is left after the person
 * and unscheduled columns, weekends at half width, and never shrink below what their numbers need:
 * past that the grid scrolls sideways (the person column stays put).
 */
export type GridLayout = {
  person: number;
  unscheduled: number;
  /** Width of each day column, in span order. */
  widths: number[];
  /** Left edge of each day column, measured from the end of the person column. */
  offsets: number[];
  total: number;
  /** Too narrow for "6h / 8h" on one line: cells stack the capacity under the load. */
  compact: boolean;
  narrow: boolean;
};

/** Below this, the person column and the unscheduled column slim down (phones). */
export const NARROW = 640;
const WEEKEND_SHARE = 0.5;
const MIN_WEEKEND = 30;
const MAX_DAY = 220;
/** What "6.5h / 8h" needs at 11px with its padding. */
const FULL_LABEL = 76;

/** The smallest weekday column for a span length: roomy for a week, tight for a month. */
export function minDayWidth(days: number, narrow: boolean): number {
  if (days <= 7) return narrow ? 72 : 96;
  if (days <= 14) return narrow ? 60 : 64;
  return 48;
}

export function gridLayout(containerWidth: number, weekend: readonly boolean[]): GridLayout {
  const narrow = containerWidth > 0 && containerWidth < NARROW;
  const person = narrow ? 148 : 232;
  const unscheduled = narrow ? 76 : 104;
  const weekdays = weekend.filter((w) => !w).length;
  const weekends = weekend.length - weekdays;
  const minDay = minDayWidth(weekend.length, narrow);
  const room = Math.max(0, containerWidth - person - unscheduled - 1);
  const units = weekdays + weekends * WEEKEND_SHARE;
  const day = Math.min(MAX_DAY, Math.max(minDay, units > 0 ? Math.floor(room / units) : minDay));
  const weekendWidth = Math.max(MIN_WEEKEND, Math.floor(day * WEEKEND_SHARE));
  const widths = weekend.map((w) => (w ? weekendWidth : day));
  const offsets: number[] = [];
  let x = 0;
  for (const w of widths) {
    offsets.push(x);
    x += w;
  }
  return { person, unscheduled, widths, offsets, total: person + x + unscheduled, compact: day < FULL_LABEL, narrow };
}
