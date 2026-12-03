import { PanelLeft } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import { Link, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';

import { useSnoozeWake } from '../../data/inbox';
import { setStatusLookup } from '../../data/pending';
import { useChannels } from '../../data/realtime';
import { useUserId } from '../../data/session';
import { useRunningTimer } from '../../data/time';
import { useMyWorkspaces, useStatuses, WorkspaceContext, type WorkspaceContextValue } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { useUi } from '../../stores/ui';
import { Button, IconButton } from '../../ui/Button';
import { ErrorBoundary, isChunkError } from '../../ui/ErrorBoundary';
import { EmptyState } from '../../ui/misc';
import { rememberWorkspace, Splash } from '../auth/guards';
import { NodeDialogsHost } from '../nodes/dialogs';
import { AiDialogsHost } from '../ai/AiDialogs';
import { AutomationsHost } from '../automations/AutomationsDialog';
import { FieldEnvProvider } from '../fields/env';
import { useGlobalShortcuts } from '../command/shortcuts';
import { Sidebar } from './Sidebar';

const TaskPanelHost = lazy(() => import('../task/TaskPanel'));
const CommandPalette = lazy(() => import('../command/CommandPalette'));
const QuickAdd = lazy(() => import('../command/QuickAdd'));
const ShortcutsDialog = lazy(() => import('../command/ShortcutsDialog'));

function ResizeHandle() {
  const setWidth = useUi((s) => s.setSidebarWidth);
  const start = useRef<{ x: number; w: number } | null>(null);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      className="absolute top-0 -right-1 z-10 hidden h-full w-2 cursor-col-resize md:block"
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: useUi.getState().sidebarWidth };
      }}
      onPointerMove={(e) => {
        if (start.current) setWidth(start.current.w + e.clientX - start.current.x);
      }}
      onPointerUp={() => (start.current = null)}
    />
  );
}

/** A panel or palette that failed: say so in a corner and leave the page underneath usable. */
function OverlayError({ error, onDismiss }: { error: Error; onDismiss: () => void }) {
  return (
    <div role="alert" className="fixed right-4 bottom-4 left-4 z-50 flex items-center gap-3 rounded-xl border border-line bg-panel p-3 text-[13px] shadow-pop sm:left-auto sm:w-96">
      <span className="flex-1 text-ink-2">{isChunkError(error) ? 'Orbit has been updated. Reload to open this.' : 'Something went wrong opening this.'}</span>
      <Button variant="ghost" size="sm" onClick={onDismiss}>
        Dismiss
      </Button>
      <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
        Reload
      </Button>
    </div>
  );
}

function Shell({ value }: { value: WorkspaceContextValue }) {
  const statuses = useStatuses(value.workspace.id).data;
  // Individual selectors: subscribing to the whole store would re-render the shell (and every
  // field consumer below it) whenever any piece of UI state changes.
  const sidebarWidth = useUi((s) => s.sidebarWidth);
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  const mobileNavOpen = useUi((s) => s.mobileNavOpen);
  const setMobileNav = useUi((s) => s.setMobileNav);
  const toggleSidebar = useUi((s) => s.toggleSidebar);
  const opener = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  // Close whatever overlay broke (a task opened by URL, or a palette) so it does not fail again.
  const dismissOverlays = (reset: () => void) => {
    const ui = useUi.getState();
    ui.setPalette(false);
    ui.closeQuickAdd();
    ui.setShortcuts(false);
    const params = new URLSearchParams(location.search);
    if (params.has('task')) {
      params.delete('task');
      navigate({ pathname: location.pathname, search: params.toString() }, { replace: true });
    }
    reset();
  };
  const topics = useMemo(() => [`ws:${value.workspace.id}`, `user:${value.me}`], [value.workspace.id, value.me]);
  useChannels(topics);
  // The sidebar shows the running timer; with it hidden, the opener carries a dot instead.
  const timerRunning = !!useRunningTimer(value.workspace.id, value.me).data;
  // In the shell, not the sidebar: snoozed notifications must wake even with the sidebar closed.
  useSnoozeWake(value.workspace.id);
  useGlobalShortcuts();

  useEffect(() => {
    const byId = new Map((statuses ?? []).map((s) => [s.id, s]));
    setStatusLookup((id) => byId.get(id));
  }, [statuses]);

  // Any navigation (a link, the palette, a newly created list) lands on a page the drawer would
  // otherwise keep covering.
  useEffect(() => setMobileNav(false), [location.pathname, setMobileNav]);

  // The drawer is phone-only: growing the window past the breakpoint must not leave an invisible
  // modal holding focus.
  useEffect(() => {
    if (!mobileNavOpen) return;
    const wide = matchMedia('(min-width: 768px)');
    const close = () => wide.matches && setMobileNav(false);
    close();
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, [mobileNavOpen, setMobileNav]);

  useEffect(() => {
    rememberWorkspace(value.workspace.slug);
    document.title = `${value.workspace.name} · Orbit`;
  }, [value.workspace.slug, value.workspace.name]);

  return (
    <WorkspaceContext.Provider value={value}>
      <FieldEnvProvider>
      {/* Focus by hand: following #main would add a history entry, so Back would seem to do nothing. */}
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[70] focus:rounded-lg focus:bg-panel focus:px-3 focus:py-2 focus:text-[13px] focus:font-medium focus:text-ink focus:shadow-pop focus:ring-2 focus:ring-accent">
        Skip to content
      </a>
      {/* overflow-clip, not hidden: a hidden box can still be scrolled by focus() or
          scrollIntoView(), which slid page headers off the top for good. */}
      <div className="flex h-full overflow-clip">
        {/* Desktop sidebar */}
        {!sidebarCollapsed && (
          <aside className="relative hidden shrink-0 border-r border-line md:block" style={{ width: sidebarWidth }}>
            <Sidebar />
            <ResizeHandle />
          </aside>
        )}
        {/* Mobile drawer: a modal sheet, so Escape, the backdrop and focus behave like one. */}
        <D.Root open={mobileNavOpen} onOpenChange={setMobileNav}>
          <D.Portal>
            <D.Overlay className="fixed inset-0 z-40 bg-overlay animate-in md:hidden" />
            <D.Content
              aria-describedby={undefined}
              // The opener lives outside the dialog (it is not a Radix trigger), so hand focus back by hand.
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                if (opener.current?.isConnected && opener.current.offsetParent) opener.current.focus({ preventScroll: true });
              }}
              className="fixed inset-y-0 left-0 z-40 w-[82vw] max-w-[300px] border-r border-line shadow-pop outline-none animate-drawer md:hidden">
              <D.Title className="sr-only">Navigation</D.Title>
              <Sidebar />
            </D.Content>
          </D.Portal>
        </D.Root>
        <main id="main" tabIndex={-1} className="relative flex min-w-0 flex-1 flex-col bg-canvas outline-none">
          <div className={cn('absolute top-2.5 left-2 z-20', !sidebarCollapsed && 'md:hidden')}>
            <IconButton ref={opener} label="Open sidebar" className="relative" onClick={() => (window.innerWidth < 768 ? setMobileNav(true) : toggleSidebar())}>
              <PanelLeft size={16} />
              {timerRunning && <span className="absolute top-1 right-1 size-2 animate-pulse rounded-full bg-danger" aria-hidden />}
            </IconButton>
          </div>
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<div className="flex-1" />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
      <NodeDialogsHost />
      <AiDialogsHost />
      <AutomationsHost />
      <ErrorBoundary resetKey={location.pathname + location.search} fallback={(error, reset) => <OverlayError error={error} onDismiss={() => dismissOverlays(reset)} />}>
        <Suspense fallback={null}>
          <TaskPanelHost />
          <CommandPalette />
          <QuickAdd />
          <ShortcutsDialog />
        </Suspense>
      </ErrorBoundary>
      </FieldEnvProvider>
    </WorkspaceContext.Provider>
  );
}

export default function AppShell() {
  const { slug } = useParams();
  const me = useUserId();
  const workspaces = useMyWorkspaces();
  const ws = workspaces.data?.find((w) => w.slug === slug);
  const value = useMemo<WorkspaceContextValue | null>(() => (ws && me ? { workspace: ws, me, role: ws.role } : null), [ws, me]);

  if (workspaces.isLoading) return <Splash />;
  if (!value) {
    return (
      <EmptyState title="Workspace not found" action={<Link to="/" className="text-[13px] text-accent-ink hover:underline">Go to my workspaces</Link>}>
        It may have been renamed, or you may no longer have access.
      </EmptyState>
    );
  }
  return <Shell value={value} />;
}
