/**
 * A task's activity: what happened to it and the conversation about it, oldest at the top and the
 * composer pinned below. "All" interleaves events with comment threads; "Comments" shows only the
 * threads. One person's changes within a few minutes read as one line.
 *
 * The component fills its container's height and scrolls its own feed when that height is
 * bounded; when it is not (a stacked phone layout), the page scrolls and the composer sticks to the
 * bottom.
 */
import { AlertCircle, Lock, MessageSquare, Zap } from 'lucide-react';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { useNow } from '../../data/engine';
import { useChannels } from '../../data/realtime';
import { queryClient } from '../../data/queryClient';
import { findCachedTask, taskKeys, useActivity, useComments, useTasksById, type CommentWithReactions } from '../../data/tasks';
import { useFields, useGroups } from '../../data/workspace';
import { cn } from '../../lib/cn';
import type { ActivityEvent, TaskRow } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { useFieldEnv } from '../fields/env';
import { buildFeed, buildThreads, describeGroup, type ActivityLookups, type FeedEntry } from './activityText';
import { CommentComposer, CommentThread, When } from './Comments';

type Tab = 'all' | 'comments';
const TAB_KEY = 'orbit.activityTab';
/** Entries rendered at first; older ones load on request so a chatty task opens instantly. */
const PAGE = 60;
const EMPTY_EVENTS: ActivityEvent[] = [];
const EMPTY_COMMENTS: CommentWithReactions[] = [];

function readTab(): Tab {
  try {
    return localStorage.getItem(TAB_KEY) === 'comments' ? 'comments' : 'all';
  } catch {
    return 'all';
  }
}

function writeTab(tab: Tab): void {
  try {
    localStorage.setItem(TAB_KEY, tab);
  } catch {
    /* storage unavailable: the choice lasts for this session */
  }
}

type Row = Exclude<FeedEntry<CommentWithReactions>, { kind: 'events' }> | (Extract<FeedEntry<CommentWithReactions>, { kind: 'events' }> & { text: string });

const EventRow = memo(function EventRow({ row, now }: { row: Extract<Row, { kind: 'events' }>; now: Date }) {
  const env = useFieldEnv();
  const actor = row.actorId ? env.peopleById.get(row.actorId) : undefined;
  const name = row.actorId === env.me ? 'You' : row.actorId ? actor?.display_name || 'Former member' : 'Orbit';
  return (
    <div className="flex items-start gap-2 px-1 py-1 text-xs leading-5 text-ink-3">
      <span className="flex h-5 shrink-0 items-center">
        {row.actorId ? (
          <Avatar person={actor ?? { id: row.actorId, display_name: name }} size="xs" tooltip={false} />
        ) : (
          <span className="flex size-4 items-center justify-center rounded-full bg-muted text-ink-3" aria-hidden>
            <Zap size={9} />
          </span>
        )}
      </span>
      <p className="min-w-0 flex-1 break-words">
        <span className="font-medium text-ink-2">{name}</span> {row.text}
        <span className="text-ink-4"> · </span>
        <When iso={row.at} now={now} />
      </p>
    </div>
  );
});

function FeedSkeleton() {
  return (
    <div className="space-y-4 px-1 py-2" aria-hidden>
      {[72, 56, 64].map((w, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="size-4 shrink-0 animate-pulse rounded-full bg-muted" />
          <span className="h-3 animate-pulse rounded bg-muted" style={{ width: `${w}%` }} />
        </div>
      ))}
      <div className="h-20 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}

export function TaskActivity({ task, canComment }: { task: TaskRow; canComment: boolean }) {
  const env = useFieldEnv();
  const topics = useMemo(() => [`task:${task.id}`], [task.id]);
  useChannels(topics);

  const activity = useActivity(task.id);
  const comments = useComments(task.id);

  // A change to the task is logged in the same transaction, so a newer version (the server's copy
  // has landed) means there is something new to read. Realtime says so as well, but a busy
  // connection can lag, and your own change should never wait on it.
  const taskId = task.id;
  const version = task.version;
  const seenVersion = useRef(version);
  useEffect(() => {
    if (version <= seenVersion.current) return;
    seenVersion.current = version;
    const t = setTimeout(() => void queryClient.invalidateQueries({ queryKey: taskKeys.part(taskId, 'events') }), 300);
    return () => clearTimeout(t);
  }, [taskId, version]);
  const fields = useFields(env.wsId).data;
  const groups = useGroups(env.wsId).data;
  const now = useNow(60_000);
  const [tab, setTab] = useState<Tab>(readTab);
  const [limit, setLimit] = useState(PAGE);
  const tabsId = useId();

  const events = activity.data ?? EMPTY_EVENTS;
  const commentList = comments.data ?? EMPTY_COMMENTS;

  // Parents and dependency ends named in the feed. Each is looked up in the cache once per change
  // to the events (findCachedTask scans every cached list), and fetched when this client lacks it.
  const { cached, missingIds } = useMemo(() => {
    const ids = new Set<string>();
    for (const e of events) {
      const c = e.changes as Record<string, unknown>;
      if (e.verb === 'linked' || e.verb === 'unlinked') {
        if (typeof c.to_task_id === 'string') ids.add(c.to_task_id);
        if (typeof c.from_task_id === 'string') ids.add(c.from_task_id);
      }
      const parent = c.parent_id as { to?: unknown } | null | undefined;
      if (e.verb === 'updated' && parent && typeof parent.to === 'string') ids.add(parent.to);
    }
    const hits = new Map<string, TaskRow>();
    const missing: string[] = [];
    for (const id of ids) {
      const hit = findCachedTask(id);
      if (hit) hits.set(id, hit);
      else missing.push(id);
    }
    return { cached: hits, missingIds: missing };
  }, [events]);
  const related = useTasksById(missingIds).data;

  const lookups = useMemo<ActivityLookups>(() => {
    const relatedById = new Map((related ?? []).map((t) => [t.id, t]));
    return {
      tz: env.tz,
      now,
      me: env.me,
      statuses: env.statusById,
      people: env.peopleById,
      lists: env.tree.byId,
      tags: env.tagById,
      fields: new Map((fields ?? []).map((f) => [f.id, f])),
      groups: new Map((groups ?? []).map((g) => [g.id, g])),
      tasks: { get: (id: string) => cached.get(id) ?? relatedById.get(id) },
    };
    // `now` only matters for the year in dates; refreshing per minute would redo every sentence.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env.tz, env.me, env.statusById, env.peopleById, env.tree.byId, env.tagById, fields, groups, cached, related]);

  const threads = useMemo(() => buildThreads(commentList), [commentList]);
  const rows = useMemo<Row[]>(() => {
    if (tab === 'comments') return threads.map((t) => ({ kind: 'thread' as const, key: `c:${t.root.id}`, at: t.root.created_at, thread: t }));
    const out: Row[] = [];
    for (const entry of buildFeed(events, threads)) {
      if (entry.kind === 'thread') out.push(entry);
      else {
        const text = describeGroup(entry.events, lookups);
        if (text) out.push({ ...entry, text });
      }
    }
    return out;
  }, [tab, events, threads, lookups]);

  const visible = useMemo(() => (rows.length > limit ? rows.slice(rows.length - limit) : rows), [rows, limit]);
  const olderCount = rows.length - visible.length;
  const commentCount = useMemo(() => commentList.filter((c) => !c.deleted_at).length, [commentList]);

  // The Comments tab does not need the events, so it neither waits for nor fails with them.
  const loading = comments.isLoading || (tab === 'all' && activity.isLoading);
  const error = comments.error || (tab === 'all' && activity.error);

  // ---- Scrolling. The feed scrolls itself when its container bounds its height; in the task panel
  // it is part of one long page instead. Either way: open at the newest entry (without dragging the
  // page down to it), follow new comments that are yours or arrive while the end is in view, and
  // keep place when older entries load above.
  const feedRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  // The pinned composer hides the feed scrolling under it, so it needs the surface it sits on: the
  // panel colour inside a dialog or sheet, the page canvas elsewhere (the full-page task). They
  // differ in dark mode.
  const [onCanvas, setOnCanvas] = useState(false);
  useLayoutEffect(() => {
    setOnCanvas(!sectionRef.current?.closest('[role="dialog"]'));
  }, []);
  const endVisible = useRef(false);
  const opened = useRef<Tab | null>(null);
  const lastTop = useRef<string | undefined>(undefined);
  const lastSize = useRef(0);
  const keepFromBottom = useRef<number | null>(null);
  const newest = threads[threads.length - 1]?.root;
  // Entries plus replies: grows when something new lands, not when a reaction or edit changes.
  const size = useMemo(() => visible.reduce((n, r) => n + 1 + (r.kind === 'thread' ? r.thread.replies.length : 0), 0), [visible]);

  useEffect(() => {
    const end = endRef.current;
    if (!end || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => {
      endVisible.current = !!entry?.isIntersecting;
    });
    io.observe(end);
    return () => io.disconnect();
  }, []);

  useLayoutEffect(() => {
    const feed = feedRef.current;
    if (!feed || loading) return;
    const reveal = () => {
      feed.scrollTop = feed.scrollHeight;
      const end = endRef.current;
      if (!end) return;
      // Stop clear of the composer, which sticks over the bottom of a scrolling page.
      end.style.scrollMarginBottom = `${(composerRef.current?.offsetHeight ?? 0) + 12}px`;
      end.scrollIntoView?.({ block: 'nearest' });
    };
    if (keepFromBottom.current !== null) {
      feed.scrollTop = feed.scrollHeight - keepFromBottom.current;
      keepFromBottom.current = null;
    } else if (opened.current !== tab) {
      opened.current = tab;
      // Only the feed's own scroll: opening a task must not move the page to its activity.
      feed.scrollTop = feed.scrollHeight;
    } else if (newest && newest.id !== lastTop.current && (newest.created_by === env.me || endVisible.current)) {
      reveal();
    } else if (size > lastSize.current && endVisible.current) {
      reveal();
    }
    lastTop.current = newest?.id;
    lastSize.current = size;
  }, [loading, tab, size, newest, env.me]);

  const chooseTab = (next: Tab) => {
    setTab(next);
    setLimit(PAGE);
    writeTab(next);
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const next: Tab = e.key === 'Home' ? 'all' : e.key === 'End' ? 'comments' : tab === 'all' ? 'comments' : 'all';
    chooseTab(next);
    document.getElementById(`${tabsId}-${next}`)?.focus();
  };

  return (
    <section ref={sectionRef} aria-label="Activity" className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Filter activity" className="flex shrink-0 items-center gap-1 border-b border-line">
        {(['all', 'comments'] as const).map((t) => (
          <button
            key={t}
            id={`${tabsId}-${t}`}
            type="button"
            role="tab"
            aria-selected={tab === t}
            aria-controls={`${tabsId}-panel`}
            tabIndex={tab === t ? 0 : -1}
            onClick={() => chooseTab(t)}
            onKeyDown={onTabKey}
            className={cn(
              'relative flex h-9 items-center gap-1.5 px-2 text-[13px] font-medium transition-colors',
              tab === t ? 'text-ink after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-accent' : 'text-ink-3 hover:text-ink',
            )}
          >
            {t === 'all' ? 'All' : 'Comments'}
            {t === 'comments' && commentCount > 0 && <span className="rounded-full bg-muted px-1.5 text-[11px] leading-4 text-ink-3 tabular-nums">{commentCount}</span>}
          </button>
        ))}
      </div>

      <div
        ref={feedRef}
        id={`${tabsId}-panel`}
        role="tabpanel"
        aria-labelledby={`${tabsId}-${tab}`}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-3"
      >
        {loading ? (
          <FeedSkeleton />
        ) : error ? (
          <div role="alert" className="flex flex-col items-center gap-2 px-4 py-8 text-center text-[13px] text-ink-3">
            <AlertCircle size={18} className="text-danger" />
            Couldn’t load the activity for this task.
            <Button
              size="xs"
              onClick={() => {
                void activity.refetch();
                void comments.refetch();
              }}
            >
              Try again
            </Button>
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <span className="flex size-9 items-center justify-center rounded-xl bg-muted text-ink-3">
              <MessageSquare size={16} />
            </span>
            <div className="text-[13px] font-medium text-ink-2">{tab === 'comments' ? 'No comments yet' : 'No activity yet'}</div>
            {canComment && <div className="text-xs text-ink-3">Start the conversation below. Type @ to bring someone in.</div>}
          </div>
        ) : (
          <div role="log" aria-label={tab === 'comments' ? 'Comments' : 'Activity feed'} className="flex flex-col gap-1.5">
            {olderCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  const el = feedRef.current;
                  if (el) keepFromBottom.current = el.scrollHeight - el.scrollTop;
                  setLimit((n) => n + PAGE);
                }}
                className="mx-auto mb-1 rounded-full px-3 py-1 text-xs font-medium text-ink-3 hover:bg-hover hover:text-ink"
              >
                Show {Math.min(PAGE, olderCount)} older {tab === 'comments' ? (Math.min(PAGE, olderCount) === 1 ? 'comment' : 'comments') : 'entries'}
              </button>
            )}
            {visible.map((row) =>
              row.kind === 'events' ? (
                <EventRow key={row.key} row={row} now={now} />
              ) : (
                <div key={row.key} className="my-1">
                  <CommentThread thread={row.thread} task={task} canComment={canComment} now={now} />
                </div>
              ),
            )}
          </div>
        )}
        <div ref={endRef} aria-hidden className="h-px" />
      </div>

      {/* The fade above it shows the feed going on under the composer instead of being cut off. */}
      <div
        ref={composerRef}
        className={cn(
          'sticky bottom-0 shrink-0 pt-2 pb-[max(0.25rem,env(safe-area-inset-bottom))] before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-5 before:bg-linear-to-t before:to-transparent',
          onCanvas ? 'bg-canvas before:from-canvas' : 'bg-panel before:from-panel',
        )}
      >
        {canComment ? (
          <CommentComposer task={task} />
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2.5 text-xs text-ink-3">
            <Lock size={13} className="shrink-0" aria-hidden />
            You can view this task but not comment on it.
          </div>
        )}
      </div>
    </section>
  );
}
