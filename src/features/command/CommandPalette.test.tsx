// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FieldEnv } from '../fields/env';
import { node } from '../../test/fixtures';

// The task open in the side panel when the palette is used (ids are uuids).
const SHOWN = 'aaaaaaaa-0000-4000-8000-000000000003';

const mocks = vi.hoisted(() => {
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  return {
    rpc: vi.fn(async (_fn: string, args: { p_query: string }) => ({
      data:
        args.p_query.startsWith('send') || args.p_query === '7'
          ? [{ kind: 'task', id: 'task-7', title: 'Send invoice', number: 7, list_id: 'list-1', status_id: null, parent_id: null, score: 1, snippet: null }]
          : args.p_query === 'zebra'
            ? [
                { kind: 'comment', id: 'task-7', title: 'Send invoice', number: 7, list_id: 'list-1', status_id: null, parent_id: null, score: 0.6, snippet: 'the zebra numbers' },
                { kind: 'checklist', id: 'task-7', title: 'Send invoice', number: 7, list_id: 'list-1', status_id: null, parent_id: null, score: 0.5, snippet: 'Call zebra' },
                { kind: 'checklist', id: 'task-8', title: 'Pay vendor', number: 8, list_id: 'list-1', status_id: null, parent_id: null, score: 0.4, snippet: 'Zebra vendor' },
              ]
            : [],
      error: null,
    })),
    open: vi.fn(),
    env: null as unknown as FieldEnv,
  };
});

vi.mock('../../lib/supabase', () => ({ supabase: { rpc: mocks.rpc }, db: {} }));
vi.mock('../task/open', async (importOriginal) => ({ ...(await importOriginal<object>()), useOpenTask: () => mocks.open }));
vi.mock('../fields/env', () => ({ useFieldEnv: () => mocks.env }));
vi.mock('../../data/workspace', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useWs: () => ({ workspace: { id: 'ws', slug: 'acme', task_prefix: 'OPS', name: 'Acme' }, me: 'u-me', role: 'owner' }),
}));
vi.mock('../../data/tasks', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findCachedTask: (id: string) => (id === SHOWN ? { id: SHOWN, list_id: 'list-2', number: 3 } : undefined),
  useTasksById: (ids: string[]) => ({
    data: ids.includes('task-3') ? [{ id: 'task-3', title: 'Quarterly report', number: 3, list_id: 'list-1', status_id: null, deleted_at: null, archived_at: null }] : [],
    dataUpdatedAt: 1,
  }),
}));

import { buildTree } from '../../data/workspace';
import { useUi } from '../../stores/ui';
import CommandPalette from './CommandPalette';

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname + location.search}</div>;
}

function mount(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <CommandPalette />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function input() {
  return screen.getByRole('combobox');
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('orbit.recentTasks.ws', JSON.stringify(['task-3']));
  const tree = buildTree([
    node({ id: 'space', kind: 'space', name: 'Ops' }),
    node({ id: 'list-1', kind: 'list', name: 'Invoices', parent_id: 'space', ancestor_ids: ['space'] }),
    node({ id: 'list-2', kind: 'list', name: 'Payroll', parent_id: 'space', ancestor_ids: ['space'], rank: 'a1' }),
  ]);
  mocks.env = { tree, prefix: 'OPS', statusById: new Map(), perm: () => 4 } as unknown as FieldEnv;
  act(() => useUi.getState().setPalette(true));
  mount('/w/acme/n/list-1');
});

afterEach(() => {
  act(() => useUi.getState().setPalette(false));
  cleanup();
  vi.clearAllMocks();
});

describe('CommandPalette', () => {
  it('shows recent tasks and actions before anything is typed', () => {
    expect(screen.getByText('Recent tasks')).toBeTruthy();
    expect(screen.getByRole('option', { name: /OPS-3 Quarterly report/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /^Create task/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /^New list in Ops/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /^Invite people/ })).toBeTruthy();
    // The explicit theme choices wait for a search.
    expect(screen.queryByRole('option', { name: /^Use dark theme/ })).toBeNull();
  });

  it('searches tasks on the server and opens the best match on Enter', async () => {
    fireEvent.change(input(), { target: { value: 'send' } });
    await screen.findByRole('option', { name: /OPS-7 Send invoice/ });
    expect(mocks.rpc).toHaveBeenCalledWith('search_workspace', { p_workspace: 'ws', p_query: 'send', p_limit: 20 });
    await waitFor(() => expect(screen.getByRole('option', { name: /OPS-7 Send invoice/ }).getAttribute('aria-selected')).toBe('true'));
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(mocks.open).toHaveBeenCalledWith('task-7');
    expect(useUi.getState().paletteOpen).toBe(false);
    expect(JSON.parse(localStorage.getItem('orbit.recentTasks.ws')!)).toEqual(['task-7', 'task-3']);
  });

  it('shows where a comment or checklist match came from, once per task', async () => {
    fireEvent.change(input(), { target: { value: 'zebra' } });
    await screen.findByRole('option', { name: /OPS-7 Send invoice, In comment: the zebra numbers/ });
    expect(screen.getByRole('option', { name: /OPS-8 Pay vendor, In checklist: Zebra vendor/ })).toBeTruthy();
    expect(screen.getAllByRole('option', { name: /OPS-7/ })).toHaveLength(1);
  });

  it('finds places locally and navigates to them', async () => {
    fireEvent.change(input(), { target: { value: 'payr' } });
    const place = screen.getByRole('option', { name: /list Payroll/ });
    expect(place.getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalled());
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(screen.getByTestId('where').textContent).toBe('/w/acme/n/list-2');
  });

  it('narrows to actions after ">"', () => {
    fireEvent.change(input(), { target: { value: '>theme' } });
    expect(screen.queryByText('Places')).toBeNull();
    expect(screen.queryByText('Tasks')).toBeNull();
    const names = screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'));
    expect(names.every((n) => /theme/i.test(n ?? ''))).toBe(true);
    expect(names).toHaveLength(4);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it('closes on ⌘K / Ctrl+K from its own input', () => {
    // cmdk reads Ctrl+K as "previous item"; the palette must still close.
    fireEvent.keyDown(input(), { key: 'k', ctrlKey: true });
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('puts tasks first when the query is a task number', async () => {
    fireEvent.change(input(), { target: { value: '7' } });
    await screen.findByRole('option', { name: /OPS-7 Send invoice/ });
    await waitFor(() => expect(screen.getAllByRole('option')[0]!.getAttribute('aria-label')).toMatch(/^OPS-7/));
  });

  it('waits for the task search when Enter comes before it answers', async () => {
    fireEvent.change(input(), { target: { value: '7' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    // Not "Create task “7”", which is all there is to highlight until the search answers.
    expect(useUi.getState().quickAdd.open).toBe(false);
    expect(useUi.getState().paletteOpen).toBe(true);
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith('task-7'));
    expect(useUi.getState().quickAdd.open).toBe(false);
    expect(useUi.getState().paletteOpen).toBe(false);
  });

  it('does not open the last query’s task when Enter comes before the new results', async () => {
    fireEvent.change(input(), { target: { value: '7' } });
    await waitFor(() => expect(screen.getByRole('option', { name: /^OPS-7/ }).getAttribute('aria-selected')).toBe('true'));
    // "77" finds nothing, but OPS-7 stays on screen (and highlighted) until the search says so.
    fireEvent.change(input(), { target: { value: '77' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect(useUi.getState().quickAdd).toMatchObject({ open: true, defaults: { title: '77' } }));
    expect(mocks.open).not.toHaveBeenCalled();
    act(() => useUi.getState().closeQuickAdd());
  });

  it('runs a place at once on Enter: places lead the tasks anyway', () => {
    fireEvent.change(input(), { target: { value: 'payr' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(screen.getByTestId('where').textContent).toBe('/w/acme/n/list-2');
  });

  function mountWithList(name: string) {
    cleanup();
    const tree = buildTree([node({ id: 'space', kind: 'space', name: 'Ops' }), node({ id: 'list-1', kind: 'list', name, parent_id: 'space', ancestor_ids: ['space'] })]);
    mocks.env = { tree, prefix: 'OPS', statusById: new Map(), perm: () => 4 } as unknown as FieldEnv;
    act(() => useUi.getState().setPalette(true));
    mount('/w/acme/n/list-1');
  }

  it('leads with the action whose name was typed, ahead of places that contain the words', async () => {
    mountWithList('Go to Home, Inbox and back');
    fireEvent.change(input(), { target: { value: 'go to inbox' } });
    expect(screen.getAllByRole('option')[0]!.getAttribute('aria-label')).toMatch(/^Go to Inbox/);
    expect(screen.getByRole('option', { name: /^Go to Inbox/ }).getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalled());
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(screen.getByTestId('where').textContent).toBe('/w/acme/inbox');
  });

  it('puts tasks above a place that only has the letters typed, in order', async () => {
    mountWithList('Sales energy dashboard');
    fireEvent.change(input(), { target: { value: 'send' } });
    expect(screen.getByRole('option', { name: /^list Sales energy dashboard/ })).toBeTruthy();
    // Enter before the tasks arrive waits for them rather than opening the guess.
    fireEvent.keyDown(input(), { key: 'Enter' });
    await waitFor(() => expect(mocks.open).toHaveBeenCalledWith('task-7'));
    expect(screen.getByTestId('where').textContent).toBe('/w/acme/n/list-1');
  });

  it('keeps a place that holds the words typed above the tasks', async () => {
    mountWithList('Send queue');
    fireEvent.change(input(), { target: { value: 'send' } });
    await screen.findByRole('option', { name: /OPS-7 Send invoice/ });
    const names = screen.getAllByRole('option').map((o) => o.getAttribute('aria-label'));
    expect(names.slice(0, 2)).toEqual([expect.stringMatching(/^list Send queue/), expect.stringMatching(/^OPS-7/)]);
  });

  it('keeps places first when the text is only part of an action name', () => {
    mountWithList('Go to Home, Inbox and back');
    fireEvent.change(input(), { target: { value: 'inbox' } });
    expect(screen.getAllByRole('option')[0]!.getAttribute('aria-label')).toMatch(/^list Go to Home, Inbox and back/);
  });

  it('closes the phone drawer it was opened from once something is chosen', async () => {
    act(() => useUi.getState().setMobileNav(true));
    fireEvent.change(input(), { target: { value: 'send' } });
    await screen.findByRole('option', { name: /OPS-7 Send invoice/ });
    fireEvent.click(screen.getByRole('option', { name: /^Create task “send”/ }));
    expect(useUi.getState().quickAdd.open).toBe(true);
    expect(useUi.getState().mobileNavOpen).toBe(false);
    act(() => useUi.getState().closeQuickAdd());
  });

  it('opens the invite dialog from Invite people', () => {
    fireEvent.click(screen.getByRole('option', { name: /^Invite people/ }));
    expect(screen.getByTestId('where').textContent).toBe('/w/acme/settings/members?invite');
  });

  it('creates in the list of the task on screen', () => {
    cleanup();
    act(() => useUi.getState().setPalette(true));
    mount(`/w/acme/everything?task=${SHOWN}`);
    fireEvent.click(screen.getByRole('option', { name: /^Create task/ }));
    expect(useUi.getState().quickAdd).toMatchObject({ open: true, listId: 'list-2' });
    act(() => useUi.getState().closeQuickAdd());
  });

  it('offers to create a task with what was typed', async () => {
    fireEvent.change(input(), { target: { value: 'Draft memo friday' } });
    fireEvent.click(screen.getByRole('option', { name: /^Create task “Draft memo friday”/ }));
    expect(useUi.getState().quickAdd).toMatchObject({ open: true, listId: 'list-1', defaults: { title: 'Draft memo friday' } });
    act(() => useUi.getState().closeQuickAdd());
  });
});
