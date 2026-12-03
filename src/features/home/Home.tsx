/**
 * Home (My Work): a greeting, every open task assigned to me across the workspace in sections by
 * due date, comments waiting on me, and an at-a-glance card. Tasks come from the shared per-list
 * caches (see ./data), so edits here are optimistic and changes elsewhere arrive live.
 */
import { House, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useEngineContext } from '../../data/engine';
import { useUnreadCount } from '../../data/inbox';
import { queryClient } from '../../data/queryClient';
import { useListChannels } from '../../data/realtime';
import { useMyProfile } from '../../data/session';
import { taskKeys, useTasks } from '../../data/tasks';
import { useNodes, useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { todayKey, zonedParts } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import type { OrbitNode } from '../../lib/types';
import { useUi } from '../../stores/ui';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/misc';
import { useFieldEnv } from '../fields/env';
import { WaitingApprovals } from '../portal/WaitingApprovals';
import { useOpenTask } from '../task/open';
import { useLocalSet } from '../views/common';
import { AssignedComments } from './AssignedComments';
import { useListIdsFreshness, useMyListIds } from './data';
import { Section, sectionDomId, SectionsSkeleton } from './MyTasks';
import { agenda, buildMyWork, firstName, greetingFor, isMine, longDate, openCount, SECTION_ORDER, summarize, workLine, type SectionKey } from './myWork';
import { SummaryCard } from './SummaryCard';
import { GetStartedCard } from '../templates/GetStartedCard';

const COLLAPSED_BY_DEFAULT: ReadonlySet<SectionKey> = new Set(['done']);

/** "Marketing / Launch plan": the space and the list (folders add length, not much meaning). */
function crumbOf(byId: ReadonlyMap<string, OrbitNode>, listId: string): string {
  const list = byId.get(listId);
  if (!list) return '';
  // A guest may see the list without its space.
  const space = list.ancestor_ids[0] ? byId.get(list.ancestor_ids[0]) : undefined;
  return space ? `${space.name} / ${list.name}` : list.name;
}

export default function Home() {
  const { workspace, me } = useWs();
  const ws = workspace.id;
  const env = useFieldEnv();
  const nodesPending = useNodes(ws).isPending;
  const profile = useMyProfile().data;
  const openTask = useOpenTask();
  const openQuickAdd = useUi((s) => s.openQuickAdd);
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  const unread = useUnreadCount(ws).data;
  const [toggled, toggle] = useLocalSet(`home.sections.${ws}`);
  const scrollerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.title = `Home · ${workspace.name}`;
  }, [workspace.name]);

  const listQuery = useMyListIds(ws, me);
  // Only lists I can see in the tree: a trashed list's tasks are not my work any more.
  const byId = env.tree.byId;
  const listIds = useMemo(() => (listQuery.data ?? []).filter((id) => byId.get(id)?.kind === 'list'), [listQuery.data, byId]);
  const { tasks, loading: tasksLoading, error: tasksError } = useTasks(listIds);
  useListChannels(listIds);
  useListIdsFreshness(ws, me, listIds, tasks, tasksLoading, unread);

  const ctx = useEngineContext(tasks);
  const mine = useMemo(() => tasks.filter((t) => isMine(t, me)), [tasks, me]);
  const work = useMemo(() => buildMyWork(mine, ctx.tz, ctx.now), [mine, ctx.tz, ctx.now]);
  const summary = useMemo(() => summarize(work, ctx.tz, ctx.now, ctx.weekStart), [work, ctx.tz, ctx.now, ctx.weekStart]);
  const days = useMemo(() => agenda(work, ctx.tz, ctx.now), [work, ctx.tz, ctx.now]);
  const crumbs = useMemo(() => new Map(listIds.map((id) => [id, crumbOf(byId, id)])), [listIds, byId]);
  const open = openCount(work);

  const loading = listQuery.isPending || (nodesPending && !listIds.length) || (tasksLoading && !tasks.length);
  const error = listQuery.error ?? tasksError;

  // Rows are memoised; useOpenTask() changes with every URL change, so hand them a stable opener.
  const openRef = useRef(openTask);
  useEffect(() => {
    openRef.current = openTask;
  });
  const onOpen = useCallback((id: string) => openRef.current(id), []);

  const isCollapsed = (key: SectionKey) => COLLAPSED_BY_DEFAULT.has(key) !== toggled.has(key);
  const setCollapsed = (key: SectionKey, collapsed: boolean) => toggle(key, collapsed !== COLLAPSED_BY_DEFAULT.has(key));

  const visible = (key: SectionKey) => work[key].length > 0 || (key === 'today' && open > 0);

  function jump(key: SectionKey) {
    const target = visible(key) ? key : 'today';
    setCollapsed(target, false);
    requestAnimationFrame(() => {
      const el = document.getElementById(sectionDomId(target));
      const scroller = scrollerRef.current;
      if (!el || !scroller) return;
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      // Scroll this page only: scrollIntoView() also scrolls the shell around it (overflow hidden
      // does not stop a script), which on a phone pushed the page header off the screen for good.
      const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - margin;
      scroller.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
      el.querySelector<HTMLButtonElement>('h3 button')?.focus({ preventScroll: true });
    });
  }

  const newTask = () => openQuickAdd(null, { assignee_ids: [me] });
  const retry = () => {
    void listQuery.refetch();
    for (const id of listIds) void queryClient.refetchQueries({ queryKey: taskKeys.list(id), exact: true });
  };
  const today = todayKey(ctx.tz, ctx.now);
  const name = firstName(profile?.display_name);

  let body;
  if (error && !tasks.length) {
    body = (
      <EmptyState
        icon={<RefreshCw size={20} />}
        title="Couldn’t load your tasks"
        action={
          <Button size="sm" onClick={retry}>
            Try again
          </Button>
        }
      >
        {errorMessage(error)}
      </EmptyState>
    );
  } else if (loading) {
    body = <SectionsSkeleton />;
  } else {
    body = (
      <>
        {open === 0 && (
          <div className="mb-3 rounded-xl border border-dashed border-line">
            <EmptyState
              icon={<House size={20} />}
              title="You’re all caught up"
              action={
                <Button size="sm" icon={<Plus size={14} />} onClick={newTask}>
                  New task
                </Button>
              }
            >
              Nothing assigned to you is open. Work assigned to you lands here, sorted by when it’s due.
            </EmptyState>
          </div>
        )}
        {SECTION_ORDER.filter(visible).map((key) => (
          <Section key={key} sectionKey={key} tasks={work[key]} collapsed={isCollapsed(key)} onToggle={() => setCollapsed(key, !isCollapsed(key))} crumbs={crumbs} ctx={ctx} onOpen={onOpen} />
        ))}
      </>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Clear of the shell's "Open sidebar" button, which shows on phones and wherever the sidebar is collapsed. */}
      <header className={cn('flex items-center gap-2 pt-3 pr-3 pb-1 pl-12 md:pr-4', !sidebarCollapsed && 'md:pl-4')}>
        <House size={17} aria-hidden className="shrink-0 text-ink-3" />
        <h1 className="text-lg font-semibold tracking-tight">Home</h1>
        <div className="flex-1" />
        <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={newTask}>
          New task
        </Button>
      </header>

      {/* Positioned, so the screen-reader-only text inside is clipped by this scroller and does not
          stretch the shell (which then scrolls under script and hides the header). */}
      <div ref={scrollerRef} className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="@container/home mx-auto w-full max-w-[1120px] px-4 pb-24 md:px-8">
          <div className="pt-4 pb-5 md:pt-7 md:pb-6">
            <p className="text-xl font-semibold tracking-tight md:text-2xl">
              {greetingFor(zonedParts(ctx.now, ctx.tz).hour)}
              {name && `, ${name}`}
              {/* On a phone the date gets a line of its own rather than breaking mid-date. */}
              <span className="mt-0.5 block text-[15px] font-normal tracking-normal text-ink-3 sm:mt-0 sm:inline sm:text-xl sm:tracking-tight md:text-2xl">
                <span className="hidden sm:inline"> · </span>
                <time dateTime={today}>{longDate(today)}</time>
              </span>
            </p>
            <p className="mt-1 h-5 text-[13px] text-ink-3">{loading || error ? '' : workLine(summary, open)}</p>
          </div>

          {/* Beside the tasks when there is room for both (measured on the page, not the window, so an
              open sidebar counts), under them otherwise. Not sticky: an expanded comment list can be
              taller than the window, and its end must stay reachable. */}
          <div className="flex flex-col gap-6 @4xl/home:flex-row @4xl/home:items-start">
            <section aria-labelledby="home-tasks-title" className="min-w-0 flex-1">
              <h2 id="home-tasks-title" className="mb-1 flex items-baseline gap-2 px-2 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
                My tasks
                {!loading && open > 0 && <span className="font-normal tracking-normal normal-case text-ink-4 tabular-nums">{open} open</span>}
              </h2>
              {body}
            </section>
            <aside aria-label="Overview" className="w-full space-y-4 @4xl/home:w-80 @4xl/home:shrink-0">
              <GetStartedCard />
              <SummaryCard summary={summary} days={days} loading={loading} now={ctx.now} onJump={jump} onOpen={onOpen} />
              <WaitingApprovals ws={ws} me={me} now={ctx.now} onOpen={onOpen} />
              <AssignedComments ws={ws} me={me} now={ctx.now} onOpen={onOpen} />
            </aside>
          </div>
        </div>
      </div>
    </div>
  );
}
