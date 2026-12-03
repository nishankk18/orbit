// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  // The ui store listens for the system theme at import time; jsdom has no matchMedia.
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  return { undoLast: vi.fn(async () => undefined) };
});

vi.mock('../../stores/undo', () => ({ useUndo: { getState: () => ({ undoLast: mocks.undoLast }) } }));
vi.mock('../../lib/supabase', () => ({ supabase: {}, db: {} }));

import { queryClient } from '../../data/queryClient';
import { task } from '../../test/fixtures';
import { useUi } from '../../stores/ui';
import { isBusyTarget, isTypingTarget, useGlobalShortcuts } from './shortcuts';

function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = document.body) {
  const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
  target.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...init }));
}

const wrapper = ({ children }: { children: ReactNode }) => <BrowserRouter>{children}</BrowserRouter>;

beforeEach(() => {
  window.history.replaceState(null, '', '/w/acme/n/list-1/view-1');
  useUi.setState({ paletteOpen: false, shortcutsOpen: false, quickAdd: { open: false }, mobileNavOpen: false, sidebarCollapsed: false });
  renderHook(() => useGlobalShortcuts(), { wrapper });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  queryClient.clear();
  mocks.undoLast.mockClear();
});

describe('useGlobalShortcuts', () => {
  it('opens quick add on the list in the URL', () => {
    press('c');
    expect(useUi.getState().quickAdd).toMatchObject({ open: true, listId: 'list-1' });
  });

  it('toggles the palette with Ctrl/Cmd+K, even from a text field', () => {
    const input = document.body.appendChild(document.createElement('input'));
    input.focus();
    press('k', { ctrlKey: true }, input);
    expect(useUi.getState().paletteOpen).toBe(true);
    press('k', { ctrlKey: true }, input);
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('ignores single keys while typing or inside a dialog', () => {
    const input = document.body.appendChild(document.createElement('input'));
    press('c', {}, input);
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    const button = dialog.appendChild(document.createElement('button'));
    press('c', {}, button);
    press('?', { shiftKey: true }, button);
    expect(useUi.getState().quickAdd.open).toBe(false);
    expect(useUi.getState().shortcutsOpen).toBe(false);
  });

  it('runs g-sequences, ? and [', () => {
    press('g');
    press('i');
    expect(window.location.pathname).toBe('/w/acme/inbox');
    press('?', { shiftKey: true });
    expect(useUi.getState().shortcutsOpen).toBe(true);
    press('[');
    expect(useUi.getState().sidebarCollapsed).toBe(true);
  });

  it('undoes with Ctrl/Cmd+Z but leaves text fields their own undo', () => {
    press('z', { ctrlKey: true });
    expect(mocks.undoLast).toHaveBeenCalledTimes(1);
    const area = document.body.appendChild(document.createElement('textarea'));
    press('z', { ctrlKey: true }, area);
    expect(mocks.undoLast).toHaveBeenCalledTimes(1);
  });

  it('undoes from inside a dialog such as the task panel, when not typing', () => {
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.setAttribute('role', 'dialog');
    const button = dialog.appendChild(document.createElement('button'));
    press('z', { ctrlKey: true }, button);
    expect(mocks.undoLast).toHaveBeenCalledTimes(1);
  });

  it('treats a focused checkbox as a click target, not typing', () => {
    const box = document.body.appendChild(document.createElement('input'));
    box.type = 'checkbox';
    press('c', {}, box);
    expect(useUi.getState().quickAdd.open).toBe(true);
  });

  it('leaves a modifier shortcut that something else already handled alone', () => {
    // The rich-text editor takes ⌘K for links.
    const editor = document.body.appendChild(document.createElement('div'));
    editor.setAttribute('contenteditable', 'true');
    editor.addEventListener('keydown', (e) => e.preventDefault());
    press('k', { ctrlKey: true }, editor);
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('finishes a g-sequence ahead of a view that uses the second key', () => {
    // A calendar's "t" means today; "g t" still goes to Trash, and a lone "t" stays the view's.
    const calendar = document.body.appendChild(document.createElement('div'));
    let today = 0;
    calendar.addEventListener('keydown', (e) => {
      if (e.key === 't' && !e.defaultPrevented) today++;
    });
    press('t', {}, calendar);
    expect(today).toBe(1);
    press('g', {}, calendar);
    press('t', {}, calendar);
    expect(window.location.pathname).toBe('/w/acme/trash');
    expect(today).toBe(1);
  });

  it('runs one g-sequence straight after another', () => {
    // tinykeys stops at the binding that fired, leaving "g i" half typed; it must not eat the next "g".
    press('g');
    press('h');
    expect(window.location.pathname).toBe('/w/acme/home');
    press('g');
    press('i');
    expect(window.location.pathname).toBe('/w/acme/inbox');
    press('g');
    press('s');
    expect(window.location.pathname).toBe('/w/acme/settings');
  });

  it('does not finish a stale sequence after another one fired', () => {
    press('g');
    press('h');
    expect(window.location.pathname).toBe('/w/acme/home');
    // A lone "s" a moment later is not "g s".
    press('s');
    press('t');
    expect(window.location.pathname).toBe('/w/acme/home');
  });

  it('adds to the list of the task on screen', () => {
    queryClient.setQueryData(['workspaces'], [{ id: 'ws-1', slug: 'acme' }]);
    queryClient.setQueryData(['tasks', 'list-9'], [task({ id: 'aaaaaaaa-0000-4000-8000-000000000001', workspace_id: 'ws-1', list_id: 'list-9', number: 12 })]);
    window.history.replaceState(null, '', '/w/acme/t/OPS-12');
    press('c');
    expect(useUi.getState().quickAdd).toMatchObject({ open: true, listId: 'list-9' });

    useUi.setState({ quickAdd: { open: false } });
    window.history.replaceState(null, '', '/w/acme/everything?task=aaaaaaaa-0000-4000-8000-000000000001');
    press('c');
    expect(useUi.getState().quickAdd).toMatchObject({ open: true, listId: 'list-9' });
  });

  it('only reads a task number in the workspace it belongs to', () => {
    queryClient.setQueryData(['workspaces'], [{ id: 'ws-1', slug: 'acme' }, { id: 'ws-2', slug: 'other' }]);
    queryClient.setQueryData(['tasks', 'list-9'], [task({ workspace_id: 'ws-1', list_id: 'list-9', number: 12 })]);
    window.history.replaceState(null, '', '/w/other/t/OPS-12');
    press('c');
    expect(useUi.getState().quickAdd).toMatchObject({ open: true, listId: null });
  });

  it('stops the key from being typed into whatever it opens', () => {
    const event = new KeyboardEvent('keydown', { key: 'c', code: 'KeyC', bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
});

describe('isBusyTarget', () => {
  it('knows fields, editors, menus and pickers', () => {
    const editor = document.body.appendChild(document.createElement('div'));
    editor.setAttribute('contenteditable', 'true');
    const off = document.body.appendChild(document.createElement('div'));
    off.setAttribute('contenteditable', 'false');
    const menu = document.body.appendChild(document.createElement('div'));
    menu.setAttribute('role', 'menu');
    const item = menu.appendChild(document.createElement('div'));
    const plain = document.body.appendChild(document.createElement('button'));
    expect(isBusyTarget(editor)).toBe(true);
    expect(isBusyTarget(off)).toBe(false);
    expect(isBusyTarget(item)).toBe(true);
    expect(isBusyTarget(plain)).toBe(false);
    expect(isBusyTarget(document.body)).toBe(false);
  });

  it('tells typing apart from clicking', () => {
    const text = document.body.appendChild(document.createElement('input'));
    const box = document.body.appendChild(document.createElement('input'));
    box.type = 'checkbox';
    const select = document.body.appendChild(document.createElement('select'));
    expect(isTypingTarget(text)).toBe(true);
    expect(isTypingTarget(box)).toBe(false);
    expect(isTypingTarget(select)).toBe(true);
  });
});
