/**
 * The board's pure logic: which columns exist, which fields a card shows, where dropped cards land
 * and how the keyboard moves between cards. Kept free of React so it is cheap to test and cheap to
 * run on every render of a ten-thousand-card board.
 */
import type { TaskPatch } from '../../../data/reconcile';
import type { EngineContext } from '../../../engine/context';
import { BUILTIN_FIELDS, getField, NONE_KEY, type FieldDef } from '../../../engine/fields';
import type { GroupModel, RowModel, RowNode } from '../../../engine/pipeline';
import { rankBetween } from '../../../lib/rank';
import type { ColumnSetting, Status, TaskRow } from '../../../lib/types';
import { canDropInGroup, patchForGroupMove } from '../grouping';

/** What a card shows when the view has never chosen its fields. */
export const DEFAULT_CARD_FIELDS: ColumnSetting[] = [{ field: 'assignees' }, { field: 'due_at' }, { field: 'priority' }, { field: 'tags' }];

const countNodes = (nodes: readonly RowNode[]): number => nodes.reduce((n, r) => n + 1 + countNodes(r.children), 0);

/**
 * A board always has columns. When the view is not grouped (or grouped by something that cannot
 * split tasks), regroup the already filtered, searched and sorted rows by `field` instead of
 * rebuilding the model, so the toolbar's search still applies.
 */
export function regroupRows(model: RowModel, field: FieldDef, ctx: EngineContext, ensureKeys: readonly string[]): RowModel {
  const keysOf = field.groupKeys;
  const infoOf = field.groupInfo;
  if (!keysOf || !infoOf) return model;
  const groups = new Map<string, GroupModel>();
  const ensure = (key: string): GroupModel => {
    let g = groups.get(key);
    if (!g) {
      g = { ...infoOf(key, ctx), rows: [], count: 0 };
      groups.set(key, g);
    }
    return g;
  };
  for (const k of ensureKeys) ensure(k);
  // Callers pass an ungrouped or single-valued model, where rows are already in display order. A
  // multi-valued one lists a task under each value; place it once so no column shows it twice.
  const placed = new Set<string>();
  for (const g of model.groups) {
    for (const row of g.rows) {
      if (placed.has(row.task.id)) continue;
      placed.add(row.task.id);
      const keys = keysOf(row.task, ctx);
      for (const k of keys.length ? keys : [NONE_KEY]) ensure(k).rows.push(row);
    }
  }
  const ordered = [...groups.values()].sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : a.label.localeCompare(b.label)));
  const flat: TaskRow[] = [];
  const seen = new Set<string>();
  const walk = (nodes: readonly RowNode[]) => {
    for (const n of nodes) {
      if (!seen.has(n.task.id)) {
        seen.add(n.task.id);
        flat.push(n.task);
      }
      walk(n.children);
    }
  };
  for (const g of ordered) {
    g.count = countNodes(g.rows);
    walk(g.rows);
  }
  return { groups: ordered, flat, total: flat.length, groupField: field };
}

/** Does this model already split tasks into real columns? */
export const hasColumns = (model: RowModel): boolean => !!model.groupField?.groupKeys;

const STATUS_FIELD = BUILTIN_FIELDS.get('status')!;

/** Date buckets a card can be dropped into, shown even when empty so there is somewhere to drop. */
const DATE_DROP_KEYS = ['today', 'tomorrow', NONE_KEY];

/**
 * The model the board renders: status columns when the view is not split by a groupable field,
 * and the droppable date buckets added to a due/start date board.
 */
export function withBoardColumns(model: RowModel, ctx: EngineContext, statusKeys: readonly string[]): RowModel {
  const field = model.groupField;
  if (!hasColumns(model)) return regroupRows(model, STATUS_FIELD, ctx, statusKeys);
  if ((field!.type === 'due_at' || field!.type === 'start_at') && DATE_DROP_KEYS.some((k) => !model.groups.some((g) => g.key === k))) {
    return regroupRows(model, field!, ctx, DATE_DROP_KEYS);
  }
  return model;
}

/**
 * Can a card be dropped or added in this column? Beyond canDropInGroup: a move cannot set a custom
 * date field to a bucket, and "No status" is not a status, so those columns take no cards.
 */
export function columnAccepts(field: FieldDef | null, key: string): boolean {
  if (!canDropInGroup(field, key)) return false;
  if (field?.custom?.type === 'date') return false;
  if (field?.type === 'status' && key === NONE_KEY) return false;
  return true;
}

/**
 * Can this task go into this column? A list section belongs to one list, and the server drops a
 * task's section when it is from another list, so the card would bounce back to "No section".
 */
export function fitsColumn(field: FieldDef | null, key: string, task: TaskRow, ctx: EngineContext): boolean {
  if (field?.type === 'group' && key !== NONE_KEY) return ctx.groups.get(key)?.list_id === task.list_id;
  return true;
}

/**
 * The fields a card renders, in the view's order. The field the board is grouped by is left out
 * when it holds one value: every card in the "High" column has high priority, so the flag is noise.
 * Status is always left out: the column says it, or the card's own status icon does.
 */
export function cardFields(columns: readonly ColumnSetting[] | undefined, groupField: FieldDef | null, ctx: EngineContext): FieldDef[] {
  const out: FieldDef[] = [];
  for (const c of columns ?? DEFAULT_CARD_FIELDS) {
    if (c.hidden) continue;
    const f = getField(c.field, ctx);
    if (!f || f.id === 'title' || f.id === 'status') continue;
    if (groupField && f.id === groupField.id && f.kind === 'option') continue;
    out.push(f);
  }
  return out;
}

/** True when a field has nothing to show on a card. */
export function isEmptyValue(field: FieldDef, value: unknown): boolean {
  if (value == null || value === '' || value === false) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (field.type === 'priority') return value === 0;
  return false;
}

/** Live subtasks per parent, for the card badge. */
export function subtaskCounts(tasks: readonly TaskRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of tasks) if (t.parent_id && !t.deleted_at && !t.archived_at) m.set(t.parent_id, (m.get(t.parent_id) ?? 0) + 1);
  return m;
}

export type DropTarget = { id: string; edge: 'top' | 'bottom' } | null;

/**
 * Ranks for cards dropped into a column, in the order given. `column` is the column's cards in
 * display (rank) order and may still contain the moving cards; `target` is the card dropped on and
 * which half of it, or null to append. `unchanged` is true when the cards would land exactly where
 * they already are, so the caller can skip a pointless write.
 */
export function ranksForDrop(column: readonly { id: string; rank: string }[], moving: readonly string[], target: DropTarget): { ranks: string[]; unchanged: boolean } {
  const isMoving = new Set(moving);
  // Position of every card, and how many cards that stay put come before it (one pass, so a drop
  // of thousands of selected cards into a column of thousands stays linear).
  const at = new Map<string, number>();
  const staying = new Map<string, number>();
  const siblings: { id: string; rank: string }[] = [];
  column.forEach((c, i) => {
    if (!at.has(c.id)) at.set(c.id, i);
    staying.set(c.id, siblings.length);
    if (!isMoving.has(c.id)) siblings.push(c);
  });

  let index = siblings.length;
  if (target && at.has(target.id)) {
    // Works even when the target is itself one of the selected cards being dragged.
    const before = staying.get(target.id)!;
    index = target.edge === 'bottom' && !isMoving.has(target.id) ? before + 1 : before;
  }

  const positions = moving.map((id) => at.get(id) ?? -1);
  const first = positions[0] ?? -1;
  const contiguous = first >= 0 && positions.every((p, k) => p === first + k);
  const unchanged = contiguous && staying.get(column[first]!.id) === index;

  const after = siblings[index]?.rank ?? null;
  let lo = siblings[index - 1]?.rank ?? null;
  const ranks: string[] = [];
  for (let k = 0; k < moving.length; k++) {
    const r = rankBetween(lo, after);
    ranks.push(r);
    lo = r;
  }
  return { ranks, unchanged };
}

/**
 * The client's mirror of private.resolve_status(): a status column may belong to another list's
 * workflow, so a task moved there takes its own list's status with the same name, else the same
 * category, else its first "to do". Doing it here keeps the optimistic card in the right column.
 */
export function resolveStatus(statusId: string, candidates: readonly Status[], statusById: ReadonlyMap<string, Status>): string {
  if (!candidates.length || candidates.some((s) => s.id === statusId)) return statusId;
  const byRank = [...candidates].sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
  const src = statusById.get(statusId);
  if (src) {
    const name = src.name.toLowerCase();
    const sameName = byRank.find((s) => s.name.toLowerCase() === name);
    if (sameName) return sameName.id;
    const sameCategory = byRank.find((s) => s.category === src.category);
    if (sameCategory) return sameCategory.id;
  }
  return (byRank.find((s) => s.category === 'todo') ?? byRank[0]!).id;
}

export type Move = { task: TaskRow; from: string; patch: TaskPatch };

export type DropInput = {
  board: RowModel;
  ctx: EngineContext;
  /** The cards being dragged (the selection, or just the one card). */
  ids: readonly string[];
  /** The column the drag started in. */
  fromKey: string;
  toKey: string;
  target: DropTarget;
  /** No sort applied, so position is the card's rank. */
  manual: boolean;
  tz: string;
  canEdit: (task: TaskRow) => boolean;
  statusesFor: (listId: string) => readonly Status[];
  statusById: ReadonlyMap<string, Status>;
};

/**
 * What a drop means: for every card that may move, the patch that puts it in the target column
 * (and, on a manually ordered board, at the drop point). Returns no moves when nothing changes.
 * The undo label is set only when cards changed column; a reorder is its own undo.
 */
export function planDrop({ board, ctx, ids, fromKey, toKey, target, manual, tz, canEdit, statusesFor, statusById }: DropInput): { moves: Move[]; label: string | null } {
  const field = board.groupField;
  const group = board.groups.find((g) => g.key === toKey);
  if (!group || !columnAccepts(field, toKey)) return { moves: [], label: null };

  // Where each card is leaving from (its first column; the drag's own column for the dragged
  // card, which matters when a multi-valued field puts a card in several columns) and its place
  // in reading order, so selected cards travel in board order whatever order they were picked in.
  const home = new Map<string, { task: TaskRow; key: string; at: number }>();
  let at = 0;
  for (const g of board.groups) {
    for (const r of g.rows) {
      const prev = home.get(r.task.id);
      if (!prev) home.set(r.task.id, { task: r.task, key: g.key, at: at++ });
      else if (g.key === fromKey) prev.key = g.key;
    }
  }

  // The column change each card needs. A card whose value would not change (its list already uses
  // that status under another workflow, say) is left where it is rather than re-ranked against a
  // column it is not joining.
  const regroup = new Map<string, TaskPatch>();
  for (const id of new Set(ids)) {
    const h = home.get(id);
    if (!h || !canEdit(h.task) || !fitsColumn(field, toKey, h.task, ctx)) continue;
    const patch: TaskPatch = { ...patchForGroupMove(field, h.key, toKey, h.task, tz) };
    if (patch.status_id) {
      patch.status_id = resolveStatus(patch.status_id, statusesFor(h.task.list_id), statusById);
      if (patch.status_id === h.task.status_id) delete patch.status_id;
    }
    if (h.key !== toKey && !Object.keys(patch).length) continue;
    regroup.set(id, patch);
  }
  const moving = [...regroup.keys()].sort((a, b) => home.get(a)!.at - home.get(b)!.at);
  if (!moving.length) return { moves: [], label: null };

  const placed = manual ? ranksForDrop(group.rows.map((r) => r.task), moving, target) : null;
  const moves: Move[] = [];
  moving.forEach((id, k) => {
    const { task, key: from } = home.get(id)!;
    const patch = regroup.get(id)!;
    if (placed && !placed.unchanged) patch.rank = placed.ranks[k]!;
    if (Object.keys(patch).length) moves.push({ task, from, patch });
  });
  const crossed = moves.filter((m) => Object.keys(m.patch).some((k) => k !== 'rank')).length;
  const label = !crossed ? null : crossed === 1 ? `Moved to ${group.label}` : `Moved ${crossed} tasks to ${group.label}`;
  return { moves, label };
}

/** Shift-click selection: everything between the anchor and the clicked card in reading order. */
export function rangeBetween(order: readonly string[], anchor: string, id: string): string[] | null {
  const a = order.indexOf(anchor);
  const b = order.indexOf(id);
  if (a < 0 || b < 0) return null;
  return order.slice(Math.min(a, b), Math.max(a, b) + 1);
}

export type CardPos = { col: number; row: number };
export type NavKey = 'up' | 'down' | 'left' | 'right' | 'first' | 'last';

/**
 * Arrow-key movement between cards. `counts` holds the number of cards in each column; empty and
 * collapsed columns (count 0) are skipped when moving sideways, keeping the row where possible.
 */
export function moveCard(counts: readonly number[], pos: CardPos, key: NavKey): CardPos | null {
  const n = counts[pos.col] ?? 0;
  switch (key) {
    case 'up':
      return pos.row > 0 ? { col: pos.col, row: pos.row - 1 } : null;
    case 'down':
      return pos.row < n - 1 ? { col: pos.col, row: pos.row + 1 } : null;
    case 'first':
      return n ? { col: pos.col, row: 0 } : null;
    case 'last':
      return n ? { col: pos.col, row: n - 1 } : null;
    case 'left':
    case 'right': {
      const step = key === 'left' ? -1 : 1;
      for (let c = pos.col + step; c >= 0 && c < counts.length; c += step) {
        const count = counts[c] ?? 0;
        if (count > 0) return { col: c, row: Math.min(pos.row, count - 1) };
      }
      return null;
    }
  }
}

/**
 * Where Shift+Arrow takes the focused card (and the selection travelling with it): past the
 * neighbour above or below that is not moving, or into the next column that can take it, at the
 * same height. `columns` holds the card ids per column as the keyboard sees them.
 */
export function keyboardMove(
  columns: readonly (readonly string[])[],
  pos: CardPos,
  moving: ReadonlySet<string>,
  dir: 'up' | 'down' | 'left' | 'right',
  canEnter: (col: number) => boolean,
): { col: number; target: DropTarget } | null {
  if (dir === 'up' || dir === 'down') {
    const ids = columns[pos.col] ?? [];
    const step = dir === 'up' ? -1 : 1;
    for (let r = pos.row + step; r >= 0 && r < ids.length; r += step) {
      const id = ids[r]!;
      if (!moving.has(id)) return { col: pos.col, target: { id, edge: dir === 'up' ? 'top' : 'bottom' } };
    }
    return null;
  }
  const step = dir === 'left' ? -1 : 1;
  for (let c = pos.col + step; c >= 0 && c < columns.length; c += step) {
    if (!canEnter(c)) continue;
    const staying = columns[c]!.filter((id) => !moving.has(id));
    const at = staying[pos.row];
    return { col: c, target: at ? { id: at, edge: 'top' } : null };
  }
  return null;
}
