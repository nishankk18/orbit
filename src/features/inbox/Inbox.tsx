/**
 * Inbox: notifications about my work (mentions, assignments, comments and changes on tasks I watch),
 * grouped by day and triaged in place. Read, clear and snooze are optimistic; the user channel keeps
 * the list live. j/k move, Enter opens, e clears (or restores), u toggles read.
 */
import {
  AlarmClock,
  Archive,
  ArchiveRestore,
  AtSign,
  BadgeCheck,
  BellRing,
  CalendarClock,
  CheckCheck,
  CircleDot,
  Ellipsis,
  Flag,
  Inbox as InboxIcon,
  Mail,
  MailOpen,
  MessageSquare,
  MessageSquareText,
  MessageSquareWarning,
  Reply,
  UserPlus,
  UserRound,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { useNow } from '../../data/engine';
import { useInbox, useUnreadCount } from '../../data/inbox';
import { useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { relativeTime } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import type { Notification, Profile } from '../../lib/types';
import { useUi } from '../../stores/ui';
import { Avatar } from '../../ui/Avatar';
import { Button, IconButton } from '../../ui/Button';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from '../../ui/Menu';
import { EmptyState, Kbd } from '../../ui/misc';
import { isBusyTarget } from '../command/shortcuts';
import { useFieldEnv } from '../fields/env';
import { markStep } from '../templates/onboarding';
import { useOpenTask } from '../task/open';
import { readAll, triage } from './actions';
import { InlineReply, QuickActionButtons, QuickActionItems, useQuickActions } from './QuickActions';
import { buildSentence, excerptOf, groupByDay, isAutomation, snoozeOptions, visibleIn, type InboxFilter, type Sentence, type SentenceEnv, type TriagePatch } from './model';

// Mentions and Assigned are folded into Important; the filters stay in the data layer.
const FILTERS: { value: InboxFilter; label: string }[] = [
  { value: 'important', label: 'Important' },
  { value: 'all', label: 'All' },
  { value: 'unread', label: 'Unread' },
  { value: 'cleared', label: 'Cleared' },
];

const FILTER_KEY = 'orbit.inbox.filter';

const KIND_ICONS: Record<string, LucideIcon> = {
  assigned: UserPlus,
  mention: AtSign,
  comment: MessageSquare,
  comment_assigned: MessageSquareText,
  reply: Reply,
  due_soon: BellRing,
  status: CircleDot,
  due_date: CalendarClock,
  priority: Flag,
  approval_requested: BadgeCheck,
  approved: BadgeCheck,
  changes_requested: MessageSquareWarning,
};

const EMPTY: Record<InboxFilter, { icon: LucideIcon; title: string; body: string }> = {
  important: { icon: CheckCheck, title: 'Nothing needs you right now', body: 'Assignments, mentions, replies and due-soon reminders show up here. Activity on tasks you follow is under All.' },
  all: { icon: InboxIcon, title: 'You’re all caught up', body: 'Mentions, assignments and changes to tasks you watch show up here.' },
  unread: { icon: CheckCheck, title: 'No unread notifications', body: 'Everything here has been read.' },
  mentions: { icon: AtSign, title: 'No mentions', body: 'When someone @mentions you or assigns you a comment, it lands here.' },
  assigned: { icon: UserPlus, title: 'Nothing newly assigned', body: 'Tasks people assign to you show up here.' },
  cleared: { icon: Archive, title: 'Nothing cleared', body: 'Cleared notifications wait here in case you need them back.' },
};

function readFilter(): InboxFilter {
  try {
    const saved = localStorage.getItem(FILTER_KEY);
    return FILTERS.some((f) => f.value === saved) ? (saved as InboxFilter) : 'important';
  } catch {
    return 'important';
  }
}

type Row = { n: Notification; sentence: Sentence; excerpt: string };

type RowActions = {
  open(n: Notification): void;
  toggleRead(n: Notification): void;
  clear(n: Notification): void;
  snooze(n: Notification, until: string, hint: string): void;
  focus(id: number): void;
};

// ---------------------------------------------------------------------------------------------
// One notification
// ---------------------------------------------------------------------------------------------

function SnoozeItems({ n, now, tz, actions }: { n: Notification; now: Date; tz: string; actions: RowActions }) {
  return snoozeOptions(now, tz).map((o) => (
    <MenuItem key={o.id} shortcut={o.hint} onSelect={() => actions.snooze(n, o.until, o.hint)}>
      {o.label}
    </MenuItem>
  ));
}

const NotificationRow = memo(function NotificationRow({
  row,
  actor,
  tabbable,
  active,
  cleared,
  now,
  tz,
  actions,
  register,
}: {
  row: Row;
  actor: Profile | undefined;
  tabbable: boolean;
  active: boolean;
  cleared: boolean;
  now: Date;
  tz: string;
  actions: RowActions;
  register: (id: number, el: HTMLButtonElement | null) => void;
}) {
  const { n, sentence, excerpt } = row;
  const unread = !n.read_at;
  const KindIcon = KIND_ICONS[n.kind] ?? CircleDot;
  const time = relativeTime(n.created_at, now);
  const stamp = new Date(n.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: tz });
  const tab = tabbable ? 0 : -1;
  const ReadIcon = unread ? MailOpen : Mail;
  const readLabel = unread ? 'Mark as read' : 'Mark as unread';
  const qa = useQuickActions(n);
  const [replying, setReplying] = useState(false);
  const startReply = () => setReplying(true);

  return (
    <div
      role="listitem"
      className={cn(
        'group/item relative flex flex-wrap items-start gap-x-3 rounded-lg py-2.5 pr-2 pl-5 transition-colors hover:bg-hover/70',
        active && 'bg-hover/70',
        'has-[[data-main]:focus-visible]:ring-2 has-[[data-main]:focus-visible]:ring-accent/50',
      )}
    >
      {unread && <span aria-hidden className="absolute top-[25px] left-2 size-1.5 rounded-full bg-accent" />}
      <span className="relative mt-0.5 shrink-0">
        {actor ? (
          <Avatar person={actor} size="lg" tooltip={false} />
        ) : (
          // No person behind it (a reminder, an import, someone since removed): not an "U" avatar.
          <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-muted text-ink-3">
            {n.kind === 'due_soon' ? <BellRing size={16} /> : isAutomation(n) ? <Zap size={16} /> : <UserRound size={16} />}
          </span>
        )}
        <span aria-hidden className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-panel text-ink-3 shadow-card">
          <KindIcon size={10} strokeWidth={2.25} />
        </span>
      </span>
      <button
        ref={(el) => register(n.id, el)}
        data-main
        tabIndex={tab}
        onClick={() => actions.open(n)}
        onFocus={() => actions.focus(n.id)}
        className="min-w-0 flex-1 text-left outline-none after:absolute after:inset-0 after:rounded-lg after:content-['']"
      >
        <span className="sr-only">{unread ? 'Unread. ' : ''}</span>
        <span className={cn('line-clamp-2 text-[13px] leading-5', unread ? 'text-ink' : 'text-ink-2')}>
          <span className="font-semibold">{sentence.actor}</span> {sentence.verb}{' '}
          {/* Never broken at its hyphen on a narrow screen. */}
          {sentence.ref && <span className="whitespace-nowrap text-ink-3 tabular-nums">{sentence.ref} </span>}
          <span className="font-medium">{sentence.title}</span>
          {sentence.detail && <> {sentence.detail}</>}
        </span>
        {excerpt && <span className="mt-1 line-clamp-2 border-l-2 border-line-strong pl-2 text-[13px] leading-5 text-ink-3">{excerpt}</span>}
        <span className="sr-only">. {stamp}</span>
        <span aria-hidden className="mt-0.5 block text-xs text-ink-4 sm:hidden pointer-coarse:block">
          {time}
        </span>
      </button>

      {/* Desktop: the time, swapped for actions on hover or keyboard focus (or while snooze is open). */}
      <time
        aria-hidden
        dateTime={n.created_at}
        title={stamp}
        className="hidden shrink-0 pt-0.5 text-xs text-ink-4 tabular-nums sm:block sm:group-focus-within/item:hidden sm:group-hover/item:hidden sm:group-has-[[data-state=open]]/item:hidden pointer-coarse:hidden"
      >
        {time}
      </time>
      <div className="relative z-[1] -my-0.5 hidden shrink-0 items-center gap-0.5 sm:group-focus-within/item:flex sm:group-hover/item:flex sm:has-[[data-state=open]]:flex pointer-coarse:sm:flex">
        {!cleared && <QuickActionButtons qa={qa} tabIndex={tab} onReply={startReply} />}
        <IconButton label={readLabel} tabIndex={tab} onClick={() => actions.toggleRead(n)}>
          <ReadIcon size={14} />
        </IconButton>
        {!cleared && (
          <Menu modal={false}>
            <MenuTrigger asChild>
              <IconButton label="Snooze" tabIndex={tab}>
                <AlarmClock size={14} />
              </IconButton>
            </MenuTrigger>
            <MenuContent align="end" className="w-60">
              <MenuLabel>Snooze until</MenuLabel>
              <SnoozeItems n={n} now={now} tz={tz} actions={actions} />
            </MenuContent>
          </Menu>
        )}
        <IconButton label={cleared ? 'Restore' : 'Clear'} tabIndex={tab} onClick={() => actions.clear(n)}>
          {cleared ? <ArchiveRestore size={14} /> : <Archive size={14} />}
        </IconButton>
      </div>

      {/* Phones: one menu instead of hover actions. */}
      <div className="relative z-[1] -my-0.5 shrink-0 sm:hidden">
        <Menu modal={false}>
          <MenuTrigger asChild>
            <IconButton label="Notification actions" tabIndex={tab}>
              <Ellipsis size={16} />
            </IconButton>
          </MenuTrigger>
          <MenuContent align="end" className="w-60">
            {!cleared && <QuickActionItems qa={qa} onReply={startReply} />}
            <MenuItem icon={<ReadIcon size={14} />} onSelect={() => actions.toggleRead(n)}>
              {readLabel}
            </MenuItem>
            <MenuItem icon={cleared ? <ArchiveRestore size={14} /> : <Archive size={14} />} onSelect={() => actions.clear(n)}>
              {cleared ? 'Restore' : 'Clear'}
            </MenuItem>
            {!cleared && (
              <>
                <MenuSeparator />
                <MenuLabel>Snooze until</MenuLabel>
                <SnoozeItems n={n} now={now} tz={tz} actions={actions} />
              </>
            )}
          </MenuContent>
        </Menu>
      </div>
      {replying && <InlineReply qa={qa} onClose={() => setReplying(false)} />}
    </div>
  );
});

function Skeleton() {
  return (
    <div aria-busy="true" aria-label="Loading notifications" className="space-y-1 px-2 pt-4">
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex items-start gap-3 py-2.5 pr-2 pl-5">
          <span className="size-8 shrink-0 animate-pulse rounded-full bg-muted" />
          <span className="flex-1 space-y-2 pt-1">
            <span className="block h-3 w-3/4 animate-pulse rounded bg-muted" />
            <span className="block h-3 w-1/2 animate-pulse rounded bg-muted" />
          </span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------

export default function Inbox() {
  const { workspace } = useWs();
  useEffect(() => markStep('inbox'), []);
  const ws = workspace.id;
  const env = useFieldEnv();
  const openTask = useOpenTask();
  const now = useNow();
  const [filter, setFilterState] = useState<InboxFilter>(readFilter);
  const inbox = useInbox(ws, filter);
  const unread = useUnreadCount(ws).data ?? 0;
  const [activeId, setActiveId] = useState<number | null>(null);
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  const rootRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef(new Map<InboxFilter, HTMLButtonElement>());
  const itemRefs = useRef(new Map<number, HTMLButtonElement>());
  // A row about to leave that holds the focus, then the neighbour that should receive it.
  const leavingFocus = useRef<number | null>(null);
  const pendingFocus = useRef<number | null>(null);
  const cleared = filter === 'cleared';

  useEffect(() => {
    document.title = `Inbox · ${workspace.name}`;
  }, [workspace.name]);

  // Snoozes wake through useSnoozeWake in the sidebar, which is always mounted.

  const setFilter = (f: InboxFilter) => {
    setFilterState(f);
    setActiveId(null);
    leavingFocus.current = null;
    pendingFocus.current = null;
    try {
      localStorage.setItem(FILTER_KEY, f);
    } catch {
      /* the choice lasts for this visit only */
    }
  };

  const sentenceEnv = useMemo<SentenceEnv>(
    () => ({
      actorName: (id) => (id ? (env.peopleById.get(id)?.display_name ?? 'Someone') : 'Someone'),
      statusName: (id) => env.statusById.get(id)?.name,
      tz: env.tz,
      now,
    }),
    [env.peopleById, env.statusById, env.tz, now],
  );

  const rows = useMemo<Row[]>(() => (inbox.data ?? []).map((n) => ({ n, sentence: buildSentence(n, sentenceEnv), excerpt: excerptOf(n) })), [inbox.data, sentenceEnv]);
  const groups = useMemo(() => groupByDay(rows, (r) => r.n.created_at, env.tz, now, env.weekStart), [rows, env.tz, now, env.weekStart]);
  // Rows in the order they appear on screen, which is what j/k and "the next row" mean.
  const ordered = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  // When a row leaves (cleared, snoozed, read in Unread), its neighbour takes over: as the active
  // row, and as the focus target if focus was on its way back to it. The acted-on row need not be
  // the active one (a hover button on another row).
  const prevRows = useRef<Row[]>(ordered);
  useEffect(() => {
    const before = prevRows.current;
    prevRows.current = ordered;
    if (before === ordered) return;
    const survivors = new Set(ordered.map((r) => r.n.id));
    const successor = (id: number) => {
      const at = before.findIndex((r) => r.n.id === id);
      if (at < 0) return null;
      return [...before.slice(at + 1), ...before.slice(0, at).reverse()].find((r) => survivors.has(r.n.id))?.n.id ?? null;
    };
    if (activeId !== null && !survivors.has(activeId)) setActiveId(successor(activeId));
    const leaving = leavingFocus.current;
    if (leaving !== null && !survivors.has(leaving)) {
      leavingFocus.current = null;
      pendingFocus.current = successor(leaving);
    }
  }, [ordered, activeId]);

  // Focus follows the neighbour when the focused row goes away. Only while focus is still ours (or
  // nowhere): a click elsewhere since then wins.
  useEffect(() => {
    const id = pendingFocus.current;
    if (id === null) return;
    const el = itemRefs.current.get(id);
    const focused = document.activeElement;
    if (!el) return;
    pendingFocus.current = null;
    if (!focused || focused === document.body || rootRef.current?.contains(focused)) el.focus();
  });

  const register = useCallback((id: number, el: HTMLButtonElement | null) => {
    if (el) itemRefs.current.set(id, el);
    else itemRefs.current.delete(id);
  }, []);

  // useOpenTask() changes with every URL change (opening a task included); a ref keeps the row
  // actions, and so every memoised row, stable.
  const openRef = useRef(openTask);
  useEffect(() => {
    openRef.current = openTask;
  });

  const actions = useMemo<RowActions>(() => {
    // A row that leaves the list under the focus (cleared, snoozed, read in Unread) hands focus to
    // its neighbour, whether the action came from a key, a hover button or a menu item.
    const holdFocus = (n: Notification, patch: TriagePatch) => {
      const at = document.activeElement;
      const ours = !!at && at !== document.body && (!!rootRef.current?.contains(at) || !!at.closest('[role="menu"]'));
      if (ours && !visibleIn({ ...n, ...patch }, filter, new Date())) leavingFocus.current = n.id;
    };
    const apply = (n: Notification, patch: TriagePatch, undo?: { label: string; revert: TriagePatch }) => {
      holdFocus(n, patch);
      void triage(ws, [n.id], patch, undo);
    };
    return {
      open(n) {
        setActiveId(n.id);
        if (!n.read_at) void triage(ws, [n.id], { read_at: new Date().toISOString() });
        if (n.task_id) openRef.current(n.task_id);
        else toast.error('That task no longer exists.');
      },
      toggleRead(n) {
        apply(n, { read_at: n.read_at ? null : new Date().toISOString() });
      },
      clear(n) {
        if (n.cleared_at) apply(n, { cleared_at: null }, { label: 'Notification restored', revert: { cleared_at: n.cleared_at } });
        else apply(n, { cleared_at: new Date().toISOString() }, { label: 'Notification cleared', revert: { cleared_at: null } });
      },
      snooze(n, until, hint) {
        apply(n, { snoozed_until: until }, { label: `Snoozed until ${hint}`, revert: { snoozed_until: n.snoozed_until } });
      },
      focus(id) {
        setActiveId(id);
      },
    };
  }, [ws, filter]);

  // Keyboard triage. Listening on the window lets j/k work before anything is focused; keys typed
  // into fields, menus, dialogs or other panes (the task panel) are left alone.
  const keyState = useRef({ rows: ordered, activeId, actions });
  useEffect(() => {
    keyState.current = { rows: ordered, activeId, actions };
  });

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const target = e.target as HTMLElement | null;
      const root = rootRef.current;
      if (!root || (target && target !== document.body && !root.contains(target))) return;
      if (isBusyTarget(target)) return;
      // Holding j or k walks the list; holding e or u must not clear or flip row after row.
      if (e.repeat && e.key !== 'j' && e.key !== 'k' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const { rows: list, activeId: current, actions: act } = keyState.current;
      if (!list.length) return;
      const index = list.findIndex((r) => r.n.id === current);
      const row = index >= 0 ? list[index] : undefined;
      const move = (delta: number) => {
        const next = list[index < 0 ? 0 : Math.max(0, Math.min(list.length - 1, index + delta))]!;
        setActiveId(next.n.id);
        itemRefs.current.get(next.n.id)?.focus();
      };
      switch (e.key) {
        case 'j':
        case 'ArrowDown':
          e.preventDefault();
          move(1);
          break;
        case 'k':
        case 'ArrowUp':
          e.preventDefault();
          move(-1);
          break;
        case 'Enter':
          // A focused button already turns Enter into a click.
          if (row && target?.tagName !== 'BUTTON') {
            e.preventDefault();
            act.open(row.n);
          }
          break;
        case 'e':
          if (row) {
            e.preventDefault();
            act.clear(row.n);
          }
          break;
        case 'u':
          if (row) {
            e.preventDefault();
            act.toggleRead(row.n);
          }
          break;
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The task panel hands focus back to the row that opened it. When that row has left the list
  // meanwhile (opening reads it, and Unread drops read rows), the row that took its place gets the
  // focus rather than the page, so j/k and Enter carry on from there.
  const panelTask = useSearchParams()[0].get('task');
  const hadPanel = useRef(!!panelTask);
  useEffect(() => {
    const had = hadPanel.current;
    hadPanel.current = !!panelTask;
    if (!had || panelTask) return;
    const frame = requestAnimationFrame(() => {
      const at = document.activeElement;
      if (at && at !== document.body) return;
      const { rows: list, activeId: current } = keyState.current;
      const id = current ?? list[0]?.n.id;
      if (id !== undefined) itemRefs.current.get(id)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [panelTask]);

  function onTabKey(e: ReactKeyboardEvent) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const i = FILTERS.findIndex((f) => f.value === filter);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? FILTERS.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + FILTERS.length) % FILTERS.length;
    const value = FILTERS[next]!.value;
    setFilter(value);
    tabRefs.current.get(value)?.focus();
  }

  const tabbableId = activeId ?? ordered[0]?.n.id ?? null;
  const empty = EMPTY[filter];

  return (
    <div ref={rootRef} className="flex min-h-0 flex-1 flex-col">
      {/* Clear of the shell's "Open sidebar" button, which shows on phones and wherever the sidebar is collapsed. */}
      <header className={cn('flex items-center gap-2 pt-3 pr-3 pb-1 pl-12 md:pr-4', !sidebarCollapsed && 'md:pl-4')}>
        <InboxIcon size={17} aria-hidden className="shrink-0 text-ink-3" />
        <h1 className="text-lg font-semibold tracking-tight">Inbox</h1>
        {unread > 0 && (
          <span className="rounded-full bg-accent-soft px-1.5 text-xs leading-5 font-medium text-accent-ink tabular-nums">
            {unread}
            <span className="sr-only"> unread</span>
          </span>
        )}
        <div className="flex-1" />
        {cleared && (
          <Button
            size="sm"
            variant="ghost"
            aria-label="Restore all"
            icon={<ArchiveRestore size={14} />}
            disabled={!rows.length}
            onClick={() => {
              const ids = rows.map((r) => r.n.id);
              void triage(ws, ids, { cleared_at: null }, { label: ids.length === 1 ? 'Notification restored' : `${ids.length} notifications restored`, revert: { cleared_at: new Date().toISOString() } });
            }}
          >
            <span className="hidden sm:inline">Restore all</span>
          </Button>
        )}
        <Button size="sm" variant="ghost" aria-label="Mark all read" icon={<CheckCheck size={14} />} disabled={!unread} onClick={() => void readAll(ws)}>
          <span className="hidden sm:inline">Mark all read</span>
        </Button>
      </header>

      <div className="border-b border-line">
        <div role="tablist" aria-label="Filter notifications" onKeyDown={onTabKey} className="flex gap-1 overflow-x-auto px-2 [scrollbar-width:none] md:px-3 [&::-webkit-scrollbar]:hidden">
          {FILTERS.map((f) => {
            const selected = f.value === filter;
            return (
              <button
                key={f.value}
                ref={(el) => {
                  if (el) tabRefs.current.set(f.value, el);
                }}
                id={`inbox-tab-${f.value}`}
                role="tab"
                aria-selected={selected}
                aria-controls="inbox-panel"
                tabIndex={selected ? 0 : -1}
                onClick={() => setFilter(f.value)}
                className={cn(
                  'relative flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] transition-colors',
                  selected ? 'font-medium text-ink after:absolute after:inset-x-1.5 after:-bottom-px after:h-0.5 after:rounded-full after:bg-accent' : 'text-ink-3 hover:text-ink',
                )}
              >
                {f.label}
                {f.value === 'unread' && unread > 0 && <span className="text-xs text-ink-4 tabular-nums">{unread}</span>}
              </button>
            );
          })}
        </div>
      </div>

      {/* Scroll padding keeps a row focused with j/k clear of the sticky day heading. Positioned, so
          screen-reader-only text inside is clipped here rather than stretching the shell. */}
      <div className="relative min-h-0 flex-1 scroll-pt-11 scroll-pb-4 overflow-y-auto">
        <div id="inbox-panel" role="tabpanel" aria-labelledby={`inbox-tab-${filter}`} className="mx-auto w-full max-w-3xl px-1 pb-16 sm:px-3">
          {inbox.isPending ? (
            <Skeleton />
          ) : inbox.isError ? (
            <EmptyState
              icon={<InboxIcon size={20} />}
              title="Couldn’t load your inbox"
              action={
                <Button size="sm" onClick={() => void inbox.refetch()}>
                  Try again
                </Button>
              }
            >
              {errorMessage(inbox.error)}
            </EmptyState>
          ) : !rows.length ? (
            <EmptyState icon={<empty.icon size={20} />} title={empty.title}>
              {empty.body}
            </EmptyState>
          ) : (
            groups.map((g) => (
              <section key={g.key} aria-labelledby={`inbox-group-${g.key}`}>
                <h2 id={`inbox-group-${g.key}`} className="sticky top-0 z-[2] bg-canvas/95 px-3 pt-4 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase backdrop-blur-sm">
                  {g.label}
                </h2>
                <div role="list">
                  {g.items.map((r) => (
                    <NotificationRow
                      key={r.n.id}
                      row={r}
                      actor={r.n.actor_id ? env.peopleById.get(r.n.actor_id) : undefined}
                      tabbable={r.n.id === tabbableId}
                      active={r.n.id === activeId}
                      cleared={cleared}
                      now={now}
                      tz={env.tz}
                      actions={actions}
                      register={register}
                    />
                  ))}
                </div>
              </section>
            ))
          )}
          {rows.length > 0 && (
            <p className="mt-6 hidden items-center justify-center gap-3 text-xs text-ink-4 md:flex">
              <span className="flex items-center gap-1">
                <Kbd>J</Kbd>
                <Kbd>K</Kbd> move
              </span>
              <span className="flex items-center gap-1">
                <Kbd>↵</Kbd> open
              </span>
              <span className="flex items-center gap-1">
                <Kbd>E</Kbd> {cleared ? 'restore' : 'clear'}
              </span>
              <span className="flex items-center gap-1">
                <Kbd>U</Kbd> read / unread
              </span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
