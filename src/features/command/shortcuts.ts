/**
 * App-wide keyboard shortcuts, bound once by the shell. The definitions (and the dialog that lists
 * them) live in keys.ts; this file only says what each global one does.
 *
 * The shell calls this above its workspace providers, so it reads the workspace and the current
 * node from the URL rather than from context.
 */
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { createKeybindingsHandler, type KeybindingOptions, type KeybindingsMap } from 'tinykeys';

import { queryClient } from '../../data/queryClient';
import { findCachedTask, taskKeys } from '../../data/tasks';
import { wsKeys, type MyWorkspace } from '../../data/workspace';
import type { TaskRow } from '../../lib/types';
import { useUi } from '../../stores/ui';
import { useUndo } from '../../stores/undo';
import { parseTaskRef } from '../task/open';
import { quickAddTarget, slugFromPath } from './context';
import { SHORTCUTS, type GlobalShortcutId, type ShortcutScope } from './keys';

export { SHORTCUTS, SHORTCUT_GROUPS, formatBinding, bindingText, type Shortcut, type ShortcutGroup } from './keys';

const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
// Inputs that are clicked rather than typed into: a focused row checkbox must not swallow "c".
const UNTYPED_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image']);
// Anything with its own keyboard handling: a modal, a menu, a picker list.
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [cmdk-root]';

function elementOf(target: EventTarget | null): Element | null {
  const el = target instanceof Element ? target : document.activeElement;
  return el && el !== document.body ? el : null;
}

/** True while the person is typing: a text field, a select, or a rich-text editor. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = elementOf(target);
  if (!el) return false;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  const field = el.closest(FIELD);
  if (!field) return false;
  return !(field instanceof HTMLInputElement && UNTYPED_INPUTS.has(field.type));
}

/** True while the person is typing, or focus is inside a dialog, menu or picker. */
export function isBusyTarget(target: EventTarget | null): boolean {
  const el = elementOf(target);
  return !!el && (isTypingTarget(el) || !!el.closest(OVERLAY));
}

/**
 * The list of a task the app already holds, from its id or its "ORB-123" reference. Numbers are
 * per workspace, so a reference only counts in the workspace whose slug is in the URL.
 */
export function cachedListOfTask(ref: string, slug: string | null): string | null {
  const parsed = parseTaskRef(ref);
  if (!parsed) return null;
  if ('id' in parsed) return findCachedTask(parsed.id)?.list_id ?? null;
  const wsId = queryClient.getQueryData<MyWorkspace[]>(wsKeys.list())?.find((w) => w.slug === slug)?.id;
  if (!wsId) return null;
  const hit = (t: TaskRow | undefined) => t?.workspace_id === wsId && t.number === parsed.number;
  for (const [, rows] of queryClient.getQueriesData<TaskRow[]>({ queryKey: ['tasks'] })) {
    const found = rows?.find(hit);
    if (found) return found.list_id;
  }
  // A task page opened from a link holds its task in the detail cache only.
  for (const query of queryClient.getQueryCache().findAll({ queryKey: ['task'] })) {
    if (query.queryKey.length !== taskKeys.detail('').length) continue;
    const task = query.state.data as TaskRow | undefined;
    if (hit(task)) return task!.list_id;
  }
  return null;
}

/**
 * tinykeys, minus one quirk: when a binding fires it stops checking the bindings after it, so
 * sequences listed later keep a half-typed state for a second. "g h" then "g i" would lose the
 * second "g", and "g h" then a lone "s" would still finish "g s". A fresh handler after every
 * match forgets those.
 */
export function bindKeys(target: Window, map: KeybindingsMap, options: KeybindingOptions = {}): () => void {
  let handle: (e: KeyboardEvent) => void = () => undefined;
  const wrapped: KeybindingsMap = {};
  const fresh = () => {
    handle = createKeybindingsHandler(wrapped, options);
  };
  for (const [key, run] of Object.entries(map)) {
    wrapped[key] = (e) => {
      fresh();
      run(e);
    };
  }
  fresh();
  const event = options.event ?? 'keydown';
  const listener = (e: Event) => handle(e as KeyboardEvent);
  target.addEventListener(event, listener, options.capture);
  return () => target.removeEventListener(event, listener, options.capture);
}

/** Where quick add should start from the current URL (see quickAddTarget). */
export function quickAddTargetHere(): string | null {
  const { pathname, search } = window.location;
  return quickAddTarget(pathname, search, (ref) => cachedListOfTask(ref, slugFromPath(pathname)));
}

export function useGlobalShortcuts(): void {
  const navigate = useNavigate();
  // The latest navigate without rebinding (rebinding mid-sequence would drop a pending "g").
  const navigateRef = useRef(navigate);
  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);

  useEffect(() => {
    const ui = () => useUi.getState();
    const goTo = (section: string) => {
      const slug = slugFromPath(window.location.pathname);
      if (!slug) return;
      ui().setMobileNav(false);
      navigateRef.current(`/w/${encodeURIComponent(slug)}/${section}`);
    };

    const actions: Record<GlobalShortcutId, () => void> = {
      palette: () => {
        ui().setShortcuts(false);
        ui().setPalette(!ui().paletteOpen);
      },
      quickAdd: () => ui().openQuickAdd(quickAddTargetHere()),
      undo: () => void useUndo.getState().undoLast(),
      sidebar: () => {
        if (window.innerWidth < 768) ui().setMobileNav(!ui().mobileNavOpen);
        else ui().toggleSidebar();
      },
      shortcuts: () => ui().setShortcuts(true),
      goHome: () => goTo('home'),
      goInbox: () => goTo('inbox'),
      goEverything: () => goTo('everything'),
      goTrash: () => goTo('trash'),
      goSettings: () => goTo('settings'),
    };

    const maps: Record<ShortcutScope, KeybindingsMap> = { anywhere: {}, outsideFields: {}, idle: {} };
    for (const s of SHORTCUTS) {
      if (!('scope' in s)) continue;
      const run = actions[s.id];
      for (const key of s.keys) {
        maps[s.scope][key] = (e) => {
          // Also stops the key from being typed into a field that opens because of it.
          e.preventDefault();
          run();
        };
      }
    }

    // One listener per scope because tinykeys filters per listener. A modifier shortcut something
    // else already handled is theirs (the editor's ⌘K adds a link). Single keys listen in the
    // capture phase instead, ahead of the views: "g t" must reach Trash on a calendar whose "t"
    // means today, while a lone "t" (no sequence pending) still goes to the calendar.
    const quirk = (e: KeyboardEvent) => e.isComposing || e.repeat;
    const handled = (e: KeyboardEvent) => quirk(e) || e.defaultPrevented;
    const offs = [
      bindKeys(window, maps.anywhere, { ignore: handled }),
      bindKeys(window, maps.outsideFields, { ignore: (e) => handled(e) || isTypingTarget(e.target) }),
      bindKeys(window, maps.idle, { capture: true, ignore: (e) => quirk(e) || isBusyTarget(e.target) }),
    ];
    return () => offs.forEach((off) => off());
  }, []);
}
