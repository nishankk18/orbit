/**
 * Quick add: turn "Send invoice to Northwind tomorrow 3pm !high @sam #billing ~30m every month"
 * into a task. Everything recognised is lifted out of the title and reported as a token, so the
 * UI can highlight it and let the person click a token to keep it as plain text instead.
 *
 * Dates are read in the person's own time zone. A time ("3pm") makes a timed date; a day alone
 * makes an all-day date.
 */
import * as chrono from 'chrono-node';

import { addDays, allDayISO, daysInMonth, isoWeekday, parseDayKey, todayKey, zonedISO, zonedParts, type DayKey } from './dates';
import { parseDuration } from './dates';
import type { Recurrence } from './types';

export type QuickAddContext = {
  now?: Date;
  tz: string;
  me?: string;
  members: { id: string; name: string; email?: string | null }[];
  tags: { id: string; name: string }[];
};

export type TokenKind = 'date' | 'start' | 'priority' | 'assignee' | 'tag' | 'estimate' | 'recurrence';

/** `id` is the matched member (assignee) or existing tag (tag), so chips need not look them up by name. */
export type QuickAddToken = { start: number; end: number; text: string; kind: TokenKind; label: string; id?: string };

export type QuickAddResult = {
  title: string;
  dueAt?: string;
  dueAllDay?: boolean;
  startAt?: string;
  startAllDay?: boolean;
  priority?: number;
  assigneeIds: string[];
  tagIds: string[];
  newTags: string[];
  estimateMin?: number;
  recurrence?: Recurrence;
  tokens: QuickAddToken[];
};

const WEEKDAYS: Record<string, number> = {
  monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5, saturday: 6, sat: 6, sunday: 7, sun: 7,
};
const DAY_NAMES = Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length).join('|');
const ORDINAL_WORDS: Record<string, number> = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4, last: -1 };
const PRIORITY_WORDS: Record<string, number> = { urgent: 1, high: 2, normal: 3, medium: 3, low: 4, '1': 1, '2': 2, '3': 3, '4': 4, p1: 1, p2: 2, p3: 3, p4: 4 };

const RECURRENCE_RE = new RegExp(
  String.raw`\b(?:` +
    String.raw`(daily|weekly|monthly|yearly|annually)` +
    String.raw`|every\s+(other\s+|\d+\s+)?` +
    String.raw`(day|days|weekday|weekdays|week|weeks|month|months|year|years|` +
    String.raw`(?:(?:${DAY_NAMES})(?:\s*(?:,|and|&)\s*(?:${DAY_NAMES}))*)` +
    String.raw`|(?:first|second|third|fourth|last|1st|2nd|3rd|4th)\s+(?:${DAY_NAMES})(?:\s+of\s+(?:the\s+)?month)?)` +
    String.raw`(?:\s+on\s+the\s+(\d{1,2})(?:st|nd|rd|th)?|\s+on\s+the\s+last\s+day)?` +
  String.raw`)\b`,
  'i',
);

function mask(text: string, start: number, end: number): string {
  return text.slice(0, start) + ' '.repeat(end - start) + text.slice(end);
}

function parseRecurrence(match: RegExpExecArray, tz: string): Recurrence | null {
  const [whole, shorthand, every, unitRaw, monthday] = match;
  const lower = whole.toLowerCase();
  if (shorthand) {
    const freq = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year', annually: 'year' }[shorthand.toLowerCase()] as Recurrence['freq'];
    return { freq, interval: 1, mode: 'on_complete', tz };
  }
  const interval = every?.trim() === 'other' ? 2 : every ? Number(every.trim()) || 1 : 1;
  const unit = (unitRaw ?? '').toLowerCase();
  const nth = /^(first|second|third|fourth|last|1st|2nd|3rd|4th)\s+(\w+)/.exec(unit);
  if (nth) {
    const weekday = WEEKDAYS[nth[2]!];
    if (!weekday) return null;
    return { freq: 'month', interval, nth: { n: ORDINAL_WORDS[nth[1]!]!, weekday }, mode: 'on_complete', tz };
  }
  if (/^weekdays?$/.test(unit)) return { freq: 'week', interval: 1, weekdays: [1, 2, 3, 4, 5], mode: 'on_complete', tz };
  if (/^days?$/.test(unit)) return { freq: 'day', interval, mode: 'on_complete', tz };
  if (/^weeks?$/.test(unit)) return { freq: 'week', interval, mode: 'on_complete', tz };
  if (/^months?$/.test(unit)) {
    const rec: Recurrence = { freq: 'month', interval, mode: 'on_complete', tz };
    if (monthday) rec.monthday = Number(monthday);
    else if (/last day/.test(lower)) rec.monthday = -1;
    return rec;
  }
  if (/^years?$/.test(unit)) return { freq: 'year', interval, mode: 'on_complete', tz };
  const days = [...unit.matchAll(new RegExp(DAY_NAMES, 'g'))].map((m) => WEEKDAYS[m[0]]!);
  if (days.length) return { freq: 'week', interval, weekdays: [...new Set(days)].sort(), mode: 'on_complete', tz };
  return null;
}

/** The first date on or after `today` that a rule lands on: where a new recurring task starts. */
export function firstOccurrence(rec: Recurrence, today: DayKey): DayKey {
  if (rec.freq === 'week' && rec.weekdays?.length) {
    for (let i = 0; i < 7; i++) {
      const k = addDays(today, i);
      if (rec.weekdays.includes(isoWeekday(k))) return k;
    }
  }
  if (rec.freq === 'month') {
    const { y, m, d } = parseDayKey(today);
    const pick = (yy: number, mm: number): DayKey => {
      const last = daysInMonth(yy, mm);
      let day: number;
      if (rec.nth) {
        if (rec.nth.n === -1) {
          day = last;
          while (isoWeekday(keyOf(yy, mm, day)) !== rec.nth.weekday) day--;
        } else {
          day = 1;
          while (isoWeekday(keyOf(yy, mm, day)) !== rec.nth.weekday) day++;
          day += 7 * (rec.nth.n - 1);
        }
      } else {
        day = rec.monthday == null ? d : rec.monthday === -1 ? last : Math.min(rec.monthday, last);
      }
      return keyOf(yy, mm, day);
    };
    const thisMonth = pick(y, m);
    if (thisMonth >= today) return thisMonth;
    return pick(m === 11 ? y + 1 : y, (m + 1) % 12);
  }
  return today;
}

function keyOf(y: number, m: number, d: number): DayKey {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function matchMember(handle: string, ctx: QuickAddContext): { id: string; name: string } | null {
  const h = handle.toLowerCase();
  if (h === 'me' && ctx.me) {
    const me = ctx.members.find((m) => m.id === ctx.me);
    return { id: ctx.me, name: me?.name ?? 'me' };
  }
  const exact = ctx.members.find(
    (m) => m.name.toLowerCase().replace(/\s+/g, '') === h || m.email?.toLowerCase().split('@')[0] === h,
  );
  if (exact) return exact;
  const byFirst = ctx.members.filter((m) => m.name.toLowerCase().split(/\s+/)[0] === h);
  if (byFirst.length === 1) return byFirst[0]!;
  const prefix = ctx.members.filter((m) => m.name.toLowerCase().startsWith(h));
  return prefix.length === 1 ? prefix[0]! : null;
}

/** Words that read as dates but almost never mean one in a task title. */
function isNoisyDate(text: string): boolean {
  const t = text.trim().toLowerCase();
  return /^\d{1,4}$/.test(t) || t === 'may' || t === 'now' || t === 'sat' || t === 'sun' || t === 'second';
}

export function parseQuickAdd(input: string, ctx: QuickAddContext, ignore: ReadonlySet<string> = new Set()): QuickAddResult {
  const now = ctx.now ?? new Date();
  const today = todayKey(ctx.tz, now);
  const tokens: QuickAddToken[] = [];
  const result: QuickAddResult = { title: '', assigneeIds: [], tagIds: [], newTags: [], tokens };
  let working = input;

  const take = (start: number, end: number, kind: TokenKind, label: string, id?: string): boolean => {
    const text = input.slice(start, end);
    if (ignore.has(text.trim().toLowerCase())) return false;
    tokens.push({ start, end, text, kind, label, ...(id ? { id } : {}) });
    working = mask(working, start, end);
    return true;
  };

  // Recurrence first: "every monday" must not be read as a one-off "monday".
  const rec = RECURRENCE_RE.exec(working);
  if (rec) {
    const parsed = parseRecurrence(rec, ctx.tz);
    if (parsed && take(rec.index, rec.index + rec[0].length, 'recurrence', rec[0])) result.recurrence = parsed;
  }

  for (const m of working.matchAll(/(^|\s)!(urgent|high|normal|medium|low|p?[1-4])(?=\s|$)/gi)) {
    const start = m.index! + m[1]!.length;
    const value = PRIORITY_WORDS[m[2]!.toLowerCase()];
    if (value && result.priority === undefined && take(start, start + m[0].length - m[1]!.length, 'priority', m[2]!)) result.priority = value;
  }

  for (const m of working.matchAll(/(^|\s)@([\w.-]+)/g)) {
    const member = matchMember(m[2]!, ctx);
    if (!member) continue;
    const start = m.index! + m[1]!.length;
    if (take(start, start + m[2]!.length + 1, 'assignee', member.name, member.id) && !result.assigneeIds.includes(member.id)) {
      result.assigneeIds.push(member.id);
    }
  }

  for (const m of working.matchAll(/(^|\s)#([\w-]+)/g)) {
    const start = m.index! + m[1]!.length;
    const name = m[2]!;
    if (/^\d+$/.test(name)) continue;
    const tag = ctx.tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (!take(start, start + name.length + 1, 'tag', name, tag?.id)) continue;
    if (tag) {
      if (!result.tagIds.includes(tag.id)) result.tagIds.push(tag.id);
    } else if (!result.newTags.some((t) => t.toLowerCase() === name.toLowerCase())) {
      result.newTags.push(name);
    }
  }

  for (const m of working.matchAll(/(^|\s)~(\d+(?:\.\d+)?[dhm](?:\d+[hm])?)(?=\s|$)/gi)) {
    const minutes = parseDuration(m[2]!);
    const start = m.index! + m[1]!.length;
    if (minutes && result.estimateMin === undefined && take(start, start + m[2]!.length + 1, 'estimate', m[2]!)) result.estimateMin = minutes;
  }

  // Dates, read against the wall clock in the person's zone.
  const p = zonedParts(now, ctx.tz);
  const ref = new Date(p.y, p.m, p.d, p.hour, p.minute);
  const toISO = (c: chrono.ParsedComponents): { iso: string; allDay: boolean } => {
    const key = keyOf(c.get('year')!, c.get('month')! - 1, c.get('day')!);
    return c.isCertain('hour')
      ? { iso: zonedISO(key, c.get('hour') ?? 0, c.get('minute') ?? 0, ctx.tz), allDay: false }
      : { iso: allDayISO(key), allDay: true };
  };
  for (const found of chrono.parse(working, ref, { forwardDate: true })) {
    if (result.dueAt) break;
    if (isNoisyDate(found.text)) continue;
    const before = working.slice(0, found.index).toLowerCase();
    const isStart = /\b(start|starting|starts|begin|beginning)\s*(on\s*)?$/.test(before);
    if (!take(found.index, found.index + found.text.length, isStart ? 'start' : 'date', found.text)) continue;
    if (found.end) {
      const s = toISO(found.start);
      const e = toISO(found.end);
      result.startAt = s.iso;
      result.startAllDay = s.allDay;
      result.dueAt = e.iso;
      result.dueAllDay = e.allDay;
    } else if (isStart) {
      const s = toISO(found.start);
      result.startAt = s.iso;
      result.startAllDay = s.allDay;
    } else {
      const d = toISO(found.start);
      result.dueAt = d.iso;
      result.dueAllDay = d.allDay;
    }
  }

  // A recurring task with no date starts at its first occurrence.
  if (result.recurrence && !result.dueAt && !result.startAt) {
    result.dueAt = allDayISO(firstOccurrence(result.recurrence, today));
    result.dueAllDay = true;
  }

  result.title = working
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s+(on|at|by|due|from|until|before|starting|start|starts|for)$/i, '')
    .trim();
  tokens.sort((a, b) => a.start - b.start);
  return result;
}

/** Read a single date typed by hand ("next fri", "oct 12 3pm", "in 2 weeks"). */
export function parseDateText(text: string, tz: string, now: Date = new Date()): { iso: string; allDay: boolean } | null {
  const p = zonedParts(now, tz);
  const ref = new Date(p.y, p.m, p.d, p.hour, p.minute);
  const found = chrono.parse(text, ref, { forwardDate: true })[0];
  if (!found) return null;
  const c = found.start;
  const key = keyOf(c.get('year')!, c.get('month')! - 1, c.get('day')!);
  return c.isCertain('hour') ? { iso: zonedISO(key, c.get('hour') ?? 0, c.get('minute') ?? 0, tz), allDay: false } : { iso: allDayISO(key), allDay: true };
}
