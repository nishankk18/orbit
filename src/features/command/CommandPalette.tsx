/**
 * The command palette (⌘K): find any task (searched on the server, so it stays fast at any size),
 * jump to a space, folder or list, or run an action. Typing ">" narrows it to actions. With nothing
 * typed it shows the tasks you last opened from here. A full-screen sheet on phones.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import {
  Check,
  FolderPlus,
  House,
  Inbox,
  Keyboard,
  Layers,
  LayoutGrid,
  ListPlus,
  Monitor,
  Moon,
  Plus,
  Search,
  Settings,
  SquarePen,
  SunMoon,
  Sun,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { findCachedTask, useTasksById } from '../../data/tasks';
import { pathOf, useWs } from '../../data/workspace';
import { errorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import type { OrbitNode } from '../../lib/types';
import { useUi } from '../../stores/ui';
import { Kbd, Spinner } from '../../ui/misc';
import { useFieldEnv, type FieldEnv } from '../fields/env';
import { markStep } from '../templates/onboarding';
import { StatusIcon } from '../fields/pickers';
import { NodeIcon } from '../nodes/NodeIcon';
import { useNodeDialogs } from '../nodes/dialogs';
import { formatTaskRef, useOpenTask } from '../task/open';
import { containerFor, nodeIdFromPath, pushRecent, quickAddTarget, readRecent, writeRecent } from './context';
import { bindingText, IS_MAC, shortcutById, type ShortcutId } from './keys';
import { KeyCaps } from './KeyCaps';
import { containsWords, itemScore, namesAction, rankMatches } from './match';
import { cachedListOfTask } from './shortcuts';

const NO_IDS: string[] = [];
const MAX_PLACES = 5;
// "ORB-123", "#123" or "123": the person is after one task, so tasks lead the results.
const TASK_REF = /^(?:[a-z][a-z0-9]*-)?#?\d+$/i;

type TaskHit = { id: string; title: string; number: number; list_id: string; status_id: string | null };
/** A task found by its title, or by one of its comments or checklist items (snippet is that text). */
type SearchHit = TaskHit & { kind: 'task' | 'comment' | 'checklist'; snippet: string | null; score: number };
const MATCH_KINDS = new Set(['task', 'comment', 'checklist']);

type Action = {
  id: string;
  label: string;
  keywords?: string;
  icon: ReactNode;
  shortcut?: ShortcutId;
  hint?: string;
  checked?: boolean;
  /** Opens another dialog or the task panel, which should get focus instead of the palette's trigger. */
  handoff?: boolean;
  /** Only offered when searching, to keep the default list short. */
  searchOnly?: boolean;
  run: () => void;
};

type Entry =
  | { type: 'task'; value: string; task: TaskHit; match?: SearchHit }
  | { type: 'place'; value: string; node: OrbitNode; path: string }
  | { type: 'action'; value: string; action: Action };

type Section = { id: string; heading: string; entries: Entry[]; message?: ReactNode };

// The sm breakpoint: below it the palette is a full-screen sheet with no footer of hints.
const WIDE = '(min-width: 640px)';

function useWide(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = matchMedia(WIDE);
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    () => matchMedia(WIDE).matches,
    () => true,
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

const ITEM = 'flex min-h-10 cursor-default items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] text-ink-2 outline-none select-none data-[selected=true]:bg-hover data-[selected=true]:text-ink sm:min-h-9';
const GROUP =
  '[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:tracking-wide [&_[cmdk-group-heading]]:text-ink-3 [&_[cmdk-group-heading]]:uppercase';

function TaskItem({ entry, env, onSelect }: { entry: Extract<Entry, { type: 'task' }>; env: FieldEnv; onSelect: () => void }) {
  const { task, match } = entry;
  const context = match && match.kind !== 'task' && match.snippet ? `${match.kind === 'comment' ? 'In comment' : 'In checklist'}: ${match.snippet}` : null;
  const status = task.status_id ? env.statusById.get(task.status_id) : undefined;
  const path = pathOf(env.tree, task.list_id)
    .map((n) => n.name)
    .join(' / ');
  const ref = formatTaskRef(env.prefix, task.number);
  return (
    <Command.Item value={entry.value} onSelect={onSelect} className={ITEM} aria-label={`${ref} ${task.title}${context ? `, ${context}` : ''}${path ? `, in ${path}` : ''}`}>
      <StatusIcon status={status} />
      <span className="shrink-0 font-mono text-xs text-ink-3 tabular-nums">{ref}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ink">{task.title || 'Untitled'}</span>
        {context && <span className="block truncate text-xs text-ink-3">{context}</span>}
        {path && <span className="block truncate text-xs text-ink-4 sm:hidden">{path}</span>}
      </span>
      {path && <span className="hidden max-w-[40%] shrink-0 truncate text-xs text-ink-4 sm:block">{path}</span>}
    </Command.Item>
  );
}

function PlaceItem({ entry, onSelect }: { entry: Extract<Entry, { type: 'place' }>; onSelect: () => void }) {
  const { node, path } = entry;
  return (
    <Command.Item value={entry.value} onSelect={onSelect} className={ITEM} aria-label={`${node.kind} ${node.name}${path ? `, in ${path}` : ''}`}>
      <NodeIcon node={node} size="sm" />
      <span className="min-w-0 flex-1 truncate">
        <span className="text-ink">{node.name}</span>
        {path && <span className="ml-2 text-xs text-ink-4">{path}</span>}
      </span>
      <span className="shrink-0 text-xs text-ink-4 capitalize">{node.kind}</span>
    </Command.Item>
  );
}

function ActionItem({ entry, onSelect }: { entry: Extract<Entry, { type: 'action' }>; onSelect: () => void }) {
  const { action } = entry;
  const shortcut = action.shortcut ? shortcutById(action.shortcut).keys[0] : undefined;
  return (
    <Command.Item
      value={entry.value}
      onSelect={onSelect}
      className={ITEM}
      aria-label={`${action.label}${action.checked ? ', current' : ''}${shortcut ? `, shortcut ${bindingText(shortcut)}` : ''}`}
    >
      <span className="flex size-4 shrink-0 items-center justify-center text-ink-3">{action.icon}</span>
      <span className="min-w-0 flex-1 truncate">{action.label}</span>
      {action.hint && <span className="shrink-0 text-xs text-ink-4">{action.hint}</span>}
      {action.checked && <Check size={14} className="shrink-0 text-accent" aria-hidden />}
      {shortcut && (
        <span className="hidden shrink-0 sm:inline-flex">
          <KeyCaps binding={shortcut} size="sm" />
        </span>
      )}
    </Command.Item>
  );
}

function PaletteBody({ onDone }: { onDone: (handoff: boolean) => void }) {
  const { workspace, role } = useWs();
  const env = useFieldEnv();
  const navigate = useNavigate();
  const location = useLocation();
  const openTask = useOpenTask();
  const theme = useUi((s) => s.theme);
  const setTheme = useUi((s) => s.setTheme);
  const setShortcuts = useUi((s) => s.setShortcuts);
  const setMobileNav = useUi((s) => s.setMobileNav);
  const openQuickAdd = useUi((s) => s.openQuickAdd);
  const showNodeDialog = useNodeDialogs((s) => s.show);

  const wide = useWide();
  const [query, setQuery] = useState('');
  const actionsOnly = query.trimStart().startsWith('>');
  const q = (actionsOnly ? query.trimStart().slice(1) : query).trim();
  const debounced = useDebounced(actionsOnly ? '' : q, 150);
  const base = `/w/${workspace.slug}`;
  const nodeId = nodeIdFromPath(location.pathname);

  const recentKey = `orbit.recentTasks.${workspace.id}`;
  const [recentIds] = useState(() => readRecent(recentKey));
  const showRecent = !q && !actionsOnly && recentIds.length > 0;
  const recentRows = useTasksById(showRecent ? recentIds : NO_IDS);
  // The cache fills in while the fetch is in flight. Worked out once per fetch, not per render:
  // each cache lookup walks every loaded list.
  const recentTasks = useMemo(() => {
    const fetched = new Map((recentRows.data ?? []).map((t) => [t.id, t]));
    return recentIds.map((id) => fetched.get(id) ?? findCachedTask(id)).filter((t): t is NonNullable<typeof t> => !!t && !t.deleted_at && !t.archived_at);
  }, [recentIds, recentRows.data]);
  // Quick add from here goes to the list of the task on screen, else this page's node.
  const createTarget = () => quickAddTarget(location.pathname, location.search, (ref) => cachedListOfTask(ref, workspace.slug));

  const search = useQuery({
    queryKey: ['palette-search', workspace.id, debounced],
    enabled: !!debounced,
    queryFn: async (): Promise<SearchHit[]> => {
      const { data, error } = await supabase.rpc('search_workspace', { p_workspace: workspace.id, p_query: debounced, p_limit: 20 });
      if (error) throw error;
      // A task shows once: by its title if that matched, else by its best comment or checklist item.
      const seen = new Set<string>();
      const hits = (data ?? []).filter((r) => MATCH_KINDS.has(r.kind)) as SearchHit[];
      return [...hits.filter((r) => r.kind === 'task'), ...hits.filter((r) => r.kind !== 'task')]
        .filter((r) => !seen.has(r.id) && !!seen.add(r.id))
        .sort((a, b) => b.score - a.score);
    },
    staleTime: 30_000,
    retry: 1,
    // Keep the last results on screen while the next ones load, so the list does not flash empty.
    placeholderData: keepPreviousData,
  });
  const pending = !!q && !actionsOnly && (q !== debounced || search.isFetching);

  const nodes = useMemo(
    () =>
      [...env.tree.byId.values()].map((node) => ({
        node,
        path: pathOf(env.tree, node.id)
          .slice(0, -1)
          .map((n) => n.name)
          .join(' / '),
      })),
    [env.tree],
  );

  const go = (section: string) => navigate(`${base}/${section}`);

  const container = containerFor(env.tree, nodeId, (id) => env.perm(id) >= 3);
  const isDark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const actions: Action[] = [
    { id: 'create-task', label: 'Create task', keywords: 'new add todo issue quick', icon: <SquarePen size={15} />, shortcut: 'quickAdd', handoff: true, run: () => openQuickAdd(createTarget()) },
    ...(container
      ? [
          { id: 'new-list', label: `New list in ${container.name}`, keywords: 'create add list', icon: <ListPlus size={15} />, handoff: true, run: () => showNodeDialog({ type: 'create', kind: 'list', parentId: container.id }) },
          { id: 'new-folder', label: `New folder in ${container.name}`, keywords: 'create add folder', icon: <FolderPlus size={15} />, handoff: true, run: () => showNodeDialog({ type: 'create', kind: 'folder', parentId: container.id }) },
        ]
      : []),
    ...(role !== 'guest' ? [{ id: 'new-space', label: 'New space', keywords: 'create add space team department', icon: <LayoutGrid size={15} />, handoff: true, run: () => showNodeDialog({ type: 'create', kind: 'space', parentId: null }) }] : []),
    { id: 'go-home', label: 'Go to Home', keywords: 'navigate open my work', icon: <House size={15} />, shortcut: 'goHome', run: () => go('home') },
    { id: 'go-inbox', label: 'Go to Inbox', keywords: 'navigate open notifications', icon: <Inbox size={15} />, shortcut: 'goInbox', run: () => go('inbox') },
    { id: 'go-everything', label: 'Go to Everything', keywords: 'navigate open all tasks', icon: <Layers size={15} />, shortcut: 'goEverything', run: () => go('everything') },
    { id: 'go-trash', label: 'Go to Trash', keywords: 'navigate open deleted restore', icon: <Trash2 size={15} />, shortcut: 'goTrash', run: () => go('trash') },
    { id: 'go-settings', label: 'Go to Settings', keywords: 'navigate open preferences workspace', icon: <Settings size={15} />, shortcut: 'goSettings', run: () => go('settings') },
    ...(role === 'owner' || role === 'admin' ? [{ id: 'invite', label: 'Invite people', keywords: 'members team add user teammate', icon: <UserPlus size={15} />, handoff: true, run: () => go('settings/members?invite') }] : []),
    {
      id: 'theme-toggle',
      label: 'Toggle theme',
      keywords: 'dark light mode appearance',
      icon: <SunMoon size={15} />,
      hint: theme === 'system' ? `System (${isDark ? 'dark' : 'light'})` : theme === 'dark' ? 'Dark' : 'Light',
      run: () => setTheme(isDark ? 'light' : 'dark'),
    },
    { id: 'theme-light', label: 'Use light theme', keywords: 'toggle mode appearance', icon: <Sun size={15} />, checked: theme === 'light', searchOnly: true, run: () => setTheme('light') },
    { id: 'theme-dark', label: 'Use dark theme', keywords: 'toggle mode appearance night', icon: <Moon size={15} />, checked: theme === 'dark', searchOnly: true, run: () => setTheme('dark') },
    { id: 'theme-system', label: 'Use system theme', keywords: 'toggle mode appearance auto', icon: <Monitor size={15} />, checked: theme === 'system', searchOnly: true, run: () => setTheme('system') },
    { id: 'shortcuts', label: 'Keyboard shortcuts', keywords: 'help keys hotkeys', icon: <Keyboard size={15} />, shortcut: 'shortcuts', handoff: true, run: () => setShortcuts(true) },
  ];

  const searching = !!q || actionsOnly;
  const actionTexts = (a: Action) => [a.label, a.keywords];
  const matchedActions = rankMatches(
    actions.filter((a) => searching || !a.searchOnly),
    q,
    actionTexts,
  );

  const sections: Section[] = [];
  const actionEntries: Entry[] = matchedActions.map((action) => ({ type: 'action', value: `action:${action.id}`, action }));
  if (actionsOnly) {
    sections.push({ id: 'actions', heading: 'Actions', entries: actionEntries });
  } else if (!q) {
    if (showRecent) {
      sections.push({ id: 'recent', heading: 'Recent tasks', entries: recentTasks.map((task) => ({ type: 'task', value: `recent:${task.id}`, task })) });
    }
    sections.push({ id: 'actions', heading: 'Actions', entries: actionEntries });
  } else {
    const placeTexts = (p: (typeof nodes)[number]) => [p.node.name, `${p.path} ${p.node.name}`];
    const places = rankMatches(nodes, q, placeTexts, MAX_PLACES);
    const placeSection: Section = { id: 'places', heading: 'Places', entries: places.map(({ node, path }) => ({ type: 'place', value: `place:${node.id}`, node, path })) };
    const top = matchedActions[0];
    const actionsLead = !!top && namesAction(q, top.label, itemScore(actionTexts(top), q), places[0] ? itemScore(placeTexts(places[0]), q) : 0);

    const hits = search.data ?? [];
    const taskSection: Section = {
      id: 'tasks',
      heading: 'Tasks',
      entries: hits.map((hit) => ({ type: 'task', value: `task:${hit.id}`, task: hit, match: hit })),
      message: search.isError ? (
        <span className="text-danger">
          Could not search tasks. {errorMessage(search.error)}
        </span>
      ) : hits.length ? null : pending ? (
        'Searching tasks…'
      ) : (
        `No tasks match “${q}”`
      ),
    };

    actionEntries.push({
      type: 'action',
      value: 'action:create-named',
      action: { id: 'create-named', label: `Create task “${q}”`, icon: <Plus size={15} />, handoff: true, run: () => openQuickAdd(createTarget(), { title: q }) },
    });
    const actionSection: Section = { id: 'actions', heading: 'Actions', entries: actionEntries };
    // Places and actions are known instantly, so they lead and the list does not jump when tasks
    // arrive. Actions lead only when the text names one ("go to inbox"); a task reference puts
    // tasks first. Places lead only when one holds the words typed: a task's exact title must not
    // sit below a place that merely has its letters in order.
    const placesLead = places.some((p) => containsWords(placeTexts(p), q));
    const placesAndTasks = placesLead ? [placeSection, taskSection] : [taskSection, placeSection];
    if (actionsLead) sections.push(actionSection, ...placesAndTasks);
    else if (TASK_REF.test(q)) sections.push(taskSection, placeSection, actionSection);
    else sections.push(...placesAndTasks, actionSection);
  }

  // Put the highlight on the first result whenever the results themselves change (not when the
  // person moves it), so Enter right after typing opens the best match.
  const firstValue = sections.flatMap((s) => s.entries)[0]?.value ?? '';
  const resultsKey = `${actionsOnly}|${q}|${search.dataUpdatedAt}|${recentRows.dataUpdatedAt}`;
  const [selected, setSelected] = useState(firstValue);
  const [seenKey, setSeenKey] = useState(resultsKey);
  if (seenKey !== resultsKey) {
    setSeenKey(resultsKey);
    setSelected(firstValue);
  }

  function select(entry: Entry) {
    // On a phone the palette is opened from the drawer, which would otherwise still be open under
    // whatever comes next (the task, quick add, a dialog). Cancel leaves it, to go back to.
    setMobileNav(false);
    if (entry.type === 'task') {
      writeRecent(recentKey, pushRecent(readRecent(recentKey), entry.task.id));
      onDone(true);
      openTask(entry.task.id);
    } else if (entry.type === 'place') {
      onDone(false);
      navigate(`${base}/n/${entry.node.id}`);
    } else {
      onDone(!!entry.action.handoff);
      entry.action.run();
    }
  }

  // "⌘K, ACM-12, Enter" typed in one go: the task search has not answered yet, so the highlight sits
  // on whatever is known so far ("Create task “ACM-12”", or the last query's tasks). While tasks
  // could still land above it, Enter waits for them and then opens the first result. A highlight
  // the person moved, or a place or action that leads the tasks anyway, runs straight away.
  const tasksAt = sections.findIndex((s) => s.id === 'tasks');
  const firstAt = sections.findIndex((s) => s.entries.length > 0);
  const tasksMayLead = pending && tasksAt !== -1 && (firstAt === -1 || firstAt >= tasksAt);
  const [queuedEnter, setQueuedEnter] = useState<string | null>(null);
  const firstEntry = sections.flatMap((s) => s.entries)[0];
  useEffect(() => {
    if (queuedEnter === null || pending) return;
    setQueuedEnter(null);
    // Typed on since, or the search failed (its error is on screen): nothing to run.
    if (queuedEnter !== q || search.isError || !firstEntry) return;
    select(firstEntry);
    // Runs when the search settles; select and firstEntry are read fresh from that render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedEnter, pending]);

  return (
    <Command
      label="Command palette"
      shouldFilter={false}
      loop
      value={selected}
      onValueChange={setSelected}
      onKeyDown={(e) => {
        // ⌘K / Ctrl+K closes the palette from here. cmdk would otherwise take Ctrl+K as "previous
        // item" and swallow it, and the global shortcut leaves handled keys alone.
        if (e.key.toLowerCase() === 'k' && (IS_MAC ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey) {
          e.preventDefault();
          onDone(false);
        }
        if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && tasksMayLead && selected === firstValue) {
          e.preventDefault();
          setQueuedEnter(q);
        }
      }}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 pt-[env(safe-area-inset-top)] sm:px-4 sm:pt-0">
        {actionsOnly ? (
          <span className="shrink-0 rounded-md bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent-ink">Actions</span>
        ) : (
          <Search size={16} className="shrink-0 text-ink-3" aria-hidden />
        )}
        <Command.Input
          autoFocus
          value={query}
          onValueChange={setQuery}
          // A phone has room for the short version only.
          placeholder={actionsOnly ? 'Run an action…' : wide ? 'Search tasks and places, or type > for actions' : 'Search tasks and places…'}
          className="h-12 min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-4 max-sm:text-base"
        />
        {pending && <Spinner className="shrink-0" />}
        <D.Close className="shrink-0 rounded-md px-1.5 py-1 text-[13px] font-medium text-accent-ink hover:bg-hover sm:hidden">Cancel</D.Close>
      </div>

      <Command.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5 pb-[max(6px,env(safe-area-inset-bottom))] sm:max-h-[min(440px,60vh)] sm:flex-none">
        <Command.Empty className="px-3 py-8 text-center text-[13px] text-ink-3">{actionsOnly ? `No action matches “${q}”` : 'Nothing found'}</Command.Empty>
        {sections.map((section) =>
          section.entries.length || section.message ? (
            <Command.Group key={section.id} heading={section.heading} className={GROUP}>
              {section.entries.map((entry) =>
                entry.type === 'task' ? (
                  <TaskItem key={entry.value} entry={entry} env={env} onSelect={() => select(entry)} />
                ) : entry.type === 'place' ? (
                  <PlaceItem key={entry.value} entry={entry} onSelect={() => select(entry)} />
                ) : (
                  <ActionItem key={entry.value} entry={entry} onSelect={() => select(entry)} />
                ),
              )}
              {section.message && (
                <div className="px-2.5 py-2 text-xs text-ink-4" aria-live="polite">
                  {section.message}
                </div>
              )}
            </Command.Group>
          ) : null,
        )}
      </Command.List>

      <div className="hidden shrink-0 items-center gap-4 border-t border-line px-4 py-2 text-xs text-ink-3 sm:flex" aria-hidden>
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> to move
        </span>
        <span className="flex items-center gap-1">
          <Kbd>↵</Kbd> to open
        </span>
        <span className="flex items-center gap-1">
          <Kbd>&gt;</Kbd> for actions
        </span>
        <span className="ml-auto flex items-center gap-1">
          <Kbd>Esc</Kbd> to close
        </span>
      </div>
    </Command>
  );
}

/**
 * How much of the window the on-screen keyboard covers. iOS keeps the layout viewport when the
 * keyboard opens, so a full-screen sheet would hide its last results underneath it.
 */
function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!active || !vv) return;
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)));
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
    };
  }, [active]);
  return active ? inset : 0;
}

export default function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  useEffect(() => {
    if (open) markStep('palette');
  }, [open]);
  const setPalette = useUi((s) => s.setPalette);
  const handoff = useRef(false);
  const keyboard = useKeyboardInset(open);

  return (
    <D.Root open={open} onOpenChange={setPalette}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-overlay animate-in max-sm:hidden" />
        <D.Content
          onCloseAutoFocus={(e) => {
            // Whatever opened next (quick add, a dialog, the task panel) keeps focus.
            if (handoff.current) e.preventDefault();
            handoff.current = false;
          }}
          // Only the phone sheet reads the inset; the centred modal on wider screens ignores it.
          style={{ '--keyboard': `${keyboard}px` } as CSSProperties}
          className="fixed inset-0 z-50 flex flex-col bg-panel outline-none animate-in max-sm:bottom-(--keyboard) sm:inset-auto sm:top-[12vh] sm:left-1/2 sm:w-[calc(100vw-32px)] sm:max-w-[640px] sm:-translate-x-1/2 sm:overflow-hidden sm:rounded-xl sm:border sm:border-line sm:shadow-pop sm:animate-pop"
        >
          <D.Title className="sr-only">Command palette</D.Title>
          <D.Description className="sr-only">Search tasks and places, or type a greater-than sign to run an action.</D.Description>
          <PaletteBody
            onDone={(next) => {
              handoff.current = next;
              setPalette(false);
            }}
          />
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
