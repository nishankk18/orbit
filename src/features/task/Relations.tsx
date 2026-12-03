/**
 * Dependencies and links. "Waiting on" tasks block this one, "Blocking" tasks wait on it, and
 * "Linked" is a plain reference either way. A dependency that is not done yet is flagged, since
 * that is the one thing people come here to check.
 */
import { AlertTriangle, ArrowLeftRight, Ban, Hourglass, Link2, Network, Plus, X } from 'lucide-react';
import { memo, useId, useMemo, useRef, useState } from 'react';

import { queryClient } from '../../data/queryClient';
import { addRelation, removeRelation } from '../../data/taskParts';
import { taskKeys, useTaskRelations, useTasks, useTasksById } from '../../data/tasks';
import { isDone } from '../../engine/context';
import { cn } from '../../lib/cn';
import type { TaskRelation, TaskRow } from '../../lib/types';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../../ui/Menu';
import { Popover, PopoverAnchor, PopoverContent } from '../../ui/Popover';
import { useFieldEnv } from '../fields/env';
import { StatusIcon } from '../fields/pickers';
import { TaskSearch } from '../fields/TaskPicker';
import { formatTaskRef, useOpenTask } from './open';
import { SectionHeader, sectionClass } from './Subtasks';

export type RelationEnd = { relation: TaskRelation; otherId: string };
export type RelationGroups = { waitingOn: RelationEnd[]; blocking: RelationEnd[]; linked: RelationEnd[] };
type GroupKey = keyof RelationGroups;

/** Sort a task's relations into the three ways they read from this task's side. */
export function splitRelations(relations: readonly TaskRelation[], taskId: string): RelationGroups {
  const out: RelationGroups = { waitingOn: [], blocking: [], linked: [] };
  const linkedSeen = new Set<string>();
  for (const r of relations) {
    if (r.from_task_id !== taskId && r.to_task_id !== taskId) continue;
    if (r.kind === 'blocks') {
      if (r.to_task_id === taskId && r.from_task_id !== taskId) out.waitingOn.push({ relation: r, otherId: r.from_task_id });
      else if (r.from_task_id === taskId && r.to_task_id !== taskId) out.blocking.push({ relation: r, otherId: r.to_task_id });
    } else if (r.kind === 'relates') {
      const otherId = r.from_task_id === taskId ? r.to_task_id : r.from_task_id;
      // A link added from both ends is still one link.
      if (otherId === taskId || linkedSeen.has(otherId)) continue;
      linkedSeen.add(otherId);
      out.linked.push({ relation: r, otherId });
    }
  }
  return out;
}

/** Waiting-on tasks that are still open (trashed ones no longer block anything). */
export function openBlockers(waitingOn: readonly RelationEnd[], tasks: ReadonlyMap<string, Pick<TaskRow, 'status_category' | 'deleted_at'>>): string[] {
  return waitingOn.filter((e) => {
    const t = tasks.get(e.otherId);
    return t && !t.deleted_at && !isDone(t);
  }).map((e) => e.otherId);
}

/** Rows seen so far, updated with a newer answer (later rows win). */
export function withRows(known: ReadonlyMap<string, TaskRow>, rows: readonly TaskRow[] | undefined): ReadonlyMap<string, TaskRow> {
  if (!rows?.length) return known;
  const next = new Map(known);
  for (const t of rows) next.set(t.id, t);
  return next;
}

const GROUPS: { key: GroupKey; title: string; add: string; icon: typeof Hourglass }[] = [
  { key: 'waitingOn', title: 'Waiting on', add: 'Waiting on…', icon: Hourglass },
  { key: 'blocking', title: 'Blocking', add: 'Blocking…', icon: Ban },
  { key: 'linked', title: 'Linked', add: 'Link a task…', icon: ArrowLeftRight },
];

function RelationRow({ end, other, loading, canEdit, blocked, onRemove }: { end: RelationEnd; other: TaskRow | undefined; loading: boolean; canEdit: boolean; blocked: boolean; onRemove: () => void }) {
  const env = useFieldEnv();
  const open = useOpenTask();
  const status = other ? env.statusById.get(other.status_id ?? '') : undefined;
  const trashed = !!other?.deleted_at;
  return (
    <div role="listitem" className="group/rel flex h-9 items-center gap-2 rounded-md pr-1 pl-1.5 hover:bg-hover/70">
      <span className="flex size-5 shrink-0 items-center justify-center" title={status?.name}>
        <StatusIcon status={status} />
      </span>
      {other ? (
        <button onClick={() => open(other.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
          {status && <span className="sr-only">{status.name}:</span>}
          <span className="shrink-0 font-mono text-[11px] text-ink-4">{formatTaskRef(env.prefix, other.number)}</span>
          <span className={cn('truncate', isDone(other) && 'text-ink-3 line-through decoration-ink-4', trashed && 'text-ink-4')}>{other.title || 'Untitled'}</span>
          {trashed && <span className="shrink-0 text-[11px] text-ink-4">In Trash</span>}
        </button>
      ) : loading ? (
        <span className="h-3.5 min-w-0 flex-1 animate-pulse rounded bg-muted" aria-label="Loading task" />
      ) : (
        <span className="min-w-0 flex-1 truncate text-[13px] text-ink-4">A task you can’t see</span>
      )}
      {blocked && (
        <span className="flex shrink-0 items-center gap-1 rounded bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-warn" title="Not done yet">
          <AlertTriangle size={11} aria-hidden /> <span className="hidden sm:inline">Not done</span>
          <span className="sr-only sm:hidden">Not done</span>
        </span>
      )}
      {canEdit && (
        <button
          aria-label={`Remove ${other ? `“${other.title}”` : 'this task'} from ${end.relation.kind === 'blocks' ? 'dependencies' : 'links'}`}
          onClick={onRemove}
          className="flex size-6 shrink-0 items-center justify-center rounded text-ink-4 hover:bg-active hover:text-danger focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/rel:opacity-100"
        >
          <X size={13} />
        </button>
      )}
    </div>
  );
}

export const Relations = memo(function Relations({ task, canEdit }: { task: TaskRow; canEdit: boolean }) {
  const query = useTaskRelations(task.id);
  const groups = useMemo(() => splitRelations(query.data ?? [], task.id), [query.data, task.id]);
  const otherIds = useMemo(() => [...new Set([...groups.waitingOn, ...groups.blocking, ...groups.linked].map((e) => e.otherId))], [groups]);
  const fetched = useTasksById(otherIds);
  // Adding or removing a relation changes the query key; keep the rows already fetched meanwhile
  // so the other rows do not blink back to placeholders. Seeded from the first answer too: it is
  // already there when the task is reopened while the cache still holds it.
  const [known, setKnown] = useState(() => withRows(new Map(), fetched.data));
  const [seenData, setSeenData] = useState(fetched.data);
  if (fetched.data !== seenData) {
    setSeenData(fetched.data);
    if (fetched.data) setKnown(withRows(known, fetched.data));
  }
  // Rows in this task's own list come from the live list cache, so their status never lags.
  const listIds = useMemo(() => [task.list_id], [task.list_id]);
  const { tasks: listTasks } = useTasks(listIds);
  const others = useMemo(() => {
    const want = new Set(otherIds);
    const map = new Map<string, TaskRow>();
    for (const id of otherIds) {
      const t = known.get(id);
      if (t) map.set(id, t);
    }
    if (want.size) for (const t of listTasks) if (want.has(t.id)) map.set(t.id, t);
    return map;
  }, [known, listTasks, otherIds]);
  const blockers = useMemo(() => new Set(openBlockers(groups.waitingOn, others)), [groups.waitingOn, others]);
  const [adding, setAdding] = useState<GroupKey | null>(null);
  // Opened from the Add menu only once the menu has gone: a menu still closing can take the focus
  // back, and the picker would read that as a click away and close (see MoreMenu in TaskDetail).
  const pendingAdd = useRef<GroupKey | null>(null);
  const headingId = useId();

  const total = groups.waitingOn.length + groups.blocking.length + groups.linked.length;
  if (!canEdit && !total) return null;

  async function add(kind: GroupKey, otherId: string) {
    setAdding(null);
    const [from, to] = kind === 'waitingOn' ? [otherId, task.id] : [task.id, otherId];
    const relKind = kind === 'linked' ? 'relates' : 'blocks';
    // Show it straight away; the refetch that follows the insert swaps in the real row (or drops
    // this one if the insert was refused).
    const key = taskKeys.part(task.id, 'task_relations');
    const prev = queryClient.getQueryData<TaskRelation[]>(key);
    if (prev) {
      const temp: TaskRelation = { id: `tmp-${crypto.randomUUID()}`, from_task_id: from, to_task_id: to, kind: relKind, from_list_id: '', to_list_id: '', workspace_id: task.workspace_id, created_at: new Date().toISOString(), created_by: null };
      queryClient.setQueryData(key, [...prev, temp]);
    }
    await addRelation(from, to, relKind);
  }

  function remove(end: RelationEnd) {
    const key = taskKeys.part(task.id, 'task_relations');
    const prev = queryClient.getQueryData<TaskRelation[]>(key);
    if (prev) queryClient.setQueryData(key, prev.filter((r) => r.id !== end.relation.id));
    void removeRelation(end.relation);
  }

  const exclude = adding ? [task.id, ...groups[adding].map((e) => e.otherId)] : [task.id];

  return (
    <section aria-labelledby={headingId} className={sectionClass}>
      <SectionHeader
        id={headingId}
        icon={<Network size={14} />}
        title="Dependencies & links"
        count={total || undefined}
        extra={
          blockers.size > 0 ? (
            <span className="flex items-center gap-1 rounded-md bg-warn-soft px-1.5 py-0.5 text-[11px] font-semibold text-warn">
              <AlertTriangle size={12} aria-hidden /> Blocked by {blockers.size} open task{blockers.size === 1 ? '' : 's'}
            </span>
          ) : null
        }
        actions={
          canEdit ? (
            <Popover open={!!adding} onOpenChange={(o) => !o && setAdding(null)}>
              <PopoverAnchor asChild>
                <span>
                  <Menu modal={false}>
                    <MenuTrigger asChild>
                      <button className="flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-3 hover:bg-hover hover:text-ink data-[state=open]:bg-hover">
                        <Plus size={13} /> Add
                      </button>
                    </MenuTrigger>
                    <MenuContent
                      align="end"
                      className="w-48"
                      onCloseAutoFocus={(e) => {
                        const next = pendingAdd.current;
                        if (!next) return;
                        pendingAdd.current = null;
                        e.preventDefault();
                        setAdding(next);
                      }}
                    >
                      {GROUPS.map((g) => (
                        <MenuItem key={g.key} icon={<g.icon size={14} />} onSelect={() => (pendingAdd.current = g.key)}>
                          {g.add}
                        </MenuItem>
                      ))}
                    </MenuContent>
                  </Menu>
                </span>
              </PopoverAnchor>
              <PopoverContent align="end" className="p-0">
                {adding && (
                  <TaskSearch
                    selected={[]}
                    exclude={exclude}
                    placeholder={adding === 'waitingOn' ? 'Which task must finish first?' : adding === 'blocking' ? 'Which task waits on this one?' : 'Link a task…'}
                    onSelect={(hit) => void add(adding, hit.id)}
                  />
                )}
              </PopoverContent>
            </Popover>
          ) : null
        }
      />
      {query.isLoading ? (
        <div className="h-9 animate-pulse rounded-md bg-muted" aria-busy="true" aria-label="Loading dependencies" />
      ) : query.error ? (
        <div className="flex items-center gap-2 text-xs text-danger">
          Could not load dependencies.
          <button className="text-accent-ink hover:underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </div>
      ) : total ? (
        <div className="space-y-2">
          {GROUPS.map((g) =>
            groups[g.key].length ? (
              <div key={g.key}>
                <div className="flex items-center gap-1.5 px-1.5 pt-1 pb-0.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
                  <g.icon size={11} aria-hidden /> {g.title}
                </div>
                <div role="list" aria-label={g.title}>
                  {groups[g.key].map((end) => (
                    <RelationRow key={end.relation.id} end={end} other={others.get(end.otherId)} loading={fetched.isLoading} canEdit={canEdit && !end.relation.id.startsWith('tmp-')} blocked={g.key === 'waitingOn' && blockers.has(end.otherId)} onRemove={() => remove(end)} />
                  ))}
                </div>
              </div>
            ) : null,
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1 px-2 text-[13px] text-ink-4">
          <Link2 size={14} className="mr-1 shrink-0" aria-hidden />
          <span className="mr-1">No dependencies yet. Add one:</span>
          {GROUPS.map((g) => (
            <button key={g.key} onClick={() => setAdding(g.key)} className="flex h-7 items-center gap-1 rounded-md px-1.5 text-ink-3 hover:bg-hover hover:text-ink">
              <g.icon size={13} aria-hidden /> {g.add.replace('…', '')}
            </button>
          ))}
        </div>
      )}
    </section>
  );
});
