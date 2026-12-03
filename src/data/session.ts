/**
 * The signed-in session, shared by every component through one Supabase auth subscription.
 */
import type { Session } from '@supabase/supabase-js';
import { useQuery } from '@tanstack/react-query';
import { create } from 'zustand';

import { browserTimeZone } from '../lib/dates';
import { supabase } from '../lib/supabase';
import type { Profile } from '../lib/types';
import { resetPending } from './pending';
import { queryClient } from './queryClient';
import { closeAllChannels } from './realtime';

type AuthState = { session: Session | null; loading: boolean };

export const useAuth = create<AuthState>(() => ({ session: null, loading: true }));

let started = false;
export function startAuth(): void {
  if (started) return;
  started = true;
  void supabase.auth.getSession().then(({ data }) => {
    useAuth.setState({ session: data.session, loading: false });
    if (data.session) void supabase.realtime.setAuth(data.session.access_token);
  });
  supabase.auth.onAuthStateChange((event, session) => {
    const previous = useAuth.getState().session;
    useAuth.setState({ session, loading: false });
    if (session) void supabase.realtime.setAuth(session.access_token);
    if (event === 'SIGNED_OUT' || (previous && session && previous.user.id !== session.user.id)) forgetEverything();
  });
}

export function useUserId(): string | null {
  return useAuth((s) => s.session?.user.id ?? null);
}

export function useMyProfile() {
  const uid = useUserId();
  return useQuery({
    queryKey: ['profile', uid],
    enabled: !!uid,
    queryFn: async (): Promise<Profile> => {
      const { data, error } = await supabase.from('profiles').select('*').eq('id', uid!).single();
      if (error) throw error;
      // First visit only: adopt the browser's time zone instead of the UTC default. Someone who
      // later picks UTC on purpose keeps it.
      const firstVisit = data.updated_at === data.created_at;
      if (firstVisit && data.timezone === 'UTC' && browserTimeZone() !== 'UTC') {
        const tz = browserTimeZone();
        await supabase.from('profiles').update({ timezone: tz }).eq('id', uid!);
        return { ...data, timezone: tz };
      }
      return data;
    },
    staleTime: 5 * 60_000,
  });
}

/** What one person's session leaves behind: cached data, live channels, edits in flight. */
function forgetEverything(): void {
  closeAllChannels();
  resetPending();
  queryClient.clear();
}

/** Signs out this browser only; the person stays signed in on their other devices. */
export async function signOut(): Promise<void> {
  await supabase.auth.signOut({ scope: 'local' });
  forgetEverything();
}
