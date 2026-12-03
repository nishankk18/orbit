/**
 * Small pieces of UI state shared across the app. Preferences that should survive a reload are
 * persisted to localStorage (and guarded: storage can be unavailable).
 */
import { create } from 'zustand';

export type Theme = 'light' | 'dark' | 'system';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: preference lasts for this session only */
  }
}

export function applyTheme(theme: Theme): void {
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

type UiState = {
  theme: Theme;
  sidebarWidth: number;
  sidebarCollapsed: boolean;
  mobileNavOpen: boolean;
  expandedNodes: Record<string, boolean>;
  paletteOpen: boolean;
  quickAdd: { open: boolean; listId?: string | null; defaults?: Record<string, unknown> };
  shortcutsOpen: boolean;
  setTheme(theme: Theme): void;
  setSidebarWidth(w: number): void;
  toggleSidebar(): void;
  setMobileNav(open: boolean): void;
  toggleNode(id: string, open?: boolean): void;
  setPalette(open: boolean): void;
  openQuickAdd(listId?: string | null, defaults?: Record<string, unknown>): void;
  closeQuickAdd(): void;
  setShortcuts(open: boolean): void;
};

export const useUi = create<UiState>((set, get) => ({
  theme: (() => {
    try {
      return (localStorage.getItem('orbit.theme') as Theme | null) ?? 'system';
    } catch {
      return 'system';
    }
  })(),
  sidebarWidth: read('orbit.sidebarWidth', 260),
  sidebarCollapsed: read('orbit.sidebarCollapsed', false),
  mobileNavOpen: false,
  expandedNodes: read('orbit.expanded', {}),
  paletteOpen: false,
  quickAdd: { open: false },
  shortcutsOpen: false,
  setTheme(theme) {
    try {
      localStorage.setItem('orbit.theme', theme);
    } catch {
      /* ignore */
    }
    applyTheme(theme);
    set({ theme });
  },
  setSidebarWidth(w) {
    const width = Math.min(420, Math.max(200, Math.round(w)));
    write('orbit.sidebarWidth', width);
    set({ sidebarWidth: width });
  },
  toggleSidebar() {
    const v = !get().sidebarCollapsed;
    write('orbit.sidebarCollapsed', v);
    set({ sidebarCollapsed: v });
  },
  setMobileNav(open) {
    set({ mobileNavOpen: open });
  },
  toggleNode(id, open) {
    const next = { ...get().expandedNodes, [id]: open ?? !get().expandedNodes[id] };
    write('orbit.expanded', next);
    set({ expandedNodes: next });
  },
  setPalette(open) {
    set({ paletteOpen: open });
  },
  openQuickAdd(listId, defaults) {
    set({ quickAdd: { open: true, listId, defaults } });
  },
  closeQuickAdd() {
    set({ quickAdd: { open: false } });
  },
  setShortcuts(open) {
    set({ shortcutsOpen: open });
  },
}));

if (typeof window !== 'undefined') {
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (useUi.getState().theme === 'system') applyTheme('system');
  });
}
