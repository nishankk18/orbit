/**
 * Trash: everything deleted in the last 30 days, one entry per delete action (a space with all it
 * held, or a few tasks with their subtasks). Restore puts a batch back exactly where it was; Delete
 * forever is offered to admins and to whoever deleted it, which is what purge_batch() allows.
 */
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Hourglass, RotateCcw, Search, SquareCheck, Trash2, TriangleAlert, X } from 'lucide-react';
import { memo, useCallback, useDeferredValue, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { useNow } from '../../data/engine';
import { queryClient } from '../../data/queryClient';
import { purgeBatch, restoreBatch } from '../../data/structure';
import { buildTree, permOn, useGrants, useNodes, usePeople, useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { relativeTime } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import type { OrbitNode, Profile } from '../../lib/types';
import { useUi } from '../../stores/ui';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/Dialog';
import { EmptyState, Spinner } from '../../ui/misc';
import { Tooltip } from '../../ui/Tooltip';
import { NodeIcon } from '../nodes/NodeIcon';
import { useOpenTask } from '../task/open';
import { batchMatches, batchTitle, daysLeft, describeRest, groupTrash, resolveBatch, RETENTION_DAYS, type BatchInfo, type TrashBatch, type TrashTask } from './batches';

type TrashData = { nodes: OrbitNode[]; tasks: TrashTask[]; counts: [string, number][] };

const TASK_COLUMNS = 'id,title,list_id,parent_id,number,deleted_at,deleted_by,delete_batch';
const PAGE = 1000;
const PAGE_BATCHES = 50;
/** Past this many ids the `not in (...)` filter makes a URL proxies refuse; filter here instead. */
const MAX_URL_BATCHES = 100;

async function fetchDeletedTasks(ws: string, skipBatches: string[]): Promise<TrashTask[]> {
  const onServer = skipBatches.length <= MAX_URL_BATCHES;
  const page = (from: number, count: boolean) => {
    let q = supabase
      .from('tasks')
      .select(TASK_COLUMNS, count ? { count: 'exact' } : undefined)
      .eq('workspace_id', ws)
      .not('deleted_at', 'is', null);
    // Tasks that went with a deleted space, folder or list are counted, not listed.
    if (skipBatches.length && onServer) q = q.not('delete_batch', 'in', `(${skipBatches.join(',')})`);
    return q.order('deleted_at', { ascending: false }).order('id').range(from, from + PAGE - 1);
  };
  const first = await page(0, true);
  if (first.error) throw first.error;
  const out = [...((first.data ?? []) as unknown as TrashTask[])];
  const rest: ReturnType<typeof page>[] = [];
  for (let from = PAGE; from < (first.count ?? 0); from += PAGE) rest.push(page(from, false));
  for (const r of await Promise.all(rest)) {
    if (r.error) throw r.error;
    out.push(...((r.data ?? []) as unknown as TrashTask[]));
  }
  if (onServer) return out;
  const skip = new Set(skipBatches);
  return out.filter((t) => !t.delete_batch || !skip.has(t.delete_batch));
}

async function countTasks(batches: string[]): Promise<[string, number][]> {
  const out: [string, number][] = [];
  // A handful at a time: a busy Trash should not fire dozens of requests at once.
  for (let i = 0; i < batches.length; i += 8) {
    const chunk = batches.slice(i, i + 8);
    const results = await Promise.all(chunk.map((b) => supabase.from('tasks').select('id', { count: 'exact', head: true }).eq('delete_batch', b)));
    results.forEach((r, j) => {
      if (r.error) throw r.error;
      out.push([chunk[j]!, r.count ?? 0]);
    });
  }
  return out;
}

async function fetchTrash(ws: string): Promise<TrashData> {
  const { data, error } = await supabase.from('nodes').select('*').eq('workspace_id', ws).not('deleted_at', 'is', null);
  if (error) throw error;
  const nodes = (data ?? []) as unknown as OrbitNode[];
  const nodeBatches = [...new Set(nodes.map((n) => n.delete_batch).filter((b): b is string => !!b))];
  const [tasks, counts] = await Promise.all([fetchDeletedTasks(ws, nodeBatches), countTasks(nodeBatches)]);
  return { nodes, tasks, counts };
}

function withoutBatch(data: TrashData | undefined, batch: string): TrashData | undefined {
  if (!data) return data;
  return {
    nodes: data.nodes.filter((n) => n.delete_batch !== batch),
    tasks: data.tasks.filter((t) => t.delete_batch !== batch),
    counts: data.counts.filter(([b]) => b !== batch),
  };
}

export default function Trash() {
  const { workspace, me, role } = useWs();
  const ws = workspace.id;
  const slug = workspace.slug;
  const navigate = useNavigate();
  const openTask = useOpenTask();
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  const now = useNow();
  const live = useNodes(ws).data;
  const grants = useGrants(ws).data;
  const people = usePeople(ws);
  // Deleting a task elsewhere in the app does not touch this cache, so every visit checks again
  // (showing what it had meanwhile) rather than trusting a copy from a few seconds ago.
  const trash = useQuery({ queryKey: ['trash', ws], queryFn: () => fetchTrash(ws), staleTime: 10_000, refetchOnMount: 'always' });
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search);
  const [limit, setLimit] = useState(PAGE_BATCHES);
  const [purging, setPurging] = useState<TrashBatch | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const batches = useMemo(() => (trash.data ? groupTrash(trash.data.nodes, trash.data.tasks, new Map(trash.data.counts)) : []), [trash.data]);
  // Paths and permissions need deleted ancestors too, so build one tree from both. Deleted rows
  // come last, so a node a stale cache still shows as live counts as deleted.
  const all = useMemo(() => buildTree([...(live ?? []), ...(trash.data?.nodes ?? [])]), [live, trash.data]);
  const resolved = useMemo(() => {
    const out = new Map<string, BatchInfo>();
    const viewer = { me, isAdmin: role === 'owner' || role === 'admin', workspaceName: workspace.name };
    const perm = (id: string) => permOn(id, { role, me }, all, grants ?? []);
    for (const b of batches) out.set(b.id, resolveBatch(b, all.byId, viewer, perm));
    return out;
  }, [batches, all, role, me, workspace.name, grants]);
  const visible = useMemo(() => batches.filter((b) => batchMatches(b, query, (x) => resolved.get(x.id)?.location ?? '')), [batches, query, resolved]);
  const profiles = useMemo(() => new Map(people.map((p) => [p.user_id, p.profile])), [people]);

  // Rows are memoised, so the actions they get keep their identity across renders.
  const onRestore = useCallback(
    async (batch: TrashBatch) => {
      const key = ['trash', ws];
      // A refetch already on its way would put the batch straight back.
      await queryClient.cancelQueries({ queryKey: key });
      const prev = queryClient.getQueryData<TrashData>(key);
      setBusy(batch.id);
      queryClient.setQueryData(key, withoutBatch(prev, batch.id));
      const ok = await restoreBatch(ws, batch.id);
      setBusy(null);
      if (!ok) {
        queryClient.setQueryData(key, prev);
        return;
      }
      const target = batch.nodes.length === 1 ? batch.nodes[0] : undefined;
      const task = !batch.nodes.length && batch.tasks.length === 1 ? batch.tasks[0] : undefined;
      toast.success(`Restored “${batchTitle(batch)}”`, {
        action: target ? { label: 'Open', onClick: () => navigate(`/w/${slug}/n/${target.id}`) } : task ? { label: 'Open', onClick: () => openTask(task.id) } : undefined,
      });
    },
    [ws, slug, navigate, openTask],
  );

  async function purge(batch: TrashBatch) {
    const key = ['trash', ws];
    await queryClient.cancelQueries({ queryKey: key });
    queryClient.setQueryData(key, withoutBatch(queryClient.getQueryData<TrashData>(key), batch.id));
    await purgeBatch(ws, batch.id);
    // Refetch either way: on failure this brings the batch back.
    void queryClient.invalidateQueries({ queryKey: key });
  }

  // I am always among the people, so an empty list means they are still loading.
  const nameOf = (id: string | null) => (id === me ? 'you' : (profiles.get(id ?? '')?.display_name ?? (people.length ? 'a former member' : 'someone')));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line py-3 pr-4 pl-12 md:pr-6', !sidebarCollapsed && 'md:pl-6')}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Trash2 size={17} className="shrink-0 text-ink-3" />
          <h1 className="text-lg font-semibold tracking-tight">Trash</h1>
          {batches.length > 0 && <span className="text-[13px] text-ink-3">{batches.length}</span>}
        </div>
        <label className="relative order-last w-full sm:order-none sm:w-64">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-4" />
          <input
            type="search"
            aria-label="Search Trash"
            placeholder="Search Trash…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(PAGE_BATCHES);
            }}
            onKeyDown={(e) => e.key === 'Escape' && setSearch('')}
            className="h-8 w-full rounded-lg border border-line bg-panel pr-7 pl-8 text-[13px] outline-none placeholder:text-ink-4 focus:border-accent focus:ring-2 focus:ring-accent/20 [&::-webkit-search-cancel-button]:hidden"
          />
          {search && (
            <button type="button" aria-label="Clear search" className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-ink-4 hover:text-ink" onClick={() => setSearch('')}>
              <X size={13} />
            </button>
          )}
        </label>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl px-4 py-4 md:px-6">
          <p className="mb-4 flex items-center gap-2 rounded-lg bg-subtle px-3 py-2 text-xs text-ink-3">
            <Hourglass size={13} className="shrink-0" />
            Items in Trash are deleted permanently after {RETENTION_DAYS} days. Restoring brings back everything that was deleted with them.
          </p>

          {trash.isLoading ? (
            <div className="flex h-40 items-center justify-center" aria-busy="true">
              <Spinner />
            </div>
          ) : trash.error ? (
            <EmptyState icon={<TriangleAlert size={20} />} title="Could not load Trash" action={<Button onClick={() => void trash.refetch()}>Try again</Button>}>
              {errorMessage(trash.error)}
            </EmptyState>
          ) : !batches.length ? (
            <EmptyState icon={<Trash2 size={20} />} title="Trash is empty">
              Deleted spaces, folders, lists and tasks stay here for {RETENTION_DAYS} days, so you can bring them back.
            </EmptyState>
          ) : !visible.length ? (
            <EmptyState icon={<Search size={20} />} title="Nothing matches" action={<Button onClick={() => setSearch('')}>Clear search</Button>}>
              Nothing in Trash matches “{query.trim()}”.
            </EmptyState>
          ) : (
            <>
              <ul className="@container divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel" aria-label="Deleted items">
                {visible.slice(0, limit).map((b) => (
                  <BatchRow
                    key={b.id}
                    batch={b}
                    info={resolved.get(b.id)!}
                    deletedBy={nameOf(b.deletedBy)}
                    deleter={profiles.get(b.deletedBy ?? '')}
                    prefix={workspace.task_prefix}
                    now={now}
                    busy={busy === b.id}
                    onRestore={onRestore}
                    onPurge={setPurging}
                  />
                ))}
              </ul>
              {visible.length > limit && (
                <div className="mt-3 flex justify-center">
                  <Button variant="ghost" onClick={() => setLimit(limit + PAGE_BATCHES)}>
                    Show more ({visible.length - limit} left)
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {purging && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setPurging(null)}
          danger
          title={`Delete “${batchTitle(purging)}” forever?`}
          description={
            <>
              {describeRest(purging) ? `This permanently deletes it along with ${describeRest(purging)}.` : 'This permanently deletes it.'} You cannot undo this, and nobody will be able to restore it.
            </>
          }
          confirmLabel="Delete forever"
          onConfirm={() => void purge(purging)}
        />
      )}
    </div>
  );
}

const SHOWN_TASKS = 3;
const MAX_EXPANDED = 200;

const BatchRow = memo(function BatchRow({
  batch,
  info,
  deletedBy,
  deleter,
  prefix,
  now,
  busy,
  onRestore,
  onPurge,
}: {
  batch: TrashBatch;
  info: BatchInfo;
  deletedBy: string;
  deleter: Profile | undefined;
  prefix: string;
  now: Date;
  busy: boolean;
  onRestore: (batch: TrashBatch) => Promise<void>;
  onPurge: (batch: TrashBatch) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const rest = describeRest(batch);
  const left = daysLeft(batch.deletedAt, now);
  const first = batch.nodes[0];
  const many = batch.nodes.length > 1 || batch.tasks.length > 1;
  const kind = first ? (batch.nodes.length > 1 ? 'items' : first.kind) : batch.tasks.length > 1 ? 'tasks' : 'task';
  const listed = batch.nodes.length ? batch.nodes.map((n) => ({ id: n.id, label: n.name, node: n as Pick<OrbitNode, 'kind' | 'name' | 'color' | 'icon'> })) : batch.tasks.map((t) => ({ id: t.id, label: t.title || 'Untitled task', number: t.number }));

  return (
    <li className="flex flex-col gap-3 px-3 py-3 @xl:flex-row @xl:items-start @xl:px-4">
      <div className="flex min-w-0 flex-1 gap-3">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-ink-3" aria-hidden>
          {first && batch.nodes.length === 1 ? <NodeIcon node={first} /> : <SquareCheck size={15} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="truncate text-[13px] font-medium text-ink">{batchTitle(batch)}</span>
            <span className="shrink-0 text-[11px] text-ink-4 capitalize">{batch.tasks.length === 1 && !first ? `${prefix}-${batch.tasks[0]!.number}` : kind}</span>
          </div>
          {/* Two lines before cutting off, so "with 3 subtasks" survives a long path on a phone. */}
          <div className="mt-0.5 line-clamp-2 text-xs break-words text-ink-3">
            in {info.location}
            {rest && <> · with {rest}</>}
          </div>
          {many && (
            <div className="mt-1.5">
              {!expanded ? (
                <button type="button" className="flex max-w-full items-center gap-1 rounded text-left text-xs text-ink-2 hover:text-ink" aria-expanded={false} onClick={() => setExpanded(true)}>
                  <span className="truncate">
                    {listed
                      .slice(0, SHOWN_TASKS)
                      .map((x) => x.label)
                      .join(', ')}
                    {listed.length > SHOWN_TASKS && ` and ${listed.length - SHOWN_TASKS} more`}
                  </span>
                  <ChevronDown size={12} className="shrink-0" />
                </button>
              ) : (
                <ul className="space-y-0.5 border-l border-line pl-2.5" aria-label="Items deleted together">
                  {listed.slice(0, MAX_EXPANDED).map((x) => (
                    <li key={x.id} className="flex min-w-0 items-center gap-1.5 text-xs text-ink-2">
                      {'node' in x && x.node ? <NodeIcon node={x.node} size="sm" /> : <SquareCheck size={12} className="shrink-0 text-ink-4" />}
                      <span className="truncate">{x.label}</span>
                      {'number' in x && <span className="shrink-0 text-ink-4">{`${prefix}-${x.number}`}</span>}
                    </li>
                  ))}
                  {listed.length > MAX_EXPANDED && <li className="text-xs text-ink-4">and {listed.length - MAX_EXPANDED} more</li>}
                  <li>
                    <button type="button" className="text-xs text-ink-3 hover:text-ink" aria-expanded onClick={() => setExpanded(false)}>
                      Show less
                    </button>
                  </li>
                </ul>
              )}
            </div>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-ink-3">
            {deleter && <Avatar person={deleter} size="xs" tooltip={false} />}
            <span>
              Deleted by {deletedBy} <span title={new Date(batch.deletedAt).toLocaleString()}>{relativeTime(batch.deletedAt, now)}</span>
            </span>
            <span aria-hidden>·</span>
            <span className={cn(left <= 3 && 'text-warn')}>{left === 0 ? 'Deleting soon' : left === 1 ? '1 day left' : `${left} days left`}</span>
          </div>
          {info.blocked && (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs text-warn">
              <TriangleAlert size={12} className="mt-0.5 shrink-0" />
              {info.blocked}
            </p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 pl-10 @xl:pl-0">
        <Tooltip content={info.blocked ?? (!info.canRestore ? 'You need edit access to restore this' : null)}>
          <span tabIndex={info.blocked || !info.canRestore ? 0 : -1} className="inline-flex">
            <Button size="sm" icon={<RotateCcw size={13} />} disabled={!!info.blocked || !info.canRestore} loading={busy} onClick={() => void onRestore(batch)} aria-label={`Restore ${batchTitle(batch)}`}>
              Restore
            </Button>
          </span>
        </Tooltip>
        {info.canPurge && (
          <Button size="sm" variant="ghost" className="text-danger! hover:bg-danger-soft!" icon={<Trash2 size={13} />} onClick={() => onPurge(batch)} aria-label={`Delete forever: ${batchTitle(batch)}`}>
            Delete forever
          </Button>
        )}
      </div>
    </li>
  );
});
