/**
 * A space, folder, list (or Everything): its header, saved views, toolbar and the active view.
 * Tasks for every list in scope are loaded and kept live; the view engine turns them into the
 * row model the active view renders.
 */
import { ChevronRight, FileX2, Layers, Lock, MoreHorizontal, Share2, Star } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';

import { useEngineContext } from '../../data/engine';
import { usePresence, useListChannels } from '../../data/realtime';
import { useMyProfile } from '../../data/session';
import { createView, toggleFavorite, updateNode, updateView } from '../../data/structure';
import { useTasks, useTasksById } from '../../data/tasks';
import { listsUnder, pathOf, useFavorites, useFields, useGroups, useTree, useViews, useWs } from '../../data/workspace';
import { fieldsForScope, NONE_KEY } from '../../engine/fields';
import { buildRowModel } from '../../engine/pipeline';
import { cn } from '../../lib/cn';
import { rankAfter } from '../../lib/rank';
import type { SavedView, ViewConfig } from '../../lib/types';
import { useSelection } from '../../stores/selection';
import { useUi } from '../../stores/ui';
import { useViewDrafts } from '../../stores/viewDrafts';
import { AvatarStack } from '../../ui/Avatar';
import { EmptyState, Segmented, Spinner } from '../../ui/misc';
import { BulkBar } from '../bulk/BulkBar';
import { OVERVIEW_ID, quickFilter, type QuickFilter } from '../dashboard/logic';
import { useFieldEnv } from '../fields/env';
import { markStep } from '../templates/onboarding';
import { NodeIcon } from '../nodes/NodeIcon';
import { NodeMenu } from '../nodes/NodeMenu';
import { useNodeDialogs } from '../nodes/dialogs';
import { carryViewState } from './common';
import { isVirtual, virtualViews } from './config';
import { Toolbar } from './Toolbar';
import type { ViewProps } from './types';
import { ViewTabs } from './ViewTabs';

const ListView = lazy(() => import('./list/ListView'));
const BoardView = lazy(() => import('./board/BoardView'));
const TableView = lazy(() => import('./table/TableView'));
const CalendarView = lazy(() => import('./calendar/CalendarView'));
const GanttView = lazy(() => import('./gantt/GanttView'));
const WorkloadView = lazy(() => import('./workload/WorkloadView'));
const Overview = lazy(() => import('../dashboard/Overview'));

const VIEWS = { list: ListView, board: BoardView, table: TableView, calendar: CalendarView, gantt: GanttView, workload: WorkloadView };

function Title({ nodeId }: { nodeId: string }) {
  const { workspace } = useWs();
  const tree = useTree(workspace.id);
  const env = useFieldEnv();
  const node = tree.byId.get(nodeId)!;
  const [editing, setEditing] = useState(false);
  // Seeded when editing starts, so a rename elsewhere is never overwritten by a stale draft.
  const [name, setName] = useState(node.name);
  const canEdit = env.perm(node.id) >= 3;
  if (editing) {
    const done = () => {
      setEditing(false);
      if (name.trim() && name.trim() !== node.name) void updateNode(workspace.id, node.id, { name: name.trim() });
      else setName(node.name);
    };
    return (
      <input
        autoFocus
        className="h-8 min-w-0 rounded-md border border-accent bg-panel px-1.5 text-lg font-semibold tracking-tight outline-none"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => {
          if (e.key === 'Enter') done();
          if (e.key === 'Escape') {
            setName(node.name);
            setEditing(false);
          }
        }}
      />
    );
  }
  return (
    <h1
      className={cn('truncate rounded-md px-1 text-lg font-semibold tracking-tight', canEdit && 'hover:bg-hover')}
      onClick={() => {
        if (!canEdit) return;
        setName(node.name);
        setEditing(true);
      }}
    >
      {node.name}
    </h1>
  );
}

/** Docs share the node route; they are pages of text, not views of tasks. */
const DocPage = lazy(() => import('../docs/DocPage'));

export default function NodePage() {
  const { nodeId } = useParams();
  const { workspace } = useWs();
  const tree = useTree(workspace.id);
  if (nodeId && tree.byId.get(nodeId)?.kind === 'doc') {
    return (
      <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}>
        <DocPage key={nodeId} nodeId={nodeId} />
      </Suspense>
    );
  }
  return <ViewsPage />;
}

function ViewsPage() {
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  const { nodeId, viewId } = useParams();
  const { workspace, me, role } = useWs();
  const navigate = useNavigate();
  const env = useFieldEnv();
  const tree = useTree(workspace.id);
  const node = nodeId ? (tree.byId.get(nodeId) ?? null) : null;
  const listIds = useMemo(() => (nodeId && !node ? [] : listsUnder(tree, nodeId ?? null)), [tree, nodeId, node]);
  const groups = useGroups(workspace.id).data;
  const hasGroups = node?.kind === 'list' && (groups ?? []).some((g) => g.list_id === node.id);
  const allViews = useViews(workspace.id).data;
  const favorites = useFavorites(workspace.id).data ?? [];
  const profile = useMyProfile().data;
  const setQuickAdd = useUi((s) => s.openQuickAdd);
  const show = useNodeDialogs((s) => s.show);
  const clearSelection = useSelection((s) => s.clear);
  const { drafts, set: setDraft, clear: clearDraft } = useViewDrafts();
  // A search belongs to the place it was typed in: this page is reused as you move between lists.
  const here = nodeId ?? 'everything';
  const [searchState, setSearchState] = useState({ at: here, q: '' });
  const search = searchState.at === here ? searchState.q : '';
  const setSearch = (q: string) => setSearchState({ at: here, q });

  const views = useMemo(() => {
    const saved = (allViews ?? []).filter((v) => (nodeId ? v.node_id === nodeId : v.scope === 'everything'));
    return saved.length ? saved : virtualViews(nodeId ?? null, workspace.id, { hasGroups });
  }, [allViews, nodeId, workspace.id, hasGroups]);
  const overview = viewId === OVERVIEW_ID;
  const view = views.find((v) => v.id === viewId) ?? views[0]!;
  const draft = drafts[view.id];
  const config: ViewConfig = draft ?? view.config;
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(view.config);

  useEffect(() => clearSelection(), [view.id, overview, clearSelection]);
  useEffect(() => {
    if (view.type === 'board') markStep('board');
  }, [view.type]);
  useEffect(() => {
    document.title = `${node?.name ?? 'Everything'} · ${workspace.name}`;
  }, [node?.name, workspace.name]);

  const { tasks, loading } = useTasks(listIds);
  useListChannels(listIds);
  const presence = usePresence(nodeId ? `list:${nodeId}` : null, profile && node?.kind === 'list' ? { id: me, name: profile.display_name, color: profile.color } : null);

  // Tasks in other lists that relationship fields point at (for titles and rollups).
  const allFields = useFields(workspace.id).data;
  const relatedIds = useMemo(() => {
    const relFields = (allFields ?? []).filter((f) => f.type === 'relationship').map((f) => f.id);
    if (!relFields.length) return [];
    const have = new Set(tasks.map((t) => t.id));
    const out = new Set<string>();
    for (const t of tasks) {
      for (const fid of relFields) {
        const v = t.custom[fid];
        if (Array.isArray(v)) for (const id of v) if (typeof id === 'string' && !have.has(id)) out.add(id);
      }
    }
    return [...out];
  }, [tasks, allFields]);
  const related = useTasksById(relatedIds).data;
  const ctx = useEngineContext(tasks, related ?? []);
  const fields = useMemo(() => fieldsForScope(listIds, ctx), [listIds, ctx]);

  const ensureGroups = useMemo(() => {
    const g = config.groupBy;
    if (g === 'status') {
      const ids = new Set<string>();
      const scopes = new Set<string | null>();
      for (const l of listIds) {
        const statuses = env.statusesForList(l);
        scopes.add(statuses[0]?.scope_id ?? null);
        for (const s of statuses) if (config.showClosed || (s.category !== 'done' && s.category !== 'closed') || view.type === 'board') ids.add(s.id);
      }
      // Across spaces (Everything, a folder of lists with their own statuses) every space would
      // add its own empty "To do": show only the statuses that have tasks.
      if (scopes.size > 1 && view.type !== 'board') return [];
      return [...ids];
    }
    if (g === 'group' && node?.kind === 'list') return [...env.groupsForList(node.id).map((x) => x.id), NONE_KEY];
    if (g === 'priority' && view.type === 'board') return ['1', '2', '3', '4', NONE_KEY];
    // Everything spans every list in the workspace: a section for each would bury the results.
    if (g === 'list') return nodeId ? listIds : [];
    const cf = g ? ctx.fields.get(g) : undefined;
    if (cf && (cf.type === 'dropdown' || cf.type === 'labels') && view.type === 'board') return [...(cf.config.options ?? []).map((o) => o.id), NONE_KEY];
    return [];
  }, [config.groupBy, config.showClosed, listIds, env, node, nodeId, ctx.fields, view.type]);

  const model = useMemo(() => buildRowModel(tasks, config, ctx, { search, ensureGroups, taskPrefix: workspace.task_prefix }), [tasks, config, ctx, search, ensureGroups, workspace.task_prefix]);

  if (nodeId && !node) {
    if (tree.loading) return <div className="flex flex-1 items-center justify-center"><Spinner /></div>;
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<FileX2 size={20} />}
          title="This item is not available"
          action={
            <Link to={`/w/${workspace.slug}/home`} className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-[13px] font-medium text-white hover:bg-accent-hover">
              Go home
            </Link>
          }
        >
          It was deleted, or you do not have access to it.
        </EmptyState>
      </div>
    );
  }

  const basePath = nodeId ? `/w/${workspace.slug}/n/${nodeId}` : `/w/${workspace.slug}/everything`;
  const canEditNode = nodeId ? env.perm(nodeId) >= 3 : role !== 'guest';
  const canSave = canEditNode || view.owner_id === me;
  const defaultListId = node?.kind === 'list' ? node.id : (listIds[0] ?? null);
  const path = node ? pathOf(tree, node.id).slice(0, -1) : [];
  const fav = node ? favorites.find((f) => f.target_type === 'node' && f.target_id === node.id) : undefined;
  const ViewComponent = VIEWS[view.type];

  /** Overview counts link to the List view (or the first view) with the matching filter as an unsaved draft. */
  function openFiltered(key: QuickFilter) {
    const target = views.find((v) => v.type === 'list') ?? views[0]!;
    // Anything else that hides tasks (Me mode, hidden subtasks, a search) would make the list disagree with the count.
    const base = drafts[target.id] ?? target.config;
    setDraft(target.id, { ...base, filter: quickFilter(key), showClosed: false, meMode: false, showSubtasks: base.showSubtasks === 'hidden' ? 'nested' : base.showSubtasks });
    setSearch('');
    navigate(`${basePath}/${target.id}`);
  }

  async function save() {
    if (isVirtual(view)) {
      let target: SavedView | null = null;
      for (const v of views) {
        const made = await createView(workspace.id, { node_id: nodeId ?? null, type: v.type, name: v.name, config: v.id === view.id ? config : v.config, rank: v.rank });
        carryViewState(v.id, made.id);
        if (v.id === view.id) target = made;
      }
      clearDraft(view.id);
      if (target) {
        clearDraft(target.id);
        navigate(`${basePath}/${target.id}`, { replace: true });
      }
    } else {
      await updateView(workspace.id, view.id, { config });
      clearDraft(view.id);
    }
    toast.success('View saved');
  }

  const typeExtra =
    view.type === 'calendar' ? (
      <Segmented className="ml-1" value={config.calendarMode ?? 'month'} onChange={(v) => setDraft(view.id, { ...config, calendarMode: v })} options={[{ value: 'month', label: 'Month' }, { value: 'week', label: 'Week' }]} />
    ) : view.type === 'gantt' ? (
      <Segmented className="ml-1" value={config.ganttZoom ?? 'week'} onChange={(v) => setDraft(view.id, { ...config, ganttZoom: v })} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }]} />
    ) : view.type === 'workload' ? (
      <Segmented className="ml-1" value={config.workloadMetric ?? 'estimate'} onChange={(v) => setDraft(view.id, { ...config, workloadMetric: v })} options={[{ value: 'estimate', label: 'Hours' }, { value: 'points', label: 'Points' }, { value: 'count', label: 'Tasks' }]} />
    ) : null;

  const props: ViewProps = {
    view,
    config,
    setConfig: (c) => setDraft(view.id, c),
    model,
    tasks,
    ctx,
    fields,
    listIds,
    node,
    defaultListId,
    loading,
    canEdit: canEditNode,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={cn('flex items-center gap-2 pt-3 pr-3 pb-1 pl-12 md:pr-4', !sidebarCollapsed && 'md:pl-4')}>
        {node ? (
          <>
            {/* On a phone the crumbs are icons that must keep their room; the title truncates instead. */}
            <div className="flex shrink-0 items-center gap-1 text-[13px] text-ink-3 sm:min-w-0 sm:shrink">
              {path.map((p) => (
                <span key={p.id} className="flex shrink-0 items-center gap-1 sm:min-w-0 sm:shrink">
                  <Link to={`/w/${workspace.slug}/n/${p.id}`} className="flex min-w-0 items-center gap-1.5 rounded px-1 hover:bg-hover hover:text-ink">
                    <span className="flex shrink-0" aria-hidden>
                      <NodeIcon node={p} size="sm" />
                    </span>
                    {/* Named by its text, which a phone hides visually but keeps for screen readers. */}
                    <span className="truncate max-sm:sr-only">{p.name}</span>
                  </Link>
                  <ChevronRight size={13} className="shrink-0 text-ink-4" />
                </span>
              ))}
            </div>
            {node.kind !== 'list' && path.length === 0 && <NodeIcon node={node} />}
            <Title nodeId={node.id} />
            {node.is_private && <Lock size={13} className="shrink-0 text-ink-4" />}
            <button aria-label={fav ? 'Remove from favorites' : 'Add to favorites'} className="shrink-0 rounded p-1 text-ink-4 hover:bg-hover hover:text-warn" onClick={() => void toggleFavorite(workspace.id, { type: 'node', id: node.id }, fav?.id ?? null, rankAfter(favorites[favorites.length - 1]?.rank))}>
              <Star size={15} className={fav ? 'fill-warn text-warn' : ''} />
            </button>
            <div className="flex-1" />
            {presence.length > 0 && (
              <div className="flex items-center gap-1.5 text-xs text-ink-3" title="Also viewing">
                <span className="hidden sm:inline">Also here</span>
                <AvatarStack people={presence.map((p) => ({ id: p.user_id, display_name: p.name, color: p.color }))} size="sm" />
              </div>
            )}
            <button aria-label="Share" className="flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line px-2 text-[13px] text-ink-2 hover:bg-hover" onClick={() => show({ type: 'share', nodeId: node.id })}>
              <Share2 size={13} /> <span className="hidden sm:inline">Share</span>
            </button>
            <NodeMenu node={node}>
              <button aria-label="More" className="rounded-md p-1.5 text-ink-3 hover:bg-hover hover:text-ink">
                <MoreHorizontal size={16} />
              </button>
            </NodeMenu>
          </>
        ) : (
          <>
            <Layers size={17} className="text-ink-3" />
            <h1 className="text-lg font-semibold tracking-tight">Everything</h1>
            <span className="text-[13px] text-ink-3">All tasks across the workspace</span>
          </>
        )}
      </header>

      <div className="border-b border-line">
        <ViewTabs views={views} active={view} overview={overview} nodeId={nodeId ?? null} basePath={basePath} canEdit={canEditNode} hasGroups={hasGroups} />
      </div>
      {!overview && <Toolbar
        key={here}
        type={view.type}
        config={config}
        onChange={(c) => setDraft(view.id, c)}
        fields={fields}
        ctx={ctx}
        listIds={listIds}
        search={search}
        onSearch={setSearch}
        dirty={dirty}
        canSave={canSave}
        onSave={() => void save()}
        onReset={() => clearDraft(view.id)}
        extra={typeExtra}
        onAddTask={defaultListId && env.perm(defaultListId) >= 3 ? () => setQuickAdd(defaultListId) : undefined}
      />}
      <div className="relative min-h-0 flex-1">
        {listIds.length === 0 && !tree.loading ? (
          <EmptyState title={node ? `This ${node.kind} has no lists yet` : 'No lists yet'} action={node && node.kind !== 'list' && canEditNode ? <button className="text-[13px] text-accent-ink hover:underline" onClick={() => show({ type: 'create', kind: 'list', parentId: node.id })}>Create a list</button> : undefined}>
            Lists hold tasks. Create one to get started.
          </EmptyState>
        ) : (
          <Suspense fallback={<div className="flex h-40 items-center justify-center"><Spinner /></div>}>
            {overview ? <Overview tasks={tasks} ctx={ctx} listIds={listIds} loading={loading} onFilter={openFiltered} /> : <ViewComponent key={view.id} {...props} />}
          </Suspense>
        )}
      </div>
      <BulkBar tasks={tasks} />
    </div>
  );
}
