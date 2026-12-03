/**
 * "Get started" progress for the steps that leave nothing behind in the data (opening the command
 * menu, using Board, visiting the Inbox, adding with quick add). Kept per person in localStorage:
 * it is a nudge, not a record, so losing it only shows a tick again.
 */
import { create } from 'zustand';

import { useAuth } from '../../data/session';

export type Step = 'quickAdd' | 'palette' | 'board' | 'inbox';
type Progress = Partial<Record<Step | 'dismissed', true>>;

const keyFor = (uid: string) => `orbit.getStarted.${uid}`;

function load(uid: string | undefined): Progress {
  if (!uid) return {};
  try {
    return (JSON.parse(localStorage.getItem(keyFor(uid)) ?? '{}') as Progress) ?? {};
  } catch {
    return {};
  }
}

export const useGetStarted = create<{ uid?: string; progress: Progress }>(() => ({ progress: {} }));

/** The current person's progress, reloaded when someone else signs in on this browser. */
function current(): Progress {
  const uid = useAuth.getState().session?.user.id;
  const state = useGetStarted.getState();
  if (state.uid !== uid) useGetStarted.setState({ uid, progress: load(uid) });
  return useGetStarted.getState().progress;
}

function set(patch: Progress): void {
  const progress = { ...current(), ...patch };
  const uid = useGetStarted.getState().uid;
  useGetStarted.setState({ progress });
  if (!uid) return;
  try {
    localStorage.setItem(keyFor(uid), JSON.stringify(progress));
  } catch {
    /* storage unavailable: the tick lasts for this session */
  }
}

export function markStep(step: Step): void {
  if (!current()[step]) set({ [step]: true });
}

export const dismissGetStarted = () => set({ dismissed: true });

export function useProgress(): Progress {
  const uid = useAuth((s) => s.session?.user.id);
  const state = useGetStarted();
  if (state.uid !== uid) return load(uid);
  return state.progress;
}
