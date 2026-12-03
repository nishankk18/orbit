/** Multi-select for bulk actions. Cleared when the view changes. */
import { create } from 'zustand';

type SelectionState = {
  ids: Set<string>;
  anchor: string | null;
  toggle(id: string): void;
  set(ids: Iterable<string>, anchor?: string | null): void;
  clear(): void;
};

export const useSelection = create<SelectionState>((set, get) => ({
  ids: new Set(),
  anchor: null,
  toggle(id) {
    const ids = new Set(get().ids);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    set({ ids, anchor: id });
  },
  set(ids, anchor = null) {
    set({ ids: new Set(ids), anchor });
  },
  clear() {
    if (get().ids.size) set({ ids: new Set(), anchor: null });
  },
}));
