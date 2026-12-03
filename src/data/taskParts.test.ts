import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  updates: [] as { patch: Record<string, unknown>; id: string; resolve: (v: { error: unknown }) => void }[],
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: () => ({
      update: (patch: Record<string, unknown>) => ({
        eq: (_col: string, id: string) =>
          new Promise((resolve) => {
            mocks.updates.push({ patch, id, resolve });
          }),
      }),
    }),
  },
  db: {},
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));

const { updateChecklistItem, mentionsIn, plainText } = await import('./taskParts');
const { queryClient } = await import('./queryClient');
const { resetPending } = await import('./pending');
const { taskKeys } = await import('./tasks');

const settle = () => new Promise((r) => setTimeout(r, 0));
const key = taskKeys.part('t', 'checklists');
const item = (id: string, done = false) => ({ id, task_id: 't', checklist_id: 'c', title: id, done, assignee_id: null, rank: 'a0', workspace_id: 'ws', list_id: 'L', created_at: '', updated_at: '' });
const doneOf = (id: string) => queryClient.getQueryData<{ items: { id: string; done: boolean }[] }[]>(key)![0]!.items.find((i) => i.id === id)!.done;

afterEach(() => {
  mocks.updates.length = 0;
  queryClient.clear();
  resetPending();
  vi.clearAllMocks();
});

describe('updateChecklistItem', () => {
  it('sends quick toggles of one item in order and re-reads once, after the last', async () => {
    queryClient.setQueryData(key, [{ id: 'c', task_id: 't', name: 'Steps', rank: 'a0', items: [item('i1'), item('i2')] }]);
    const refresh = vi.spyOn(queryClient, 'invalidateQueries');
    const first = updateChecklistItem('t', 'i1', { done: true });
    await settle();
    expect(doneOf('i1')).toBe(true);
    const second = updateChecklistItem('t', 'i1', { done: false });
    const other = updateChecklistItem('t', 'i2', { done: true });
    await settle();
    expect(doneOf('i1')).toBe(false);
    expect(doneOf('i2')).toBe(true);
    // The uncheck waits for the check; the other item does not.
    expect(mocks.updates.map((u) => [u.id, u.patch.done])).toEqual([
      ['i1', true],
      ['i2', true],
    ]);
    mocks.updates[0]!.resolve({ error: null });
    await first;
    await settle();
    expect(mocks.updates.map((u) => [u.id, u.patch.done])).toContainEqual(['i1', false]);
    expect(refresh).not.toHaveBeenCalled();
    mocks.updates[1]!.resolve({ error: null });
    mocks.updates[2]!.resolve({ error: null });
    await Promise.all([second, other]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(doneOf('i1')).toBe(false);
  });

  it('reports a failed write and re-reads the checklist', async () => {
    queryClient.setQueryData(key, [{ id: 'c', task_id: 't', name: 'Steps', rank: 'a0', items: [item('i1')] }]);
    const refresh = vi.spyOn(queryClient, 'invalidateQueries');
    const done = updateChecklistItem('t', 'i1', { done: true });
    await settle();
    mocks.updates[0]!.resolve({ error: { message: 'nope' } });
    await done;
    expect(mocks.toast.error).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledWith({ queryKey: key });
  });
});

describe('comment text', () => {
  it('reads mentions and plain text out of a document', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Hi ' }, { type: 'mention', attrs: { id: 'u-sam', label: 'Sam' } }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'second' }, { type: 'hardBreak' }, { type: 'text', text: 'line' }] },
      ],
    };
    expect(mentionsIn(doc)).toEqual(['u-sam']);
    expect(plainText(doc)).toBe('Hi @Sam\nsecond\nline');
  });
});
