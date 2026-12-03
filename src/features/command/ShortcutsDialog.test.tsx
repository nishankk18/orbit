// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;

const { useUi } = await import('../../stores/ui');
const { default: ShortcutsDialog } = await import('./ShortcutsDialog');

beforeEach(() => {
  act(() => useUi.getState().setShortcuts(true));
  render(<ShortcutsDialog />);
});

afterEach(() => {
  act(() => useUi.getState().setShortcuts(false));
  cleanup();
});

describe('ShortcutsDialog', () => {
  it('lists every group as a labelled region', () => {
    const regions = screen.getAllByRole('region');
    expect(regions.map((r) => r.getAttribute('aria-labelledby')?.split(' ').length)).toEqual(regions.map(() => 1));
    expect(screen.getByRole('region', { name: 'Lists and boards' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Task panel' })).toBeTruthy();
  });

  it('finds shortcuts by what they do or by their keys', () => {
    const search = screen.getByRole('searchbox', { name: 'Search shortcuts' });
    fireEvent.change(search, { target: { value: 'inbox' } });
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringMatching(/^Go to Inbox/)]);
    fireEvent.change(search, { target: { value: 'esc' } });
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^Clear selection/),
      expect.stringMatching(/^Clear the active cell/),
      expect.stringMatching(/^Close task/),
    ]);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByRole('status').textContent).toMatch(/No shortcut matches/);
  });
});
