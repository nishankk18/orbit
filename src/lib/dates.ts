/**
 * Dates, the Orbit way.
 *
 * A task date is one instant plus an "all day" flag. All-day dates are stored as UTC midnight of
 * the calendar day and always read with UTC parts, so "Tuesday" is Tuesday for everyone. Timed
 * dates are real instants shown in the viewer's time zone (their profile's, not the browser's).
 *
 * Most UI code works in day keys ("2026-10-08"), which compare and sort as strings.
 */
import { TZDate } from '@date-fns/tz';

export type DayKey = string;

const MS_DAY = 86_400_000;

const keyFormatters = new Map<string, Intl.DateTimeFormat>();
function keyFormatter(tz: string): Intl.DateTimeFormat {
  let f = keyFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    keyFormatters.set(tz, f);
  }
  return f;
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

let viewerZone: string | null = null;

/** The signed-in person's profile time zone, set by the shell; defaults for display helpers. */
export function setViewerTimeZone(tz: string): void {
  viewerZone = tz;
}

export function viewerTimeZone(): string {
  return viewerZone ?? browserTimeZone();
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The calendar day an instant falls on in `tz`. */
export function dayKeyOfInstant(instant: Date | number | string, tz: string): DayKey {
  return keyFormatter(tz).format(new Date(instant));
}

/** The calendar day of a task date: UTC parts for all-day dates, the viewer's zone otherwise. */
export function dayKeyOf(iso: string | null | undefined, allDay: boolean, tz: string): DayKey | null {
  if (!iso) return null;
  if (!allDay) return dayKeyOfInstant(iso, tz);
  // Postgres sends UTC ('+00:00'), so the date is the first ten characters; a timestamp written
  // with another offset (a session in another zone, an import) is converted first.
  return /(?:Z|[+-]00(?::?00)?)$/.test(iso) || iso.length === 10 ? iso.slice(0, 10) : new Date(iso).toISOString().slice(0, 10);
}

export function todayKey(tz: string, now: Date = new Date()): DayKey {
  return dayKeyOfInstant(now, tz);
}

export function parseDayKey(key: DayKey): { y: number; m: number; d: number } {
  const [y, m, d] = key.split('-').map(Number);
  return { y: y!, m: m! - 1, d: d! };
}

function keyFromUTC(date: Date): DayKey {
  return date.toISOString().slice(0, 10);
}

export function addDays(key: DayKey, n: number): DayKey {
  const { y, m, d } = parseDayKey(key);
  return keyFromUTC(new Date(Date.UTC(y, m, d) + n * MS_DAY));
}

export function diffDays(a: DayKey, b: DayKey): number {
  const pa = parseDayKey(a);
  const pb = parseDayKey(b);
  return Math.round((Date.UTC(pa.y, pa.m, pa.d) - Date.UTC(pb.y, pb.m, pb.d)) / MS_DAY);
}

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export function isoWeekday(key: DayKey): number {
  const { y, m, d } = parseDayKey(key);
  const js = new Date(Date.UTC(y, m, d)).getUTCDay();
  return js === 0 ? 7 : js;
}

export function startOfWeek(key: DayKey, weekStart = 1): DayKey {
  const wd = isoWeekday(key);
  const offset = (wd - weekStart + 7) % 7;
  return addDays(key, -offset);
}

export function startOfMonth(key: DayKey): DayKey {
  return key.slice(0, 8) + '01';
}

export function addMonths(key: DayKey, n: number): DayKey {
  const { y, m, d } = parseDayKey(key);
  const target = new Date(Date.UTC(y, m + n, 1));
  const last = daysInMonth(target.getUTCFullYear(), target.getUTCMonth());
  return keyFromUTC(new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(d, last))));
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
}

export function eachDay(from: DayKey, to: DayKey): DayKey[] {
  const out: DayKey[] = [];
  for (let k = from; k <= to; k = addDays(k, 1)) out.push(k);
  return out;
}

/** UTC midnight of a calendar day: how all-day dates are stored. */
export function allDayISO(key: DayKey): string {
  return `${key}T00:00:00.000Z`;
}

/** An instant for a wall-clock time on a calendar day in `tz`. */
export function zonedISO(key: DayKey, hour: number, minute: number, tz: string): string {
  const { y, m, d } = parseDayKey(key);
  return new Date(TZDate.tz(tz, y, m, d, hour, minute).getTime()).toISOString();
}

/** Wall-clock parts of an instant in `tz`. */
export function zonedParts(iso: string | Date, tz: string) {
  const z = new TZDate(new Date(iso).getTime(), tz);
  return { y: z.getFullYear(), m: z.getMonth(), d: z.getDate(), hour: z.getHours(), minute: z.getMinutes(), second: z.getSeconds() };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function weekdayShort(isoDay: number): string {
  return WEEKDAYS[isoDay - 1]!;
}

export function monthShort(m: number): string {
  return MONTHS[m]!;
}

export function formatTime(iso: string, tz: string): string {
  const { hour, minute } = zonedParts(iso, tz);
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  const suffix = hour < 12 ? 'am' : 'pm';
  return minute === 0 ? `${h12}${suffix}` : `${h12}:${String(minute).padStart(2, '0')}${suffix}`;
}

/** "Today", "Tomorrow", "Yesterday", "Fri", "Oct 12", "Oct 12, 2027" — plus the time if timed. */
export function formatTaskDate(iso: string | null | undefined, allDay: boolean, tz: string, now: Date = new Date()): string {
  if (!iso) return '';
  const key = dayKeyOf(iso, allDay, tz)!;
  const today = todayKey(tz, now);
  const diff = diffDays(key, today);
  let label: string;
  if (diff === 0) label = 'Today';
  else if (diff === 1) label = 'Tomorrow';
  else if (diff === -1) label = 'Yesterday';
  else if (diff > 1 && diff < 7) label = weekdayShort(isoWeekday(key));
  else {
    const { y, m, d } = parseDayKey(key);
    label = `${MONTHS[m]} ${d}` + (y !== parseDayKey(today).y ? `, ${y}` : '');
  }
  return allDay ? label : `${label}, ${formatTime(iso, tz)}`;
}

export function formatDayKey(key: DayKey, opts: { year?: boolean; weekday?: boolean } = {}): string {
  const { y, m, d } = parseDayKey(key);
  const base = `${MONTHS[m]} ${d}${opts.year ? `, ${y}` : ''}`;
  return opts.weekday ? `${weekdayShort(isoWeekday(key))}, ${base}` : base;
}

export type DueState = 'overdue' | 'today' | 'soon' | 'later' | 'none';

/** How urgent a due date is, for colouring. Done tasks are never overdue. */
export function dueState(iso: string | null | undefined, allDay: boolean, done: boolean, tz: string, now: Date = new Date()): DueState {
  if (!iso) return 'none';
  if (done) return 'later';
  const key = dayKeyOf(iso, allDay, tz)!;
  const today = todayKey(tz, now);
  if (allDay ? key < today : new Date(iso).getTime() < now.getTime()) return 'overdue';
  if (key === today) return 'today';
  if (diffDays(key, today) <= 2) return 'soon';
  return 'later';
}

/** "just now", "5m ago", "3h ago", "2d ago", then the calendar date in `tz` (the viewer's zone). */
export function relativeTime(iso: string, now: Date = new Date(), tz: string = viewerTimeZone()): string {
  const s = Math.round((now.getTime() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  const date = zonedParts(iso, tz);
  const thisYear = zonedParts(now, tz).y;
  return `${MONTHS[date.m]} ${date.d}${date.y !== thisYear ? `, ${date.y}` : ''}`;
}

export function formatMinutes(min: number | null | undefined): string {
  if (min == null) return '';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** "2h", "1h30m", "90m", "1.5h", "2d" (8h days) → minutes. */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, '');
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  let total = 0;
  let matched = false;
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)(d|h|m)/g)) {
    matched = true;
    const n = Number(m[1]);
    total += m[2] === 'd' ? n * 480 : m[2] === 'h' ? n * 60 : n;
  }
  if (!matched || t.replace(/(\d+(?:\.\d+)?)(d|h|m)/g, '') !== '') return null;
  return Math.round(total);
}
