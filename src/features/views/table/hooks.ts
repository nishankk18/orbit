/** Small hooks the Table view leans on to stay fast: stable props for memoised rows, and local preferences. */
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

import type { EngineContext } from '../../../engine/context';
import { sameForCells } from './grid';

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', onChange);
      return () => m.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

/** The latest value, readable from stable callbacks without re-creating them. */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/**
 * One stable object whose methods always call the latest render's handlers, so memoised rows and
 * headers can take it as a prop without re-rendering whenever a handler closes over new state.
 */
export function useStableHandlers<T extends { [K in keyof T]: (...args: never[]) => unknown }>(handlers: T): T {
  const latest = useLatest(handlers);
  const [stable] = useState(() => {
    const out = {} as Record<keyof T, unknown>;
    for (const key of Object.keys(handlers) as (keyof T)[]) {
      out[key] = (...args: unknown[]) => (latest.current[key] as unknown as (...a: unknown[]) => unknown)(...args);
    }
    return out as T;
  });
  return stable;
}

/** Keeps the previous array while its items are the same, so memoised rows can skip re-rendering. */
export function useStableArray<T>(items: readonly T[]): readonly T[] {
  const [kept, setKept] = useState(items);
  const same = kept === items || (kept.length === items.length && kept.every((x, i) => x === items[i]));
  if (!same) setKept(items);
  return same ? kept : items;
}

/** Keeps the previous engine context while cells would render the same with either. */
export function useCellContext(ctx: EngineContext, readsTasks: boolean): EngineContext {
  const [kept, setKept] = useState(ctx);
  const same = sameForCells(kept, ctx, readsTasks);
  if (!same) setKept(ctx);
  return same ? kept : ctx;
}

/** A per-viewer string map in localStorage (like useLocalSet), for preferences not worth saving on the view. */
export function useLocalRecord(key: string): [Record<string, string>, (id: string, value: string | null) => void] {
  const storageKey = `orbit.rec.${key}`;
  const [record, setRecord] = useState<Record<string, string>>(() => {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const set = useCallback(
    (id: string, value: string | null) => {
      setRecord((prev) => {
        const next = { ...prev };
        if (value === null) delete next[id];
        else next[id] = value;
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          /* private mode or full storage: the preference just will not persist */
        }
        return next;
      });
    },
    [storageKey],
  );
  return [record, set];
}
