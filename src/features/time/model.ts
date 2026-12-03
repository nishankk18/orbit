/** Pure helpers for time tracking: live clocks, day buckets, manual entry ranges, CSV. */
import { dayKeyOfInstant, formatMinutes, todayKey, zonedISO, zonedParts, type DayKey } from '../../lib/dates';
import { safeCell } from '../settings/csv';

type EntryLike = { started_at: string; ended_at: string | null; minutes: number | null; billable: boolean };

/** "12:05" or "1:02:05" for a running timer. */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Minutes an entry counts for; a running one counts up to `now`. */
export function entryMinutes(e: EntryLike, now: number): number {
  if (e.ended_at) return e.minutes ?? 0;
  return Math.max(0, Math.round((now - new Date(e.started_at).getTime()) / 60_000));
}

/** "0m" rather than an empty string, for totals that should always show. */
export const formatTotal = (min: number) => formatMinutes(min) || '0m';

export type DayBucket<E> = { day: DayKey; total: number; billable: number; entries: E[] };

/** Entries by the day they started in `tz`, for each of `days` (in order), plus overall totals. */
export function bucketByDay<E extends EntryLike>(entries: readonly E[], days: readonly DayKey[], tz: string, now: number) {
  const byDay = new Map<DayKey, DayBucket<E>>(days.map((day) => [day, { day, total: 0, billable: 0, entries: [] }]));
  let total = 0;
  let billable = 0;
  for (const e of entries) {
    const b = byDay.get(dayKeyOfInstant(e.started_at, tz));
    if (!b) continue;
    const m = entryMinutes(e, now);
    b.entries.push(e);
    b.total += m;
    total += m;
    if (e.billable) {
      b.billable += m;
      billable += m;
    }
  }
  return { days: [...byDay.values()], total, billable };
}

/**
 * The instants a manual "1h 30m on <day>" entry covers: ending now when logged for today (the work
 * just finished, but never starting before today's midnight), else starting at 9:00 that day.
 */
export function manualRange(day: DayKey, minutes: number, tz: string, now: Date = new Date()): { started_at: string; ended_at: string } {
  const ms = minutes * 60_000;
  if (day === todayKey(tz, now)) {
    // Long entries logged early in the day start at midnight so they still count for today.
    const start = Math.max(now.getTime() - ms, new Date(zonedISO(day, 0, 0, tz)).getTime());
    return { started_at: new Date(start).toISOString(), ended_at: new Date(start + ms).toISOString() };
  }
  const start = zonedISO(day, 9, 0, tz);
  return { started_at: start, ended_at: new Date(new Date(start).getTime() + ms).toISOString() };
}

export type CsvRow = {
  person: string;
  taskRef: string;
  task: string;
  list: string;
  started_at: string;
  ended_at: string | null;
  minutes: number;
  billable: boolean;
  note: string;
};

const quote = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

function localStamp(iso: string, tz: string): string {
  const p = zonedParts(iso, tz);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.y}-${pad(p.m + 1)}-${pad(p.d)} ${pad(p.hour)}:${pad(p.minute)}`;
}

/** A spreadsheet-safe CSV of entries, times in the viewer's zone. */
export function toCsv(rows: readonly CsvRow[], tz: string): string {
  const header = ['Date', 'Person', 'Task ID', 'Task', 'List', 'Start', 'End', 'Minutes', 'Hours', 'Billable', 'Note'];
  const lines = rows.map((r) =>
    [
      dayKeyOfInstant(r.started_at, tz),
      r.person,
      r.taskRef,
      r.task,
      r.list,
      localStamp(r.started_at, tz),
      r.ended_at ? localStamp(r.ended_at, tz) : 'Running',
      String(r.minutes),
      (Math.round((r.minutes / 60) * 100) / 100).toFixed(2),
      r.billable ? 'Yes' : 'No',
      r.note,
    ]
      .map((v) => quote(safeCell(v)))
      .join(','),
  );
  return [header.join(','), ...lines].join('\r\n');
}
