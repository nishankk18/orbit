/**
 * Drag plumbing shared by every part of the calendar: the drag payload, a tiny store for the hover
 * preview (so only the cells and ghost it touches re-render each frame, not the whole month), and
 * a hook that makes an element a draggable task.
 */
import { draggable } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { disableNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/element/disable-native-drag-preview';
import type { Input } from '@atlaskit/pragmatic-drag-and-drop/types';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

import type { DayKey } from '../../../lib/dates';
import type { TaskRow } from '../../../lib/types';
import { samePreview, type DragSource, type Preview } from './drop';

/** The shared task payload (so the sidebar still accepts a drop on a list) plus where it was grabbed. */
export type CalDragData = { type: 'task'; id: string; ids: string[]; groupKey: 'calendar'; listId: string } & DragSource;

export function isCalDrag(data: Record<string | symbol, unknown>): data is CalDragData {
  return data.type === 'task' && data.groupKey === 'calendar';
}

let current: Preview = null;
const listeners = new Set<() => void>();

export const previewStore = {
  get: (): Preview => current,
  set(next: Preview) {
    if (samePreview(current, next)) return;
    current = next;
    listeners.forEach((l) => l());
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

/** Subscribe to one fact about the hover preview; `select` must return a primitive or the stored object. */
export function usePreview<T>(select: (p: Preview) => T): T {
  return useSyncExternalStore(previewStore.subscribe, () => select(previewStore.get()));
}

/** After a keyboard move the task re-renders somewhere else; this tells it to take focus back. */
const refocus: { id: string | null } = { id: null };

/**
 * Ask the task to take focus when it next renders. The request lapses after a moment, so a task
 * that moved off screen does not grab focus later, when its month is shown.
 */
export function requestRefocus(taskId: string): void {
  refocus.id = taskId;
  setTimeout(() => {
    if (refocus.id === taskId) refocus.id = null;
  }, 1000);
}

export function useRefocus(ref: RefObject<HTMLElement | null>, taskId: string): void {
  useEffect(() => {
    if (refocus.id === taskId && ref.current) {
      refocus.id = null;
      ref.current.focus();
    }
  });
}

type DragOptions = {
  task: TaskRow;
  enabled: boolean;
  /** The day under the pointer when the drag starts (bars cover several). */
  anchorDay: (input: Input, element: HTMLElement) => DayKey | null;
  /** Timed blocks: minutes between the block's top and the pointer. */
  grabMin?: (input: Input, element: HTMLElement) => number;
  /** Timed blocks draw a snapped ghost in the grid instead of the browser's drag image. */
  hideNativePreview?: boolean;
  canDrag?: () => boolean;
};

export function useCalendarDrag(ref: RefObject<HTMLElement | null>, options: DragOptions): boolean {
  const opts = useRef(options);
  useLayoutEffect(() => {
    opts.current = options;
  });
  const [dragging, setDragging] = useState(false);
  const { enabled } = options;
  const taskId = options.task.id;

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    return draggable({
      element: el,
      canDrag: () => opts.current.canDrag?.() ?? true,
      getInitialData: ({ input, element }): CalDragData => {
        const o = opts.current;
        return {
          type: 'task',
          id: o.task.id,
          ids: [o.task.id],
          groupKey: 'calendar',
          listId: o.task.list_id,
          anchorDay: o.anchorDay(input, element as HTMLElement),
          grabMin: o.grabMin?.(input, element as HTMLElement) ?? 0,
        };
      },
      onGenerateDragPreview: ({ nativeSetDragImage }) => {
        if (opts.current.hideNativePreview) disableNativeDragPreview({ nativeSetDragImage });
      },
      onDragStart: () => setDragging(true),
      onDrop: () => setDragging(false),
    });
  }, [ref, enabled, taskId]);

  return dragging;
}
