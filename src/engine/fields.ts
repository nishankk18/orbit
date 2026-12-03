/**
 * The field registry. Built-in task properties (status, assignees, due date, ...) and custom
 * fields share one interface, so filtering, sorting, grouping, columns and editors treat every
 * field the same way.
 */
import { addDays, dayKeyOf, diffDays, formatDayKey, formatMinutes, startOfWeek, todayKey } from '../lib/dates';
import { PRIORITIES, type CustomField, type FieldType, type RollupAggregate, type TaskRow } from '../lib/types';
import { CATEGORY_ORDER, isDone, memberName, statusSortKey, type EngineContext } from './context';
import { compile, evaluate, FormulaError, type FormulaValue } from './formula';

/** How a field behaves in filters, sorting and grouping. */
export type FieldKind = 'text' | 'number' | 'date' | 'option' | 'options' | 'people' | 'boolean' | 'relation';

export type GroupInfo = { key: string; label: string; color?: string; order: string };

export type FieldDef = {
  id: string;
  name: string;
  kind: FieldKind;
  /** The editor/renderer to use: a custom field type or a built-in one. */
  type: FieldType | BuiltinType;
  custom?: CustomField;
  builtin: boolean;
  /** Raw value for filtering and display. */
  get(task: TaskRow, ctx: EngineContext): unknown;
  /** Comparable value; null sorts last. */
  sortValue(task: TaskRow, ctx: EngineContext): string | number | null;
  /** Group keys ('' means empty). Multi-valued fields return several. */
  groupKeys?(task: TaskRow, ctx: EngineContext): string[];
  groupInfo?(key: string, ctx: EngineContext): GroupInfo;
  /** Plain text, for search and CSV export. */
  text(task: TaskRow, ctx: EngineContext): string;
  /** Numeric value for column totals (sum/average). */
  numeric?(task: TaskRow, ctx: EngineContext): number | null;
  editable: boolean;
};

export type BuiltinType =
  | 'title'
  | 'status'
  | 'priority'
  | 'assignees'
  | 'due_at'
  | 'start_at'
  | 'tags'
  | 'estimate'
  | 'time_tracked'
  | 'points'
  | 'created_at'
  | 'updated_at'
  | 'completed_at'
  | 'created_by'
  | 'list'
  | 'group'
  | 'number';

export const NONE_KEY = '';

// ---------------------------------------------------------------------------------------------
// Date buckets for grouping (Overdue / Today / Tomorrow / This week / Next week / Later / No date)
// ---------------------------------------------------------------------------------------------

const DATE_BUCKETS: Record<string, [string, string]> = {
  overdue: ['Overdue', '0'],
  today: ['Today', '1'],
  tomorrow: ['Tomorrow', '2'],
  this_week: ['This week', '3'],
  next_week: ['Next week', '4'],
  later: ['Later', '5'],
  past: ['Earlier', '6'],
};

function dateBucket(iso: string | null, allDay: boolean, done: boolean, ctx: EngineContext): string {
  if (!iso) return NONE_KEY;
  const key = dayKeyOf(iso, allDay, ctx.tz)!;
  const today = todayKey(ctx.tz, ctx.now);
  if (key < today) return done ? 'past' : 'overdue';
  if (key === today) return 'today';
  if (key === addDays(today, 1)) return 'tomorrow';
  const weekStart = startOfWeek(today, ctx.weekStart);
  if (key < addDays(weekStart, 7)) return 'this_week';
  if (key < addDays(weekStart, 14)) return 'next_week';
  return 'later';
}

function dateGroupInfo(key: string): GroupInfo {
  if (key === NONE_KEY) return { key, label: 'No date', order: '9' };
  const [label, order] = DATE_BUCKETS[key] ?? [key, '8'];
  return { key, label, order, color: key === 'overdue' ? '#ef4444' : undefined };
}

const isoSort = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : null);

// ---------------------------------------------------------------------------------------------
// Built-in fields
// ---------------------------------------------------------------------------------------------

function peopleGroupInfo(key: string, ctx: EngineContext): GroupInfo {
  if (key === NONE_KEY) return { key, label: 'Unassigned', order: '~' };
  const m = ctx.members.get(key);
  return { key, label: m?.display_name || 'Former member', color: m?.color ?? undefined, order: (m?.display_name || '~').toLowerCase() };
}

const builtins: FieldDef[] = [
  {
    id: 'title',
    name: 'Task name',
    kind: 'text',
    type: 'title',
    builtin: true,
    editable: true,
    get: (t) => t.title,
    sortValue: (t) => t.title.toLowerCase(),
    text: (t) => t.title,
  },
  {
    id: 'status',
    name: 'Status',
    kind: 'option',
    type: 'status',
    builtin: true,
    editable: true,
    get: (t) => t.status_id,
    sortValue: (t, ctx) => statusSortKey(ctx.statuses.get(t.status_id ?? '')),
    groupKeys: (t) => [t.status_id ?? NONE_KEY],
    groupInfo: (key, ctx) => {
      const s = ctx.statuses.get(key);
      return s ? { key, label: s.name, color: s.color, order: statusSortKey(s) } : { key, label: 'No status', order: '9' };
    },
    text: (t, ctx) => ctx.statuses.get(t.status_id ?? '')?.name ?? '',
  },
  {
    id: 'priority',
    name: 'Priority',
    kind: 'option',
    type: 'priority',
    builtin: true,
    editable: true,
    get: (t) => t.priority,
    sortValue: (t) => (t.priority === 0 ? null : t.priority),
    groupKeys: (t) => [t.priority === 0 ? NONE_KEY : String(t.priority)],
    groupInfo: (key) => {
      const p = PRIORITIES.find((x) => String(x.value) === key);
      return p ? { key, label: p.label, color: p.color, order: String(p.value) } : { key, label: 'No priority', order: '9' };
    },
    text: (t) => PRIORITIES.find((p) => p.value === t.priority)?.label ?? '',
  },
  {
    id: 'assignees',
    name: 'Assignees',
    kind: 'people',
    type: 'assignees',
    builtin: true,
    editable: true,
    get: (t) => t.assignee_ids,
    sortValue: (t, ctx) => (t.assignee_ids.length ? memberName(ctx, t.assignee_ids[0]).toLowerCase() : null),
    groupKeys: (t) => (t.assignee_ids.length ? t.assignee_ids : [NONE_KEY]),
    groupInfo: peopleGroupInfo,
    text: (t, ctx) => t.assignee_ids.map((id) => memberName(ctx, id)).join(', '),
  },
  {
    id: 'due_at',
    name: 'Due date',
    kind: 'date',
    type: 'due_at',
    builtin: true,
    editable: true,
    get: (t) => t.due_at,
    sortValue: (t) => isoSort(t.due_at),
    groupKeys: (t, ctx) => [dateBucket(t.due_at, t.due_all_day, isDone(t), ctx)],
    groupInfo: dateGroupInfo,
    text: (t, ctx) => (t.due_at ? dayKeyOf(t.due_at, t.due_all_day, ctx.tz)! : ''),
  },
  {
    id: 'start_at',
    name: 'Start date',
    kind: 'date',
    type: 'start_at',
    builtin: true,
    editable: true,
    get: (t) => t.start_at,
    sortValue: (t) => isoSort(t.start_at),
    groupKeys: (t, ctx) => [dateBucket(t.start_at, t.start_all_day, false, ctx)],
    groupInfo: dateGroupInfo,
    text: (t, ctx) => (t.start_at ? dayKeyOf(t.start_at, t.start_all_day, ctx.tz)! : ''),
  },
  {
    id: 'tags',
    name: 'Tags',
    kind: 'options',
    type: 'tags',
    builtin: true,
    editable: true,
    get: (t) => t.tag_ids,
    sortValue: (t, ctx) => (t.tag_ids.length ? (ctx.tags.get(t.tag_ids[0]!)?.name ?? '').toLowerCase() : null),
    groupKeys: (t) => (t.tag_ids.length ? t.tag_ids : [NONE_KEY]),
    groupInfo: (key, ctx) => {
      const tag = ctx.tags.get(key);
      return tag ? { key, label: tag.name, color: tag.color, order: tag.name.toLowerCase() } : { key, label: 'No tags', order: '~' };
    },
    text: (t, ctx) => t.tag_ids.map((id) => ctx.tags.get(id)?.name ?? '').join(', '),
  },
  {
    id: 'estimate',
    name: 'Time estimate',
    kind: 'number',
    type: 'estimate',
    builtin: true,
    editable: true,
    get: (t) => t.estimate_min,
    sortValue: (t) => t.estimate_min,
    numeric: (t) => t.estimate_min,
    text: (t) => formatMinutes(t.estimate_min),
  },
  {
    id: 'time_tracked',
    name: 'Time tracked',
    kind: 'number',
    type: 'time_tracked',
    builtin: true,
    editable: false,
    // Zero reads as empty, so "Count" and "is empty" treat untracked tasks alike.
    get: (t) => t.time_tracked_min || null,
    sortValue: (t) => t.time_tracked_min || null,
    numeric: (t) => t.time_tracked_min || null,
    text: (t) => formatMinutes(t.time_tracked_min || null),
  },
  {
    id: 'points',
    name: 'Sprint points',
    kind: 'number',
    type: 'points',
    builtin: true,
    editable: true,
    get: (t) => (t.points == null ? null : Number(t.points)),
    sortValue: (t) => (t.points == null ? null : Number(t.points)),
    numeric: (t) => (t.points == null ? null : Number(t.points)),
    groupKeys: (t) => [t.points == null ? NONE_KEY : String(Number(t.points))],
    groupInfo: (key) => (key === NONE_KEY ? { key, label: 'No points', order: '~' } : { key, label: `${key} pts`, order: key.padStart(8, '0') }),
    text: (t) => (t.points == null ? '' : String(Number(t.points))),
  },
  {
    id: 'created_at',
    name: 'Date created',
    kind: 'date',
    type: 'created_at',
    builtin: true,
    editable: false,
    get: (t) => t.created_at,
    sortValue: (t) => isoSort(t.created_at),
    text: (t) => t.created_at.slice(0, 10),
  },
  {
    id: 'updated_at',
    name: 'Date updated',
    kind: 'date',
    type: 'updated_at',
    builtin: true,
    editable: false,
    get: (t) => t.updated_at,
    sortValue: (t) => isoSort(t.updated_at),
    text: (t) => t.updated_at.slice(0, 10),
  },
  {
    id: 'completed_at',
    name: 'Date closed',
    kind: 'date',
    type: 'completed_at',
    builtin: true,
    editable: false,
    get: (t) => t.completed_at,
    sortValue: (t) => isoSort(t.completed_at),
    text: (t) => t.completed_at?.slice(0, 10) ?? '',
  },
  {
    id: 'created_by',
    name: 'Created by',
    kind: 'people',
    type: 'created_by',
    builtin: true,
    editable: false,
    get: (t) => (t.created_by ? [t.created_by] : []),
    sortValue: (t, ctx) => memberName(ctx, t.created_by).toLowerCase() || null,
    groupKeys: (t) => [t.created_by ?? NONE_KEY],
    groupInfo: peopleGroupInfo,
    text: (t, ctx) => memberName(ctx, t.created_by),
  },
  {
    id: 'list',
    name: 'List',
    kind: 'option',
    type: 'list',
    builtin: true,
    editable: true,
    get: (t) => t.list_id,
    sortValue: (t, ctx) => (ctx.nodes.get(t.list_id)?.name ?? '').toLowerCase(),
    groupKeys: (t) => [t.list_id],
    groupInfo: (key, ctx) => {
      const n = ctx.nodes.get(key);
      const path = n ? [...n.ancestor_ids.map((a) => ctx.nodes.get(a)?.rank ?? ''), n.rank].join('/') : '~';
      return { key, label: n?.name ?? 'Unknown list', color: n?.color ?? undefined, order: path };
    },
    text: (t, ctx) => ctx.nodes.get(t.list_id)?.name ?? '',
  },
  {
    id: 'group',
    name: 'Group',
    kind: 'option',
    type: 'group',
    builtin: true,
    editable: true,
    get: (t) => t.group_id,
    sortValue: (t, ctx) => ctx.groups.get(t.group_id ?? '')?.rank ?? null,
    groupKeys: (t) => [t.group_id ?? NONE_KEY],
    groupInfo: (key, ctx) => {
      const g = ctx.groups.get(key);
      return g ? { key, label: g.name, color: g.color, order: g.rank } : { key, label: 'No group', order: '~' };
    },
    text: (t, ctx) => ctx.groups.get(t.group_id ?? '')?.name ?? '',
  },
  {
    id: 'number',
    name: 'Task ID',
    kind: 'number',
    type: 'number',
    builtin: true,
    editable: false,
    get: (t) => t.number,
    sortValue: (t) => t.number,
    text: (t) => String(t.number),
  },
];

export const BUILTIN_FIELDS: ReadonlyMap<string, FieldDef> = new Map(builtins.map((f) => [f.id, f]));

// ---------------------------------------------------------------------------------------------
// Custom fields
// ---------------------------------------------------------------------------------------------

const KIND_OF: Record<FieldType, FieldKind> = {
  text: 'text',
  long_text: 'text',
  url: 'text',
  email: 'text',
  phone: 'text',
  location: 'text',
  number: 'number',
  currency: 'number',
  percent: 'number',
  rating: 'number',
  progress: 'number',
  date: 'date',
  dropdown: 'option',
  labels: 'options',
  people: 'people',
  checkbox: 'boolean',
  relationship: 'relation',
  files: 'relation',
  formula: 'number',
  rollup: 'number',
};

export type DateValue = { at: string; allDay?: boolean };

function readDate(v: unknown): DateValue | null {
  if (v && typeof v === 'object' && typeof (v as DateValue).at === 'string') return v as DateValue;
  return null;
}

export function formatNumber(value: number | null | undefined, field: CustomField | undefined): string {
  if (value == null || Number.isNaN(value)) return '';
  const type = field?.type;
  const decimals = field?.config.decimals ?? (type === 'currency' ? 2 : undefined);
  const format = type === 'formula' || type === 'rollup' ? field?.config.format : undefined;
  if (type === 'currency' || format === 'currency') {
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: field?.config.currency || 'USD',
        maximumFractionDigits: decimals ?? 2,
        minimumFractionDigits: decimals === 0 ? 0 : undefined,
      }).format(value);
    } catch {
      return value.toFixed(2);
    }
  }
  if (type === 'percent' || type === 'progress' || format === 'percent') return `${round(value, decimals ?? 1)}%`;
  return String(round(value, decimals ?? 2));
}

function round(n: number, d: number): number {
  const p = 10 ** d;
  return Math.round(n * p) / p;
}

/** Computes a formula field for one task, following references (and detecting cycles). */
export function formulaValue(field: CustomField, task: TaskRow, ctx: EngineContext, stack: string[] = []): FormulaValue {
  const expression = field.config.expression ?? '';
  if (!expression.trim()) return null;
  if (stack.includes(field.id)) return null;
  const ast = compile(expression);
  if (ast instanceof FormulaError) return null;
  try {
    return evaluate(ast, (ref) => refValue(ref, task, ctx, [...stack, field.id]), ctx.now);
  } catch {
    return null;
  }
}

function refValue(ref: string, task: TaskRow, ctx: EngineContext, stack: string[]): FormulaValue {
  const custom = ctx.fields.get(ref);
  if (custom) {
    if (custom.type === 'formula') return formulaValue(custom, task, ctx, stack);
    if (custom.type === 'rollup') return toFormula(rollupValue(custom, task, ctx));
    const v = task.custom[custom.id];
    if (custom.type === 'date') {
      const d = readDate(v);
      return d ? new Date(d.at) : null;
    }
    if (custom.type === 'dropdown') return custom.config.options?.find((o) => o.id === v)?.label ?? null;
    if (custom.type === 'labels' || custom.type === 'people' || custom.type === 'relationship') {
      return Array.isArray(v) ? v.length : 0;
    }
    if (custom.type === 'location') return (v as { address?: string } | undefined)?.address ?? null;
    return (v as FormulaValue) ?? null;
  }
  switch (ref) {
    case 'title':
      return task.title;
    case 'status':
      return ctx.statuses.get(task.status_id ?? '')?.name ?? null;
    case 'priority':
      return task.priority || null;
    case 'due_at':
      return task.due_at ? new Date(task.due_at) : null;
    case 'start_at':
      return task.start_at ? new Date(task.start_at) : null;
    case 'created_at':
      return new Date(task.created_at);
    case 'completed_at':
      return task.completed_at ? new Date(task.completed_at) : null;
    case 'estimate':
      return task.estimate_min;
    case 'points':
      return task.points == null ? null : Number(task.points);
    case 'assignees':
      return task.assignee_ids.length;
    case 'done':
      return isDone(task);
    default:
      return null;
  }
}

function toFormula(v: number | string | null): FormulaValue {
  return v;
}

/** Combine a field across the tasks a relationship field links to. */
export function rollupValue(field: CustomField, task: TaskRow, ctx: EngineContext): number | string | null {
  const relId = field.config.relationship_field;
  const agg: RollupAggregate = field.config.aggregate ?? 'count';
  if (!relId) return null;
  const ids = task.custom[relId];
  const related = (Array.isArray(ids) ? ids : []).map((id) => ctx.tasksById.get(String(id))).filter((t): t is TaskRow => !!t && !t.deleted_at);
  if (agg === 'count') return related.length;
  if (agg === 'percent_done') return related.length ? Math.round((related.filter(isDone).length / related.length) * 100) : null;
  const target = field.config.target_field ? getField(field.config.target_field, ctx) : null;
  if (!target) return null;
  if (agg === 'list') return related.map((t) => target.text(t, ctx)).filter(Boolean).join(', ');
  const nums = related.map((t) => (target.numeric ? target.numeric(t, ctx) : Number(target.sortValue(t, ctx)))).filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  if (!nums.length) return null;
  switch (agg) {
    case 'sum':
      return nums.reduce((s, n) => s + n, 0);
    case 'avg':
      return nums.reduce((s, n) => s + n, 0) / nums.length;
    case 'min':
      return Math.min(...nums);
    case 'max':
      return Math.max(...nums);
  }
  return null;
}

const customCache = new WeakMap<CustomField, FieldDef>();

export function customFieldDef(field: CustomField): FieldDef {
  const hit = customCache.get(field);
  if (hit) return hit;
  const id = field.id;
  const kind: FieldKind =
    field.type === 'formula' || field.type === 'rollup'
      ? field.config.format === 'text' || field.config.aggregate === 'list'
        ? 'text'
        : field.config.format === 'date'
          ? 'date'
          : 'number'
      : KIND_OF[field.type];
  const raw = (t: TaskRow) => t.custom[id];
  const options = field.config.options ?? [];

  const def: FieldDef = {
    id,
    name: field.name,
    kind,
    type: field.type,
    custom: field,
    builtin: false,
    editable: !['formula', 'rollup'].includes(field.type),
    get(t, ctx) {
      if (field.type === 'formula') return formulaValue(field, t, ctx);
      if (field.type === 'rollup') return rollupValue(field, t, ctx);
      return raw(t) ?? null;
    },
    sortValue(t, ctx) {
      const v = def.get(t, ctx);
      if (v == null || v === '') return null;
      switch (field.type) {
        case 'dropdown': {
          const i = options.findIndex((o) => o.id === v);
          return i < 0 ? null : i;
        }
        case 'labels':
        case 'people':
        case 'relationship':
          return Array.isArray(v) && v.length ? (field.type === 'people' ? memberName(ctx, String(v[0])).toLowerCase() : v.length) : null;
        case 'checkbox':
          return v ? 1 : 0;
        case 'date': {
          const d = readDate(v);
          return d ? new Date(d.at).getTime() : null;
        }
        case 'location':
          return ((v as { address?: string }).address ?? '').toLowerCase();
      }
      if (v instanceof Date) return v.getTime();
      if (typeof v === 'number') return v;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return String(v).toLowerCase();
    },
    numeric(t, ctx) {
      const v = def.get(t, ctx);
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    },
    text(t, ctx) {
      const v = def.get(t, ctx);
      if (v == null) return '';
      switch (field.type) {
        case 'dropdown':
          return options.find((o) => o.id === v)?.label ?? '';
        case 'labels':
          return (Array.isArray(v) ? v : []).map((x) => options.find((o) => o.id === x)?.label ?? '').filter(Boolean).join(', ');
        case 'people':
          return (Array.isArray(v) ? v : []).map((x) => memberName(ctx, String(x))).join(', ');
        case 'relationship':
          return (Array.isArray(v) ? v : []).map((x) => ctx.tasksById.get(String(x))?.title ?? '').filter(Boolean).join(', ');
        case 'checkbox':
          return v ? 'Yes' : 'No';
        case 'date': {
          const d = readDate(v);
          return d ? (dayKeyOf(d.at, d.allDay ?? true, ctx.tz) ?? '') : '';
        }
        case 'location':
          return (v as { address?: string }).address ?? '';
      }
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      if (typeof v === 'number') return formatNumber(v, field);
      if (typeof v === 'boolean') return v ? 'Yes' : 'No';
      return String(v);
    },
  };

  if (field.type === 'dropdown') {
    def.groupKeys = (t) => [typeof raw(t) === 'string' ? (raw(t) as string) : NONE_KEY];
    def.groupInfo = (key) => {
      const i = options.findIndex((o) => o.id === key);
      const o = options[i];
      return o ? { key, label: o.label, color: o.color, order: String(i).padStart(4, '0') } : { key, label: `No ${field.name}`, order: '~' };
    };
  } else if (field.type === 'labels') {
    def.groupKeys = (t) => {
      const v = raw(t);
      return Array.isArray(v) && v.length ? v.map(String) : [NONE_KEY];
    };
    def.groupInfo = (key) => {
      const i = options.findIndex((o) => o.id === key);
      const o = options[i];
      return o ? { key, label: o.label, color: o.color, order: String(i).padStart(4, '0') } : { key, label: `No ${field.name}`, order: '~' };
    };
  } else if (field.type === 'people') {
    def.groupKeys = (t) => {
      const v = raw(t);
      return Array.isArray(v) && v.length ? v.map(String) : [NONE_KEY];
    };
    def.groupInfo = peopleGroupInfo;
  } else if (field.type === 'checkbox') {
    def.groupKeys = (t) => [raw(t) ? 'true' : 'false'];
    def.groupInfo = (key) => ({ key, label: key === 'true' ? field.name : `Not ${field.name.toLowerCase()}`, order: key === 'true' ? '0' : '1' });
  } else if (field.type === 'rating') {
    def.groupKeys = (t) => [typeof raw(t) === 'number' ? String(raw(t)) : NONE_KEY];
    def.groupInfo = (key) => (key === NONE_KEY ? { key, label: 'Not rated', order: '~' } : { key, label: '★'.repeat(Number(key)) || '0', order: String(9 - Number(key)) });
  } else if (field.type === 'date') {
    def.groupKeys = (t, ctx) => {
      const d = readDate(raw(t));
      return [d ? dateBucket(d.at, d.allDay ?? true, false, ctx) : NONE_KEY];
    };
    def.groupInfo = dateGroupInfo;
  } else if (field.type === 'text' || field.type === 'email' || field.type === 'url' || field.type === 'phone') {
    def.groupKeys = (t) => [typeof raw(t) === 'string' && raw(t) ? (raw(t) as string) : NONE_KEY];
    def.groupInfo = (key) => (key === NONE_KEY ? { key, label: `No ${field.name}`, order: '~' } : { key, label: key, order: key.toLowerCase() });
  }

  customCache.set(field, def);
  return def;
}

export function getField(id: string, ctx: EngineContext): FieldDef | null {
  const builtin = BUILTIN_FIELDS.get(id);
  if (builtin) return builtin;
  const custom = ctx.fields.get(id);
  return custom ? customFieldDef(custom) : null;
}

/** The fields that apply to a set of lists: built-ins plus custom fields scoped to any of them. */
export function fieldsForScope(listIds: readonly string[], ctx: EngineContext): FieldDef[] {
  const ancestry = new Set<string>();
  for (const id of listIds) {
    const n = ctx.nodes.get(id);
    if (!n) continue;
    ancestry.add(n.id);
    n.ancestor_ids.forEach((a) => ancestry.add(a));
  }
  const custom = [...ctx.fields.values()]
    .filter((f) => f.scope_id === null || ancestry.has(f.scope_id))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.name.localeCompare(b.name)))
    .map(customFieldDef);
  return [...builtins, ...custom];
}

export const GROUPABLE_BUILTINS = ['status', 'priority', 'assignees', 'due_at', 'start_at', 'tags', 'list', 'group', 'points', 'created_by'];

export function isGroupable(field: FieldDef): boolean {
  return !!field.groupKeys;
}

export function daysBetween(a: string, b: string, tz: string): number {
  return diffDays(dayKeyOf(a, true, tz)!, dayKeyOf(b, true, tz)!);
}

export function dateLabelOfKey(key: string): string {
  return formatDayKey(key);
}

export { CATEGORY_ORDER };
