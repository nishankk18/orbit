/**
 * Pointer gestures on the timeline: moving and stretching bars, drawing dates across an empty
 * row, dragging a dependency from one bar onto another, and grabbing the background to pan.
 * Mouse and pen start at once; touch needs a short press first so a swipe still scrolls. The
 * view auto-scrolls while a drag nears an edge, and Escape cancels.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { diffDays, type DayKey } from '../../../lib/dates';
import type { DragMode } from './spans';
import { dayAtX, type Range } from './geometry';

export type DragKind =
  | { type: 'bar'; mode: DragMode; taskId: string }
  | { type: 'create'; taskId: string }
  | { type: 'link'; taskId: string }
  | { type: 'pan'; taskId: string | null };

export type DragState = {
  kind: DragKind;
  /** The day the pointer went down on, and the day under it now. */
  origin: DayKey;
  day: DayKey;
  /** Whole days between the two: how far a bar has moved. */
  delta: number;
  /** Link drags: the task under the pointer. */
  targetId: string | null;
  /** False while a touch might still turn out to be a scroll. */
  armed: boolean;
  moved: boolean;
};

export type DragGeometry = { range: Range; ppd: number; lw: number; headerH: number };
export type DragPoint = { x: number; y: number; clientX: number; clientY: number };

type Options = {
  scrollEl: HTMLDivElement | null;
  canvasRef: RefObject<HTMLDivElement | null>;
  geometry: () => DragGeometry;
  onCommit: (state: DragState) => void;
  onTap: (kind: DragKind, e: { meta: boolean; shift: boolean }) => void;
  /** Every pointer move, for visuals updated without a render (the link line, the tooltip). */
  onPointer?: (state: DragState, point: DragPoint) => void;
  /** Link drags: the task whose row is under a point that is not over a bar. */
  targetAt?: (point: DragPoint) => string | null;
};

type Session = {
  state: DragState;
  pointerId: number;
  touch: boolean;
  meta: boolean;
  shift: boolean;
  start: { x: number; y: number };
  client: { x: number; y: number };
  scroll: { left: number; top: number };
  timer: number | null;
  raf: number | null;
  dispose: () => void;
};

const LONG_PRESS_MS = 320;
const TOUCH_SLOP = 8;
const MOUSE_SLOP = 3;
const EDGE = 40;

const CURSORS: Record<string, string> = { move: 'grabbing', start: 'ew-resize', end: 'ew-resize', create: 'col-resize', link: 'crosshair', pan: 'grabbing' };

export function useTimelineDrag(opts: Options) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const session = useRef<Session | null>(null);
  const latest = useRef(opts);
  // Layout effect: a pointerdown can land before passive effects flush, and must see this render.
  useLayoutEffect(() => {
    latest.current = opts;
  });

  const toCanvas = useCallback((clientX: number, clientY: number): DragPoint => {
    const r = latest.current.canvasRef.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0), clientX, clientY };
  }, []);

  const finish = useCallback((s: Session, commit: boolean) => {
    if (session.current !== s) return;
    session.current = null;
    s.dispose();
    if (commit) {
      if (s.state.armed && s.state.moved) {
        if (s.state.kind.type !== 'pan') latest.current.onCommit(s.state);
      } else if (!s.state.moved) latest.current.onTap(s.state.kind, { meta: s.meta, shift: s.shift });
    }
    setDrag(null);
  }, []);

  const tick = useCallback(function tick(s: Session) {
    s.raf = null;
    const el = latest.current.scrollEl;
    if (session.current !== s || !el || !s.state.armed || !s.state.moved || s.state.kind.type === 'pan') return;
    const r = el.getBoundingClientRect();
    const { lw, headerH } = latest.current.geometry();
    const speed = (d: number) => Math.min(24, Math.ceil(d / 2));
    let dx = 0;
    let dy = 0;
    if (s.client.x < r.left + lw + EDGE) dx = -speed(r.left + lw + EDGE - s.client.x);
    else if (s.client.x > r.right - EDGE) dx = speed(s.client.x - (r.right - EDGE));
    // Only links travel between rows; bars stay in theirs.
    if (s.state.kind.type === 'link') {
      if (s.client.y < r.top + headerH + EDGE) dy = -speed(r.top + headerH + EDGE - s.client.y);
      else if (s.client.y > r.bottom - EDGE) dy = speed(s.client.y - (r.bottom - EDGE));
    }
    if (!dx && !dy) return;
    el.scrollLeft += dx;
    el.scrollTop += dy;
    s.raf = requestAnimationFrame(() => tick(s));
  }, []);

  const step = useCallback(
    (s: Session) => {
      if (session.current !== s) return;
      const dist = Math.hypot(s.client.x - s.start.x, s.client.y - s.start.y);
      if (!s.state.armed) {
        // Moving before the long press lands means the finger is scrolling: let it.
        if (dist > TOUCH_SLOP) finish(s, false);
        return;
      }
      if (!s.state.moved && dist < (s.touch ? TOUCH_SLOP : MOUSE_SLOP)) return;
      const el = latest.current.scrollEl;
      if (s.state.kind.type === 'pan') {
        if (el) {
          el.scrollLeft = s.scroll.left - (s.client.x - s.start.x);
          el.scrollTop = s.scroll.top - (s.client.y - s.start.y);
        }
        if (!s.state.moved) {
          s.state = { ...s.state, moved: true };
          document.body.style.cursor = CURSORS.pan!;
          setDrag(s.state);
        }
        return;
      }
      const { range, ppd } = latest.current.geometry();
      const point = toCanvas(s.client.x, s.client.y);
      const day = dayAtX(range, ppd, point.x);
      let next = s.state;
      if (!next.moved) {
        next = { ...next, moved: true };
        const k = next.kind;
        document.body.style.cursor = CURSORS[k.type === 'bar' ? k.mode : k.type] ?? '';
        // No stray text selection while the pointer sweeps across labels.
        document.body.style.userSelect = 'none';
      }
      if (day !== next.day) next = { ...next, day, delta: diffDays(day, next.origin) };
      if (next.kind.type === 'link') {
        // A bar (or a task-list row) under the pointer wins; otherwise any part of a task's row
        // counts, so a thin milestone or an undated task is as easy to hit as a long bar.
        let hit = document.elementFromPoint(s.client.x, s.client.y)?.closest<HTMLElement>('[data-gantt-task]')?.dataset.ganttTask ?? null;
        if (hit === null) hit = latest.current.targetAt?.(point) ?? null;
        const targetId = hit && hit !== next.kind.taskId ? hit : null;
        if (targetId !== next.targetId) next = { ...next, targetId };
      }
      if (next !== s.state) {
        s.state = next;
        setDrag(next);
      }
      latest.current.onPointer?.(s.state, point);
      if (s.raf === null) s.raf = requestAnimationFrame(() => tick(s));
    },
    [finish, tick, toCanvas],
  );

  const begin = useCallback(
    (e: React.PointerEvent, kind: DragKind) => {
      if (session.current) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const el = latest.current.scrollEl;
      const touch = e.pointerType === 'touch';
      const { range, ppd } = latest.current.geometry();
      const origin = dayAtX(range, ppd, toCanvas(e.clientX, e.clientY).x);
      if (!touch) {
        // No text selection or focus jump under a mouse drag; keep receiving moves outside the window.
        e.preventDefault();
        (e.target as Element).setPointerCapture?.(e.pointerId);
      }
      const s: Session = {
        state: { kind, origin, day: origin, delta: 0, targetId: null, armed: !touch, moved: false },
        pointerId: e.pointerId,
        touch,
        meta: e.metaKey || e.ctrlKey,
        shift: e.shiftKey,
        start: { x: e.clientX, y: e.clientY },
        client: { x: e.clientX, y: e.clientY },
        scroll: { left: el?.scrollLeft ?? 0, top: el?.scrollTop ?? 0 },
        timer: null,
        raf: null,
        dispose: () => undefined,
      };
      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== s.pointerId) return;
        s.client = { x: ev.clientX, y: ev.clientY };
        step(s);
      };
      const onUp = (ev: PointerEvent) => ev.pointerId === s.pointerId && finish(s, true);
      const onCancel = (ev: PointerEvent) => ev.pointerId === s.pointerId && finish(s, false);
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        ev.preventDefault();
        ev.stopPropagation();
        finish(s, false);
      };
      // Wheel and auto-scroll move the canvas under a still pointer; the day under it changes.
      const onScroll = () => step(s);
      // Switching windows mid-drag means the release may never arrive here: drop the drag.
      const onBlur = () => finish(s, false);
      // A long press is how touch drags start; Android would also open a context menu for it.
      const onContextMenu = (ev: Event) => s.touch && ev.preventDefault();
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('blur', onBlur);
      window.addEventListener('contextmenu', onContextMenu, true);
      el?.addEventListener('scroll', onScroll, { passive: true });
      s.dispose = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('contextmenu', onContextMenu, true);
        el?.removeEventListener('scroll', onScroll);
        if (s.timer !== null) clearTimeout(s.timer);
        if (s.raf !== null) cancelAnimationFrame(s.raf);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };
      if (touch && kind.type !== 'pan') {
        s.timer = window.setTimeout(() => {
          s.timer = null;
          if (session.current !== s) return;
          s.state = { ...s.state, armed: true };
          navigator.vibrate?.(8);
          setDrag(s.state);
        }, LONG_PRESS_MS);
      }
      session.current = s;
      setDrag(s.state);
    },
    [finish, step, toCanvas],
  );

  // Once a touch drag is armed the page must not scroll under the finger. This listener has to
  // exist before the touch starts (browsers decide on blocking at touchstart), so it lives here.
  useEffect(() => {
    const el = opts.scrollEl;
    if (!el) return;
    const block = (e: TouchEvent) => {
      if (session.current?.state.armed && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchmove', block, { passive: false });
    return () => el.removeEventListener('touchmove', block);
  }, [opts.scrollEl]);

  useEffect(
    () => () => {
      const s = session.current;
      session.current = null;
      s?.dispose();
    },
    [],
  );

  const cancel = useCallback(() => {
    if (session.current) finish(session.current, false);
  }, [finish]);

  return { drag, begin, cancel };
}
