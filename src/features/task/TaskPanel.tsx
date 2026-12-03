/**
 * The task side sheet, driven by ?task=<id> so any view (and the browser's Back button) can open
 * and close it. It is a non-modal Radix dialog with its own overlay: modal dialogs lock pointer
 * events on the page, which would make the Undo toasts behind it unclickable. Focus is kept
 * inside by hand instead, and goes back to whatever opened it.
 */
import { X } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

import { findCachedTask, useTask } from '../../data/tasks';
import { IconButton } from '../../ui/Button';
import { pageTaskRef, refMatchesTask, useOpenTask } from './open';

// The detail (and its rich-text editor) is a chunk of its own, fetched when the app goes idle so
// it costs nothing at startup and is ready by the time anyone opens a task.
const loadDetail = () => import('./TaskDetail');
const TaskDetail = lazy(() => loadDetail().then((m) => ({ default: m.TaskDetail })));

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

function isEditable(el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && (el.matches('input, textarea, select') || el.isContentEditable);
}

function Sheet({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const contentRef = useRef<HTMLDivElement>(null);
  const title = useTask(taskId).data?.title;
  // Captured during the first render, before the dialog moves focus into itself.
  const [opener] = useState(() => (typeof document !== 'undefined' ? document.activeElement : null));

  useEffect(
    () => () => {
      if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
    },
    [opener],
  );

  // Into the task on open and whenever the sheet switches to another task (a subtask, a link), so
  // keyboard users and screenshot pastes land in the right place.
  const focusTask = useCallback(() => {
    const root = contentRef.current?.querySelector<HTMLElement>('[data-task-root]') ?? contentRef.current;
    root?.focus({ preventScroll: true });
  }, []);
  useEffect(focusTask, [taskId, focusTask]);

  // Tab and Shift+Tab cycle within the sheet. Keys pressed inside popovers (portalled elsewhere)
  // are left to the popover.
  function trapTab(e: React.KeyboardEvent<HTMLDivElement>) {
    const root = contentRef.current;
    if (e.key !== 'Tab' || !root || !root.contains(e.target as Node)) return;
    const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !items.includes(active as HTMLElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <D.Root open modal={false} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <div aria-hidden className="fixed inset-0 z-40 bg-overlay animate-in" onClick={onClose} />
        <D.Content
          ref={contentRef}
          aria-modal="true"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            focusTask();
          }}
          onCloseAutoFocus={(e) => e.preventDefault()}
          // Escape while typing belongs to the field (cancel the edit), not to the sheet.
          onEscapeKeyDown={(e) => {
            const el = document.activeElement;
            if (isEditable(el) && contentRef.current?.contains(el)) {
              e.preventDefault();
              if (el.isContentEditable) el.blur();
            }
          }}
          // Only the overlay closes the sheet: clicks on toasts or other portals must not.
          onInteractOutside={(e) => e.preventDefault()}
          onKeyDown={trapTab}
          className="fixed inset-y-0 right-0 z-40 flex w-full flex-col overflow-hidden bg-panel shadow-pop outline-none animate-slide md:w-[min(760px,100vw)] md:border-l md:border-line"
        >
          <D.Title className="sr-only">{title || 'Task'}</D.Title>
          <Suspense fallback={<Loading onClose={onClose} />}>
            <TaskDetail key={taskId} taskId={taskId} mode="panel" onClose={onClose} />
          </Suspense>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function Loading({ onClose }: { onClose: () => void }) {
  return (
    <div data-task-root tabIndex={-1} className="flex h-full flex-col outline-none" aria-busy="true" aria-label="Loading task">
      <div className="flex h-12 shrink-0 items-center border-b border-line px-3">
        <span className="h-4 w-40 animate-pulse rounded bg-muted" />
        <span className="flex-1" />
        <IconButton label="Close" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>
      <div className="space-y-4 px-4 py-5 sm:px-6">
        <div className="h-7 w-3/4 animate-pulse rounded-md bg-muted" />
        <div className="h-7 w-48 animate-pulse rounded-lg bg-muted" />
        <div className="h-32 animate-pulse rounded-lg bg-muted/70" />
      </div>
    </div>
  );
}

export default function TaskPanel() {
  const [params, setParams] = useSearchParams();
  const { pathname } = useLocation();
  const taskId = params.get('task');
  const open = useOpenTask();
  const close = useCallback(() => open(null), [open]);

  // Opening the task whose full page this already is (a subtask's "Subtask of" link, a link back
  // from a related task) just shows that page: a second copy would only repeat it, and would share
  // the page's presence channel, which closing the panel would then tear down.
  const pageRef = pageTaskRef(pathname);
  const onItsPage = !!taskId && !!pageRef && refMatchesTask(pageRef, { id: taskId, number: findCachedTask(taskId)?.number });
  useEffect(() => {
    if (!onItsPage) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('task');
        return next;
      },
      { replace: true },
    );
  }, [onItsPage, setParams]);

  useEffect(() => {
    const warm = () => void loadDetail();
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warm, 1500);
    return () => window.clearTimeout(id);
  }, []);

  if (!taskId || onItsPage) return null;
  return <Sheet taskId={taskId} onClose={close} />;
}
