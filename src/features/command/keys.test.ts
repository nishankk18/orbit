import { describe, expect, it } from 'vitest';

import { bindingText, formatBinding, SHORTCUT_GROUPS, SHORTCUTS } from './keys';

describe('formatBinding', () => {
  it('shows $mod as Command on a Mac and Ctrl elsewhere', () => {
    expect(formatBinding('$mod+k', true)).toEqual([['⌘', 'K']]);
    expect(formatBinding('$mod+k', false)).toEqual([['Ctrl', 'K']]);
  });

  it('splits sequences into presses', () => {
    expect(formatBinding('g h', true)).toEqual([['G'], ['H']]);
  });

  it('hides optional modifiers and names special keys', () => {
    expect(formatBinding('[Shift]+?', true)).toEqual([['?']]);
    expect(formatBinding('Shift+Enter', true)).toEqual([['⇧', '↵']]);
    expect(formatBinding('Shift+Enter', false)).toEqual([['Shift', 'Enter']]);
    expect(formatBinding('$mod+Enter', false)).toEqual([['Ctrl', 'Enter']]);
    expect(formatBinding('ArrowDown', false)).toEqual([['↓']]);
    expect(formatBinding('Escape', true)).toEqual([['Esc']]);
    expect(formatBinding('[', true)).toEqual([['[']]);
  });
});

describe('bindingText', () => {
  it('reads naturally on each platform', () => {
    expect(bindingText('$mod+k', true)).toBe('⌘K');
    expect(bindingText('$mod+k', false)).toBe('Ctrl+K');
    expect(bindingText('g s', false)).toBe('G then S');
  });
});

describe('SHORTCUTS', () => {
  it('has unique ids, known groups and at least one key each', () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of SHORTCUTS) {
      expect(SHORTCUT_GROUPS).toContain(s.group);
      expect(s.keys.length).toBeGreaterThan(0);
    }
  });

  it('never binds the same keys twice globally', () => {
    const bound = SHORTCUTS.filter((s) => 'scope' in s).flatMap((s) => s.keys);
    expect(new Set(bound).size).toBe(bound.length);
  });
});
