/**
 * Keyboard shortcuts: the one registry that useGlobalShortcuts binds and the shortcuts dialog
 * lists, plus how a binding reads on this platform. Bindings use tinykeys syntax ("$mod+k",
 * "g h", "[Shift]+?"); optional modifiers are matched but never shown.
 */

export type ShortcutGroup = 'Global' | 'Navigation' | 'Lists and boards' | 'Tables' | 'Calendar' | 'Task panel' | 'Quick add';

/**
 * Shortcuts with a scope are bound globally:
 * - "anywhere" also fires while typing (the palette must open from a text field);
 * - "outsideFields" fires anywhere except a text field, which keeps its own meaning for the keys
 *   (⌘Z there undoes typing), so it still works inside the task panel and other dialogs;
 * - "idle" is for single keys, which only fire when focus is not in a field, dialog, menu or picker.
 * The rest are handled by the screen that owns them and are listed here so the dialog can show them.
 */
export type ShortcutScope = 'anywhere' | 'outsideFields' | 'idle';

export type Shortcut = {
  id: string;
  group: ShortcutGroup;
  label: string;
  /** Alternatives, each in tinykeys syntax. */
  keys: readonly string[];
  scope?: ShortcutScope;
};

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = ['Global', 'Navigation', 'Lists and boards', 'Tables', 'Calendar', 'Task panel', 'Quick add'];

export const SHORTCUTS = [
  { id: 'palette', group: 'Global', label: 'Search or run a command', keys: ['$mod+k'], scope: 'anywhere' },
  { id: 'quickAdd', group: 'Global', label: 'Create a task', keys: ['c'], scope: 'idle' },
  { id: 'undo', group: 'Global', label: 'Undo the last change', keys: ['$mod+z'], scope: 'outsideFields' },
  { id: 'sidebar', group: 'Global', label: 'Show or hide the sidebar', keys: ['['], scope: 'idle' },
  { id: 'shortcuts', group: 'Global', label: 'Keyboard shortcuts', keys: ['[Shift]+?'], scope: 'idle' },
  { id: 'goHome', group: 'Navigation', label: 'Go to Home', keys: ['g h'], scope: 'idle' },
  { id: 'goInbox', group: 'Navigation', label: 'Go to Inbox', keys: ['g i'], scope: 'idle' },
  { id: 'goEverything', group: 'Navigation', label: 'Go to Everything', keys: ['g e'], scope: 'idle' },
  { id: 'goTrash', group: 'Navigation', label: 'Go to Trash', keys: ['g t'], scope: 'idle' },
  { id: 'goSettings', group: 'Navigation', label: 'Go to Settings', keys: ['g s'], scope: 'idle' },
  { id: 'listNext', group: 'Lists and boards', label: 'Next task', keys: ['j', 'ArrowDown'] },
  { id: 'listPrev', group: 'Lists and boards', label: 'Previous task', keys: ['k', 'ArrowUp'] },
  { id: 'listSelect', group: 'Lists and boards', label: 'Select or deselect task', keys: ['x'] },
  { id: 'listOpen', group: 'Lists and boards', label: 'Open task', keys: ['Enter'] },
  { id: 'listClear', group: 'Lists and boards', label: 'Clear selection', keys: ['Escape'] },
  { id: 'tableMove', group: 'Tables', label: 'Move between cells', keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] },
  { id: 'tableEdit', group: 'Tables', label: 'Edit the cell', keys: ['Enter', 'F2'] },
  { id: 'tableOpen', group: 'Tables', label: 'Open the task', keys: ['Space', 'o'] },
  { id: 'tableSelect', group: 'Tables', label: 'Select the task', keys: ['x'] },
  { id: 'tableSelectAll', group: 'Tables', label: 'Select all rows', keys: ['$mod+a'] },
  { id: 'tableClear', group: 'Tables', label: 'Clear the active cell', keys: ['Escape'] },
  { id: 'calToday', group: 'Calendar', label: 'Go to today', keys: ['t'] },
  { id: 'calNext', group: 'Calendar', label: 'Next month or week', keys: ['n', 'j'] },
  { id: 'calPrev', group: 'Calendar', label: 'Previous month or week', keys: ['p', 'k'] },
  { id: 'calMoveDay', group: 'Calendar', label: 'Move between days', keys: ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'] },
  { id: 'calAdd', group: 'Calendar', label: 'Add a task on the focused day', keys: ['Enter'] },
  { id: 'calShift', group: 'Calendar', label: 'Move the focused task by a day (or 15 minutes)', keys: ['Alt+ArrowLeft', 'Alt+ArrowRight', 'Alt+ArrowUp', 'Alt+ArrowDown'] },
  { id: 'calSelect', group: 'Calendar', label: 'Select the focused task', keys: ['x'] },
  { id: 'panelClose', group: 'Task panel', label: 'Close task', keys: ['Escape'] },
  { id: 'panelComment', group: 'Task panel', label: 'Send comment', keys: ['$mod+Enter'] },
  { id: 'quickCreate', group: 'Quick add', label: 'Create task', keys: ['Enter'] },
  { id: 'quickCreateOpen', group: 'Quick add', label: 'Create and open task', keys: ['Shift+Enter'] },
] as const satisfies readonly Shortcut[];

type Entry = (typeof SHORTCUTS)[number];
export type ShortcutId = Entry['id'];
/** The shortcuts useGlobalShortcuts must handle: the type makes a missing handler a compile error. */
export type GlobalShortcutId = Extract<Entry, { scope: ShortcutScope }>['id'];

export const IS_MAC = typeof navigator === 'object' && /Mac|iPod|iPhone|iPad/.test(navigator.platform ?? '');

const MODIFIERS: Record<string, [mac: string, other: string]> = {
  Meta: ['⌘', 'Win'],
  Control: ['⌃', 'Ctrl'],
  Alt: ['⌥', 'Alt'],
  Shift: ['⇧', 'Shift'],
};

const KEYS: Record<string, [mac: string, other: string]> = {
  ArrowUp: ['↑', '↑'],
  ArrowDown: ['↓', '↓'],
  ArrowLeft: ['←', '←'],
  ArrowRight: ['→', '→'],
  Enter: ['↵', 'Enter'],
  Escape: ['Esc', 'Esc'],
  Backspace: ['⌫', 'Backspace'],
  Tab: ['Tab', 'Tab'],
  Space: ['Space', 'Space'],
  ' ': ['Space', 'Space'],
};

/** The key caps for a binding: one array per press ("g h" is two presses). */
export function formatBinding(binding: string, mac: boolean = IS_MAC): string[][] {
  return binding
    .trim()
    .split(/\s+/)
    .map((press) => {
      // Same split tinykeys uses, so "[Shift]+?" and "$mod+Enter" read the same way here.
      const parts = press.split(/(?<=\w|\])\+/);
      const key = parts.pop() ?? '';
      const mods = parts
        .filter((p) => !/^\[.*\]$/.test(p))
        .map((m) => (m === '$mod' ? (mac ? 'Meta' : 'Control') : m))
        .map((m) => MODIFIERS[m]?.[mac ? 0 : 1] ?? m);
      const named = KEYS[key]?.[mac ? 0 : 1];
      return [...mods, named ?? (key.length === 1 ? key.toUpperCase() : key)];
    });
}

/** A binding as one short string, for menus and labels: "⌘K", "Ctrl+K", "G then H". */
export function bindingText(binding: string, mac: boolean = IS_MAC): string {
  return formatBinding(binding, mac)
    .map((caps) => caps.join(mac ? '' : '+'))
    .join(' then ');
}

export function shortcutById(id: ShortcutId): Shortcut {
  return SHORTCUTS.find((s) => s.id === id)!;
}
