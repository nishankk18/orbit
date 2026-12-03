/**
 * View filters: nested AND/OR groups of rules. Each field kind has its own operators; values are
 * plain JSON so a saved view's filter round-trips through Postgres unchanged.
 */
import { addDays, addMonths, dayKeyOf, startOfMonth, startOfWeek, todayKey, type DayKey } from '../lib/dates';
import type { FilterGroup, FilterRule, TaskRow } from '../lib/types';
import { isDone, type EngineContext } from './context';
import { getField, type FieldDef, type FieldKind } from './fields';

export type OperatorDef = { id: string; label: string; input: 'none' | 'text' | 'number' | 'date' | 'option' | 'options' | 'people' };

export const OPERATORS: Record<FieldKind, OperatorDef[]> = {
  text: [
    { id: 'contains', label: 'contains', input: 'text' },
    { id: 'not_contains', label: 'does not contain', input: 'text' },
    { id: 'is', label: 'is', input: 'text' },
    { id: 'is_not', label: 'is not', input: 'text' },
    { id: 'is_set', label: 'is set', input: 'none' },
    { id: 'is_not_set', label: 'is empty', input: 'none' },
  ],
  number: [
    { id: 'eq', label: '=', input: 'number' },
    { id: 'neq', label: '≠', input: 'number' },
    { id: 'gt', label: '>', input: 'number' },
    { id: 'gte', label: '≥', input: 'number' },
    { id: 'lt', label: '<', input: 'number' },
    { id: 'lte', label: '≤', input: 'number' },
    { id: 'is_set', label: 'is set', input: 'none' },
    { id: 'is_not_set', label: 'is empty', input: 'none' },
  ],
  date: [
    { id: 'overdue', label: 'is overdue', input: 'none' },
    { id: 'today', label: 'is today', input: 'none' },
    { id: 'tomorrow', label: 'is tomorrow', input: 'none' },
    { id: 'yesterday', label: 'was yesterday', input: 'none' },
    { id: 'this_week', label: 'is this week', input: 'none' },
    { id: 'next_week', label: 'is next week', input: 'none' },
    { id: 'last_week', label: 'was last week', input: 'none' },
    { id: 'next_7_days', label: 'is in the next 7 days', input: 'none' },
    { id: 'last_7_days', label: 'was in the last 7 days', input: 'none' },
    { id: 'this_month', label: 'is this month', input: 'none' },
    { id: 'on', label: 'is on', input: 'date' },
    { id: 'before', label: 'is before', input: 'date' },
    { id: 'after', label: 'is after', input: 'date' },
    { id: 'is_set', label: 'is set', input: 'none' },
    { id: 'is_not_set', label: 'is empty', input: 'none' },
  ],
  option: [
    { id: 'any_of', label: 'is', input: 'options' },
    { id: 'none_of', label: 'is not', input: 'options' },
    { id: 'is_set', label: 'is set', input: 'none' },
    { id: 'is_not_set', label: 'is empty', input: 'none' },
  ],
  options: [
    { id: 'has_any', label: 'has any of', input: 'options' },
    { id: 'has_all', label: 'has all of', input: 'options' },
    { id: 'has_none', label: 'has none of', input: 'options' },
    { id: 'is_set', label: 'is set', input: 'none' },
    { id: 'is_not_set', label: 'is empty', input: 'none' },
  ],
  people: [
    { id: 'has_any', label: 'includes', input: 'people' },
    { id: 'has_none', label: 'does not include', input: 'people' },
    { id: 'has_all', label: 'includes all of', input: 'people' },
    { id: 'is_set', label: 'is set', input: 'none' },
    { id: 'is_not_set', label: 'is empty', input: 'none' },
  ],
  boolean: [
    { id: 'is_true', label: 'is checked', input: 'none' },
    { id: 'is_false', label: 'is not checked', input: 'none' },
  ],
  relation: [
    { id: 'is_set', label: 'is set', input: 'none' },
    { id: 'is_not_set', label: 'is empty', input: 'none' },
  ],
};

export function operatorsFor(field: FieldDef): OperatorDef[] {
  return OPERATORS[field.kind];
}

export function defaultOperator(field: FieldDef): string {
  return OPERATORS[field.kind][0]!.id;
}

/** "Me" in people filters always means whoever is looking at the view. */
export const ME = '@me';

function asArray(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (v === null || v === undefined || v === '') return [];
  return [String(v)];
}

function dayOf(field: FieldDef, task: TaskRow, ctx: EngineContext): DayKey | null {
  const v = field.get(task, ctx);
  if (v == null) return null;
  if (field.id === 'due_at') return dayKeyOf(task.due_at, task.due_all_day, ctx.tz);
  if (field.id === 'start_at') return dayKeyOf(task.start_at, task.start_all_day, ctx.tz);
  if (v instanceof Date) return dayKeyOf(v.toISOString(), false, ctx.tz);
  if (typeof v === 'string') return dayKeyOf(v, false, ctx.tz);
  if (typeof v === 'object' && v && 'at' in v) {
    const d = v as { at: string; allDay?: boolean };
    return dayKeyOf(d.at, d.allDay ?? true, ctx.tz);
  }
  return null;
}

function matchDate(op: string, day: DayKey | null, value: unknown, task: TaskRow, field: FieldDef, ctx: EngineContext): boolean {
  if (op === 'is_set') return day !== null;
  if (op === 'is_not_set') return day === null;
  if (day === null) return false;
  const today = todayKey(ctx.tz, ctx.now);
  const week = startOfWeek(today, ctx.weekStart);
  switch (op) {
    case 'overdue': {
      if (isDone(task)) return false;
      if (field.id === 'due_at' && task.due_at && !task.due_all_day) return new Date(task.due_at).getTime() < ctx.now.getTime();
      return day < today;
    }
    case 'today':
      return day === today;
    case 'tomorrow':
      return day === addDays(today, 1);
    case 'yesterday':
      return day === addDays(today, -1);
    case 'this_week':
      return day >= week && day < addDays(week, 7);
    case 'next_week':
      return day >= addDays(week, 7) && day < addDays(week, 14);
    case 'last_week':
      return day >= addDays(week, -7) && day < week;
    case 'next_7_days':
      return day >= today && day <= addDays(today, 7);
    case 'last_7_days':
      return day <= today && day >= addDays(today, -7);
    case 'this_month':
      return day >= startOfMonth(today) && day < addMonths(startOfMonth(today), 1);
    case 'on':
      return typeof value === 'string' && day === value;
    case 'before':
      return typeof value === 'string' && day < value;
    case 'after':
      return typeof value === 'string' && day > value;
  }
  return true;
}

export function matchRule(rule: FilterRule, task: TaskRow, ctx: EngineContext): boolean {
  const field = getField(rule.field, ctx);
  if (!field) return true;
  const op = rule.op;

  if (field.kind === 'date') return matchDate(op, dayOf(field, task, ctx), rule.value, task, field, ctx);

  const raw = field.get(task, ctx);
  const empty = raw === null || raw === undefined || raw === '' || (Array.isArray(raw) && raw.length === 0) || (field.id === 'priority' && raw === 0);
  if (op === 'is_set') return !empty;
  if (op === 'is_not_set') return empty;

  switch (field.kind) {
    case 'text': {
      const text = field.text(task, ctx).toLowerCase();
      const needle = String(rule.value ?? '').toLowerCase();
      if (!needle) return true;
      if (op === 'contains') return text.includes(needle);
      if (op === 'not_contains') return !text.includes(needle);
      if (op === 'is') return text === needle;
      if (op === 'is_not') return text !== needle;
      return true;
    }
    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(raw);
      const v = Number(rule.value);
      if (rule.value === '' || rule.value == null || Number.isNaN(v)) return true;
      if (empty || Number.isNaN(n)) return op === 'neq';
      switch (op) {
        case 'eq':
          return n === v;
        case 'neq':
          return n !== v;
        case 'gt':
          return n > v;
        case 'gte':
          return n >= v;
        case 'lt':
          return n < v;
        case 'lte':
          return n <= v;
      }
      return true;
    }
    case 'option': {
      const wanted = asArray(rule.value);
      if (!wanted.length) return true;
      const have = String(raw ?? '');
      const hit = wanted.includes(have);
      return op === 'none_of' ? !hit : hit;
    }
    case 'options':
    case 'people': {
      const wanted = asArray(rule.value).map((v) => (v === ME ? (ctx.me ?? '') : v));
      if (!wanted.length) return true;
      const have = new Set(asArray(raw));
      if (op === 'has_any') return wanted.some((w) => have.has(w));
      if (op === 'has_all') return wanted.every((w) => have.has(w));
      if (op === 'has_none') return !wanted.some((w) => have.has(w));
      return true;
    }
    case 'boolean':
      return op === 'is_true' ? !!raw : !raw;
    case 'relation':
      return true;
  }
}

export function matchGroup(group: FilterGroup | undefined, task: TaskRow, ctx: EngineContext): boolean {
  if (!group || group.rules.length === 0) return true;
  const test = (r: FilterRule | FilterGroup) => (r.kind === 'group' ? matchGroup(r, task, ctx) : matchRule(r, task, ctx));
  return group.join === 'and' ? group.rules.every(test) : group.rules.some(test);
}

export function countRules(group: FilterGroup | undefined): number {
  if (!group) return 0;
  return group.rules.reduce((n, r) => n + (r.kind === 'group' ? countRules(r) : 1), 0);
}

let seq = 0;
export function newId(prefix = 'f'): string {
  seq += 1;
  return `${prefix}${Date.now().toString(36)}${seq.toString(36)}`;
}

export function emptyFilter(): FilterGroup {
  return { kind: 'group', id: newId('g'), join: 'and', rules: [] };
}
