// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Profile, Tag } from '../../lib/types';
import { node } from '../../test/fixtures';
import type { FieldEnv } from '../fields/env';

const mocks = vi.hoisted(() => {
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  // supabase.from('tasks').select('rank')…maybeSingle(): the last rank of a list nobody has loaded.
  const lastRank = vi.fn(async () => ({ data: { rank: 'a5' } as { rank: string } | null, error: null }));
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'is', 'order', 'limit']) chain[m] = vi.fn(() => chain);
  chain.maybeSingle = lastRank;
  return {
    from: vi.fn(() => chain),
    chain,
    lastRank,
    toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
    createTasks: vi.fn(async (inputs: { id?: string; title: string }[]): Promise<unknown[] | null> => inputs.map((t, i) => ({ ...t, number: 41 + i }))),
    createTagIn: vi.fn(async () => 'tag-new'),
    open: vi.fn(),
    perm: 4,
    env: null as unknown as FieldEnv,
  };
});

vi.mock('../../lib/supabase', () => ({ supabase: { from: mocks.from }, db: {} }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('../../data/mutations', () => ({ createTasks: mocks.createTasks }));
vi.mock('../task/open', async (importOriginal) => ({ ...(await importOriginal<object>()), useOpenTask: () => mocks.open }));
vi.mock('../fields/env', () => ({ useFieldEnv: () => mocks.env }));
vi.mock('../../data/workspace', async (importOriginal) => ({ ...(await importOriginal<object>()), useNodes: () => ({ isLoading: false }) }));

import { queryClient } from '../../data/queryClient';
import { buildTree } from '../../data/workspace';
import { task } from '../../test/fixtures';
import { useUi } from '../../stores/ui';
import QuickAdd from './QuickAdd';

const sam = { id: 'u-sam', display_name: 'Sam Lee', email: 'sam@orbit.test', color: '#22c55e', avatar_url: null } as Profile;
const billing = { id: 'tag-billing', name: 'billing', color: '#3b82f6', space_id: 'space' } as Tag;

function makeEnv(): FieldEnv {
  const tree = buildTree([
    node({ id: 'space', kind: 'space', name: 'Ops' }),
    node({ id: 'list-1', kind: 'list', name: 'Invoices', parent_id: 'space', ancestor_ids: ['space'] }),
    node({ id: 'list-2', kind: 'list', name: 'Payroll', parent_id: 'space', ancestor_ids: ['space'], rank: 'a1' }),
  ]);
  return {
    wsId: 'ws',
    slug: 'acme',
    prefix: 'OPS',
    me: 'u-me',
    role: 'member',
    tz: 'UTC',
    weekStart: 1,
    tree,
    people: [sam],
    peopleById: new Map([[sam.id, sam]]),
    statusesForList: () => [],
    statusById: new Map(),
    tagsForList: () => [billing],
    tagById: new Map([[billing.id, billing]]),
    groupsForList: () => [],
    createTagIn: mocks.createTagIn,
    canEdit: true,
    perm: () => mocks.perm,
  };
}

function title() {
  return screen.getByRole('textbox', { name: 'Task name' });
}

beforeEach(() => {
  localStorage.clear();
  mocks.perm = 4;
  mocks.env = makeEnv();
  act(() => useUi.getState().openQuickAdd('list-1'));
  render(<QuickAdd />);
});

afterEach(() => {
  act(() => useUi.getState().closeQuickAdd());
  cleanup();
  queryClient.clear();
  vi.clearAllMocks();
});

function created(): Record<string, unknown> {
  const [[inputs]] = mocks.createTasks.mock.calls as unknown as [[Record<string, unknown>[]]];
  return inputs[0]!;
}

describe('QuickAdd', () => {
  it('highlights recognised words and lists them as chips', () => {
    fireEvent.change(title(), { target: { value: 'Pay invoice tomorrow !high @sam #billing #q4 ~2h' } });
    const marks = [...document.querySelectorAll('mark')].map((m) => m.textContent);
    expect(marks).toEqual(['tomorrow', '!high', '@sam', '#billing', '#q4', '~2h']);
    expect(screen.getByRole('button', { name: /^Due date: Tomorrow/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Priority: High/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Assignee: Sam Lee/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Tag: q4, new tag/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Estimate: 2h/ })).toBeTruthy();
  });

  it('keeps a clicked chip as text, and can take it back', () => {
    fireEvent.change(title(), { target: { value: 'Read chapter tomorrow' } });
    fireEvent.click(screen.getByRole('button', { name: /^Due date: Tomorrow/ }));
    expect(document.querySelectorAll('mark')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /Use “tomorrow” as the due date again/ }));
    expect(document.querySelectorAll('mark')).toHaveLength(1);
  });

  it('creates on Enter with everything parsed, new tags first, and closes', async () => {
    fireEvent.change(title(), { target: { value: 'Pay invoice !high @sam #billing #q4' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), { target: { value: 'Net 30' } });
    fireEvent.keyDown(title(), { key: 'Enter' });
    expect(useUi.getState().quickAdd.open).toBe(false);
    await waitFor(() => expect(mocks.createTasks).toHaveBeenCalledTimes(1));
    expect(mocks.createTagIn).toHaveBeenCalledWith('list-1', 'q4');
    const [[inputs]] = mocks.createTasks.mock.calls as unknown as [[Record<string, unknown>[]]];
    expect(inputs[0]).toMatchObject({
      list_id: 'list-1',
      title: 'Pay invoice',
      priority: 2,
      assignee_ids: ['u-sam'],
      tag_ids: ['tag-billing', 'tag-new'],
      description_text: 'Net 30',
    });
    expect(localStorage.getItem('orbit.quickAdd.lastList.ws')).toBe('list-1');
  });

  it('opens the new task on Shift+Enter', async () => {
    fireEvent.change(title(), { target: { value: 'Call the bank' } });
    fireEvent.keyDown(title(), { key: 'Enter', shiftKey: true });
    await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1));
    const [[inputs]] = mocks.createTasks.mock.calls as unknown as [[{ id: string }[]]];
    expect(mocks.open).toHaveBeenCalledWith(inputs[0]!.id);
  });

  it('stays open and clears for the next task with Create more', async () => {
    fireEvent.click(screen.getByRole('switch', { name: 'Create more' }));
    fireEvent.change(title(), { target: { value: 'First' } });
    fireEvent.keyDown(title(), { key: 'Enter' });
    expect(useUi.getState().quickAdd.open).toBe(true);
    expect((title() as HTMLTextAreaElement).value).toBe('');
    await waitFor(() => expect(mocks.createTasks).toHaveBeenCalledTimes(1));
  });

  it('creates in the order typed with Create more, even while a new tag is still being made', async () => {
    let finishTag: (id: string) => void = () => {};
    mocks.createTagIn.mockImplementationOnce(() => new Promise<string>((resolve) => (finishTag = resolve)));
    fireEvent.click(screen.getByRole('switch', { name: 'Create more' }));
    for (const text of ['First', 'Second #q4', 'Third']) {
      fireEvent.change(title(), { target: { value: text } });
      fireEvent.keyDown(title(), { key: 'Enter' });
    }
    await waitFor(() => expect(mocks.createTasks).toHaveBeenCalledTimes(1));
    // "Third" has no tag to wait for, but it does not jump ahead of "Second".
    await new Promise((r) => setTimeout(r, 20));
    expect(mocks.createTasks).toHaveBeenCalledTimes(1);
    finishTag('tag-new');
    await waitFor(() => expect(mocks.createTasks).toHaveBeenCalledTimes(3));
    const calls = mocks.createTasks.mock.calls as unknown as [{ title: string; rank: string; tag_ids: string[] }[]][];
    const rows = calls.map(([[t]]) => t!);
    expect(rows.map((t) => t.title)).toEqual(['First', 'Second', 'Third']);
    expect(rows[1]!.tag_ids).toEqual(['tag-new']);
    // The list is not loaded, so the server says "a5" each time; the ranks still follow on.
    expect(rows[0]!.rank > 'a5').toBe(true);
    expect(rows[1]!.rank > rows[0]!.rank).toBe(true);
    expect(rows[2]!.rank > rows[1]!.rank).toBe(true);
  });

  it('asks for a name when everything typed is a detail', () => {
    fireEvent.change(title(), { target: { value: 'tomorrow !high' } });
    // Not while typing: the name often comes after the date.
    expect(screen.getByRole('status').textContent).toBe('');
    expect((screen.getByRole('button', { name: /Create task/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(title(), { key: 'Enter' });
    expect(mocks.createTasks).not.toHaveBeenCalled();
    expect(useUi.getState().quickAdd.open).toBe(true);
    expect(screen.getByRole('status').textContent).toMatch(/Add a name/);
    fireEvent.change(title(), { target: { value: 'tomorrow !high Book flights' } });
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('ignores the Enter that confirms an IME candidate', () => {
    fireEvent.change(title(), { target: { value: '会議' } });
    fireEvent.keyDown(title(), { key: 'Enter', keyCode: 229 });
    expect(mocks.createTasks).not.toHaveBeenCalled();
  });

  it('puts the task after the last one in a loaded list', async () => {
    queryClient.setQueryData(['tasks', 'list-1'], [task({ list_id: 'list-1', rank: 'a3' }), task({ list_id: 'list-1', rank: 'a1' }), task({ list_id: 'list-1', rank: 'b0', parent_id: 'p' })]);
    fireEvent.change(title(), { target: { value: 'Last one' } });
    fireEvent.keyDown(title(), { key: 'Enter' });
    await waitFor(() => expect(mocks.createTasks).toHaveBeenCalledTimes(1));
    const rank = created().rank as string;
    expect(rank > 'a3' && rank < 'b0').toBe(true);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('asks the server for the last rank of a list nobody has loaded', async () => {
    fireEvent.change(title(), { target: { value: 'Last one' } });
    fireEvent.keyDown(title(), { key: 'Enter' });
    await waitFor(() => expect(mocks.createTasks).toHaveBeenCalledTimes(1));
    expect(mocks.from).toHaveBeenCalledWith('tasks');
    expect(mocks.chain.eq).toHaveBeenCalledWith('list_id', 'list-1');
    expect(mocks.chain.is).toHaveBeenCalledWith('parent_id', null);
    expect(mocks.chain.order).toHaveBeenCalledWith('rank', { ascending: false });
    expect((created().rank as string) > 'a5').toBe(true);
  });

  it('keeps the text as a draft when creating fails after the dialog closed', async () => {
    mocks.createTasks.mockResolvedValueOnce(null);
    fireEvent.change(title(), { target: { value: 'Pay rent' } });
    fireEvent.keyDown(title(), { key: 'Enter' });
    expect(useUi.getState().quickAdd.open).toBe(false);
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
    // It does not pop back up over whatever the person is doing now.
    expect(useUi.getState().quickAdd.open).toBe(false);
    const [message, options] = mocks.toast.mock.calls[0] as unknown as [string, { action: { onClick: () => void } }];
    expect(message).toMatch(/kept as a draft/);
    act(() => options.action.onClick());
    expect(useUi.getState().quickAdd).toMatchObject({ open: true, listId: 'list-1' });
    expect((title() as HTMLTextAreaElement).value).toBe('Pay rent');
  });

  it('will not create in a list the person can only view', () => {
    mocks.perm = 1;
    fireEvent.change(title(), { target: { value: 'Not allowed' } });
    expect(screen.getByRole('status').textContent).toMatch(/can view “Invoices” but not add tasks/);
    expect((screen.getByRole('button', { name: /Create task/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(title(), { key: 'Enter' });
    expect(mocks.createTasks).not.toHaveBeenCalled();
  });
});
