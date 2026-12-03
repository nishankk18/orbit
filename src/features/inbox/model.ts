/**
 * The inbox as pure functions: the sentence each notification reads as, which day group it sits
 * in, when a snooze ends, and how a triage patch changes a cached list and the unread count (so the
 * page can apply it before the server answers).
 */
import { IMPORTANT_KINDS, type useInbox } from '../../data/inbox';
import { addDays, dayKeyOfInstant, formatDayKey, formatTaskDate, formatTime, isoWeekday, startOfWeek, todayKey, weekdayShort, zonedISO } from '../../lib/dates';
import { PRIORITIES, type Notification } from '../../lib/types';

export type InboxFilter = Parameters<typeof useInbox>[1];

// ---------------------------------------------------------------------------------------------
// Sentences
// ---------------------------------------------------------------------------------------------

export type SentenceEnv = {
  actorName: (id: string | null) => string;
  statusName: (id: string) => string | undefined;
  tz: string;
  now: Date;
};

/** Rendered as: <actor> <verb> <ref> <title> <detail>. `text` is the whole thing, for screen readers. */
export type Sentence = { actor: string; verb: string; ref: string; title: string; detail: string; text: string };

type Change = { from?: unknown; to?: unknown };

function change(n: Pick<Notification, 'data'>, key: string): Change | undefined {
  const c = n.data?.changes?.[key];
  return c && typeof c === 'object' && !Array.isArray(c) ? (c as Change) : undefined;
}

/** Due dates arrive as Postgres JSON ("2026-10-12T00:00:00+00:00"); all-day ones sit at UTC midnight. */
function looksAllDay(iso: string): boolean {
  return /T00:00:00(\.0+)?(Z|\+00:00|\+00)$/.test(iso);
}

/** Something an automation did (its comments have no person as actor). */
export function isAutomation(n: Pick<Notification, 'data'>): boolean {
  return n.data?.changes?.automation === true;
}

export function buildSentence(n: Pick<Notification, 'kind' | 'data' | 'actor_id'>, env: SentenceEnv): Sentence {
  const actor = isAutomation(n) ? 'Orbit automation' : env.actorName(n.actor_id);
  const ref = typeof n.data?.ref === 'string' ? n.data.ref : '';
  const title = typeof n.data?.title === 'string' && n.data.title.trim() ? n.data.title.trim() : 'Untitled task';
  let verb = 'updated';
  let detail = '';

  switch (n.kind) {
    case 'assigned':
      verb = 'assigned you';
      break;
    case 'mention':
      verb = 'mentioned you in';
      break;
    case 'comment':
      verb = 'commented on';
      break;
    case 'comment_assigned':
      verb = 'assigned you a comment on';
      break;
    case 'reply':
      verb = 'replied to you on';
      break;
    case 'due_soon': {
      // A reminder, not something a person did: "ORB-12 Ship it is due tomorrow 3:00 PM".
      const data = n.data as { due_at?: unknown; due_all_day?: unknown };
      const due = typeof data.due_at === 'string' ? data.due_at : '';
      return dueSoonSentence(ref, title, due ? formatTaskDate(due, data.due_all_day === true || (data.due_all_day !== false && looksAllDay(due)), env.tz, env.now) : '');
    }
    case 'status': {
      const to = change(n, 'status_id')?.to;
      verb = 'changed the status of';
      const name = typeof to === 'string' ? env.statusName(to) : undefined;
      if (name) detail = `to ${name}`;
      break;
    }
    case 'due_date': {
      const to = change(n, 'due_at')?.to;
      if (typeof to === 'string' && to) {
        const allDayChange = change(n, 'due_all_day')?.to;
        const allDay = typeof allDayChange === 'boolean' ? allDayChange : looksAllDay(to);
        verb = 'changed the due date of';
        // Mid-sentence: "to tomorrow", not "to Tomorrow".
        detail = `to ${formatTaskDate(to, allDay, env.tz, env.now).replace(/^(Today|Tomorrow|Yesterday)\b/, (w) => w.toLowerCase())}`;
      } else verb = 'removed the due date from';
      break;
    }
    case 'approval_requested':
      verb = 'asked you to approve';
      break;
    case 'approved':
      verb = 'approved';
      break;
    case 'changes_requested':
      verb = 'requested changes on';
      break;
    case 'priority': {
      const to = Number(change(n, 'priority')?.to ?? 0);
      const p = PRIORITIES.find((x) => x.value === to);
      if (p) {
        verb = 'changed the priority of';
        detail = `to ${p.label}`;
      } else verb = 'cleared the priority of';
      break;
    }
    case 'form': {
      const form = n.data?.changes?.form;
      verb = typeof form === 'string' && form ? `submitted “${form}”:` : 'submitted a form:';
      break;
    }
  }

  const text = [actor, verb, ref, title, detail].filter(Boolean).join(' ');
  return { actor, verb, ref, title, detail, text };
}

function dueSoonSentence(ref: string, title: string, when: string): Sentence {
  const detail = when ? `is due ${when.replace(/^(Today|Tomorrow)\b/, (w) => w.toLowerCase())}` : 'is due soon';
  return { actor: '', verb: '', ref, title, detail, text: [ref, title, detail].filter(Boolean).join(' ') };
}

// Approval decisions quote the approver's note the same way.
const COMMENT_KINDS = new Set(['mention', 'comment', 'comment_assigned', 'reply', 'approved', 'changes_requested']);

/** The comment text a comment notification quotes, whitespace collapsed. */
export function excerptOf(n: Pick<Notification, 'kind' | 'data'>): string {
  if (!COMMENT_KINDS.has(n.kind)) return '';
  const raw = n.data?.changes?.excerpt;
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
}

// ---------------------------------------------------------------------------------------------
// Day groups
// ---------------------------------------------------------------------------------------------

export type DayGroupKey = 'today' | 'yesterday' | 'week' | 'older';

export const DAY_GROUP_LABELS: Record<DayGroupKey, string> = { today: 'Today', yesterday: 'Yesterday', week: 'This week', older: 'Older' };

export function dayGroupOf(iso: string, tz: string, now: Date, weekStart: number): DayGroupKey {
  const key = dayKeyOfInstant(iso, tz);
  const today = todayKey(tz, now);
  // A clock running slightly ahead of ours can stamp "tomorrow": that is still today.
  if (key >= today) return 'today';
  if (key === addDays(today, -1)) return 'yesterday';
  if (key >= startOfWeek(today, weekStart)) return 'week';
  return 'older';
}

export type DayGroup<T> = { key: DayGroupKey; label: string; items: T[] };

const DAY_GROUP_ORDER: readonly DayGroupKey[] = ['today', 'yesterday', 'week', 'older'];

/**
 * Items by day group, newest group first, each item keeping its place in the list. Rows are
 * ordered by id, which can disagree with created_at by a hair; a stray row joins its group rather
 * than starting a second "Today".
 */
export function groupByDay<T>(items: readonly T[], at: (item: T) => string, tz: string, now: Date, weekStart: number): DayGroup<T>[] {
  const groups = new Map<DayGroupKey, T[]>();
  for (const item of items) {
    const key = dayGroupOf(at(item), tz, now, weekStart);
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  return DAY_GROUP_ORDER.filter((key) => groups.has(key)).map((key) => ({ key, label: DAY_GROUP_LABELS[key], items: groups.get(key)! }));
}

// ---------------------------------------------------------------------------------------------
// Snooze
// ---------------------------------------------------------------------------------------------

export type SnoozeOption = { id: 'hour' | 'tomorrow' | 'monday'; label: string; hint: string; until: string };

/** Wall-clock times are the viewer's: "tomorrow 9am" is 9am where they are. */
export function snoozeOptions(now: Date, tz: string): SnoozeOption[] {
  const today = todayKey(tz, now);
  const hour = new Date(now.getTime() + 3_600_000).toISOString();
  const tomorrow = addDays(today, 1);
  const monday = addDays(today, (8 - isoWeekday(today)) % 7 || 7);
  return [
    { id: 'hour', label: 'In 1 hour', hint: formatTime(hour, tz), until: hour },
    { id: 'tomorrow', label: 'Tomorrow', hint: `${weekdayShort(isoWeekday(tomorrow))} 9am`, until: zonedISO(tomorrow, 9, 0, tz) },
    { id: 'monday', label: 'Next Monday', hint: `${formatDayKey(monday)}, 9am`, until: zonedISO(monday, 9, 0, tz) },
  ];
}

/** setTimeout's ceiling (about 24 days); a longer snooze is re-armed by whatever reloads next. */
const MAX_WAIT_MS = 2 ** 31 - 1;
/** useInbox() compares against the local clock; wake a moment late so the row is due by then. */
const WAKE_GRACE_MS = 1000;

/** How long to wait before reloading the inbox for a snooze that ends at `until`. */
export function wakeDelay(until: string, now: number): number {
  return Math.min(Math.max(0, new Date(until).getTime() - now) + WAKE_GRACE_MS, MAX_WAIT_MS);
}

// ---------------------------------------------------------------------------------------------
// Optimistic triage
// ---------------------------------------------------------------------------------------------

export type TriagePatch = { read_at?: string | null; cleared_at?: string | null; snoozed_until?: string | null };

/** Mirrors the filters useInbox() applies on the server. */
export function visibleIn(n: Notification, filter: InboxFilter, now: Date): boolean {
  if (filter === 'cleared') return !!n.cleared_at;
  if (n.cleared_at) return false;
  if (n.snoozed_until && new Date(n.snoozed_until).getTime() > now.getTime()) return false;
  if (filter === 'unread') return !n.read_at;
  if (filter === 'important') return IMPORTANT_KINDS.includes(n.kind);
  if (filter === 'mentions') return n.kind === 'mention' || n.kind === 'comment_assigned';
  if (filter === 'assigned') return n.kind === 'assigned';
  return true;
}

/** A cached list after the patch: changed rows updated, rows that no longer belong dropped. */
export function patchList(list: readonly Notification[], ids: readonly number[], patch: TriagePatch, filter: InboxFilter, now: Date): Notification[] {
  const target = new Set(ids);
  const out: Notification[] = [];
  for (const n of list) {
    if (!target.has(n.id)) {
      out.push(n);
      continue;
    }
    const next = { ...n, ...patch };
    if (visibleIn(next, filter, now)) out.push(next);
  }
  return out;
}

/**
 * How the unread badge moves. It counts unread, uncleared rows that are not snoozed, as
 * useUnreadCount() does: snoozing an unread notification takes it off the badge until it wakes.
 */
export function unreadDelta(before: readonly Notification[], patch: TriagePatch, now: Date = new Date()): number {
  const awake = (until: string | null) => !until || new Date(until).getTime() <= now.getTime();
  const counts = (n: Pick<Notification, 'read_at' | 'cleared_at' | 'snoozed_until'>) => (!n.read_at && !n.cleared_at && awake(n.snoozed_until) ? 1 : 0);
  let delta = 0;
  for (const n of before) delta += counts({ ...n, ...patch }) - counts(n);
  return delta;
}
