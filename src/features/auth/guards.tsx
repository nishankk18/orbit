import { lazy, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import { useAuth } from '../../data/session';
import { useMyWorkspaces } from '../../data/workspace';

// Its own chunk: signed-in visitors never download the marketing site.
const Landing = lazy(() => import('../marketing/Landing'));

function lastWorkspace(): string | null {
  try {
    return localStorage.getItem('orbit.lastWorkspace');
  } catch {
    return null;
  }
}

export function rememberWorkspace(slug: string): void {
  try {
    localStorage.setItem('orbit.lastWorkspace', slug);
  } catch {
    /* ignore */
  }
}

export function Splash() {
  return (
    <div className="flex h-full items-center justify-center">
      <img src="/favicon.svg" alt="" className="size-10 animate-pulse rounded-xl" />
    </div>
  );
}

/** Signed-out visitors go to sign-in and come back to where they were headed. */
export function RequireSession({ children }: { children: ReactNode }) {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Splash />;
  if (!session) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/signin?next=${next}`} replace />;
  }
  return <>{children}</>;
}

/** "/" opens the last workspace, the first one, or onboarding; signed-out visitors see the landing page. */
export function RootRedirect() {
  const { session, loading } = useAuth();
  const workspaces = useMyWorkspaces();
  if (loading || (session && workspaces.isLoading)) return <Splash />;
  if (!session) return <Landing />;
  const list = workspaces.data ?? [];
  if (!list.length) return <Navigate to="/onboarding" replace />;
  const last = lastWorkspace();
  const target = list.find((w) => w.slug === last) ?? list[0]!;
  return <Navigate to={`/w/${target.slug}/home`} replace />;
}
