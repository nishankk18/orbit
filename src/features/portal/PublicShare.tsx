/**
 * /s/:token — a shared space, folder or list for people outside the workspace: read-only, no
 * sign-in. Everything comes from one call to public_share(), which returns safe columns only.
 */
import { CalendarDays, Clock, LayoutGrid, Link2Off, List as ListIcon, MessageSquare, RefreshCw } from 'lucide-react';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';

import { useNow } from '../../data/engine';
import { usePublicShare, type PublicShare as Share, type PublicStatus, type PublicTask } from '../../data/portal';
import { browserTimeZone, formatTaskDate } from '../../lib/dates';
import { cn } from '../../lib/cn';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { EmptyState, Segmented } from '../../ui/misc';
import { PriorityFlag, StatusIcon } from '../fields/pickers';
import { progressOf, statusColumns } from './publicModel';

type Ok = Extract<Share, { status: 'ok' }>;
type Layout = 'list' | 'board';

const tz = browserTimeZone();
/** The page's clock, ticking once a minute, for "overdue". */
const NowContext = createContext(new Date());

function readLayout(): Layout {
  try {
    return localStorage.getItem('orbit.share.layout') === 'board' ? 'board' : 'list';
  } catch {
    return 'list';
  }
}

function Brand() {
  return (
    <a href="/" className="flex items-center gap-2 rounded-md text-[13px] font-semibold tracking-tight text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
      <img src="/favicon.svg" alt="" className="size-6 rounded-lg" />
      Orbit
    </a>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-col bg-canvas text-ink">
      <header className="flex h-12 items-center border-b border-line bg-panel px-4 md:px-6">
        <Brand />
      </header>
      <main className="flex-1">{children}</main>
      <footer className="px-4 py-6 text-center text-xs text-ink-4">
        Shared with <a href="/" className="font-medium text-ink-3 hover:text-ink hover:underline">Orbit</a>, the work management app. Read-only.
      </footer>
    </div>
  );
}

function Notice({ icon, title, children, action }: { icon: ReactNode; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Shell>
      <div className="mx-auto mt-[12vh] max-w-md px-4">
        <div className="rounded-2xl border border-line bg-panel shadow-card">
          <EmptyState icon={icon} title={title} action={action}>
            {children}
          </EmptyState>
        </div>
      </div>
    </Shell>
  );
}

function DueDate({ task, className }: { task: PublicTask; className?: string }) {
  const now = useContext(NowContext);
  if (!task.due_at) return null;
  const done = task.status_category === 'done' || task.status_category === 'closed';
  const overdue = !done && new Date(task.due_at).getTime() < now.getTime() - (task.due_all_day ? 86_400_000 : 0);
  return (
    <span className={cn('flex shrink-0 items-center gap-1 text-xs tabular-nums', overdue ? 'text-danger' : 'text-ink-3', className)}>
      <CalendarDays size={12} aria-hidden />
      <span className="sr-only">Due</span>
      {formatTaskDate(task.due_at, task.due_all_day, tz)}
    </span>
  );
}

function People({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <span className="flex shrink-0 -space-x-1.5" aria-label={`Assigned to ${names.join(', ')}`}>
      {names.slice(0, 3).map((n, i) => (
        <Avatar key={i} person={{ id: `${i}-${n}`, display_name: n }} size="sm" ring />
      ))}
    </span>
  );
}

function TaskRowButton({ task, status, listName, onOpen }: { task: PublicTask; status: PublicStatus | undefined; listName?: string; onOpen: () => void }) {
  const done = task.status_category === 'done' || task.status_category === 'closed';
  return (
    <li>
      <button onClick={onOpen} className="flex min-h-10 w-full items-center gap-2.5 px-3 py-2 text-left outline-none hover:bg-hover/70 focus-visible:bg-hover focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-inset">
        <span className="flex size-5 shrink-0 items-center justify-center" title={status?.name}>
          <StatusIcon status={status} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[13px]', done && 'text-ink-3 line-through decoration-ink-4')}>{task.title || 'Untitled'}</span>
          {listName && <span className="block truncate text-[11px] text-ink-4">{listName}</span>}
        </span>
        {task.comments && task.comments.length > 0 && (
          <span className="hidden shrink-0 items-center gap-1 text-xs text-ink-4 sm:flex" aria-label={`${task.comments.length} comments`}>
            <MessageSquare size={12} aria-hidden /> {task.comments.length}
          </span>
        )}
        {task.priority > 0 && <span className="hidden sm:block"><PriorityFlag priority={task.priority} size={13} /></span>}
        <DueDate task={task} />
        <People names={task.assignees} />
      </button>
    </li>
  );
}

function TaskDialog({ task, status, listName, onClose }: { task: PublicTask | null; status: PublicStatus | undefined; listName?: string; onClose: () => void }) {
  return (
    <Dialog open={!!task} onOpenChange={(o) => !o && onClose()} title={task?.title || 'Untitled'} description={listName} className="max-w-xl">
      {task && (
        <div className="space-y-5">
          <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-2.5 text-[13px]">
            <dt className="text-ink-3">Status</dt>
            <dd className="flex items-center gap-1.5">
              <StatusIcon status={status} /> {status?.name ?? 'No status'}
            </dd>
            {task.assignees.length > 0 && (
              <>
                <dt className="text-ink-3">Assignees</dt>
                <dd>{task.assignees.join(', ')}</dd>
              </>
            )}
            {task.start_at && (
              <>
                <dt className="text-ink-3">Start</dt>
                <dd>{formatTaskDate(task.start_at, task.start_all_day, tz)}</dd>
              </>
            )}
            {task.due_at && (
              <>
                <dt className="text-ink-3">Due</dt>
                <dd>
                  <DueDate task={task} className="text-[13px]" />
                </dd>
              </>
            )}
            {task.priority > 0 && (
              <>
                <dt className="text-ink-3">Priority</dt>
                <dd>
                  <PriorityFlag priority={task.priority} showLabel size={13} />
                </dd>
              </>
            )}
          </dl>
          {task.description.trim() && <p className="text-[13px] leading-6 break-words whitespace-pre-line text-ink-2">{task.description}</p>}
          {task.comments && (
            <section aria-label="Comments" className="border-t border-line pt-4">
              <h3 className="mb-2 text-[13px] font-semibold">Comments</h3>
              {task.comments.length === 0 ? (
                <p className="text-[13px] text-ink-4">No comments yet.</p>
              ) : (
                <ul className="space-y-3">
                  {task.comments.map((c, i) => (
                    <li key={i} className="flex gap-2.5">
                      <Avatar person={{ id: c.author, display_name: c.author }} size="sm" tooltip={false} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2 text-xs">
                          <span className="font-medium text-ink-2">{c.author}</span>
                          <time dateTime={c.created_at} className="text-ink-4">
                            {formatTaskDate(c.created_at, false, tz)}
                          </time>
                        </div>
                        <p className="mt-0.5 text-[13px] break-words whitespace-pre-line">{c.body}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}

function Board({ share, onOpen, listName }: { share: Ok; onOpen: (t: PublicTask) => void; listName: (t: PublicTask) => string | undefined }) {
  const columns = useMemo(() => statusColumns(share.statuses, share.tasks), [share]);
  return (
    <div className="flex gap-3 overflow-x-auto px-4 pb-4 md:px-8" role="list" aria-label="Board">
      {columns.map((col) => (
        <section key={col.key} role="listitem" aria-label={col.status?.name ?? 'No status'} className="flex w-[272px] shrink-0 flex-col rounded-xl bg-subtle">
          <h3 className="flex items-center gap-2 px-3 pt-3 pb-2 text-[13px] font-semibold">
            <StatusIcon status={col.status ?? undefined} />
            {col.status?.name ?? 'No status'}
            <span className="font-normal text-ink-4 tabular-nums">{col.tasks.length}</span>
          </h3>
          <ul className="space-y-2 px-2 pb-2">
            {col.tasks.map((t) => (
              <li key={t.id}>
                <button onClick={() => onOpen(t)} className="w-full rounded-lg border border-line bg-panel p-2.5 text-left shadow-card outline-none hover:border-line-strong focus-visible:ring-2 focus-visible:ring-accent/40">
                  <span className="block text-[13px] break-words">{t.title || 'Untitled'}</span>
                  {listName(t) && <span className="mt-0.5 block truncate text-[11px] text-ink-4">{listName(t)}</span>}
                  {(t.due_at || t.assignees.length > 0 || t.priority > 0) && (
                    <span className="mt-2 flex items-center gap-2">
                      {t.priority > 0 && <PriorityFlag priority={t.priority} size={12} />}
                      <DueDate task={t} />
                      <span className="flex-1" />
                      <People names={t.assignees} />
                    </span>
                  )}
                </button>
              </li>
            ))}
            {col.tasks.length === 0 && <li className="px-1 py-2 text-xs text-ink-4">Nothing here</li>}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Shared({ share }: { share: Ok }) {
  const [layout, setLayout] = useState<Layout>(readLayout);
  const [openId, setOpenId] = useState<string | null>(null);
  const statusById = useMemo(() => new Map(share.statuses.map((s) => [s.id, s])), [share.statuses]);
  const lists = useMemo(() => new Map(share.lists.map((l) => [l.id, l.name])), [share.lists]);
  // Only worth naming when the link covers more than one list.
  const listName = (t: PublicTask) => (share.lists.length > 1 ? lists.get(t.list_id) : undefined);
  const progress = progressOf(share.tasks);
  const columns = useMemo(() => statusColumns(share.statuses, share.tasks).filter((c) => c.tasks.length), [share]);
  const open = share.tasks.find((t) => t.id === openId) ?? null;
  const now = useNow();

  useEffect(() => {
    document.title = `${share.node.name} · ${share.workspace.name}`;
  }, [share.node.name, share.workspace.name]);

  function choose(next: Layout) {
    setLayout(next);
    try {
      localStorage.setItem('orbit.share.layout', next);
    } catch {
      // Private windows: the choice just is not remembered.
    }
  }

  return (
    <NowContext value={now}>
      <Shell>
        <div className="mx-auto w-full max-w-[1200px]">
          <div className="px-4 pt-6 pb-4 md:px-8 md:pt-10">
            <p className="flex items-center gap-1.5 text-xs text-ink-3">
              <span className="size-2 shrink-0 rounded-full" style={{ background: share.workspace.color }} aria-hidden />
              <span className="truncate">Shared by {share.workspace.name}</span>
            </p>
            <div className="mt-1 flex flex-wrap items-end gap-x-4 gap-y-3">
              <h1 className="min-w-0 flex-1 text-xl font-semibold tracking-tight break-words md:text-2xl">{share.node.name}</h1>
              <Segmented<Layout>
                value={layout}
                onChange={choose}
                options={[
                  { value: 'list', label: <span className="flex items-center gap-1"><ListIcon size={12} aria-hidden /> List</span> },
                  { value: 'board', label: <span className="flex items-center gap-1"><LayoutGrid size={12} aria-hidden /> Board</span> },
                ]}
              />
            </div>
            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
              {progress.total > 0 && (
                <span>
                  {progress.done} of {progress.total} done
                </span>
              )}
              {share.expires_at && (
                <span className="flex items-center gap-1">
                  <Clock size={12} aria-hidden /> Link expires {formatTaskDate(share.expires_at, false, tz)}
                </span>
              )}
            </p>
          </div>

          {share.tasks.length === 0 ? (
            <div className="mx-4 rounded-xl border border-dashed border-line md:mx-8">
              <EmptyState icon={<ListIcon size={20} />} title="No tasks here yet">
                When work is added to “{share.node.name}”, it will show up on this page.
              </EmptyState>
            </div>
          ) : layout === 'board' ? (
            <Board share={share} onOpen={(t) => setOpenId(t.id)} listName={listName} />
          ) : (
            <div className="space-y-4 px-4 md:px-8">
              {columns.map((col) => (
                <section key={col.key} aria-label={col.status?.name ?? 'No status'} className="overflow-hidden rounded-xl border border-line bg-panel">
                  <h3 className="flex items-center gap-2 border-b border-line bg-subtle px-3 py-2 text-xs font-semibold tracking-wide text-ink-2 uppercase">
                    <StatusIcon status={col.status ?? undefined} size={12} />
                    {col.status?.name ?? 'No status'}
                    <span className="font-normal text-ink-4 tabular-nums">{col.tasks.length}</span>
                  </h3>
                  <ul className="divide-y divide-line">
                    {col.tasks.map((t) => (
                      <TaskRowButton key={t.id} task={t} status={statusById.get(t.status_id ?? '')} listName={listName(t)} onOpen={() => setOpenId(t.id)} />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </div>
        <TaskDialog task={open} status={open ? statusById.get(open.status_id ?? '') : undefined} listName={open ? lists.get(open.list_id) : undefined} onClose={() => setOpenId(null)} />
      </Shell>
    </NowContext>
  );
}

export default function PublicShare() {
  const { token = '' } = useParams();
  const query = usePublicShare(token);

  // Whoever has the link may see it; search engines that stumble on it may not list it.
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.append(meta);
    return () => meta.remove();
  }, []);

  if (query.isPending) {
    return (
      <Shell>
        <div className="mx-auto max-w-[1200px] space-y-3 px-4 pt-10 md:px-8" aria-busy="true" aria-label="Loading">
          <div className="h-3 w-40 animate-pulse rounded bg-muted" />
          <div className="h-7 w-72 max-w-full animate-pulse rounded bg-muted" />
          <div className="mt-6 h-48 animate-pulse rounded-xl bg-muted" />
        </div>
      </Shell>
    );
  }
  if (query.isError) {
    return (
      <Notice icon={<RefreshCw size={20} />} title="Couldn’t load this page" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>
        Check your connection and try again.
      </Notice>
    );
  }
  const share = query.data;
  if (!share) {
    return (
      <Notice icon={<Link2Off size={20} />} title="Link not found">
        This link doesn’t exist. Check that you copied all of it, or ask the person who shared it for a new one.
      </Notice>
    );
  }
  if (share.status === 'expired') {
    return (
      <Notice icon={<Clock size={20} />} title="This link has expired">
        Ask the person who shared it for a new link.
      </Notice>
    );
  }
  if (share.status !== 'ok') {
    return (
      <Notice icon={<Link2Off size={20} />} title="This link is no longer active">
        It was turned off or replaced. Ask the person who shared it for a new link.
      </Notice>
    );
  }
  return <Shared share={share} />;
}
