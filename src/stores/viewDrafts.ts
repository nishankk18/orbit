/**
 * Unsaved changes to a view's filters, sorts and layout. Kept per view (and per browser) until the
 * person saves them to the view or resets, so trying a filter never changes it for everyone.
 */
import { create } from 'zustand';

import type { ViewConfig } from '../lib/types';

const KEY = 'orbit.viewDrafts';

function load(): Record<string, ViewConfig> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, ViewConfig>;
  } catch {
    return {};
  }
}

type DraftState = {
  drafts: Record<string, ViewConfig>;
  set(viewId: string, config: ViewConfig): void;
  clear(viewId: string): void;
};

export const useViewDrafts = create<DraftState>((set, get) => ({
  drafts: load(),
  set(viewId, config) {
    const drafts = { ...get().drafts, [viewId]: config };
    try {
      localStorage.setItem(KEY, JSON.stringify(drafts));
    } catch {
      /* ignore */
    }
    set({ drafts });
  },
  clear(viewId) {
    const drafts = { ...get().drafts };
    delete drafts[viewId];
    try {
      localStorage.setItem(KEY, JSON.stringify(drafts));
    } catch {
      /* ignore */
    }
    set({ drafts });
  },
}));
