import { beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '../../../data/queryClient';
import type { Member } from '../../../lib/types';
import { saveCapacity } from './CapacityEditor';
import { DEFAULT_CAPACITY } from './compute';

const mocks = vi.hoisted(() => ({ setMemberCapacity: vi.fn(async (): Promise<boolean> => true), toastError: vi.fn() }));

vi.mock('../../../lib/supabase', () => ({ supabase: {}, db: {} }));
vi.mock('../../../data/structure', () => ({ setMemberCapacity: mocks.setMemberCapacity }));
vi.mock('../../../data/workspace', () => ({ wsKeys: { table: (ws: string, table: string) => ['ws', ws, table] } }));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }));

const key = ['ws', 'ws-1', 'workspace_members'];
const sam = (capacity = DEFAULT_CAPACITY): Member => ({ workspace_id: 'ws-1', user_id: 'u-sam', role: 'member', capacity, invited_by: null, joined_at: '' }) as Member;
const longFriday = { ...DEFAULT_CAPACITY, '5': 600 };
const cached = () => queryClient.getQueryData<Member[]>(key)?.[0]?.capacity;

describe('saveCapacity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.setQueryData<Member[]>(key, [sam()]);
  });

  it('shows the new hours straight away and keeps them once saved', async () => {
    let finish!: (ok: boolean) => void;
    mocks.setMemberCapacity.mockImplementationOnce(() => new Promise<boolean>((r) => (finish = r)));
    const saving = saveCapacity('ws-1', 'u-sam', longFriday);
    await vi.waitFor(() => expect(mocks.setMemberCapacity).toHaveBeenCalledWith('ws-1', 'u-sam', longFriday));
    expect(cached()).toEqual(longFriday);
    finish(true);
    await saving;
    expect(cached()).toEqual(longFriday);
  });

  // Regression: setMemberCapacity signals a refusal by returning false (it never throws), and its
  // own rollback restores the optimistic copy, so the refused hours used to stay on screen.
  it('puts the old hours back when the server refuses', async () => {
    mocks.setMemberCapacity.mockResolvedValueOnce(false);
    await saveCapacity('ws-1', 'u-sam', longFriday);
    expect(cached()).toEqual(DEFAULT_CAPACITY);
  });

  it('puts the old hours back, and says why, when the request fails outright', async () => {
    mocks.setMemberCapacity.mockRejectedValueOnce(new Error('Network down'));
    await saveCapacity('ws-1', 'u-sam', longFriday);
    expect(cached()).toEqual(DEFAULT_CAPACITY);
    expect(mocks.toastError).toHaveBeenCalledWith('Network down');
  });
});
