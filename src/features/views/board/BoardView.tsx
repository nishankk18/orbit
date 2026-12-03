/**
 * Board view: one Kanban column per group (status by default), cards you drag to reorder or to
 * move between columns, inline add at the foot of every column. Columns virtualise their cards,
 * so a column of five thousand tasks scrolls like one of five.
 */
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { extractClosestEdge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { updateTasks } from '../../../data/mutations';
import { inversePatch, type TaskPatch } from '../../../data/reconcile';
import type { EngineContext } from '../../../engine/context';
import { BUILTIN_FIELDS, NONE_KEY, type FieldDef } from '../../../engine/fields';
import type { RowModel } from '../../../engine/pipeline';
import { cn } from '../../../lib/cn';
import { useSelection } from '../../../stores/selection';
import { useUndo } from '../../../stores/undo';
import { EmptyState } from '../../../ui/misc';
import { useFieldEnv, type FieldEnv } from '../../fields/env';
import { useOpenTask } from '../../task/open';
import { InlineAdd, useLocalSet } from '../common';
import type { ViewProps } from '../types';
import { BoardColumn, COLUMN_WIDTH, type ActiveDrag, type ColumnScroller } from './BoardColumn';
import type { TaskDragData } from './BoardCard';
import { cardFields, columnAccepts, hasColumns, keyboardMove, moveCard, planDrop, rangeBetween, subtaskCounts, withBoardColumns, type DropTarget, type Move, type NavKey } from './boardModel';

const STATUS_FIELD = BUILTIN_FIELDS.get('status')!;

const NAV_KEYS: Record<string, NavKey> = {
  ArrowUp: 'up',
  k: 'up',
  ArrowDown: 'down',
  j: 'down',
  ArrowLeft: 'left',
  h: 'left',
  ArrowRight: 'right',
  l: 'right',
  Home: 'first',
  End: 'last',
};

const MOVE_KEYS: Record<string, 'up' | 'down' | 'left' | 'right'> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

const sortedHint = () => toast('This board is sorted', { id: 'board-sorted', description: 'Remove the sort to put cards in your own order.' });

/** Write the moves, batching identical patches, and register one Undo for the whole drop. */
async function applyMoves(moves: Move[], undoLabel: string | null) {
  const batches = new Map<string, { patch: TaskPatch; moves: Move[] }>();
  for (const m of moves) {
    const k = JSON.stringify(m.patch);
    const b = batches.get(k) ?? { patch: m.patch, moves: [] };
    b.moves.push(m);
    batches.set(k, b);
  }
  // Each card dropped at its own rank is its own write; one failure toast instead of one per card.
  const silent = batches.size > 1;
  const results = await Promise.all(
    [...batches.values()].map(async (b) => ((await updateTasks(b.moves.map((m) => m.task.id), b.patch, { silent })) ? b.moves : [])),
  );
  const done = results.flat();
  if (silent && done.length < moves.length) {
    const failed = moves.length - done.length;
    toast.error(failed === 1 ? 'One task could not be moved.' : `${failed} tasks could not be moved.`, { description: 'They are back where they were. Please try again.' });
  }
  if (!undoLabel || !done.length) return;
  const inverse = new Map<string, { patch: TaskPatch; ids: string[] }>();
  for (const m of done) {
    const patch = inversePatch(m.task, m.patch);
    const k = JSON.stringify(patch);
    const g = inverse.get(k) ?? { patch, ids: [] };
    g.ids.push(m.task.id);
    inverse.set(k, g);
  }
  useUndo.getState().push(undoLabel, () => Promise.all([...inverse.values()].map((g) => updateTasks(g.ids, g.patch, { silent: true }))));
}

function BoardSkeleton() {
  return (
    <div role="status" className="flex h-full gap-2.5 overflow-hidden px-3 py-3 md:px-4" aria-busy="true">
      <span className="sr-only">Loading board</span>
      {[4, 2, 3, 1].map((n, i) => (
        <div key={i} aria-hidden className="flex shrink-0 flex-col gap-1.5 rounded-xl bg-subtle p-2 dark:bg-sidebar" style={{ width: COLUMN_WIDTH }}>
          <div className="mx-1 mt-1.5 mb-2 h-4 w-24 rounded bg-muted motion-safe:animate-pulse" />
          {Array.from({ length: n }, (_, j) => (
            <div key={j} className="h-[76px] rounded-lg border border-line bg-panel motion-safe:animate-pulse" />
          ))}
        </div>
      ))}
    </div>
  );
}

type Latest = {
  board: RowModel;
  ctx: EngineContext;
  manual: boolean;
  nav: string[][];
  order: string[];
  env: FieldEnv;
  accepts: (key: string) => boolean;
  open: (id: string | null) => void;
};

/** A card the keyboard just moved: focus follows it to wherever it lands once the board updates. */
type PendingFocus = { id: string; key: string; from: { col: number; row: number }; board: RowModel; at: number };

export default function BoardView({ view, config, setConfig, model, ctx, tasks, listIds, defaultListId, loading }: ViewProps) {
  const env = useFieldEnv();
  const open = useOpenTask();
  const hintId = useId();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const scrollers = useRef(new Map<string, ColumnScroller>());
  const pendingFocus = useRef<PendingFocus | null>(null);
  const [collapsed, toggleCollapsed] = useLocalSet(`collapsed.${view.id}`);
  const [adding, setAdding] = useState<string | null>(null);
  const [active, setActive] = useState<{ id: string; key: string } | null>(null);
  const [drag, setDrag] = useState<ActiveDrag | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const manual = !config.sorts?.length;

  // Ungrouped boards (or ones grouped by a field that cannot split tasks) get status columns.
  const statusKeys = useMemo(() => {
    if (hasColumns(model)) return [];
    const ids = new Set<string>();
    for (const l of listIds) for (const s of env.statusesForList(l)) ids.add(s.id);
    return [...ids];
  }, [model, listIds, env]);
  const board = useMemo(() => withBoardColumns(model, ctx, statusKeys), [model, ctx, statusKeys]);
  const field: FieldDef = board.groupField ?? STATUS_FIELD;

  // A list column also needs edit rights on that list: the move or the new task lands in it.
  const accepts = useCallback((key: string) => columnAccepts(field, key) && (field.type !== 'list' || env.perm(key) >= 3), [field, env]);

  const fields = useMemo(() => cardFields(config.columns, field, ctx), [config.columns, field, ctx]);
  const subtasks = useMemo(() => subtaskCounts(tasks), [tasks]);

  // Card ids per column as the keyboard sees them (collapsed columns have none).
  const nav = useMemo(() => board.groups.map((g) => (collapsed.has(g.key) ? [] : g.rows.map((r) => r.task.id))), [board, collapsed]);
  const order = useMemo(() => nav.flat(), [nav]);

  const tabStop = useMemo(() => {
    if (active) {
      const col = board.groups.findIndex((g) => g.key === active.key);
      if (col >= 0 && nav[col]!.includes(active.id)) return active;
    }
    const col = nav.findIndex((ids) => ids.length > 0);
    return col >= 0 ? { id: nav[col]![0]!, key: board.groups[col]!.key } : null;
  }, [active, board, nav]);

  // Status columns that are always empty because done and closed tasks are filtered out.
  const doneHidden = useMemo(() => {
    const out = new Set<string>();
    if (config.showClosed || field.type !== 'status') return out;
    for (const g of board.groups) {
      const c = g.key === NONE_KEY ? undefined : ctx.statuses.get(g.key)?.category;
      if (c === 'done' || c === 'closed') out.add(g.key);
    }
    return out;
  }, [config.showClosed, field, board, ctx]);

  // Which list a task added in each column goes to (null: nobody here can add to it, or a task
  // added there would vanish at once because the column's done tasks are hidden).
  const addLists = useMemo(() => {
    const out = new Map<string, string | null>();
    const editable = (l: string | null | undefined): l is string => !!l && env.perm(l) >= 3;
    const fallback = editable(defaultListId) ? defaultListId : (listIds.find(editable) ?? null);
    for (const g of board.groups) {
      let listId: string | null | undefined = fallback;
      if (field.type === 'list') listId = g.key;
      // A section belongs to one list; the server would drop it from a task created elsewhere.
      else if (field.type === 'group' && g.key !== NONE_KEY) listId = ctx.groups.get(g.key)?.list_id;
      // Status columns can come from different workflows; add to a list that has this status.
      else if (field.type === 'status') listId = listIds.find((l) => editable(l) && env.statusesForList(l).some((s) => s.id === g.key)) ?? fallback;
      out.set(g.key, accepts(g.key) && !doneHidden.has(g.key) && editable(listId) ? listId : null);
    }
    return out;
  }, [board, field, ctx, listIds, defaultListId, env, accepts, doneHidden]);

  const latest = useRef<Latest | null>(null);
  useLayoutEffect(() => {
    latest.current = { board, ctx, manual, nav, order, env, accepts, open };
  });

  const register = useCallback((key: string, scroller: ColumnScroller | null) => {
    if (scroller) scrollers.current.set(key, scroller);
    else scrollers.current.delete(key);
  }, []);

  const onCardFocus = useCallback((id: string, key: string) => setActive({ id, key }), []);

  const onCardClick = useCallback((e: React.MouseEvent, id: string, key: string) => {
    setActive({ id, key });
    const sel = useSelection.getState();
    if (e.metaKey || e.ctrlKey) return sel.toggle(id);
    if (e.shiftKey) {
      const range = sel.anchor && latest.current ? rangeBetween(latest.current.order, sel.anchor, id) : null;
      return range ? sel.set(range, sel.anchor) : sel.toggle(id);
    }
    latest.current?.open(id);
  }, []);

  const onShowDone = useCallback(() => setConfig({ ...config, showClosed: true }), [setConfig, config]);

  /** Plan a move of `ids` into `toKey` (at `target`, or the end) against the latest board, and write it. */
  const commitMove = useCallback((ids: readonly string[], fromKey: string, toKey: string, target: DropTarget): Move[] => {
    const now = latest.current;
    if (!now || !now.accepts(toKey)) return [];
    const { board, ctx, manual, env } = now;
    const { moves, label } = planDrop({
      board,
      ctx,
      ids,
      fromKey,
      toKey,
      target,
      manual,
      tz: env.tz,
      canEdit: (task) => env.perm(task.list_id) >= 3,
      statusesFor: env.statusesForList,
      statusById: env.statusById,
    });
    if (moves.length) void applyMoves(moves, label);
    return moves;
  }, []);

  const skeleton = loading && !tasks.length;
  const columnsShown = !skeleton && board.groups.length > 0;

  // Drag and drop: reorder within a column, move across columns, or (via the sidebar) to a list.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    return combine(
      autoScrollForElements({ element: el, canScroll: ({ source }) => source.data.type === 'task' }),
      monitorForElements({
        canMonitor: ({ source }) => source.data.type === 'task',
        onDragStart: ({ source }) => {
          const data = source.data as TaskDragData;
          setDrag({ ids: new Set(data.ids?.length ? data.ids : [data.id]), from: data.groupKey });
        },
        onDrop: ({ source, location }) => {
          setDrag(null);
          const data = source.data as TaskDragData;
          const target = location.current.dropTargets[0]?.data;
          if (!target || (target.type !== 'board-card' && target.type !== 'board-column')) return;
          const ids = data.ids?.length ? data.ids : [data.id];
          const onCard = target.type === 'board-card';
          const toKey = target.groupKey as string;
          const moves = commitMove(ids, data.groupKey, toKey, onCard ? { id: target.id as string, edge: extractClosestEdge(target) === 'top' ? 'top' : 'bottom' } : null);
          // Reordering a sorted board does nothing; say why instead of failing silently. Dropping a
          // card back on itself is not an attempt to reorder.
          if (!moves.length && !latest.current?.manual && onCard && toKey === data.groupKey && !ids.includes(target.id as string)) sortedHint();
        },
      }),
    );
  }, [columnsShown, commitMove]);

  /** Move keyboard focus to a card, scrolling its column (virtualised) until it is rendered. */
  const focusCard = useCallback((col: number, row: number) => {
    const now = latest.current;
    const group = now?.board.groups[col];
    const id = now?.nav[col]?.[row];
    if (!group || !id) return;
    setActive({ id, key: group.key });
    scrollers.current.get(group.key)?.scrollToIndex(row, { align: 'auto' });
    const selector = `[data-card-id="${CSS.escape(id)}"][data-group-key="${CSS.escape(group.key)}"]`;
    let tries = 0;
    const attempt = () => {
      const card = scrollerRef.current?.querySelector<HTMLElement>(selector);
      if (card) {
        card.focus({ preventScroll: true });
        card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else if (++tries < 10) requestAnimationFrame(attempt);
    };
    requestAnimationFrame(attempt);
  }, []);

  // After a keyboard move the optimistic write rebuilds the board: follow the card to where it
  // landed (its column may differ from the one asked for when a workflow maps the status), or,
  // when it left the view (moved to a hidden done status), stay at the same place in its old column.
  useEffect(() => {
    const want = pendingFocus.current;
    if (!want || want.board === board) return;
    pendingFocus.current = null;
    // Never pull focus back from somewhere the person has since gone (an input, a menu), or long
    // after the move when this board change is something else entirely.
    const focused = document.activeElement;
    if (performance.now() - want.at > 2000 || (focused && focused !== document.body && !focused.closest('[data-card-id]'))) return;
    let col = board.groups.findIndex((g) => g.key === want.key);
    let row = col >= 0 ? nav[col]!.indexOf(want.id) : -1;
    if (row < 0) {
      col = nav.findIndex((ids) => ids.includes(want.id));
      row = col >= 0 ? nav[col]!.indexOf(want.id) : -1;
    }
    if (row >= 0) {
      const group = board.groups[col]!;
      setAnnouncement(`${group.label}, ${row + 1} of ${nav[col]!.length}`);
      focusCard(col, row);
      return;
    }
    const left = nav[want.from.col] ?? [];
    setAnnouncement('Moved out of view');
    if (left.length) focusCard(want.from.col, Math.min(want.from.row, left.length - 1));
  }, [board, nav, focusCard]);

  function moveWithKeyboard(id: string, col: number, row: number, dir: 'up' | 'down' | 'left' | 'right') {
    if (!manual && (dir === 'up' || dir === 'down')) return sortedHint();
    const sel = useSelection.getState().ids;
    const ids = sel.has(id) && sel.size > 1 ? [...sel] : [id];
    const step = keyboardMove(nav, { col, row }, new Set(ids), dir, (c) => !collapsed.has(board.groups[c]!.key) && accepts(board.groups[c]!.key));
    if (!step) return;
    const fromKey = board.groups[col]!.key;
    const toKey = board.groups[step.col]!.key;
    pendingFocus.current = { id, key: toKey, from: { col, row }, board, at: performance.now() };
    if (!commitMove(ids, fromKey, toKey, step.target).length) {
      pendingFocus.current = null;
      setAnnouncement(env.perm(board.groups[col]!.rows[row]?.task.list_id) < 3 ? 'You can view this task but not move it' : 'This task cannot move there');
    }
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const el = e.target as HTMLElement;
    const id = el.dataset.cardId;
    const key = el.dataset.groupKey;
    // Only when a card itself has focus: pickers, menus and inputs inside it keep their keys.
    if (!id || key === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    const col = board.groups.findIndex((g) => g.key === key);
    const row = col >= 0 ? nav[col]!.indexOf(id) : -1;
    const dir = e.shiftKey ? MOVE_KEYS[e.key] : undefined;
    if (dir) {
      e.preventDefault();
      if (row >= 0) moveWithKeyboard(id, col, row, dir);
      return;
    }
    const nk = NAV_KEYS[e.key];
    if (nk) {
      e.preventDefault();
      if (row < 0) return;
      const next = moveCard(
        nav.map((ids) => ids.length),
        { col, row },
        nk,
      );
      if (next) focusCard(next.col, next.row);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      open(id);
    } else if (e.key === 'x' || e.key === ' ') {
      e.preventDefault();
      useSelection.getState().toggle(id);
    } else if (e.key === 'Escape') {
      useSelection.getState().clear();
    }
  }

  if (skeleton) return <BoardSkeleton />;

  if (!columnsShown) {
    const canAdd = !!defaultListId && env.perm(defaultListId) >= 3;
    return (
      <div className="h-full overflow-auto">
        {tasks.length ? (
          <EmptyState title="No matching tasks">No tasks match the current search and filters.</EmptyState>
        ) : (
          <EmptyState
            title="No tasks yet"
            action={
              canAdd ? (
                <div className="w-72 max-w-[calc(100vw-2rem)]">
                  <InlineAdd listId={defaultListId} onDone={() => undefined} autoFocus={false} placeholder="Add your first task and press Enter" />
                </div>
              ) : undefined
            }
          >
            Type a task name with a date or person, like “Send the proposal friday @me”.
          </EmptyState>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <p id={hintId} className="sr-only">
        Enter opens the task. F2 renames it. X selects it. Arrow keys move between cards and columns. Shift with an arrow key moves the card.
      </p>
      <div aria-live="polite" className="sr-only">
        {announcement}
      </div>
      {board.total === 0 && tasks.length > 0 && (
        <div className="border-b border-line bg-subtle px-4 py-2 text-[13px] text-ink-3" role="status">
          No tasks match the current search and filters.
        </div>
      )}
      <div
        ref={scrollerRef}
        role="region"
        aria-label={`${view.name} board`}
        onKeyDown={onKeyDown}
        className={cn('flex min-h-0 flex-1 gap-2.5 overflow-x-auto overflow-y-hidden py-3 pl-3 md:pl-4', !drag && 'scroll-px-3 max-md:snap-x max-md:snap-mandatory')}
      >
        {board.groups.map((g) => (
          <BoardColumn
            key={g.key}
            group={g}
            field={field}
            ctx={ctx}
            fields={fields}
            showStatus={field.type !== 'status'}
            subtasks={subtasks}
            manual={manual}
            collapsed={collapsed.has(g.key)}
            drag={drag}
            droppable={accepts(g.key)}
            tabStopId={tabStop?.key === g.key ? tabStop.id : null}
            addListId={addLists.get(g.key) ?? null}
            adding={adding === g.key}
            doneHidden={doneHidden.has(g.key)}
            hintId={hintId}
            onCollapse={toggleCollapsed}
            onAdding={setAdding}
            onShowDone={onShowDone}
            onCardClick={onCardClick}
            onCardFocus={onCardFocus}
            register={register}
          />
        ))}
        {/* The right gutter (gap + this) as an element: browsers disagree on end padding in overflowing flex rows. */}
        <div aria-hidden className="w-0.5 shrink-0 md:w-1.5" />
      </div>
    </div>
  );
}
