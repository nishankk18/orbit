// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TaskRow, Workspace } from '../lib/types';
import { task } from '../test/fixtures';

// Structure queries never answer here; the context is built from what is cached.
vi.mock('../lib/supabase', () => {
  // Every query chain ends in a promise that never settles.
  const chain = (): unknown => Object.assign(new Promise(() => undefined), { select: chain, eq: chain, is: chain, in: chain, order: chain, or: chain, single: chain, maybeSingle: chain });
  return { supabase: { from: chain }, db: {} };
});

const { useEngineContext } = await import('./engine');
const { queryClient } = await import('./queryClient');
const { WorkspaceContext } = await import('./workspace');

const workspace = { id: 'ws', slug: 'acme', name: 'Acme', task_prefix: 'ACM' } as Workspace;
const wrapper = ({ children }: { children: ReactNode }) =>
  createElement(QueryClientProvider, { client: queryClient }, createElement(WorkspaceContext.Provider, { value: { workspace, me: 'u-me', role: 'owner' } }, children));

afterEach(() => {
  queryClient.clear();
  vi.useRealTimers();
});

describe('useEngineContext', () => {
  it('stays the same object across renders that change nothing, fresh empty arrays included', () => {
    const tasks = [task({ id: 'a' })];
    const { result, rerender } = renderHook(({ extra }: { extra: TaskRow[] }) => useEngineContext(tasks, extra), { wrapper, initialProps: { extra: [] } });
    const first = result.current;
    rerender({ extra: [] });
    rerender({ extra: [] });
    expect(result.current).toBe(first);
    expect(first.tasksById.get('a')).toBe(tasks[0]);

    const { result: bare, rerender: again } = renderHook(() => useEngineContext(), { wrapper });
    const before = bare.current;
    again();
    expect(bare.current).toBe(before);
  });

  it('changes when the tasks, the related tasks or the minute change', () => {
    vi.useFakeTimers();
    const a = [task({ id: 'a' })];
    const b = [task({ id: 'b' })];
    const { result, rerender } = renderHook(({ tasks, extra }: { tasks: TaskRow[]; extra: TaskRow[] }) => useEngineContext(tasks, extra), { wrapper, initialProps: { tasks: a, extra: [] } });
    const first = result.current;
    rerender({ tasks: a, extra: b });
    expect(result.current).not.toBe(first);
    expect(result.current.tasksById.has('b')).toBe(true);
    const second = result.current;
    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current).not.toBe(second);
    expect(result.current.now.getTime()).toBeGreaterThan(second.now.getTime());
  });
});
