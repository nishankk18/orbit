import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/** Open a task in the side panel, keeping whatever view is underneath. */
export function useOpenTask(): (taskId: string | null) => void {
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(
    (taskId: string | null) => {
      const params = new URLSearchParams(location.search);
      if (taskId) params.set('task', taskId);
      else params.delete('task');
      const search = params.toString();
      navigate({ pathname: location.pathname, search: search ? `?${search}` : '' });
    },
    [navigate, location.pathname, location.search],
  );
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What a /t/:taskRef URL points at. "ORB-123" is read by its number alone, so links keep working
 * after the workspace changes its prefix; a bare uuid is accepted for links built from ids.
 */
export function parseTaskRef(ref: string | null | undefined): { id: string } | { number: number } | null {
  const raw = (ref ?? '').trim();
  if (!raw) return null;
  if (UUID_RE.test(raw)) return { id: raw.toLowerCase() };
  const m = /^(?:[a-z][a-z0-9]*-)?(\d{1,9})$/i.exec(raw);
  if (!m) return null;
  const number = Number(m[1]);
  return number > 0 ? { number } : null;
}

/** The task reference of a full task page (/w/acme/t/ORB-12), or null anywhere else. */
export function pageTaskRef(pathname: string): string | null {
  const m = /^\/w\/[^/]+\/t\/([^/]+)\/?$/.exec(pathname);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return m[1]!;
  }
}

/** Whether a reference names this task: by id, or by number once the task's number is known. */
export function refMatchesTask(ref: string, task: { id: string; number?: number | null }): boolean {
  const parsed = parseTaskRef(ref);
  if (!parsed) return false;
  if ('id' in parsed) return parsed.id === task.id.toLowerCase();
  return !!task.number && parsed.number === task.number;
}

/** "ORB-123"; a task still being created (number 0) has no number yet. */
export function formatTaskRef(prefix: string, number: number): string {
  return number > 0 ? `${prefix}-${number}` : `${prefix}-…`;
}

export function taskPath(slug: string, prefix: string, number: number, id?: string): string {
  return `/w/${slug}/t/${number > 0 ? `${prefix}-${number}` : (id ?? '')}`;
}

export function taskUrl(slug: string, prefix: string, number: number, id?: string): string {
  return `${window.location.origin}${taskPath(slug, prefix, number, id)}`;
}
