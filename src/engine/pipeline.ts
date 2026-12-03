/**
 * One pipeline for every view: filter → sort → group → nest subtasks. List, Board, Table,
 * Calendar, Gantt and Workload all render the RowModel this produces, so a filter or a sort means
 * the same thing everywhere.
 */
import { compareRank } from '../lib/rank';
import type { SortRule, TaskRow, ViewConfig } from '../lib/types';
import { isDone, type EngineContext } from './context';
import { getField, NONE_KEY, type FieldDef, type GroupInfo } from './fields';
import { matchGroup } from './filter';

export type RowNode = {
  task: TaskRow;
  depth: number;
  children: RowNode[];
  /** False for a parent shown only because one of its subtasks matched. */
  matched: boolean;
};

export type GroupModel = GroupInfo & {
  rows: RowNode[];
  /** Tasks in the group, counting nested subtasks. */
  count: number;
};

export type RowModel = {
  groups: GroupModel[];
  /** Every task that made it through, in display order (parents before their subtasks). */
  flat: TaskRow[];
  total: number;
  groupField: FieldDef | null;
};

export type PipelineOptions = {
  /** Free-text search over title and task id, on top of the saved filter. */
  search?: string;
  /** Group keys that must appear even when empty (e.g. every status as a board column). */
  ensureGroups?: string[];
  taskPrefix?: string;
};

// One collator for every comparison: String#localeCompare with options sets one up per call,
// which made sorting 10,000 tasks by a text field take ~10x longer.
const collator = new Intl.Collator(undefined, { numeric: true });

function compareValues(a: string | number | null, b: string | number | null, dir: 'asc' | 'desc'): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const c = typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b));
  return dir === 'asc' ? c : -c;
}

export function makeComparator(sorts: SortRule[] | undefined, ctx: EngineContext): (a: TaskRow, b: TaskRow) => number {
  const rules = (sorts ?? []).map((s) => ({ field: getField(s.field, ctx), dir: s.dir })).filter((r): r is { field: FieldDef; dir: 'asc' | 'desc' } => !!r.field);
  if (!rules.length) return compareRank;
  const cache = new Map<string, (string | number | null)[]>();
  const keyOf = (t: TaskRow) => {
    let k = cache.get(t.id);
    if (!k) {
      k = rules.map((r) => r.field.sortValue(t, ctx));
      cache.set(t.id, k);
    }
    return k;
  };
  return (a, b) => {
    const ka = keyOf(a);
    const kb = keyOf(b);
    for (let i = 0; i < rules.length; i++) {
      const c = compareValues(ka[i]!, kb[i]!, rules[i]!.dir);
      if (c !== 0) return c;
    }
    return compareRank(a, b);
  };
}

function matchesSearch(task: TaskRow, q: string, prefix: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  if (task.title.toLowerCase().includes(needle)) return true;
  const ref = `${prefix}-${task.number}`.toLowerCase();
  return ref === needle || `#${task.number}` === needle || String(task.number) === needle;
}

export function buildRowModel(tasks: readonly TaskRow[], config: ViewConfig, ctx: EngineContext, opts: PipelineOptions = {}): RowModel {
  const showClosed = config.showClosed ?? false;
  const subtaskMode = config.showSubtasks ?? 'nested';
  const search = opts.search?.trim() ?? '';
  const prefix = opts.taskPrefix ?? '';

  const live = tasks.filter((t) => !t.deleted_at && !t.archived_at);
  const byId = new Map(live.map((t) => [t.id, t]));

  const passes = (t: TaskRow) =>
    (showClosed || !isDone(t)) &&
    (!config.meMode || (ctx.me !== null && t.assignee_ids.includes(ctx.me))) &&
    matchGroup(config.filter, t, ctx) &&
    matchesSearch(t, search, prefix);

  const matched = new Set<string>();
  for (const t of live) if (passes(t)) matched.add(t.id);

  const compare = makeComparator(config.sorts, ctx);

  // Which tasks are top-level rows, and which nest under a parent row.
  const childrenOf = new Map<string, TaskRow[]>();
  const roots: TaskRow[] = [];
  if (subtaskMode === 'nested') {
    // A parent shows if it matches or any descendant does.
    const visible = new Set(matched);
    for (const id of matched) {
      let p = byId.get(id)?.parent_id;
      while (p && byId.has(p) && !visible.has(p)) {
        visible.add(p);
        p = byId.get(p)!.parent_id;
      }
    }
    for (const t of live) {
      if (!visible.has(t.id)) continue;
      if (t.parent_id && visible.has(t.parent_id)) {
        const list = childrenOf.get(t.parent_id) ?? [];
        list.push(t);
        childrenOf.set(t.parent_id, list);
      } else roots.push(t);
    }
  } else {
    for (const t of live) {
      if (!matched.has(t.id)) continue;
      if (subtaskMode === 'hidden' && t.parent_id && byId.has(t.parent_id)) continue;
      roots.push(t);
    }
  }

  const toNode = (t: TaskRow, depth: number): RowNode => {
    const kids = (childrenOf.get(t.id) ?? []).sort(compare);
    return { task: t, depth, matched: matched.has(t.id), children: kids.map((k) => toNode(k, depth + 1)) };
  };

  roots.sort(compare);

  const groupField = config.groupBy && config.groupBy !== 'none' ? getField(config.groupBy, ctx) : null;
  const groups = new Map<string, GroupModel>();
  const ensure = (key: string): GroupModel => {
    let g = groups.get(key);
    if (!g) {
      const info = groupField?.groupInfo ? groupField.groupInfo(key, ctx) : { key, label: 'All tasks', order: '0' };
      g = { ...info, rows: [], count: 0 };
      groups.set(key, g);
    }
    return g;
  };

  if (groupField?.groupKeys) {
    for (const k of opts.ensureGroups ?? []) ensure(k);
    for (const t of roots) {
      const keys = groupField.groupKeys(t, ctx);
      for (const k of keys.length ? keys : [NONE_KEY]) ensure(k).rows.push(toNode(t, 0));
    }
  } else {
    const g = ensure('all');
    for (const t of roots) g.rows.push(toNode(t, 0));
  }

  const countNodes = (nodes: RowNode[]): number => nodes.reduce((n, r) => n + 1 + countNodes(r.children), 0);
  const ordered = [...groups.values()].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.label.localeCompare(b.label)));
  for (const g of ordered) g.count = countNodes(g.rows);

  const flat: TaskRow[] = [];
  const seen = new Set<string>();
  const walk = (nodes: RowNode[]) => {
    for (const n of nodes) {
      if (!seen.has(n.task.id)) {
        seen.add(n.task.id);
        flat.push(n.task);
      }
      walk(n.children);
    }
  };
  ordered.forEach((g) => walk(g.rows));

  return { groups: ordered, flat, total: flat.length, groupField };
}

/** Flatten a group's rows for virtualised rendering, honouring collapsed parents. */
export function flattenRows(rows: RowNode[], expanded: (id: string) => boolean): RowNode[] {
  const out: RowNode[] = [];
  const walk = (nodes: RowNode[]) => {
    for (const n of nodes) {
      out.push(n);
      if (n.children.length && expanded(n.task.id)) walk(n.children);
    }
  };
  walk(rows);
  return out;
}

/** Column totals for numeric fields. */
export function aggregate(rows: readonly TaskRow[], field: FieldDef, ctx: EngineContext, fn: 'sum' | 'avg' | 'min' | 'max' | 'count' = 'sum'): number | null {
  if (fn === 'count') return rows.filter((t) => field.get(t, ctx) != null && field.get(t, ctx) !== '').length;
  if (!field.numeric) return null;
  const nums = rows.map((t) => field.numeric!(t, ctx)).filter((n): n is number => n !== null);
  if (!nums.length) return null;
  switch (fn) {
    case 'sum':
      return nums.reduce((s, n) => s + n, 0);
    case 'avg':
      return nums.reduce((s, n) => s + n, 0) / nums.length;
    case 'min':
      return Math.min(...nums);
    case 'max':
      return Math.max(...nums);
  }
}
