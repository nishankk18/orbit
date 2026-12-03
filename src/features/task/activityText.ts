/**
 * The words of a task's activity feed, and the shape of the feed itself. Events come from the
 * events table: `created` carries { title, parent_id, assignee_ids, status_id }, `updated` carries
 * { field: { from, to } } (custom fields as "custom.<id>", the description as { changed: true }),
 * and `commented`, `attached`, `linked`, `unlinked` carry their own small payloads.
 *
 * Sentences start lower-case: the feed puts the actor's name in front ("Sam Lee" + "assigned Alex").
 * Everything here is pure; lookups come in so the module never touches React or the network.
 */
import { formatNumber } from '../../engine/fields';
import { dayKeyOf, formatDayKey, formatMinutes, formatTime, parseDayKey, todayKey } from '../../lib/dates';
import { describeRecurrence } from '../../lib/recurrence';
import { PRIORITIES, type ActivityEvent, type CustomField, type Recurrence, type StatusCategory } from '../../lib/types';

type Lookup<T> = { get(id: string): T | undefined };

export type ActivityLookups = {
  /** The viewer's zone, for timed dates. */
  tz: string;
  now?: Date;
  /** The viewer, who reads "you" rather than their own name. */
  me?: string | null;
  statuses: Lookup<{ name: string; category: StatusCategory }>;
  people: Lookup<{ display_name: string }>;
  lists: Lookup<{ name: string }>;
  tags: Lookup<{ name: string }>;
  fields: Lookup<CustomField>;
  groups?: Lookup<{ name: string }>;
  /** Titles of other tasks: parents and dependencies. */
  tasks?: Lookup<{ title: string }>;
};

export type EventLike = Pick<ActivityEvent, 'verb' | 'changes' | 'actor_id'>;

type Change = { from?: unknown; to?: unknown };

// ---------------------------------------------------------------------------------------------
// Small formatting helpers
// ---------------------------------------------------------------------------------------------

function isChange(v: unknown): v is Change {
  return !!v && typeof v === 'object' && !Array.isArray(v) && ('from' in v || 'to' in v);
}

function blank(v: unknown): boolean {
  return v == null || v === '' || (Array.isArray(v) && v.length === 0);
}

function idsOf(v: unknown): string[] {
  return Array.isArray(v) ? v.map(String) : [];
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

function clip(text: string, max = 60): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

const quote = (text: string) => `“${clip(text)}”`;

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** "A", "A and B", "A, B and C", "A, B and 3 others". */
export function listOf(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  if (items.length === 3) return `${items[0]}, ${items[1]} and ${items[2]}`;
  return `${items[0]}, ${items[1]} and ${items.length - 2} others`;
}

/** Phrases joined into one sentence; past `max`, the tail is summarised. */
export function joinPhrases(phrases: readonly string[], max = 4): string {
  if (phrases.length <= 1) return phrases[0] ?? '';
  if (phrases.length > max) {
    const shown = phrases.slice(0, max - 1);
    return `${shown.join(', ')} and made ${plural(phrases.length - shown.length, 'other change')}`;
  }
  return `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]}`;
}

function personName(id: string, l: ActivityLookups, actorId: string | null): string {
  if (actorId && id === actorId) return l.me && id === l.me ? 'yourself' : 'themselves';
  if (l.me && id === l.me) return 'you';
  return l.people.get(id)?.display_name || 'a former member';
}

/** All-day dates are stored at UTC midnight; a change without its all-day flag is read by that. */
function looksAllDay(iso: string): boolean {
  return /T00:00(:00(\.0+)?)?(Z|[+-]00(:?00)?)$/.test(iso);
}

/** Absolute, never "Tomorrow": the sentence is read long after it was true. */
function formatWhen(iso: string, allDay: boolean, l: ActivityLookups): string {
  const key = dayKeyOf(iso, allDay, l.tz);
  if (!key) return '';
  const thisYear = parseDayKey(todayKey(l.tz, l.now ?? new Date())).y;
  const label = formatDayKey(key, { year: parseDayKey(key).y !== thisYear });
  return allDay ? label : `${label} at ${formatTime(iso, l.tz)}`;
}

// ---------------------------------------------------------------------------------------------
// Built-in fields
// ---------------------------------------------------------------------------------------------

const isClosed = (category: StatusCategory | undefined) => category === 'done' || category === 'closed';

function statusPhrase(c: Change, l: ActivityLookups): string | null {
  if (c.to == null) return c.from == null ? null : 'cleared the status';
  const to = l.statuses.get(String(c.to));
  if (!to) return 'changed the status';
  const from = c.from == null ? undefined : l.statuses.get(String(c.from));
  if (isClosed(to.category) && !isClosed(from?.category)) return to.category === 'closed' ? 'closed this task' : 'completed this task';
  if (c.from == null) return `set status to ${to.name}`;
  if (!from) return `changed status to ${to.name}`;
  return `changed status from ${from.name} to ${to.name}`;
}

function priorityLabel(p: number): string {
  return PRIORITIES.find((x) => x.value === p)?.label ?? 'None';
}

function priorityPhrase(c: Change): string | null {
  const to = Number(c.to) || 0;
  const from = Number(c.from) || 0;
  if (!to) return from ? 'removed the priority' : null;
  if (!from) return `set priority to ${priorityLabel(to)}`;
  return `changed priority to ${priorityLabel(to)}`;
}

function datePhrase(label: string, c: Change, allDay: Change | undefined, l: ActivityLookups): string | null {
  const from = typeof c.from === 'string' ? c.from : null;
  const to = typeof c.to === 'string' ? c.to : null;
  const allDayOf = (iso: string, side: 'from' | 'to') => (typeof allDay?.[side] === 'boolean' ? (allDay[side] as boolean) : looksAllDay(iso));
  if (!to) return from ? `removed the ${label}` : null;
  const toText = formatWhen(to, allDayOf(to, 'to'), l);
  if (!from) return `set the ${label} to ${toText}`;
  const fromText = formatWhen(from, allDayOf(from, 'from'), l);
  if (fromText === toText) return null;
  return `changed the ${label} from ${fromText} to ${toText}`;
}

function numberPhrase(label: string, c: Change, format: (n: number) => string): string | null {
  const from = typeof c.from === 'number' ? c.from : c.from == null ? null : Number(c.from);
  const to = typeof c.to === 'number' ? c.to : c.to == null ? null : Number(c.to);
  if (to == null || Number.isNaN(to)) return from == null ? null : `removed the ${label}`;
  if (from == null || Number.isNaN(from)) return `set the ${label} to ${format(to)}`;
  return `changed the ${label} from ${format(from)} to ${format(to)}`;
}

function recurrencePhrase(c: Change): string | null {
  const from = (c.from ?? null) as Recurrence | null;
  const to = (c.to ?? null) as Recurrence | null;
  if (!to) return from ? 'stopped this task repeating' : null;
  const text = lowerFirst(describeRecurrence(to));
  if (!from) return `set this task to repeat ${text}`;
  // Completing a repeating task flags it as spawned; that is bookkeeping, not a change of rule.
  if (stable({ ...from, spawned: undefined }) === stable({ ...to, spawned: undefined })) return null;
  return `changed the repeat to ${text}`;
}

function diffIds(c: Change): { added: string[]; removed: string[] } {
  const from = idsOf(c.from);
  const to = idsOf(c.to);
  return { added: to.filter((x) => !from.includes(x)), removed: from.filter((x) => !to.includes(x)) };
}

function assigneePhrases(c: Change, l: ActivityLookups, actorId: string | null): string[] {
  const { added, removed } = diffIds(c);
  const out: string[] = [];
  if (added.length) out.push(`assigned ${listOf(added.map((id) => personName(id, l, actorId)))}`);
  if (removed.length) out.push(`unassigned ${listOf(removed.map((id) => personName(id, l, actorId)))}`);
  return out;
}

function tagPhrases(c: Change, l: ActivityLookups): string[] {
  const { added, removed } = diffIds(c);
  const names = (ids: string[]) => listOf(ids.map((id) => l.tags.get(id)?.name ?? 'a deleted tag'));
  const out: string[] = [];
  if (added.length) out.push(`added ${added.length === 1 ? 'tag' : 'tags'} ${names(added)}`);
  if (removed.length) out.push(`removed ${removed.length === 1 ? 'tag' : 'tags'} ${names(removed)}`);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Custom fields
// ---------------------------------------------------------------------------------------------

function customValueText(field: CustomField, v: unknown, l: ActivityLookups): string {
  if (blank(v)) return '';
  switch (field.type) {
    case 'dropdown':
      return field.config.options?.find((o) => o.id === v)?.label ?? 'a removed option';
    case 'number':
    case 'currency':
    case 'percent':
    case 'progress':
      return typeof v === 'number' ? formatNumber(v, field) : String(v);
    case 'rating':
      return typeof v === 'number' && v > 0 ? `${v}/${field.config.max ?? 5}` : '';
    case 'date': {
      const d = v as { at?: unknown; allDay?: unknown };
      return typeof d?.at === 'string' ? formatWhen(d.at, d.allDay !== false, l) : '';
    }
    case 'location':
      return clip(String((v as { address?: unknown })?.address ?? ''), 40);
    default:
      return typeof v === 'string' || typeof v === 'number' ? clip(String(v), 40) : '';
  }
}

function customPhrases(fieldId: string, c: Change, l: ActivityLookups, actorId: string | null): string[] {
  const field = l.fields.get(fieldId);
  if (!field) return ['updated a custom field'];
  const name = field.name;
  switch (field.type) {
    case 'formula':
    case 'rollup':
      return [];
    case 'long_text':
      return [blank(c.to) ? `cleared ${name}` : `updated ${name}`];
    case 'checkbox':
      return [c.to ? `checked ${name}` : `unchecked ${name}`];
    case 'people':
    case 'labels': {
      const { added, removed } = diffIds(c);
      const label = (id: string) => (field.type === 'people' ? personName(id, l, actorId) : (field.config.options?.find((o) => o.id === id)?.label ?? 'a removed option'));
      const out: string[] = [];
      if (added.length) out.push(`added ${listOf(added.map(label))} to ${name}`);
      if (removed.length) out.push(`removed ${listOf(removed.map(label))} from ${name}`);
      return out;
    }
    case 'relationship':
    case 'files': {
      const { added, removed } = diffIds(c);
      const noun = field.type === 'files' ? 'file' : 'task';
      const out: string[] = [];
      if (added.length) out.push(`added ${plural(added.length, noun)} to ${name}`);
      if (removed.length) out.push(`removed ${plural(removed.length, noun)} from ${name}`);
      return out;
    }
  }
  const from = customValueText(field, c.from, l);
  const to = customValueText(field, c.to, l);
  if (!to) return from ? [`cleared ${name}`] : [];
  if (!from) return [`set ${name} to ${to}`];
  if (from === to) return [];
  // Free text reads badly as "from … to …"; the new value is what matters.
  if (['text', 'url', 'email', 'phone', 'location'].includes(field.type)) return [`changed ${name} to ${to}`];
  return [`changed ${name} from ${from} to ${to}`];
}

// ---------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------

/** Display order: what happened to the task as a whole first, the description last. */
const ORDER = ['deleted_at', 'archived_at', 'status_id', 'title', 'list_id', 'group_id', 'parent_id', 'assignee_ids', 'priority', 'due_at', 'start_at', 'estimate_min', 'points', 'tag_ids', 'recurrence'];

/** Phrases for an `updated` change set. */
export function changePhrases(changes: Record<string, unknown>, l: ActivityLookups, actorId: string | null = null): string[] {
  const out: string[] = [];
  const get = (k: string): Change | undefined => (isChange(changes[k]) ? (changes[k] as Change) : undefined);
  const movedList = !!get('list_id');

  for (const key of ORDER) {
    const c = get(key);
    if (!c) continue;
    switch (key) {
      case 'deleted_at':
        out.push(c.to ? 'moved this task to Trash' : 'restored this task');
        break;
      case 'archived_at':
        out.push(c.to ? 'archived this task' : 'unarchived this task');
        break;
      case 'status_id': {
        // A move between workflows remaps the status to the same-named one there: not news.
        if (movedList && c.from != null && c.to != null) {
          const from = l.statuses.get(String(c.from))?.name;
          const to = l.statuses.get(String(c.to))?.name;
          if (from && to && from.toLowerCase() === to.toLowerCase()) break;
        }
        const p = statusPhrase(c, l);
        if (p) out.push(p);
        break;
      }
      case 'title': {
        const to = typeof c.to === 'string' ? c.to.trim() : '';
        out.push(to ? `renamed the task to ${quote(to)}` : 'renamed the task');
        break;
      }
      case 'list_id': {
        const name = c.to ? l.lists.get(String(c.to))?.name : undefined;
        out.push(name ? `moved this task to ${name}` : 'moved this task to another list');
        break;
      }
      case 'group_id': {
        // Moving lists drops the group on its own; that is not news.
        if (c.to == null) {
          if (c.from != null && !movedList) out.push('removed this task from its group');
          break;
        }
        const name = l.groups?.get(String(c.to))?.name;
        out.push(name ? `moved this task to the ${name} group` : 'moved this task to another group');
        break;
      }
      case 'parent_id': {
        if (c.to == null) {
          if (c.from != null && !movedList) out.push('made this a standalone task');
          break;
        }
        const title = l.tasks?.get(String(c.to))?.title;
        if (c.from == null) out.push(title ? `made this a subtask of ${quote(title)}` : 'made this a subtask');
        else out.push(title ? `moved this subtask under ${quote(title)}` : 'moved this subtask to another task');
        break;
      }
      case 'assignee_ids':
        out.push(...assigneePhrases(c, l, actorId));
        break;
      case 'priority': {
        const p = priorityPhrase(c);
        if (p) out.push(p);
        break;
      }
      case 'due_at':
      case 'start_at': {
        const p = datePhrase(key === 'due_at' ? 'due date' : 'start date', c, get(key === 'due_at' ? 'due_all_day' : 'start_all_day'), l);
        if (p) out.push(p);
        break;
      }
      case 'estimate_min': {
        const p = numberPhrase('time estimate', c, (n) => formatMinutes(n));
        if (p) out.push(p);
        break;
      }
      case 'points': {
        const p = numberPhrase('points', c, (n) => String(Math.round(n * 100) / 100));
        if (p) out.push(p);
        break;
      }
      case 'tag_ids':
        out.push(...tagPhrases(c, l));
        break;
      case 'recurrence': {
        const p = recurrencePhrase(c);
        if (p) out.push(p);
        break;
      }
    }
  }

  for (const key of Object.keys(changes)) {
    if (!key.startsWith('custom.')) continue;
    const c = get(key);
    if (c) out.push(...customPhrases(key.slice('custom.'.length), c, l, actorId));
  }

  if ('description' in changes) out.push('updated the description');
  return [...new Set(out)];
}

/** Phrases for one event of any verb. */
export function eventPhrases(event: EventLike, l: ActivityLookups): string[] {
  const c = (event.changes ?? {}) as Record<string, unknown>;
  switch (event.verb) {
    case 'created': {
      const out = [c.parent_id ? 'created this subtask' : 'created this task'];
      const assignees = idsOf(c.assignee_ids);
      if (assignees.length) out.push(`assigned ${listOf(assignees.map((id) => personName(id, l, event.actor_id)))}`);
      return out;
    }
    case 'updated':
      return changePhrases(c, l, event.actor_id);
    case 'commented':
      return [c.parent_id ? 'replied to a comment' : 'commented'];
    case 'approval_requested':
      return [`asked ${listOf(idsOf(c.user_ids).map((id) => personName(id, l, event.actor_id)))} to approve this`];
    case 'approved':
      return [typeof c.excerpt === 'string' && c.excerpt ? `approved this: ${quote(c.excerpt)}` : 'approved this'];
    case 'changes_requested':
      return [typeof c.excerpt === 'string' && c.excerpt ? `requested changes: ${quote(c.excerpt)}` : 'requested changes'];
    case 'attached':
      return [typeof c.name === 'string' && c.name ? `attached ${clip(c.name, 80)}` : 'attached a file'];
    case 'submitted':
      return [typeof c.form === 'string' && c.form ? `recorded a response to the form ${quote(c.form)}` : 'recorded a form response'];
    case 'linked':
    case 'unlinked': {
      // On the blocking task the event names the task that waits (to_task_id); on the waiting
      // task it names the blocker (from_task_id).
      const waiting = typeof c.to_task_id !== 'string' && typeof c.from_task_id === 'string';
      const otherId = waiting ? c.from_task_id : c.to_task_id;
      const title = typeof otherId === 'string' ? l.tasks?.get(otherId)?.title : undefined;
      const blocks = c.kind === 'blocks';
      if (event.verb === 'linked') {
        if (blocks) return [title ? `marked this as ${waiting ? 'waiting on' : 'blocking'} ${quote(title)}` : 'added a dependency'];
        return [title ? `linked ${quote(title)}` : 'linked a related task'];
      }
      if (blocks) return [title ? `removed the dependency ${waiting ? 'on' : 'with'} ${quote(title)}` : 'removed a dependency'];
      return [title ? `unlinked ${quote(title)}` : 'removed a link'];
    }
    default:
      return [];
  }
}

/** One event as a sentence, or null when nothing in it is worth showing. */
export function describeEvent(event: EventLike, l: ActivityLookups): string | null {
  return joinPhrases(eventPhrases(event, l)) || null;
}

/**
 * Several events by one person as one sentence. Updates merge into their net effect, so a status
 * flipped To do → In progress → Done reads as one change and a value set then cleared vanishes.
 */
export function describeGroup(events: readonly EventLike[], l: ActivityLookups): string | null {
  const actorId = events[0]?.actor_id ?? null;
  const parts: (string[] | 'updates')[] = [];
  const merged: Record<string, unknown> = {};
  for (const e of events) {
    if (e.verb !== 'updated') {
      parts.push(eventPhrases(e, l));
      continue;
    }
    if (!parts.includes('updates')) parts.push('updates');
    for (const [k, v] of Object.entries(e.changes ?? {})) {
      const prev = merged[k];
      if (isChange(v) && isChange(prev)) merged[k] = { from: prev.from, to: v.to };
      else merged[k] = v;
    }
  }
  for (const [k, v] of Object.entries(merged)) {
    if (isChange(v) && stable(v.from) === stable(v.to)) delete merged[k];
  }
  const phrases = parts.flatMap((p) => (p === 'updates' ? changePhrases(merged, l, actorId) : p));
  return joinPhrases([...new Set(phrases)]) || null;
}

// ---------------------------------------------------------------------------------------------
// Threads and the feed
// ---------------------------------------------------------------------------------------------

export type ThreadComment = { id: string; parent_id: string | null; created_at: string; deleted_at: string | null };
export type Thread<C extends ThreadComment> = { root: C; replies: C[] };

const timeOf = (iso: string) => Date.parse(iso) || 0;

/**
 * Comments as threads in time order. Replies to replies join their root's thread. Deleted replies
 * disappear; a deleted comment stays (as "deleted") only while it heads replies people can read.
 */
export function buildThreads<C extends ThreadComment>(comments: readonly C[]): Thread<C>[] {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const rootOf = (c: C): C => {
    let cur = c;
    const seen = new Set<string>([c.id]);
    while (cur.parent_id && byId.has(cur.parent_id)) {
      // A cycle (bad data) has no root; each of its comments stands alone instead of showing up
      // in two threads.
      if (seen.has(cur.parent_id)) return c;
      cur = byId.get(cur.parent_id)!;
      seen.add(cur.id);
    }
    return cur;
  };
  const threads = new Map<string, Thread<C>>();
  const sorted = [...comments].sort((a, b) => timeOf(a.created_at) - timeOf(b.created_at));
  for (const c of sorted) {
    const root = rootOf(c);
    let t = threads.get(root.id);
    if (!t) {
      t = { root, replies: [] };
      threads.set(root.id, t);
    }
    if (c !== root) t.replies.push(c);
  }
  const out: Thread<C>[] = [];
  for (const t of threads.values()) {
    const replies = t.replies.filter((r) => !r.deleted_at);
    if (t.root.deleted_at && !replies.length) continue;
    out.push({ root: t.root, replies });
  }
  return out.sort((a, b) => timeOf(a.root.created_at) - timeOf(b.root.created_at));
}

export type FeedEntry<C extends ThreadComment> =
  | { kind: 'events'; key: string; at: string; actorId: string | null; events: ActivityEvent[] }
  | { kind: 'thread'; key: string; at: string; thread: Thread<C> };

/** How close together one person's events must be to share a line. */
export const GROUP_WINDOW_MS = 5 * 60_000;

/**
 * Events and comment threads in time order, oldest first. Comments already show as threads, so
 * their `commented` events are left out. Consecutive events by the same person within the window
 * (measured from the first) collapse into one entry.
 */
export function buildFeed<C extends ThreadComment>(events: readonly ActivityEvent[], threads: readonly Thread<C>[], windowMs = GROUP_WINDOW_MS): FeedEntry<C>[] {
  type Item = { t: number; seq: number } & ({ event: ActivityEvent } | { thread: Thread<C> });
  const items: Item[] = [];
  let seq = 0;
  for (const event of events) if (event.verb !== 'commented') items.push({ t: timeOf(event.created_at), seq: seq++, event });
  for (const thread of threads) items.push({ t: timeOf(thread.root.created_at), seq: seq++, thread });
  items.sort((a, b) => a.t - b.t || a.seq - b.seq);

  const out: FeedEntry<C>[] = [];
  let group: Extract<FeedEntry<C>, { kind: 'events' }> | null = null;
  let groupStart = 0;
  for (const item of items) {
    if ('thread' in item) {
      group = null;
      out.push({ kind: 'thread', key: `c:${item.thread.root.id}`, at: item.thread.root.created_at, thread: item.thread });
      continue;
    }
    const e = item.event;
    if (group && group.actorId === e.actor_id && item.t - groupStart <= windowMs) {
      group.events.push(e);
      group.at = e.created_at;
      continue;
    }
    group = { kind: 'events', key: `e:${e.id}`, at: e.created_at, actorId: e.actor_id, events: [e] };
    groupStart = item.t;
    out.push(group);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Reactions
// ---------------------------------------------------------------------------------------------

export type ReactionGroup = { emoji: string; users: string[]; mine: boolean };

/** Reactions as chips: one per emoji, in the order each was first used, with who used it. */
export function groupReactions(reactions: readonly { emoji: string; user_id: string; created_at: string }[], me: string | null): ReactionGroup[] {
  const sorted = [...reactions].sort((a, b) => timeOf(a.created_at) - timeOf(b.created_at));
  const groups = new Map<string, ReactionGroup>();
  for (const r of sorted) {
    let g = groups.get(r.emoji);
    if (!g) {
      g = { emoji: r.emoji, users: [], mine: false };
      groups.set(r.emoji, g);
    }
    if (g.users.includes(r.user_id)) continue;
    g.users.push(r.user_id);
    if (r.user_id === me) g.mine = true;
  }
  return [...groups.values()];
}
