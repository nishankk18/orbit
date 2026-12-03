/**
 * The viewer's own capacity in points and tasks per day. It is a personal lens rather than part of
 * the saved view (nobody else's workload should shift because I changed mine), so it lives in this
 * browser, shared by every workload view.
 */
import { useCallback, useState } from 'react';

import { parsePrefs, type CapacityPrefs } from './compute';

const KEY = 'orbit.workload.capacity';

function read(): CapacityPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    return parsePrefs(raw === null ? undefined : JSON.parse(raw));
  } catch {
    return parsePrefs(undefined);
  }
}

export function useCapacityPrefs(): [CapacityPrefs, (prefs: CapacityPrefs) => void] {
  const [prefs, setPrefs] = useState(read);
  const set = useCallback((next: CapacityPrefs) => {
    setPrefs(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable: the preference lasts for this visit only */
    }
  }, []);
  return [prefs, set];
}
