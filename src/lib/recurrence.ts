/**
 * Recurring tasks. nextOccurrence mirrors private.next_occurrence in the functions migration: the
 * database spawns the real next task, this module previews it and describes the rule. Keep the two
 * in step; recurrence.test.ts and supabase/tests/database/recurrence.test.sql share their cases.
 */
import {
  addDays,
  addMonths,
  allDayISO,
  daysInMonth,
  diffDays,
  isoWeekday,
  parseDayKey,
  startOfMonth,
  startOfWeek,
  WEEKDAY_NAMES,
  zonedISO,
  zonedParts,
  type DayKey,
} from './dates';
import type { Recurrence } from './types';

const pad = (n: number) => String(n).padStart(2, '0');

function keyOf(y: number, m: number, d: number): DayKey {
  return `${y}-${pad(m + 1)}-${pad(d)}`;
}

export function nextOccurrence(rec: Recurrence, baseISO: string, allDay: boolean): string {
  const tz = allDay ? 'UTC' : rec.tz || 'UTC';
  const p = zonedParts(baseISO, tz);
  const key = keyOf(p.y, p.m, p.d);
  const step = Math.max(1, Math.floor(rec.interval || 1));
  let next: DayKey;

  switch (rec.freq) {
    case 'day':
      next = addDays(key, step);
      break;
    case 'week': {
      const days = rec.weekdays ?? [];
      next = addDays(key, 7 * step);
      if (days.length) {
        const week0 = startOfWeek(key, 1);
        for (let i = 1; i <= 7 * step + 7; i++) {
          const c = addDays(key, i);
          if (days.includes(isoWeekday(c)) && (diffDays(startOfWeek(c, 1), week0) / 7) % step === 0) {
            next = c;
            break;
          }
        }
      }
      break;
    }
    case 'month': {
      const first = addMonths(startOfMonth(key), step);
      const { y, m } = parseDayKey(first);
      const last = daysInMonth(y, m);
      if (rec.nth) {
        const { n, weekday } = rec.nth;
        if (n === -1) {
          let d = last;
          while (isoWeekday(keyOf(y, m, d)) !== weekday) d--;
          next = keyOf(y, m, d);
        } else {
          let d = 1;
          while (isoWeekday(keyOf(y, m, d)) !== weekday) d++;
          next = keyOf(y, m, d + 7 * (Math.max(n, 1) - 1));
        }
      } else {
        let day = rec.monthday ?? p.d;
        if (day === -1 || day > last) day = last;
        next = keyOf(y, m, day);
      }
      break;
    }
    case 'year':
      next = addMonths(key, 12 * step);
      break;
  }

  return allDay ? allDayISO(next) : zonedISO(next, p.hour, p.minute, tz);
}

/** The next few dates a rule will produce, for the recurrence editor's preview. */
export function upcoming(rec: Recurrence, baseISO: string, allDay: boolean, count = 3): string[] {
  const out: string[] = [];
  let at = baseISO;
  for (let i = 0; i < count; i++) {
    at = nextOccurrence(rec, at, allDay);
    if (rec.until && at > rec.until) break;
    out.push(at);
  }
  return out;
}

const ORDINALS = ['', 'first', 'second', 'third', 'fourth'];

function ordinalDay(n: number): string {
  if (n === -1) return 'last day';
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${s}`;
}

export function describeRecurrence(rec: Recurrence): string {
  const n = Math.max(1, rec.interval || 1);
  const unit = { day: 'day', week: 'week', month: 'month', year: 'year' }[rec.freq];
  let text = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (rec.freq === 'day' && n === 1) text = 'Daily';
  if (rec.freq === 'week' && rec.weekdays?.length) {
    const sorted = [...rec.weekdays].sort();
    if (n === 1 && sorted.join() === '1,2,3,4,5') text = 'Every weekday';
    else text += ' on ' + sorted.map((d) => WEEKDAY_NAMES[d - 1]!.slice(0, 3)).join(', ');
  }
  if (rec.freq === 'month') {
    if (rec.nth) text += ` on the ${rec.nth.n === -1 ? 'last' : ORDINALS[rec.nth.n]} ${WEEKDAY_NAMES[rec.nth.weekday - 1]}`;
    else if (rec.monthday) text += ` on the ${ordinalDay(rec.monthday)}`;
  }
  if (rec.mode === 'on_schedule') text += ' (on schedule)';
  return text;
}
