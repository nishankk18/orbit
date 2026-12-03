/**
 * The optimistic write path against a scripted server: requests resolve when a test says so, so
 * responses, realtime echoes, refetches and failures can be made to arrive in any order.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Status, TaskRow } from '../lib/types';
import { status, task } from '../test/fixtures';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }),
}));

vi.mock('../lib/supabase', () => ({ supabase: { rpc: mocks.rpc, from: mocks.from }, db: { from: mocks.from } }));
vi.mock('sonner', () => ({ toast: mocks.toast }));

const { createTasks, dropRows, trashTasks, updateTasks, writeRows } = await import('./mutations');
const { queryClient } = await import('./queryClient');
const { resetPending, setStatusLookup } = await import('./pending');
const { applyPatch } = await import('./reconcile');
const { fetchTasksForLists, loadList, taskKeys } = await import('./tasks');
const { useUndo } = await import('../stores/undo');

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

type Call = { fn: string; args: Record<string, unknown>; reply: Deferred<{ data: unknown; error: unknown }> };
let calls: Call[] = [];

/** Lets promise callbacks (and the next request in a task's queue) run. */
const settle = () => new Promise((r) => setTimeout(r, 0));

const STATUSES = new Map<string, Status>([
  ['s-todo', status('s-todo', 'To do', 'todo', 'a0')],
  ['s-done', status('s-done', 'Done', 'done', 'a1')],
]);

function list(listId: string): TaskRow[] {
  return queryClient.getQueryData<TaskRow[]>(taskKeys.list(listId)) ?? [];
}
const inList = (listId: string, id: string) => list(listId).find((t) => t.id === id);

/** What the server would answer: the patch applied and the version bumped. */
function served(row: TaskRow, patch: Parameters<typeof applyPatch>[1], bump = 1): TaskRow {
  return { ...applyPatch(row, patch, (id) => STATUSES.get(id)), version: row.version + bump };
}

beforeEach(() => {
  calls = [];
  mocks.rpc.mockImplementation((fn: string, args: Record<string, unknown>) => {
    const reply = deferred<{ data: unknown; error: unknown }>();
    calls.push({ fn, args, reply });
    return reply.promise;
  });
  setStatusLookup((id) => STATUSES.get(id));
});

afterEach(() => {
  queryClient.clear();
  resetPending();
  useUndo.setState({ stack: [] });
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('updateTasks', () => {
  it('applies an edit at once and survives the response and its echo in either order', async () => {
    for (const echoFirst of [false, true]) {
      const t = task({ id: 't', list_id: 'L', title: 'A', version: 1 });
      queryClient.setQueryData(taskKeys.list('L'), [t]);
      calls = [];
      const done = updateTasks(['t'], { title: 'B' });
      expect(inList('L', 't')!.title).toBe('B');
      const v2 = served(t, { title: 'B' });
      if (echoFirst) writeRows([v2]);
      calls[0]!.reply.resolve({ data: [v2], error: null });
      expect(await done).toBe(true);
      if (!echoFirst) writeRows([v2]);
      expect(inList('L', 't')).toMatchObject({ title: 'B', version: 2 });
      // A stale copy from before the edit never wins.
      writeRows([t]);
      expect(inList('L', 't')).toMatchObject({ title: 'B', version: 2 });
      queryClient.clear();
    }
  });

  it('keeps an identical echo from replacing the cache (no re-render of the whole view)', async () => {
    const t = task({ id: 't', list_id: 'L', version: 1 });
    queryClient.setQueryData(taskKeys.list('L'), [t, task({ id: 'u', list_id: 'L' })]);
    const done = updateTasks(['t'], { priority: 2 });
    const v2 = served(t, { priority: 2 });
    calls[0]!.reply.resolve({ data: [v2], error: null });
    await done;
    const cache = list('L');
    writeRows([JSON.parse(JSON.stringify(v2)) as TaskRow]);
    expect(list('L')).toBe(cache);
  });

  it('sends two quick edits to one task in order and keeps both', async () => {
    const t = task({ id: 't', list_id: 'L', title: 'A', priority: 0, version: 1 });
    queryClient.setQueryData(taskKeys.list('L'), [t]);
    const first = updateTasks(['t'], { title: 'B' });
    const second = updateTasks(['t'], { priority: 2 });
    expect(inList('L', 't')).toMatchObject({ title: 'B', priority: 2 });
    // The second waits for the first, so the server applies them in the order they were made.
    await settle();
    expect(calls).toHaveLength(1);

    const v2 = served(t, { title: 'B' });
    calls[0]!.reply.resolve({ data: [v2], error: null });
    await settle();
    // The first's response does not undo the second, still in flight.
    expect(inList('L', 't')).toMatchObject({ title: 'B', priority: 2 });
    expect(calls).toHaveLength(2);
    expect(calls[1]!.args.p_patch).toEqual({ priority: 2 });
    writeRows([v2]);
    expect(inList('L', 't')).toMatchObject({ title: 'B', priority: 2 });

    const v3 = served(v2, { priority: 2 });
    calls[1]!.reply.resolve({ data: [v3], error: null });
    await Promise.all([first, second]);
    writeRows([v2]);
    expect(inList('L', 't')).toMatchObject({ title: 'B', priority: 2, version: 3 });
  });

  it('does not hold up edits to other tasks', async () => {
    queryClient.setQueryData(taskKeys.list('L'), [task({ id: 't', list_id: 'L' }), task({ id: 'u', list_id: 'L' })]);
    void updateTasks(['t'], { title: 'X' });
    void updateTasks(['u'], { title: 'Y' });
    await settle();
    expect(calls).toHaveLength(2);
  });

  it('rolls back a failed edit but keeps a later one still in flight', async () => {
    const t = task({ id: 't', list_id: 'L', title: 'A', priority: 0, version: 1 });
    queryClient.setQueryData(taskKeys.list('L'), [t]);
    const first = updateTasks(['t'], { title: 'B' });
    const second = updateTasks(['t'], { priority: 3 });
    calls[0]!.reply.resolve({ data: null, error: { message: 'no' } });
    expect(await first).toBe(false);
    expect(mocks.toast.error).toHaveBeenCalled();
    expect(inList('L', 't')).toMatchObject({ title: 'A', priority: 3 });
    await settle();
    calls[1]!.reply.resolve({ data: [served(t, { priority: 3 })], error: null });
    expect(await second).toBe(true);
    expect(inList('L', 't')).toMatchObject({ title: 'A', priority: 3, version: 2 });
  });

  it('moves a task between list caches, and back when the move fails', async () => {
    const t = task({ id: 't', list_id: 'L', group_id: 'g', version: 1 });
    queryClient.setQueryData(taskKeys.list('L'), [t]);
    queryClient.setQueryData(taskKeys.list('M'), [task({ id: 'm', list_id: 'M' })]);

    const ok = updateTasks(['t'], { list_id: 'M' });
    expect(inList('L', 't')).toBeUndefined();
    expect(inList('M', 't')).toMatchObject({ list_id: 'M', group_id: null });
    const v2 = served(t, { list_id: 'M' });
    calls[0]!.reply.resolve({ data: [v2], error: null });
    await ok;
    // The echo on the new list, and the old list's "removed".
    writeRows([v2]);
    dropRows('L', ['t']);
    expect(inList('L', 't')).toBeUndefined();
    expect(inList('M', 't')).toMatchObject({ version: 2 });

    const back = updateTasks(['t'], { list_id: 'L' });
    expect(inList('L', 't')).toBeDefined();
    calls[1]!.reply.resolve({ data: null, error: { message: 'You cannot move tasks to that list.' } });
    expect(await back).toBe(false);
    expect(inList('L', 't')).toBeUndefined();
    expect(inList('M', 't')).toMatchObject({ list_id: 'M', version: 2 });
  });

  it('registers an undo that restores each task’s own previous value', async () => {
    queryClient.setQueryData(taskKeys.list('L'), [task({ id: 'a', list_id: 'L', priority: 1 }), task({ id: 'b', list_id: 'L', priority: 2 })]);
    const done = updateTasks(['a', 'b'], { priority: 4 }, { undo: 'Priority changed' });
    calls[0]!.reply.resolve({ data: list('L').map((r) => ({ ...r, version: 2 })), error: null });
    await done;
    void useUndo.getState().undoLast();
    await settle();
    expect(calls.slice(1).map((c) => [c.args.p_ids, c.args.p_patch])).toEqual(
      expect.arrayContaining([
        [['a'], { priority: 1 }],
        [['b'], { priority: 2 }],
      ]),
    );
  });

  it('stays linear on a 10,000-task list (bulk edit of 5,000)', async () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => task({ id: `t${i}`, list_id: 'L' }));
    queryClient.setQueryData(taskKeys.list('L'), rows);
    const ids = rows.slice(0, 5_000).map((r) => r.id);
    const t0 = performance.now();
    const done = updateTasks(ids, { priority: 1 });
    const optimisticMs = performance.now() - t0;
    expect(list('L').filter((r) => r.priority === 1)).toHaveLength(5_000);
    calls[0]!.reply.resolve({ data: rows.slice(0, 5_000).map((r) => served(r, { priority: 1 })), error: null });
    const t1 = performance.now();
    await done;
    const responseMs = performance.now() - t1;
    // The old per-row loops took seconds here.
    expect(optimisticMs).toBeLessThan(250);
    expect(responseMs).toBeLessThan(250);
  });
});

describe('trashTasks', () => {
  it('takes subtasks along and is not undone by a late response or echo of an earlier edit', async () => {
    const t = task({ id: 't', list_id: 'L', title: 'A', version: 1 });
    const kid = task({ id: 'kid', list_id: 'L', parent_id: 't' });
    const grandkid = task({ id: 'gk', list_id: 'M', parent_id: 'kid' });
    queryClient.setQueryData(taskKeys.list('L'), [t, kid, task({ id: 'other', list_id: 'L' })]);
    queryClient.setQueryData(taskKeys.list('M'), [grandkid]);

    const edit = updateTasks(['t'], { title: 'B' });
    const trashed = trashTasks(['t']);
    expect(list('L').map((r) => r.id)).toEqual(['other']);
    expect(list('M')).toEqual([]);
    await settle();
    // The delete waits for the edit already on its way.
    expect(calls.map((c) => c.fn)).toEqual(['update_tasks']);

    const v2 = served(t, { title: 'B' });
    calls[0]!.reply.resolve({ data: [v2], error: null });
    await edit;
    await settle();
    expect(inList('L', 't')).toBeUndefined();
    expect(calls[1]).toMatchObject({ fn: 'trash_tasks', args: { p_ids: ['t'] } });
    calls[1]!.reply.resolve({ data: 'batch-1', error: null });
    await trashed;
    // The edit's echo arrives after the delete went through.
    writeRows([v2]);
    expect(inList('L', 't')).toBeUndefined();
    // Then the delete's own echo.
    writeRows([{ ...v2, version: 3, deleted_at: '2026-10-08T12:00:00Z' }]);
    writeRows([v2]);
    expect(inList('L', 't')).toBeUndefined();

    // Undo restores; the restore's echo (newer) is welcome.
    const undone = useUndo.getState().undoLast();
    await settle();
    expect(calls[2]).toMatchObject({ fn: 'restore_batch', args: { p_batch: 'batch-1' } });
    calls[2]!.reply.resolve({ data: null, error: null });
    await undone;
    writeRows([{ ...v2, version: 4 }]);
    expect(inList('L', 't')).toMatchObject({ title: 'B', version: 4 });
  });

  it('puts the tasks back when the delete fails', async () => {
    const t = task({ id: 't', list_id: 'L', version: 1 });
    queryClient.setQueryData(taskKeys.list('L'), [t]);
    const trashed = trashTasks(['t']);
    expect(inList('L', 't')).toBeUndefined();
    await settle();
    calls[0]!.reply.resolve({ data: null, error: { message: 'no' } });
    await trashed;
    expect(mocks.toast.error).toHaveBeenCalled();
    // The list is refetched; rows for the task are accepted again meanwhile.
    writeRows([t]);
    expect(inList('L', 't')).toBeDefined();
  });

  it('stays linear on a 10,000-task list (deleting 5,000)', async () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => task({ id: `t${i}`, list_id: 'L', parent_id: i >= 9_000 ? `t${i - 9_000}` : null }));
    queryClient.setQueryData(taskKeys.list('L'), rows);
    const t0 = performance.now();
    void trashTasks(rows.slice(0, 5_000).map((r) => r.id));
    const ms = performance.now() - t0;
    // 5,000 parents plus the 1,000 subtasks under the first 1,000 of them.
    expect(list('L')).toHaveLength(4_000);
    expect(ms).toBeLessThan(250);
  });
});

describe('createTasks', () => {
  const ctx = { me: 'u-me', workspaceId: 'ws' };

  function insertReturns(result: Promise<{ data: unknown; error: unknown }>) {
    const select = vi.fn(() => result);
    const insert = vi.fn(() => ({ select }));
    mocks.from.mockReturnValue({ insert });
    return insert;
  }

  it('shows new tasks at once and swaps in the saved rows', async () => {
    queryClient.setQueryData(taskKeys.list('L'), [task({ id: 'x', list_id: 'L' })]);
    const reply = deferred<{ data: unknown; error: unknown }>();
    const insert = insertReturns(reply.promise);
    const done = createTasks([{ id: 'new', list_id: 'L', title: 'Fresh', status_id: 's-todo' }], ctx);
    expect(inList('L', 'new')).toMatchObject({ title: 'Fresh', version: 0, status_category: 'todo' });
    expect(insert.mock.calls[0]![0]).toEqual([expect.not.objectContaining({ workspace_id: expect.anything() })]);
    // The realtime echo may beat the response.
    const saved = { ...inList('L', 'new')!, number: 42, version: 1 };
    writeRows([saved]);
    reply.resolve({ data: [saved], error: null });
    expect(await done).toEqual([saved]);
    expect(inList('L', 'new')).toMatchObject({ number: 42, version: 1 });
  });

  it('holds an edit to a new task until the task exists on the server', async () => {
    queryClient.setQueryData(taskKeys.list('L'), []);
    const reply = deferred<{ data: unknown; error: unknown }>();
    insertReturns(reply.promise);
    const created = createTasks([{ id: 'new', list_id: 'L', title: 'Fresh' }], ctx);
    const edited = updateTasks(['new'], { status_id: 's-done' });
    expect(inList('L', 'new')).toMatchObject({ status_id: 's-done', status_category: 'done' });
    await settle();
    // Sent now, the edit would find no task and be lost when the insert's row arrives.
    expect(calls).toHaveLength(0);
    const saved = { ...inList('L', 'new')!, status_id: null, status_category: 'todo' as const, completed_at: null, number: 7, version: 1 };
    reply.resolve({ data: [saved], error: null });
    await created;
    // The saved row (without the edit) arrives while the edit is still pending: it stays applied.
    expect(inList('L', 'new')).toMatchObject({ number: 7, status_id: 's-done' });
    await settle();
    expect(calls).toHaveLength(1);
    calls[0]!.reply.resolve({ data: [served(saved, { status_id: 's-done' })], error: null });
    expect(await edited).toBe(true);
    expect(inList('L', 'new')).toMatchObject({ number: 7, status_id: 's-done', version: 2 });
  });

  it('takes the new tasks away again when the insert fails', async () => {
    const existing = task({ id: 'x', list_id: 'L' });
    queryClient.setQueryData(taskKeys.list('L'), [existing]);
    queryClient.setQueryData(taskKeys.list('M'), []);
    insertReturns(Promise.resolve({ data: null, error: { message: 'Row level security' } }));
    const saved = await createTasks(
      [
        { id: 'n1', list_id: 'L', title: 'One' },
        { id: 'n2', list_id: 'M', title: 'Two' },
      ],
      ctx,
    );
    expect(saved).toBeNull();
    expect(list('L')).toEqual([existing]);
    expect(list('M')).toEqual([]);
    expect(mocks.toast.error).toHaveBeenCalled();
  });
});

describe('reading a list while it changes', () => {
  /** A refetch of a loaded list, the way invalidation or a window focus runs one. */
  const refetch = (listId: string) => queryClient.fetchQuery({ queryKey: taskKeys.list(listId), queryFn: () => loadList(listId), staleTime: 0 });

  /** Scripts supabase.from('tasks').select(...)...range() for the list reads. */
  function readsReturn(pages: Deferred<{ data: TaskRow[]; error: null; count: number }>[]) {
    let n = 0;
    const builder = {
      select: () => builder,
      in: () => builder,
      is: () => builder,
      order: () => builder,
      range: () => pages[n++]!.promise,
    };
    mocks.from.mockReturnValue(builder);
  }

  it('replays writes that landed during the read, versions deciding', async () => {
    const t = task({ id: 't', list_id: 'L', title: 'A', version: 1 });
    const u = task({ id: 'u', list_id: 'L', version: 1 });
    const w = task({ id: 'w', list_id: 'L', title: 'Fresh', version: 5 });
    queryClient.setQueryData(taskKeys.list('L'), [t, u, w]);
    const page = deferred<{ data: TaskRow[]; error: null; count: number }>();
    readsReturn([page]);
    const read = refetch('L');
    await settle();
    // Meanwhile: an edit's echo, a task moved away, a task added (optimistically, then saved).
    writeRows([{ ...t, title: 'B', version: 2 }]);
    dropRows('L', ['u']);
    writeRows([task({ id: 'v', list_id: 'L', title: 'Added', version: 1 })]);
    // The read ran before all that, but saw w newer than what came in meanwhile.
    writeRows([{ ...w, title: 'Old', version: 4 }]);
    page.resolve({ data: [t, u, w], error: null, count: 3 });
    const rows = await read;
    expect(rows.map((r) => [r.id, r.title, r.version])).toEqual([
      ['t', 'B', 2],
      ['w', 'Fresh', 5],
      ['v', 'Added', 1],
    ]);
  });

  it('keeps an edit still in flight, including a move out of the list', async () => {
    const t = task({ id: 't', list_id: 'L', version: 1 });
    const u = task({ id: 'u', list_id: 'L', version: 1 });
    queryClient.setQueryData(taskKeys.list('L'), [t, u]);
    queryClient.setQueryData(taskKeys.list('M'), []);
    void updateTasks(['t'], { list_id: 'M' });
    void updateTasks(['u'], { priority: 2 });
    const page = deferred<{ data: TaskRow[]; error: null; count: number }>();
    readsReturn([page]);
    const read = refetch('L');
    await settle();
    page.resolve({ data: [t, u], error: null, count: 2 });
    expect((await read).map((r) => [r.id, r.priority])).toEqual([['u', 2]]);
  });

  it('does not bring back a task deleted here while the read was out', async () => {
    const t = task({ id: 't', list_id: 'L', version: 1 });
    queryClient.setQueryData(taskKeys.list('L'), [t]);
    const page = deferred<{ data: TaskRow[]; error: null; count: number }>();
    readsReturn([page]);
    const read = refetch('L');
    await settle();
    void trashTasks(['t']);
    page.resolve({ data: [t], error: null, count: 1 });
    expect(await read).toEqual([]);
  });

  it('pages past 1,000 rows and drops a row two pages both returned', async () => {
    const rows = Array.from({ length: 1_500 }, (_, i) => task({ id: `r${String(i).padStart(4, '0')}`, list_id: 'L' }));
    const first = deferred<{ data: TaskRow[]; error: null; count: number }>();
    const second = deferred<{ data: TaskRow[]; error: null; count: number }>();
    readsReturn([first, second]);
    const read = fetchTasksForLists(['L']);
    first.resolve({ data: rows.slice(0, 1_000), error: null, count: 1_500 });
    await settle();
    // A row inserted before the second page's offset shifted the last of page one onto it.
    second.resolve({ data: rows.slice(999), error: null, count: 1_500 });
    const out = await read;
    expect(out).toHaveLength(1_500);
    expect(new Set(out.map((r) => r.id)).size).toBe(1_500);
  });
});
