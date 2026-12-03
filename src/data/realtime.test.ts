// @vitest-environment jsdom
/**
 * Channel bookkeeping: one channel per topic however many components want it, closed a while
 * after the last one leaves, never reused while it is still leaving, and a catch-up refetch
 * whenever this tab may have missed broadcasts.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { task } from '../test/fixtures';

type Handler = { type: string; filter: { event?: string }; cb: (msg: { payload?: unknown }) => void };

class FakeChannel {
  handlers: Handler[] = [];
  status?: (s: string) => void;
  tracked: unknown[] = [];
  state: Record<string, unknown[]> = {};
  constructor(
    public topic: string,
    public opts: unknown,
  ) {}
  on(type: string, filter: { event?: string }, cb: Handler['cb']) {
    this.handlers.push({ type, filter, cb });
    return this;
  }
  subscribe(cb: (s: string) => void) {
    this.status = cb;
    return this;
  }
  track(p: unknown) {
    this.tracked.push(p);
    return Promise.resolve('ok');
  }
  presenceState() {
    return this.state;
  }
  emit(type: string, event: string, payload?: unknown) {
    for (const h of this.handlers) if (h.type === type && h.filter.event === event) h.cb({ payload });
  }
}

const mocks = vi.hoisted(() => ({
  created: [] as unknown[],
  removals: [] as { channel: unknown; done: () => void }[],
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    channel: (topic: string, opts: unknown) => {
      const c = new FakeChannel(topic, opts);
      mocks.created.push(c);
      return c;
    },
    removeChannel: (channel: unknown) =>
      new Promise<string>((resolve) => {
        mocks.removals.push({ channel, done: () => resolve('ok') });
      }),
  },
  db: {},
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() }) }));

const { closeAllChannels, useChannels, usePresence } = await import('./realtime');
const { queryClient } = await import('./queryClient');
const { taskKeys } = await import('./tasks');

const created = () => mocks.created as FakeChannel[];
const channelsFor = (topic: string) => created().filter((c) => c.topic === topic);

beforeEach(() => {
  vi.useFakeTimers();
  mocks.created.length = 0;
  mocks.removals.length = 0;
});

afterEach(async () => {
  closeAllChannels();
  mocks.removals.forEach((r) => r.done());
  await vi.advanceTimersByTimeAsync(0);
  queryClient.clear();
  vi.useRealTimers();
});

describe('useChannels', () => {
  it('shares one channel per topic and closes it 15s after the last user leaves', () => {
    const a = renderHook(() => useChannels(['list:a', 'task:t']));
    const b = renderHook(() => useChannels(['list:a']));
    expect(channelsFor('list:a')).toHaveLength(1);
    expect(channelsFor('task:t')).toHaveLength(1);
    expect(channelsFor('list:a')[0]!.opts).toEqual({ config: { private: true } });
    a.unmount();
    b.unmount();
    vi.advanceTimersByTime(14_000);
    expect(mocks.removals).toHaveLength(0);
    vi.advanceTimersByTime(1_000);
    expect(mocks.removals.map((r) => (r.channel as FakeChannel).topic).sort()).toEqual(['list:a', 'task:t']);
  });

  it('keeps the channel when someone comes back within the linger', () => {
    const a = renderHook(() => useChannels(['list:a']));
    a.unmount();
    vi.advanceTimersByTime(5_000);
    renderHook(() => useChannels(['list:a']));
    vi.advanceTimersByTime(30_000);
    expect(created()).toHaveLength(1);
    expect(mocks.removals).toHaveLength(0);
  });

  it('opens a topic again only once its previous channel has finished leaving', async () => {
    const a = renderHook(() => useChannels(['list:a']));
    a.unmount();
    vi.advanceTimersByTime(15_000);
    expect(mocks.removals).toHaveLength(1);
    // realtime-js would hand back the leaving channel for this topic now.
    renderHook(() => useChannels(['list:a']));
    expect(channelsFor('list:a')).toHaveLength(1);
    await act(async () => {
      mocks.removals[0]!.done();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(channelsFor('list:a')).toHaveLength(2);
    expect(channelsFor('list:a')[1]!.status).toBeTypeOf('function');
  });

  it('refetches after a re-join, and on a first join only what was cached before it', () => {
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    queryClient.setQueryData(taskKeys.list('old'), [task({ list_id: 'old' })]);
    vi.advanceTimersByTime(10);
    renderHook(() => useChannels(['list:old', 'list:new']));
    const old = channelsFor('list:old')[0]!;
    const fresh = channelsFor('list:new')[0]!;
    // list:new's rows arrive after its join started: nothing was missed.
    queryClient.setQueryData(taskKeys.list('new'), [task({ list_id: 'new' })]);
    const refetched = () => queryClient.getQueryCache().findAll({ queryKey: ['tasks'] }).filter((q) => q.state.isInvalidated).map((q) => q.queryKey[1]);
    old.status!('SUBSCRIBED');
    fresh.status!('SUBSCRIBED');
    expect(refetched()).toEqual(['old']);
    expect(spy).toHaveBeenCalled();
    // The socket dropped and came back: everything the topic covers.
    fresh.status!('CHANNEL_ERROR');
    fresh.status!('SUBSCRIBED');
    expect(refetched().sort()).toEqual(['new', 'old']);
  });

  it('routes list messages into the task caches', () => {
    const t = task({ id: 't', list_id: 'a', title: 'Old', version: 1 });
    queryClient.setQueryData(taskKeys.list('a'), [t, task({ id: 'u', list_id: 'a' })]);
    renderHook(() => useChannels(['list:a']));
    const channel = channelsFor('list:a')[0]!;
    channel.emit('broadcast', 'tasks', { rows: [{ ...t, title: 'New', version: 2, description_changed: false }] });
    expect(queryClient.getQueryData<{ title: string }[]>(taskKeys.list('a'))![0]).toMatchObject({ title: 'New' });
    expect(queryClient.getQueryData<object[]>(taskKeys.list('a'))![0]).not.toHaveProperty('description_changed');
    channel.emit('broadcast', 'tasks_removed', { ids: ['u'] });
    expect(queryClient.getQueryData<{ id: string }[]>(taskKeys.list('a'))!.map((r) => r.id)).toEqual(['t']);
  });

  it('closeAllChannels drops everything, and a late release cannot close a newer channel', async () => {
    const a = renderHook(() => useChannels(['ws:w']));
    closeAllChannels();
    expect(mocks.removals).toHaveLength(1);
    // Signed in again: the shell subscribes afresh before the old component unmounts.
    renderHook(() => useChannels(['ws:w']));
    a.unmount();
    await act(async () => {
      mocks.removals[0]!.done();
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(channelsFor('ws:w')).toHaveLength(2);
    expect(mocks.removals).toHaveLength(1);
  });

  it('does not wait forever on a channel that never finishes leaving', async () => {
    const a = renderHook(() => useChannels(['list:stuck']));
    a.unmount();
    vi.advanceTimersByTime(15_000);
    renderHook(() => useChannels(['list:stuck']));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(channelsFor('list:stuck')).toHaveLength(2);
  });
});

describe('usePresence', () => {
  const me = { id: 'u-me', name: 'Alex', color: '#f00' };

  it('shares one presence channel per topic and reports everyone else', () => {
    const one = renderHook(() => usePresence('list:a', me));
    const two = renderHook(() => usePresence('list:a', me));
    expect(channelsFor('presence:list:a')).toHaveLength(1);
    const channel = channelsFor('presence:list:a')[0]!;
    expect(channel.opts).toEqual({ config: { private: true, presence: { key: 'u-me' } } });
    channel.status!('SUBSCRIBED');
    expect(channel.tracked).toEqual([expect.objectContaining({ user_id: 'u-me', name: 'Alex' })]);
    channel.state = { 'u-me': [{ user_id: 'u-me', name: 'Alex' }], 'u-sam': [{ user_id: 'u-sam', name: 'Sam' }, { user_id: 'u-sam', name: 'Sam' }] };
    act(() => channel.emit('presence', 'sync'));
    expect(one.result.current.map((p) => p.user_id)).toEqual(['u-sam']);
    expect(two.result.current.map((p) => p.user_id)).toEqual(['u-sam']);
  });

  it('tracks again when my name or colour changes', () => {
    const { rerender } = renderHook(({ who }) => usePresence('task:t', who), { initialProps: { who: me } });
    const channel = channelsFor('presence:task:t')[0]!;
    channel.status!('SUBSCRIBED');
    rerender({ who: { ...me, name: 'Alex R.' } });
    expect(channel.tracked.map((p) => (p as { name: string }).name)).toEqual(['Alex', 'Alex R.']);
    expect(channelsFor('presence:task:t')).toHaveLength(1);
  });

  it('leaves after a short grace period, and empties on sign-out', () => {
    const one = renderHook(() => usePresence('list:a', me));
    one.unmount();
    vi.advanceTimersByTime(2_900);
    expect(mocks.removals).toHaveLength(0);
    vi.advanceTimersByTime(200);
    expect(mocks.removals).toHaveLength(1);

    const two = renderHook(() => usePresence('list:b', me));
    const channel = channelsFor('presence:list:b')[0]!;
    channel.status!('SUBSCRIBED');
    channel.state = { s: [{ user_id: 'u-sam', name: 'Sam' }] };
    act(() => channel.emit('presence', 'sync'));
    expect(two.result.current).toHaveLength(1);
    act(() => closeAllChannels());
    expect(two.result.current).toEqual([]);
  });
});
