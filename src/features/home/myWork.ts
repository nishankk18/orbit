/**
 * My Work as pure functions: which section an assigned task falls in, how each section sorts, the
 * summary counts and the agenda strip. Day boundaries are the viewer's (see lib/dates), so a task
 * due "today" is today wherever the viewer is.
 */
import { addDays, dayKeyOf, diffDays, dueState, formatDayKey, isoWeekday, startOfWeek, todayKey, WEEKDAY_NAMES, weekdayShort, type DayKey } from '../../lib/dates';
import type { Status, TaskRow } from '../../lib/types';

export type SectionKey = 'overdue' | 'today' | 'next7' | 'later' | 'none' | 'done';

export const SECTION_ORDER: readonly SectionKey[] = ['overdue', 'today', 'next7', 'later', 'none', 'done'];

export const SECTION_LABELS: Record<SectionKey, string> = {
  overdue: 'Overdue',
  today: 'Today',
  next7: 'Next 7 days',
  later: 'Later',
  none: 'No due date',
  done: 'Done recently',
};

/** How far back "Done recently" looks. */
export const DONE_WINDOW_DAYS = 7;
const DONE_WINDOW_MS = DONE_WINDOW_DAYS * 86_400_000;

export function isClosed(task: Pick<TaskRow, 'status_category'>): boolean {
  return task.status_category === 'done' || task.status_category === 'closed';
}

export function isMine(task: TaskRow, me: string): boolean {
  return !task.deleted_at && !task.archived_at && task.assignee_ids.includes(me);
}

export function sectionOf(task: TaskRow, tz: string, now: Date): SectionKey | null {
  if (isClosed(task)) {
    // Rows closed before completed_at existed (or by an import) fall back to their last edit.
    const at = new Date(task.completed_at ?? task.updated_at).getTime();
    return now.getTime() - at <= DONE_WINDOW_MS ? 'done' : null;
  }
  if (!task.due_at) return 'none';
  if (dueState(task.due_at, task.due_all_day, false, tz, now) === 'overdue') return 'overdue';
  const today = todayKey(tz, now);
  const days = diffDays(dayKeyOf(task.due_at, task.due_all_day, tz)!, today);
  if (days <= 0) return 'today';
  return days <= 7 ? 'next7' : 'later';
}

type Keyed = { task: TaskRow; day: DayKey | null; at: number };

function keyed(task: TaskRow, tz: string): Keyed {
  return { task, day: dayKeyOf(task.due_at, task.due_all_day, tz), at: task.due_at ? new Date(task.due_at).getTime() : 0 };
}

/** Urgent first; "no priority" (0) sorts after Low. */
function byPriority(a: TaskRow, b: TaskRow): number {
  return (a.priority || 9) - (b.priority || 9);
}

function byCreated(a: TaskRow, b: TaskRow): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Day first; within a day, all-day tasks lead (as in a calendar), then timed ones in time order. */
function byDue(a: Keyed, b: Keyed): number {
  if (a.day !== b.day) return (a.day ?? '') < (b.day ?? '') ? -1 : 1;
  if (a.task.due_all_day !== b.task.due_all_day) return a.task.due_all_day ? -1 : 1;
  if (!a.task.due_all_day && a.at !== b.at) return a.at - b.at;
  return byPriority(a.task, b.task) || byCreated(a.task, b.task);
}

export function sortByDue(tasks: readonly TaskRow[], tz: string): TaskRow[] {
  return tasks.map((t) => keyed(t, tz)).sort(byDue).map((k) => k.task);
}

export type MyWork = Record<SectionKey, TaskRow[]>;

/** Sort my tasks into sections. Pass only tasks assigned to me (see isMine). */
export function buildMyWork(tasks: readonly TaskRow[], tz: string, now: Date): MyWork {
  const out: MyWork = { overdue: [], today: [], next7: [], later: [], none: [], done: [] };
  for (const t of tasks) {
    const s = sectionOf(t, tz, now);
    if (s) out[s].push(t);
  }
  out.overdue = sortByDue(out.overdue, tz);
  out.today = sortByDue(out.today, tz);
  out.next7 = sortByDue(out.next7, tz);
  out.later = sortByDue(out.later, tz);
  out.none.sort((a, b) => byPriority(a, b) || byCreated(a, b));
  out.done.sort((a, b) => {
    const ca = a.completed_at ?? a.updated_at;
    const cb = b.completed_at ?? b.updated_at;
    return ca === cb ? byCreated(a, b) : ca < cb ? 1 : -1;
  });
  return out;
}

export function openCount(work: MyWork): number {
  return work.overdue.length + work.today.length + work.next7.length + work.later.length + work.none.length;
}

export type Summary = { overdue: number; today: number; thisWeek: number };

/** "This week" runs from today to the end of the viewer's week, so it never double counts overdue. */
export function summarize(work: MyWork, tz: string, now: Date, weekStart: number): Summary {
  const today = todayKey(tz, now);
  const weekEnd = addDays(startOfWeek(today, weekStart), 6);
  let thisWeek = work.today.length;
  for (const t of work.next7) if (dayKeyOf(t.due_at, t.due_all_day, tz)! <= weekEnd) thisWeek += 1;
  return { overdue: work.overdue.length, today: work.today.length, thisWeek };
}

export type AgendaDay = { key: DayKey; weekday: string; weekdayLong: string; label: string; date: number; isToday: boolean; tasks: TaskRow[] };

/** The next `days` days from today, each with the open tasks due that day in due order. */
export function agenda(work: MyWork, tz: string, now: Date, days = 7): AgendaDay[] {
  const today = todayKey(tz, now);
  const out: AgendaDay[] = [];
  const byDay = new Map<DayKey, AgendaDay>();
  for (let i = 0; i < days; i++) {
    const key = addDays(today, i);
    const wd = isoWeekday(key);
    const day: AgendaDay = { key, weekday: weekdayShort(wd), weekdayLong: WEEKDAY_NAMES[wd - 1]!, label: formatDayKey(key), date: Number(key.slice(8)), isToday: i === 0, tasks: [] };
    out.push(day);
    byDay.set(key, day);
  }
  // A task due at 9am is still due today at noon, even though its section calls it overdue; older
  // overdue work has no day on the strip and is skipped.
  for (const t of [...work.overdue, ...work.today, ...work.next7]) {
    byDay.get(dayKeyOf(t.due_at, t.due_all_day, tz)!)?.tasks.push(t);
  }
  for (const day of out) if (day.tasks.length > 1) day.tasks = sortByDue(day.tasks, tz);
  return out;
}

/** The line under the greeting: "2 due today and 1 overdue." */
export function workLine(summary: Summary, open: number): string {
  if (!open) return 'Nothing assigned to you is open.';
  const parts: string[] = [];
  if (summary.today) parts.push(`${summary.today} due today`);
  if (summary.overdue) parts.push(`${summary.overdue} overdue`);
  if (!parts.length) return `Nothing due today · ${open} open ${open === 1 ? 'task' : 'tasks'}.`;
  return `${parts.join(' and ')}.`;
}

// ---------------------------------------------------------------------------------------------
// Finding my lists
// ---------------------------------------------------------------------------------------------

/**
 * The distinct lists among rows the server returns sorted by list id, a page at a time. Each page
 * resumes after the last list it saw, so a list with thousands of my tasks costs one page, not
 * one per thousand rows, and PostgREST's row cap never hides a list.
 */
export async function scanListIds(fetchPage: (after: string | null) => Promise<readonly { list_id: string }[]>, pageSize: number, maxPages: number): Promise<string[]> {
  const out = new Set<string>();
  let after: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const rows = await fetchPage(after);
    for (const r of rows) out.add(r.list_id);
    if (rows.length < pageSize) break;
    after = rows[rows.length - 1]!.list_id;
  }
  return [...out].sort();
}

// ---------------------------------------------------------------------------------------------
// Completing and reopening
// ---------------------------------------------------------------------------------------------

/** The status "mark complete" moves a task to: the list's first done status, else its first closed one. */
export function completeStatus(statuses: readonly Status[]): Status | undefined {
  return statuses.find((s) => s.category === 'done') ?? statuses.find((s) => s.category === 'closed');
}

export function reopenStatus(statuses: readonly Status[]): Status | undefined {
  return statuses.find((s) => s.category === 'todo') ?? statuses.find((s) => s.category === 'active');
}

// ---------------------------------------------------------------------------------------------
// Greeting
// ---------------------------------------------------------------------------------------------

export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}

/** "Thursday, Oct 8" */
export function longDate(key: DayKey): string {
  return `${WEEKDAY_NAMES[isoWeekday(key) - 1]}, ${formatDayKey(key)}`;
}

export function firstName(displayName: string | null | undefined): string {
  const name = (displayName ?? '').trim();
  if (!name) return '';
  // An email-style display name reads better as its local part.
  const local = name.includes('@') ? name.slice(0, name.indexOf('@')) : name;
  return local.split(/\s+/)[0] ?? '';
}
