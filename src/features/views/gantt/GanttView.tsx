/**
 * Gantt view: the task list on the left and a timeline on the right, sharing one vertical scroll.
 * Drag a bar to reschedule it, its ends to change start or due, across an empty row to give a task
 * dates, and from a bar's dot onto another bar to make that task wait on it. Rows are virtualised
 * and the header, grid and arrows draw only what is on screen, so ten thousand tasks spread over
 * years stay smooth.
 */
import { useVirtualizer } from '@tanstack/react-virtual';
import { CalendarRange, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';

import { updateTasks } from '../../../data/mutations';
import { queryClient } from '../../../data/queryClient';
import type { TaskPatch } from '../../../data/reconcile';
import { addRelation, removeRelation } from '../../../data/taskParts';
import { useRelationsForLists } from '../../../data/tasks';
import { isDone } from '../../../engine/context';
import type { GroupModel } from '../../../engine/pipeline';
import { addDays, diffDays, todayKey, zonedParts, type DayKey } from '../../../lib/dates';
import type { TaskRelation, TaskRow } from '../../../lib/types';
import { useSelection } from '../../../stores/selection';
import { useUndo } from '../../../stores/undo';
import { EmptyState, Spinner } from '../../../ui/misc';
import { useFieldEnv } from '../../fields/env';
import { useOpenTask } from '../../task/open';
import { InlineAdd, useLocalSet } from '../common';
import { defaultsForGroup } from '../grouping';
import type { ViewProps } from '../types';
import { arrowPath, isViolated, STUB, wouldCycle } from './arrows';
import { DependencyArrows, DependencyPopover, type ArrowModel, type Viewport } from './Dependencies';
import { buildItems, firstRows, HEADER_H, indexAtY, itemHeight, itemKey, itemTops, nearestFocusable, nextFocusable, parentRow, ROW_H, type Item } from './layout';
import { applyDrag, createPatch, createSpan, spanDays, spanPatch, spanText, taskProgress, taskSpan, undoLabel, type DragMode, type Span } from './spans';
import { AddCell, fromInside, GroupCell, PaneCorner, paneColumns, PaneResizer, TaskCell, type PaneApi } from './TaskPane';
import { barBox, computeRange, dayAtX, dayX, headerTiers, nowX, PX_PER_DAY, weekendBands, type Zoom } from './geometry';
import { Bar, DIAMOND, GroupSummary, ScheduleHint, TimelineGrid, TimelineHeader, type Band, type BarApi } from './Timeline';
import { useTimelineDrag, type DragKind, type DragPoint, type DragState } from './useTimelineDrag';

const LEFT_DEFAULT = 320;
const LEFT_NARROW = 150;
const LEFT_MIN = 120;
const WIDTH_KEY = 'orbit.gantt.leftWidth';
/** Horizontal scroll is tracked in steps this wide, so scrolling re-renders a few times, not every frame. */
const CHUNK = 256;
const MIN_BAR = 6;
/** Keyboard nudges pile up for this long before they are saved as one change. */
const NUDGE_SAVE_MS = 700;

type TaskItem = Extract<Item, { kind: 'task' }>;
type Held = { id: string; dates: string; span: Span };
type Nudge = { taskId: string; mode: DragMode; delta: number };

const BOX = { diamond: DIAMOND, minWidth: MIN_BAR };

function readWidth(): number | null {
  try {
    const v = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

function storeWidth(v: number | null) {
  try {
    if (v === null) localStorage.removeItem(WIDTH_KEY);
    else localStorage.setItem(WIDTH_KEY, String(Math.round(v)));
  } catch {
    /* private mode: the width just isn't remembered */
  }
}

const datesOf = (t: TaskRow) => `${t.start_at}|${t.start_all_day}|${t.due_at}|${t.due_all_day}`;

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const daysText = (n: number) => (n === 1 ? '1 day' : `${n} days`);

type Fns = Record<string, (...args: never[]) => unknown>;

/** A stable object whose methods always run the latest render's implementation. */
function useStableApi<T extends Fns>(impl: T): T {
  const ref = useRef(impl);
  useLayoutEffect(() => {
    ref.current = impl;
  });
  const [api] = useState(() => {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(impl)) out[key] = (...args: never[]) => ref.current[key]!(...args);
    return out as T;
  });
  return api;
}

/** Every relation the client has cached, to read back what the server saved or kept. */
function cachedRelations(): TaskRelation[] {
  return queryClient.getQueriesData<TaskRelation[]>({ queryKey: ['relations'] }).flatMap(([, rows]) => rows ?? []);
}

/** Keyed by view, so per-view state (collapsed sections, scroll, range) never leaks between views. */
export default function GanttView(props: ViewProps) {
  return <Gantt key={props.view.id} {...props} />;
}

function Gantt({ view, config, model, ctx, tasks, listIds, defaultListId, loading, canEdit }: ViewProps) {
  const env = useFieldEnv();
  const open = useOpenTask();
  const helpId = useId();
  const tz = env.tz;
  const zoom: Zoom = config.ganttZoom ?? 'week';
  const ppd = PX_PER_DAY[zoom];
  const today = todayKey(tz, ctx.now);
  const thisYear = Number(today.slice(0, 4));
  const clock = zonedParts(ctx.now, tz);
  const minutesIntoDay = clock.hour * 60 + clock.minute;
  const taskById = ctx.tasksById;

  const [collapsed, toggleCollapsed] = useLocalSet(`gantt.collapsed.${view.id}`);
  const [folded, toggleFolded] = useLocalSet(`gantt.folded.${view.id}`);
  const selected = useSelection((s) => s.ids);
  const [adding, setAdding] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const lastFocus = useRef(-1);
  const [hover, setHover] = useState<{ index: number; day: DayKey | null } | null>(null);
  const [held, setHeld] = useState<Held[]>([]);
  const [nudge, setNudge] = useState<Nudge | null>(null);
  const nudgeRef = useRef<Nudge | null>(null);
  const nudgeTimer = useRef<number | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [announce, setAnnounce] = useState('');
  const [widthPref, setWidthPref] = useState<number | null>(readWidth);
  const [viewport, setViewport] = useState({ w: 0, h: 0 });
  const [chunk, setChunk] = useState(0);
  const [extend, setExtend] = useState<{ min: DayKey | null; max: DayKey | null }>({ min: null, max: null });
  const [relEdits, setRelEdits] = useState<{ added: TaskRelation[]; removed: string[] }>({ added: [], removed: [] });
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const linkRef = useRef<SVGPathElement>(null);
  const pointer = useRef<DragPoint>({ x: 0, y: 0, clientX: 0, clientY: 0 });
  /** The day in the middle of the timeline, so zooming or growing the range keeps it there. */
  const centre = useRef<{ start: DayKey; days: number } | null>(null);
  const laidOut = useRef<{ el: HTMLDivElement; start: DayKey; ppd: number } | null>(null);

  // ---- Pane width ------------------------------------------------------------------------------

  const narrow = viewport.w > 0 && viewport.w < 640;
  const maxLeft = viewport.w ? Math.max(LEFT_MIN, narrow ? Math.round(viewport.w * 0.55) : viewport.w - 240) : 640;
  const lw = Math.round(Math.min(maxLeft, Math.max(LEFT_MIN, widthPref ?? (narrow ? LEFT_NARROW : LEFT_DEFAULT))));
  const cols = useMemo(() => paneColumns(lw), [lw]);
  const tvw = Math.max(0, viewport.w - lw);

  // Remember the width once the viewer stops dragging the divider.
  useEffect(() => {
    if (widthPref === null) return;
    const t = window.setTimeout(() => storeWidth(widthPref), 300);
    return () => clearTimeout(t);
  }, [widthPref]);

  // ---- Model -----------------------------------------------------------------------------------

  const { spans, min, max } = useMemo(() => {
    const spans = new Map<string, Span>();
    let min: DayKey | null = null;
    let max: DayKey | null = null;
    for (const t of model.flat) {
      const s = taskSpan(t, tz);
      if (!s) continue;
      spans.set(t.id, s);
      if (!min || s.start < min) min = s.start;
      if (!max || s.end > max) max = s.end;
    }
    return { spans, min, max };
  }, [model.flat, tz]);

  const subtasks = useMemo(() => {
    const m = new Map<string, { done: number; total: number }>();
    for (const t of tasks) {
      if (!t.parent_id || t.deleted_at || t.archived_at) continue;
      let c = m.get(t.parent_id);
      if (!c) m.set(t.parent_id, (c = { done: 0, total: 0 }));
      c.total++;
      if (isDone(t)) c.done++;
    }
    return m;
  }, [tasks]);

  const listForGroup = useCallback((g: GroupModel) => (defaultsForGroup(model.groupField, g.key, env.me, tz).list_id as string | undefined) ?? defaultListId, [model.groupField, env.me, tz, defaultListId]);
  const addable = useCallback((g: GroupModel) => {
    const l = listForGroup(g);
    return !!l && env.perm(l) >= 3;
  }, [listForGroup, env]);

  const items = useMemo(() => buildItems(model, { collapsed, folded, addable }), [model, collapsed, folded, addable]);
  const tops = useMemo(() => itemTops(items), [items]);
  const rowOf = useMemo(() => firstRows(items), [items]);
  const keyIndex = useMemo(() => new Map(items.map((it, i) => [itemKey(it), i] as const)), [items]);
  const focused = focusKey === null ? -1 : (keyIndex.get(focusKey) ?? -1);
  const setFocused = (index: number) => setFocusKey(items[index] ? itemKey(items[index]) : null);

  // Focus follows its row, not a position, so tasks arriving above it never move it. When the row
  // itself goes (deleted, filtered out, folded away), focus takes whatever now sits in its place.
  useLayoutEffect(() => {
    if (focusKey === null) return;
    if (focused >= 0) {
      lastFocus.current = focused;
      return;
    }
    const i = nearestFocusable(items, lastFocus.current);
    setFocusKey(i >= 0 ? itemKey(items[i]!) : null);
  }, [focusKey, focused, items]);

  const rowsH = tops[items.length]!;
  // At least a screen tall, so the grid and the Today line run to the bottom with few rows.
  const bodyH = Math.max(rowsH, viewport.h - HEADER_H);

  const groupSpans = useMemo(() => {
    const out = new Map<string, { start: DayKey; end: DayKey }>();
    if (!model.groupField) return out;
    for (const g of model.groups) {
      let lo: DayKey | null = null;
      let hi: DayKey | null = null;
      const walk = (rows: GroupModel['rows']) => {
        for (const r of rows) {
          const s = spans.get(r.task.id);
          if (s) {
            if (!lo || s.start < lo) lo = s.start;
            if (!hi || s.end > hi) hi = s.end;
          }
          walk(r.children);
        }
      };
      walk(g.rows);
      if (lo && hi) out.set(g.key, { start: lo, end: hi });
    }
    return out;
  }, [model, spans]);

  // ---- Time axis -------------------------------------------------------------------------------

  // Coarse, so dragging the pane divider never reshapes the range under the viewer.
  const viewportDays = Math.ceil(Math.max(viewport.w, 800) / ppd / 30) * 30;
  const range = useMemo(() => computeRange({ today, zoom, min, max, viewportDays, extend }), [today, zoom, min, max, viewportDays, extend]);
  const tw = range.days * ppd;
  const todayX = nowX(range, ppd, today, minutesIntoDay);

  const geo = useRef({ range, ppd, lw, tvw, tw });
  useLayoutEffect(() => {
    geo.current = { range, ppd, lw, tvw, tw };
  });

  // ---- Dependencies ----------------------------------------------------------------------------

  const relations = useRelationsForLists(listIds);
  const deps = useMemo(() => {
    const removed = new Set(relEdits.removed);
    const base = (relations.data ?? []).filter((r) => r.kind === 'blocks' && !removed.has(r.id));
    return relEdits.added.length ? [...base, ...relEdits.added] : base;
  }, [relations.data, relEdits]);

  // ---- Virtualisation --------------------------------------------------------------------------

  const getItemKey = useCallback((i: number) => itemKey(items[i]!), [items]);
  // The React Compiler is not in this build, so nothing memoises the virtualiser's functions.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollEl,
    estimateSize: (i) => itemHeight(items[i]!),
    getItemKey,
    overscan: 12,
    scrollMargin: HEADER_H,
    scrollPaddingStart: HEADER_H,
  });
  const vItems = virtualizer.getVirtualItems();
  const firstIdx = vItems[0]?.index ?? 0;
  const lastIdx = vItems[vItems.length - 1]?.index ?? -1;
  const xFrom = Math.max(0, (chunk - 1) * CHUNK);
  const xTo = Math.min(tw, (chunk + 2) * CHUNK + tvw);

  useLayoutEffect(() => {
    if (!scrollEl) return;
    const measure = () => setViewport((v) => (v.w === scrollEl.clientWidth && v.h === scrollEl.clientHeight ? v : { w: scrollEl.clientWidth, h: scrollEl.clientHeight }));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [scrollEl]);

  // First layout centres today; after that, a new zoom or a grown range keeps the middle day put.
  useLayoutEffect(() => {
    if (!scrollEl || !viewport.w) return;
    const prev = laidOut.current;
    if (prev && prev.el === scrollEl && prev.start === range.start && prev.ppd === ppd) return;
    laidOut.current = { el: scrollEl, start: range.start, ppd };
    const c = centre.current ?? { start: range.start, days: diffDays(today, range.start) + minutesIntoDay / 1440 };
    const days = diffDays(c.start, range.start) + c.days;
    centre.current = { start: range.start, days };
    scrollEl.scrollLeft = Math.max(0, days * ppd - tvw / 2);
    setChunk(Math.floor(scrollEl.scrollLeft / CHUNK));
  }, [scrollEl, viewport.w, range.start, ppd, today, minutesIntoDay, tvw]);

  // Resizing the pane or the window moves the middle without a scroll event.
  useLayoutEffect(() => {
    if (!scrollEl || !laidOut.current) return;
    centre.current = { start: laidOut.current.start, days: (scrollEl.scrollLeft + tvw / 2) / laidOut.current.ppd };
  }, [scrollEl, tvw]);

  useEffect(() => {
    if (!scrollEl) return;
    const onScroll = () => {
      const g = geo.current;
      const s = scrollEl.scrollLeft;
      centre.current = { start: g.range.start, days: (s + g.tvw / 2) / g.ppd };
      setChunk(Math.floor(s / CHUNK));
      // Grow the timeline before the viewer reaches either end of it.
      const margin = Math.max(g.tvw, 480);
      const step = Math.max(92, Math.ceil((g.tvw * 2) / g.ppd));
      if (s < margin) {
        const to = addDays(g.range.start, -step);
        setExtend((e) => (e.min && e.min <= to ? e : { ...e, min: to }));
      }
      if (s + g.tvw > g.tw - margin) {
        const to = addDays(g.range.end, step);
        setExtend((e) => (e.max && e.max >= to ? e : { ...e, max: to }));
      }
    };
    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    return () => scrollEl.removeEventListener('scroll', onScroll);
  }, [scrollEl]);

  // ---- What a task shows right now: its dates, a drag in progress, or a save on its way ---------

  const canEditTask = (t: TaskRow) => env.perm(t.list_id) >= 3;

  function shownSpan(task: TaskRow, d: DragState | null = drag): Span | null {
    const base = spans.get(task.id) ?? null;
    if (d && d.armed && d.moved && d.kind.taskId === task.id) {
      if (d.kind.type === 'bar' && base) return applyDrag(base, d.kind.mode, d.delta);
      if (d.kind.type === 'create') return createSpan(d.origin, d.day);
    }
    if (nudge && nudge.taskId === task.id && base) return applyDrag(base, nudge.mode, nudge.delta);
    const h = held.find((x) => x.id === task.id);
    // Hold the dropped position until the cache catches up, so the bar never jumps back a frame.
    if (h && h.dates === datesOf(task)) return h.span;
    return base;
  }

  function hold(task: TaskRow, span: Span) {
    setHeld((h) => [...h.filter((x) => x.id !== task.id), { id: task.id, dates: datesOf(task), span }]);
  }

  function release(id: string) {
    setHeld((h) => h.filter((x) => x.id !== id));
  }

  useEffect(() => {
    if (!held.length) return;
    const current = (h: Held) => {
      const t = taskById.get(h.id);
      return !!t && datesOf(t) === h.dates;
    };
    if (!held.every(current)) setHeld((h) => h.filter(current));
    // Whatever happened to the save, never hold longer than this.
    const timer = window.setTimeout(() => setHeld([]), 5000);
    return () => clearTimeout(timer);
  }, [held, taskById]);

  function saveDates(task: TaskRow, to: Span, patch: TaskPatch, label: string) {
    if (!Object.keys(patch).length) return;
    hold(task, to);
    void updateTasks([task.id], patch, { undo: label }).then((ok) => {
      if (!ok) release(task.id);
    });
  }

  function commitBar(taskId: string, mode: DragMode, delta: number) {
    const task = taskById.get(taskId);
    const from = spans.get(taskId);
    if (!task || !from || !delta) return;
    const to = applyDrag(from, mode, delta);
    saveDates(task, to, spanPatch(task, from, to, tz), undoLabel(from, mode));
  }

  function commitDrag(st: DragState) {
    const k = st.kind;
    if (k.type === 'bar') commitBar(k.taskId, k.mode, st.delta);
    else if (k.type === 'create') {
      const task = taskById.get(k.taskId);
      if (task) saveDates(task, createSpan(st.origin, st.day), createPatch(st.origin, st.day), 'Dates set');
    } else if (k.type === 'link' && st.targetId) void link(k.taskId, st.targetId);
  }

  /** Cmd/Ctrl-click toggles a task in the selection and Shift-click extends it; true when it did. */
  function selectClick(id: string, mods: { meta: boolean; shift: boolean }): boolean {
    const sel = useSelection.getState();
    if (mods.meta) {
      sel.toggle(id);
      return true;
    }
    if (!mods.shift || !sel.anchor) return false;
    const flat = model.flat.map((t) => t.id);
    const a = flat.indexOf(sel.anchor);
    const b = flat.indexOf(id);
    if (a < 0 || b < 0) return false;
    sel.set(flat.slice(Math.min(a, b), Math.max(a, b) + 1), sel.anchor);
    return true;
  }

  function tap(kind: DragKind, mods: { meta: boolean; shift: boolean }) {
    if (!kind.taskId || kind.type === 'link') return;
    const i = rowOf.get(kind.taskId);
    if (i !== undefined) setFocused(i);
    // Mouse presses don't move focus (they'd start text selection); keep the keyboard working.
    scrollEl?.focus({ preventScroll: true });
    if (!selectClick(kind.taskId, mods)) open(kind.taskId);
  }

  // ---- Dependencies: add and remove, optimistically --------------------------------------------

  async function link(from: string, to: string) {
    const a = taskById.get(from);
    const b = taskById.get(to);
    if (!a || !b) return;
    const name = (t: TaskRow) => `“${t.title || 'Untitled'}”`;
    if (deps.some((d) => d.from_task_id === from && d.to_task_id === to)) return void toast(`${name(b)} already waits on ${name(a)}.`);
    if (wouldCycle(deps, from, to)) return void toast.error(`${name(a)} already waits on ${name(b)}, so that would make a loop.`);
    const temp: TaskRelation = {
      id: `pending:${from}:${to}`,
      workspace_id: env.wsId,
      from_task_id: from,
      to_task_id: to,
      from_list_id: a.list_id,
      to_list_id: b.list_id,
      kind: 'blocks',
      created_by: env.me,
      created_at: new Date().toISOString(),
    };
    setRelEdits((r) => ({ ...r, added: [...r.added, temp] }));
    await addRelation(from, to, 'blocks');
    setRelEdits((r) => ({ ...r, added: r.added.filter((x) => x.id !== temp.id) }));
    // Go by what the refetch brought back, not by addRelation's answer: an insert that returns no
    // row reads as a failure there even when it was saved. A real failure has already said so.
    const saved = cachedRelations().find((r) => r.from_task_id === from && r.to_task_id === to && r.kind === 'blocks');
    if (saved) useUndo.getState().push('Dependency added', () => removeRelation(saved));
  }

  async function unlink(rel: TaskRelation) {
    setMenu(null);
    setRelEdits((r) => ({ ...r, removed: [...r.removed, rel.id] }));
    await removeRelation(rel);
    setRelEdits((r) => ({ ...r, removed: r.removed.filter((x) => x !== rel.id) }));
    // Still there after the refetch: the delete failed (and said so).
    if (cachedRelations().some((r) => r.id === rel.id)) return;
    useUndo.getState().push('Dependency removed', () => addRelation(rel.from_task_id, rel.to_task_id, 'blocks'));
  }

  // ---- Drag gestures ---------------------------------------------------------------------------

  const { drag, begin } = useTimelineDrag({
    scrollEl,
    canvasRef,
    geometry: () => ({ range: geo.current.range, ppd: geo.current.ppd, lw: geo.current.lw, headerH: HEADER_H }),
    onCommit: commitDrag,
    onTap: tap,
    onPointer: (st, p) => {
      pointer.current = p;
      placeTip();
      if (st.kind.type === 'link') linkRef.current?.setAttribute('d', linkPath(st));
    },
    targetAt: (p) => {
      const r = scrollEl?.getBoundingClientRect();
      if (!r || p.clientX < r.left || p.clientX > r.right || p.clientY < r.top + HEADER_H || p.clientY > r.bottom) return null;
      const it = items[indexAtY(tops, p.y)];
      return it?.kind === 'task' ? it.row.task.id : null;
    },
  });

  function placeTip() {
    const el = tipRef.current;
    if (!el) return;
    const { clientX, clientY } = pointer.current;
    const x = Math.max(8, Math.min(clientX + 14, window.innerWidth - el.offsetWidth - 8));
    const y = clientY - 36 < 8 ? clientY + 22 : clientY - 36;
    el.style.transform = `translate(${x}px, ${y}px)`;
  }

  /** From the dragged bar's dot to the pointer, or snapped to the start of the bar under it. */
  function linkPath(st: DragState): string {
    const source = taskById.get(st.kind.taskId ?? '');
    const sourceRow = rowOf.get(st.kind.taskId ?? '');
    const span = source ? shownSpan(source, st) : null;
    if (!span || sourceRow === undefined) return '';
    const box = barBox(range, ppd, span, BOX);
    const x1 = box.x + box.w + 10;
    const y1 = tops[sourceRow]! + ROW_H / 2;
    let x2 = pointer.current.x;
    let y2 = pointer.current.y;
    const target = st.targetId ? taskById.get(st.targetId) : undefined;
    const targetRow = st.targetId ? rowOf.get(st.targetId) : undefined;
    const targetSpan = target ? shownSpan(target, st) : null;
    if (targetSpan && targetRow !== undefined) {
      x2 = barBox(range, ppd, targetSpan, BOX).x;
      y2 = tops[targetRow]! + ROW_H / 2;
    }
    const dx = Math.max(24, Math.abs(x2 - x1) / 2);
    return `M${x1} ${y1} C${x1 + dx} ${y1} ${x2 - dx} ${y2} ${x2} ${y2}`;
  }

  // ---- Keyboard nudges -------------------------------------------------------------------------

  function commitNudge() {
    if (nudgeTimer.current !== null) clearTimeout(nudgeTimer.current);
    nudgeTimer.current = null;
    const n = nudgeRef.current;
    nudgeRef.current = null;
    setNudge(null);
    if (n) commitBar(n.taskId, n.mode, n.delta);
  }

  function nudgeTask(task: TaskRow, mode: DragMode, step: number) {
    const title = task.title || 'Untitled';
    if (!canEditTask(task)) return setAnnounce('You can view this task but not change its dates.');
    if (nudgeRef.current && (nudgeRef.current.taskId !== task.id || nudgeRef.current.mode !== mode)) commitNudge();
    const base = spans.get(task.id);
    if (!base) {
      // The keyboard way to give a task dates: it starts as a one-day bar today, and the next
      // presses move or stretch it like any other.
      if (held.some((h) => h.id === task.id)) return;
      const span = createSpan(today, today);
      saveDates(task, span, createPatch(today, today), 'Dates set');
      setAnnounce(`${title}: ${spanText(span, thisYear)}`);
      return reveal(span);
    }
    const next: Nudge = { taskId: task.id, mode, delta: (nudgeRef.current?.delta ?? 0) + step };
    nudgeRef.current = next;
    setNudge(next);
    const preview = applyDrag(base, mode, next.delta);
    setAnnounce(`${title}: ${spanText(preview, thisYear)}`);
    reveal(preview);
    if (nudgeTimer.current !== null) clearTimeout(nudgeTimer.current);
    nudgeTimer.current = window.setTimeout(() => flushNudge.current(), NUDGE_SAVE_MS);
  }

  const flushNudge = useRef(commitNudge);
  useLayoutEffect(() => {
    flushNudge.current = commitNudge;
  });
  useEffect(() => () => flushNudge.current(), []);

  // ---- Scrolling helpers -----------------------------------------------------------------------

  /** Bring a bar into view if it is off to either side. */
  function reveal(span: Span, smooth = false) {
    if (!scrollEl) return;
    const box = barBox(range, ppd, span, BOX);
    const left = scrollEl.scrollLeft;
    if (box.x >= left + 16 && box.x + Math.min(box.w, tvw / 2) <= left + tvw - 16) return;
    scrollEl.scrollTo({ left: Math.max(0, box.x - tvw / 4), behavior: smooth && !reducedMotion() ? 'smooth' : 'auto' });
  }

  function goToday() {
    scrollEl?.scrollTo({ left: Math.max(0, todayX - tvw / 2), behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  // ---- Pane and bar callbacks ------------------------------------------------------------------

  const paneApi = useStableApi<PaneApi>({
    rowClick: (e, index) => {
      const it = items[index];
      if (!it || it.kind === 'add') return;
      setFocused(index);
      if (it.kind === 'group') return toggleCollapsed(it.group.key);
      const task = it.row.task;
      if (selectClick(task.id, { meta: e.metaKey || e.ctrlKey, shift: e.shiftKey })) return;
      open(task.id);
      const span = shownSpan(task);
      if (span) reveal(span, true);
    },
    hoverRow: (index) => {
      if (drag) return;
      setHover((h) => (index === null ? null : h && h.index === index && h.day === null ? h : { index, day: null }));
    },
    toggleFold: (id) => toggleFolded(id),
    startAdd: (key) => setAdding(key),
    stopAdd: () => setAdding(null),
  });

  const barApi = useStableApi<BarApi>({
    begin: (e, taskId, part) => {
      const task = taskById.get(taskId);
      if (!task) return;
      setMenu(null);
      // A keyboard nudge still waiting to save would otherwise be lost under this drag's dates.
      if (nudgeRef.current) commitNudge();
      if (!canEditTask(task)) return begin(e, { type: 'pan', taskId });
      if (part === 'link') return begin(e, { type: 'link', taskId });
      begin(e, { type: 'bar', mode: part, taskId });
    },
  });

  function canvasPoint(e: React.PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function onCanvasMove(e: React.PointerEvent<HTMLDivElement>) {
    if (drag || e.pointerType === 'touch' || !fromInside(e)) return;
    const p = canvasPoint(e);
    const index = indexAtY(tops, p.y);
    const it = items[index];
    const day = it?.kind === 'task' && !spans.has(it.row.task.id) ? dayAtX(range, ppd, p.x) : null;
    setHover((h) => (index < 0 ? null : h && h.index === index && h.day === day ? h : { index, day }));
  }

  function onCanvasDown(e: React.PointerEvent<HTMLDivElement>) {
    // The dependency popover lives in the canvas; a press inside it must reach its buttons.
    if (!fromInside(e)) return;
    setMenu(null);
    if (nudgeRef.current) commitNudge();
    const it = items[indexAtY(tops, canvasPoint(e).y)];
    if (it?.kind !== 'task') return begin(e, { type: 'pan', taskId: null });
    const task = it.row.task;
    if (!spans.has(task.id) && canEditTask(task)) return begin(e, { type: 'create', taskId: task.id });
    begin(e, { type: 'pan', taskId: task.id });
  }

  // ---- Keyboard --------------------------------------------------------------------------------

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    // Keys typed in a portalled menu or popover bubble here too, and are theirs; so is a key a
    // global shortcut already used (the "t" of "g t" goes to Trash, not to today).
    if (!fromInside(e) || e.defaultPrevented || e.metaKey || e.ctrlKey) return;
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, [contenteditable=true]')) return;
    // Buttons inside rows (and the arrows) activate themselves.
    if (target !== e.currentTarget && (e.key === 'Enter' || e.key === ' ')) return;
    const item = items[focused];
    const go = (to: number) => {
      if (to < 0 || to >= items.length || items[to]!.kind === 'add') return;
      if (nudgeRef.current) commitNudge();
      setFocused(to);
      virtualizer.scrollToIndex(to, { align: 'auto' });
    };
    switch (e.key) {
      case 'ArrowDown':
      case 'j':
        e.preventDefault();
        go(nextFocusable(items, focused < 0 ? -1 : focused, 1));
        break;
      case 'ArrowUp':
      case 'k':
        e.preventDefault();
        go(focused < 0 ? nextFocusable(items, -1, 1) : nextFocusable(items, focused, -1));
        break;
      case 'Home':
        e.preventDefault();
        go(nextFocusable(items, -1, 1));
        break;
      case 'End':
        e.preventDefault();
        go(nextFocusable(items, items.length, -1));
        break;
      case 'Enter':
        if (item?.kind === 'task') {
          if (nudgeRef.current) commitNudge();
          open(item.row.task.id);
          const span = shownSpan(item.row.task);
          if (span) reveal(span, true);
        } else if (item?.kind === 'group') toggleCollapsed(item.group.key);
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        if (item?.kind === 'group') {
          e.preventDefault();
          toggleCollapsed(item.group.key, dir < 0);
        } else if (item?.kind === 'task' && e.altKey) {
          e.preventDefault();
          nudgeTask(item.row.task, e.shiftKey ? 'end' : 'move', dir);
        } else if (item?.kind === 'task') {
          const parent = item.row.children.length > 0;
          const shown = parent && !folded.has(item.row.task.id);
          // Tree keys: right shows a task's subtasks, then steps into them; left hides them, then
          // steps out to the parent. Anything else scrolls the timeline as usual.
          if (parent && shown !== dir > 0) {
            e.preventDefault();
            toggleFolded(item.row.task.id, dir < 0);
          } else if (dir > 0 && shown) {
            e.preventDefault();
            go(focused + 1);
          } else if (dir < 0 && item.row.depth > 0) {
            e.preventDefault();
            go(parentRow(items, focused));
          }
        }
        break;
      }
      case 'x':
        if (item?.kind === 'task') useSelection.getState().toggle(item.row.task.id);
        break;
      case 'Escape':
        useSelection.getState().clear();
        break;
      case 't':
      case 'T':
        if (!e.altKey) goToday();
        break;
    }
  }

  // ---- Visible slice ---------------------------------------------------------------------------

  const tiers = useMemo(() => headerTiers(range, zoom, ppd, { weekStart: ctx.weekStart, today, fromX: xFrom, toX: xTo }), [range, zoom, ppd, ctx.weekStart, today, xFrom, xTo]);
  const weekends = useMemo(() => (zoom === 'day' || zoom === 'week' ? weekendBands(range, ppd, xFrom, xTo) : []), [range, zoom, ppd, xFrom, xTo]);
  const lines = useMemo(() => tiers.bottom.map((c) => ({ key: c.key, x: c.x })), [tiers]);

  const winTop = tops[firstIdx] ?? 0;
  const win: Viewport = { left: xFrom, top: winTop, width: xTo - xFrom, height: (tops[lastIdx + 1] ?? winTop) - winTop };

  // While drawing a dependency, the row it would land on lights up (it may have no bar to ring).
  const linkTarget = drag?.kind.type === 'link' ? drag.targetId : null;
  const bands: Band[] = [];
  for (let i = firstIdx; i <= lastIdx; i++) {
    const it = items[i];
    if (it?.kind !== 'task') continue;
    const id = it.row.task.id;
    const tone = selected.has(id) || id === linkTarget ? 'selected' : hover?.index === i ? 'hover' : focused === i ? 'focused' : null;
    if (tone) bands.push({ top: tops[i]!, height: ROW_H, tone });
  }

  const arrows: ArrowModel[] = [];
  for (const rel of deps) {
    const i1 = rowOf.get(rel.from_task_id);
    const i2 = rowOf.get(rel.to_task_id);
    if (i1 === undefined || i2 === undefined) continue;
    if (Math.max(i1, i2) < firstIdx || Math.min(i1, i2) > lastIdx) continue;
    const a = (items[i1] as TaskItem).row.task;
    const b = (items[i2] as TaskItem).row.task;
    const sa = shownSpan(a);
    const sb = shownSpan(b);
    if (!sa || !sb) continue;
    const ba = barBox(range, ppd, sa, BOX);
    const x1 = ba.x + ba.w;
    const x2 = barBox(range, ppd, sb, BOX).x;
    if (Math.max(x1, x2) + STUB < xFrom || Math.min(x1, x2) - STUB > xTo) continue;
    const y2 = tops[i2]! + ROW_H / 2;
    arrows.push({
      id: rel.id,
      ...arrowPath(x1, tops[i1]! + ROW_H / 2, x2, y2, ROW_H),
      violated: isViolated(sa, sb),
      label: `${a.title || 'Untitled'} blocks ${b.title || 'Untitled'}`,
      anchor: { x: x2 - 8, y: y2 },
    });
  }

  const openArrow = useCallback((id: string, at: { x: number; y: number }) => {
    if (!id.startsWith('pending:')) setMenu({ id, ...at });
  }, []);

  // ---- Render ----------------------------------------------------------------------------------

  if (loading && !tasks.length) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (!tasks.length) {
    return (
      <div className="h-full overflow-auto">
        <EmptyState
          icon={<CalendarRange size={20} />}
          title="Nothing on the timeline yet"
          action={
            defaultListId && env.perm(defaultListId) >= 3 ? (
              <div className="w-80 max-w-full">
                <InlineAdd listId={defaultListId} onDone={() => undefined} placeholder="Add a task, like “Launch plan next week”" />
              </div>
            ) : undefined
          }
        >
          Tasks with start and due dates show up here as bars you can drag to reschedule and link into dependencies.
        </EmptyState>
      </div>
    );
  }

  const menuRel = menu ? deps.find((r) => r.id === menu.id) : undefined;
  const menuFrom = menuRel ? taskById.get(menuRel.from_task_id) : undefined;
  const menuTo = menuRel ? taskById.get(menuRel.to_task_id) : undefined;
  const menuFromSpan = menuFrom ? shownSpan(menuFrom) : null;
  const menuToSpan = menuTo ? shownSpan(menuTo) : null;

  const dragged = drag?.kind.taskId ? taskById.get(drag.kind.taskId) : undefined;
  const draggedSpan = dragged ? shownSpan(dragged) : null;
  let tip = '';
  if (drag?.armed && drag.moved && dragged) {
    if (drag.kind.type === 'link') {
      const target = drag.targetId ? taskById.get(drag.targetId) : undefined;
      const name = `“${target?.title || 'Untitled'}”`;
      // Say before the drop when it would be refused, rather than only in a toast after it.
      if (!target) tip = 'Drop on the task that waits on this one';
      else if (deps.some((d) => d.from_task_id === dragged.id && d.to_task_id === target.id)) tip = `${name} already waits on this`;
      else if (wouldCycle(deps, dragged.id, target.id)) tip = `${name} already blocks this, so that would make a loop`;
      else tip = `Blocks ${name}`;
    } else if (drag.kind.type !== 'pan' && draggedSpan) {
      tip = spanText(draggedSpan, thisYear) + (draggedSpan.kind === 'milestone' ? '' : ` · ${daysText(spanDays(draggedSpan))}`);
    }
  }

  const noneScheduled = model.total > 0 && spans.size === 0;
  const activeFocus = focused >= firstIdx && focused <= lastIdx && items[focused] && items[focused]!.kind !== 'add' ? `gantt-row-${focused}` : undefined;

  return (
    <div className="relative h-full">
      <div
        ref={setScrollEl}
        tabIndex={0}
        role="treegrid"
        aria-label={`${view.name} timeline`}
        aria-describedby={helpId}
        aria-activedescendant={activeFocus}
        aria-rowcount={items.length}
        aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowRight T"
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          // Tabbing in lands on a row, so there is always something visibly focused.
          if (e.target !== e.currentTarget || focused >= 0) return;
          const first = nextFocusable(items, -1, 1);
          if (first >= 0) setFocused(first);
        }}
        onBlur={(e) => {
          if (nudgeRef.current && !e.currentTarget.contains(e.relatedTarget as Node | null)) commitNudge();
        }}
        className="h-full overflow-auto overscroll-x-contain outline-none"
      >
        <div className="relative" style={{ width: lw + tw, height: HEADER_H + bodyH }}>
          <div className="sticky top-0 z-20 flex" style={{ width: lw + tw, height: HEADER_H }}>
            <PaneCorner width={lw} cols={cols} scheduled={spans.size} total={model.total} onToday={goToday} />
            <TimelineHeader tiers={tiers} zoom={zoom} width={tw} stickyLeft={lw} nowX={todayX} />
          </div>
          <div className="flex" style={{ width: lw + tw, height: bodyH }}>
            <div className="sticky left-0 z-10 shrink-0 border-r border-line bg-canvas" style={{ width: lw, height: bodyH }} onPointerLeave={() => setHover(null)}>
              {vItems.map((v) => {
                const it = items[v.index]!;
                const top = tops[v.index]!;
                if (it.kind === 'group') {
                  return (
                    <GroupCell
                      key={v.key}
                      index={v.index}
                      top={top}
                      group={it.group}
                      field={model.groupField}
                      ctx={ctx}
                      collapsed={collapsed.has(it.group.key)}
                      focused={focused === v.index}
                      hovered={hover?.index === v.index}
                      api={paneApi}
                    />
                  );
                }
                if (it.kind === 'add') {
                  const listId = listForGroup(it.group);
                  if (!listId) return null;
                  return (
                    <AddCell
                      key={v.key}
                      index={v.index}
                      top={top}
                      group={it.group}
                      field={model.groupField}
                      listId={listId}
                      isOpen={adding === it.group.key}
                      lastRank={it.group.rows[it.group.rows.length - 1]?.task.rank ?? null}
                      api={paneApi}
                    />
                  );
                }
                const task = it.row.task;
                return (
                  <TaskCell
                    key={v.key}
                    index={v.index}
                    top={top}
                    task={task}
                    depth={it.row.depth}
                    level={it.row.depth + (model.groupField ? 2 : 1)}
                    hasChildren={it.row.children.length > 0}
                    folded={folded.has(task.id)}
                    selected={selected.has(task.id)}
                    focused={focused === v.index}
                    hovered={hover?.index === v.index}
                    matched={it.row.matched}
                    span={shownSpan(task)}
                    thisYear={thisYear}
                    cols={cols}
                    api={paneApi}
                  />
                );
              })}
            </div>
            <div
              ref={canvasRef}
              className="relative shrink-0 overflow-clip select-none"
              style={{ width: tw, height: bodyH }}
              onPointerMove={onCanvasMove}
              onPointerLeave={() => !drag && setHover(null)}
              onPointerDown={onCanvasDown}
            >
              <TimelineGrid weekends={weekends} lines={lines} bands={bands} nowX={todayX} />
              <DependencyArrows arrows={arrows} win={win} activeId={menu?.id ?? null} onOpen={openArrow} />
              {vItems.map((v) => {
                const it = items[v.index]!;
                const top = tops[v.index]!;
                if (it.kind === 'group') {
                  const gs = groupSpans.get(it.group.key);
                  return gs ? <GroupSummary key={v.key} top={top} x={dayX(range, ppd, gs.start)} w={(diffDays(gs.end, gs.start) + 1) * ppd} /> : null;
                }
                if (it.kind !== 'task') return null;
                const task = it.row.task;
                const span = shownSpan(task);
                if (!span) {
                  if (hover?.index !== v.index || drag) return null;
                  return <ScheduleHint key={v.key} top={top} x={hover.day ? dayX(range, ppd, hover.day) : null} w={ppd} editable={canEditTask(task)} stickyLeft={lw} />;
                }
                const box = barBox(range, ppd, span, BOX);
                // Off to either side (allowing for the title that trails the bar).
                if (box.x > xTo || box.x + box.w + 400 < xFrom) return null;
                const color = env.statusById.get(task.status_id ?? '')?.color ?? 'var(--ink-4)';
                const lifted = !!drag?.armed && drag.kind.taskId === task.id && (drag.kind.type === 'bar' || drag.kind.type === 'create');
                return (
                  <Bar
                    key={v.key}
                    taskId={task.id}
                    title={task.title}
                    top={top}
                    x={box.x}
                    w={box.w}
                    milestone={span.kind === 'milestone'}
                    color={color}
                    progress={taskProgress(task, subtasks.get(task.id))}
                    done={isDone(task)}
                    muted={!it.row.matched}
                    editable={canEditTask(task)}
                    selected={selected.has(task.id)}
                    lifted={lifted}
                    target={drag?.targetId === task.id}
                    api={barApi}
                  />
                );
              })}
              {drag?.kind.type === 'link' && drag.moved && win.width > 0 && (
                <svg className="pointer-events-none absolute" style={{ left: win.left, top: win.top, width: win.width, height: win.height }} aria-hidden>
                  <g transform={`translate(${-win.left} ${-win.top})`}>
                    <path ref={linkRef} d={linkPath(drag)} fill="none" strokeWidth={1.5} strokeDasharray="4 3" strokeLinecap="round" className="stroke-accent" />
                  </g>
                </svg>
              )}
              {menu && menuRel && menuFrom && menuTo && (
                <DependencyPopover
                  at={{ x: menu.x, y: menu.y }}
                  blocker={{ id: menuFrom.id, title: menuFrom.title }}
                  blocked={{ id: menuTo.id, title: menuTo.title }}
                  violated={!!menuFromSpan && !!menuToSpan && isViolated(menuFromSpan, menuToSpan)}
                  canRemove={env.perm(menuRel.from_list_id) >= 3 || env.perm(menuRel.to_list_id) >= 3}
                  onRemove={() => void unlink(menuRel)}
                  onClose={() => setMenu(null)}
                  onCloseFocus={() => scrollEl?.focus({ preventScroll: true })}
                  onOpenTask={(id) => {
                    setMenu(null);
                    open(id);
                  }}
                />
              )}
            </div>
          </div>
        </div>
      </div>

      <PaneResizer
        left={lw}
        value={lw}
        min={LEFT_MIN}
        max={maxLeft}
        onResize={(w) => setWidthPref(Math.max(LEFT_MIN, Math.min(maxLeft, w)))}
        onReset={() => {
          setWidthPref(null);
          storeWidth(null);
        }}
      />

      {model.total === 0 && (
        <div className="pointer-events-none absolute inset-x-0 flex justify-center px-6 text-center text-[13px] text-ink-3" style={{ top: HEADER_H + 32 }}>
          No tasks match the current search and filters.
        </div>
      )}
      {(relations.isError || noneScheduled) && (
        <div className="pointer-events-none absolute right-0 z-20 flex justify-center px-3" style={{ top: HEADER_H + 10, left: lw }}>
          {relations.isError ? (
            <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-xs text-ink-2 shadow-pop animate-in">
              <TriangleAlert size={13} className="shrink-0 text-warn" /> Couldn’t load dependencies
              <button type="button" className="font-medium text-accent-ink hover:underline" onClick={() => void relations.refetch()}>
                Retry
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-xs text-ink-3 shadow-card animate-in">
              <CalendarRange size={13} className="shrink-0" /> {canEdit ? 'Drag across a row to give a task dates' : 'None of these tasks have dates yet'}
            </div>
          )}
        </div>
      )}

      {tip &&
        createPortal(
          <div
            ref={tipRef}
            className="pointer-events-none fixed top-0 left-0 z-[70] rounded-md bg-ink px-2 py-1 text-xs font-medium whitespace-nowrap text-canvas shadow-pop tabular-nums"
            style={{ transform: `translate(${pointer.current.clientX + 14}px, ${pointer.current.clientY - 36}px)` }}
          >
            {tip}
          </div>,
          document.body,
        )}
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
      <div id={helpId} className="sr-only">
        Up and down arrows move between tasks, Enter opens one, left and right show or hide subtasks. Alt with left or right moves a task’s dates by a day, or schedules a task without dates for today; add Shift to change only its due date. T scrolls to today.
      </div>
    </div>
  );
}
