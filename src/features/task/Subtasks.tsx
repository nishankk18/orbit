/**
 * A task's subtasks, read straight from its list's cache so they stay live with the views around
 * them: status, title, people and due date at a glance, add inline, drag to reorder. Also home to
 * the section chrome (header, progress bar) every part of the task detail shares.
 */
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements, monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { attachClosestEdge, extractClosestEdge, type Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { GripVertical, ListChecks, ListTree, Plus } from 'lucide-react';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { updateTasks } from '../../data/mutations';
import { useTasks } from '../../data/tasks';
import { isDone, type EngineContext } from '../../engine/context';
import { BUILTIN_FIELDS } from '../../engine/fields';
import { cn } from '../../lib/cn';
import { compareRank, rankForIndex } from '../../lib/rank';
import type { TaskRow } from '../../lib/types';
import { FieldCell } from '../fields/FieldCell';
import { useFieldEnv } from '../fields/env';
import { StatusIcon, StatusPicker } from '../fields/pickers';
import { InlineAdd, RowMenuButton } from '../views/common';
import { formatTaskRef, useOpenTask } from './open';

// ---------------------------------------------------------------------------------------------
// Section chrome
// ---------------------------------------------------------------------------------------------

export function SectionHeader({ id, icon, title, count, extra, actions }: { id: string; icon?: ReactNode; title: string; count?: ReactNode; extra?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-1 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1">
      <h2 id={id} className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
        {icon && <span className="flex text-ink-3">{icon}</span>}
        {title}
        {count != null && <span className="font-normal text-ink-4 tabular-nums">{count}</span>}
      </h2>
      {extra}
      {actions && <div className="ml-auto flex items-center gap-0.5">{actions}</div>}
    </div>
  );
}

/** "3 of 5 done" with a bar; turns green when everything is done. */
export function Progress({ done, total, label, className }: { done: number; total: number; label: string; className?: string }) {
  if (!total) return null;
  const pct = Math.round((done / total) * 100);
  const complete = done >= total;
  return (
    <span className={cn('flex items-center gap-2', className)}>
      <span role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={`${done} of ${total} done`} className="h-1.5 w-20 overflow-hidden rounded-full bg-muted sm:w-28">
        <span className={cn('block h-full rounded-full transition-[width] duration-300 ease-out', complete ? 'bg-ok' : 'bg-accent')} style={{ width: `${pct}%` }} />
      </span>
      <span className={cn('text-xs tabular-nums', complete ? 'text-ok' : 'text-ink-3')}>
        {done} of {total} done
      </span>
    </span>
  );
}

export const sectionClass = 'scroll-mt-16';

// ---------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------

const assigneesField = BUILTIN_FIELDS.get('assignees')!;
const dueField = BUILTIN_FIELDS.get('due_at')!;

type RowProps = { sub: TaskRow; parentId: string; canEdit: boolean; ctx: EngineContext; childCount: number; onOpen: (id: string) => void };

const SubtaskRow = memo(function SubtaskRow({ sub, parentId, canEdit, ctx, childCount, onOpen }: RowProps) {
  const env = useFieldEnv();
  const ref = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState<Edge | null>(null);
  const [dragging, setDragging] = useState(false);
  const status = env.statusById.get(sub.status_id ?? '');
  const done = isDone(sub);

  useEffect(() => {
    const el = ref.current;
    if (!el || !canEdit) return;
    return combine(
      draggable({
        element: el,
        dragHandle: handleRef.current ?? undefined,
        // Its own type, so list views and the sidebar ignore it: this drag only reorders siblings.
        getInitialData: () => ({ type: 'subtask', id: sub.id, parentId }),
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element: el,
        canDrop: ({ source }) => source.data.type === 'subtask' && source.data.parentId === parentId && source.data.id !== sub.id,
        getData: ({ input, element }) => attachClosestEdge({ type: 'subtask', id: sub.id }, { input, element, allowedEdges: ['top', 'bottom'] }),
        onDrag: ({ self }) => setEdge(extractClosestEdge(self.data)),
        onDragLeave: () => setEdge(null),
        onDrop: () => setEdge(null),
      }),
    );
  }, [sub.id, parentId, canEdit]);

  return (
    <div ref={ref} className={cn('group/row relative flex h-9 items-stretch rounded-md hover:bg-hover/70', dragging && 'opacity-40')}>
      {edge && <div className={cn('pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded bg-accent', edge === 'top' ? '-top-px' : '-bottom-px')} />}
      <div ref={handleRef} className={cn('flex w-4 shrink-0 items-center justify-center text-ink-4 opacity-0', canEdit && 'cursor-grab group-hover/row:opacity-100')} aria-hidden>
        {canEdit && <GripVertical size={12} />}
      </div>
      {canEdit ? (
        <StatusPicker statuses={env.statusesForList(sub.list_id)} value={sub.status_id} onChange={(id) => void updateTasks([sub.id], { status_id: id })}>
          <button aria-label={`Status: ${status?.name ?? 'none'}. Change status`} className="my-auto flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-active">
            <StatusIcon status={status} />
          </button>
        </StatusPicker>
      ) : (
        <span className="my-auto flex size-7 shrink-0 items-center justify-center" title={status?.name}>
          <StatusIcon status={status} />
        </span>
      )}
      <button onClick={() => onOpen(sub.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
        <span className={cn('truncate', done && 'text-ink-3 line-through decoration-ink-4')}>{sub.title || <span className="text-ink-4">Untitled</span>}</span>
        <span className="hidden shrink-0 font-mono text-[11px] text-ink-4 sm:inline">{formatTaskRef(env.prefix, sub.number)}</span>
        {childCount > 0 && (
          <span className="flex shrink-0 items-center gap-0.5 text-[11px] text-ink-4" title={`${childCount} subtasks`}>
            <ListTree size={11} /> {childCount}
          </span>
        )}
        {sub.checklist_total > 0 && (
          <span className={cn('flex shrink-0 items-center gap-0.5 text-[11px]', sub.checklist_done === sub.checklist_total ? 'text-ok' : 'text-ink-4')}>
            <ListChecks size={11} /> {sub.checklist_done}/{sub.checklist_total}
          </span>
        )}
      </button>
      <div className="hidden w-[84px] shrink-0 sm:block">
        <FieldCell field={assigneesField} task={sub} ctx={ctx} />
      </div>
      <div className="w-[92px] shrink-0 sm:w-[108px]">
        <FieldCell field={dueField} task={sub} ctx={ctx} />
      </div>
      {/* The shared menu button only appears on hover: keep it visible to touch and keyboard. */}
      <div className="flex w-7 shrink-0 items-center justify-center pointer-coarse:[&_button]:opacity-100 [&_button:focus-visible]:opacity-100">
        <RowMenuButton task={sub} />
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------------------------

export function Subtasks({ task, canEdit, ctx }: { task: TaskRow; canEdit: boolean; ctx: EngineContext }) {
  const open = useOpenTask();
  const listIds = useMemo(() => [task.list_id], [task.list_id]);
  const { tasks, loading } = useTasks(listIds);
  const [adding, setAdding] = useState(false);
  const headingId = useId();

  const subtasks = useMemo(() => tasks.filter((t) => t.parent_id === task.id).sort(compareRank), [tasks, task.id]);
  const childCounts = useMemo(() => {
    const ids = new Set(subtasks.map((s) => s.id));
    const counts = new Map<string, number>();
    if (!ids.size) return counts;
    for (const t of tasks) if (t.parent_id && ids.has(t.parent_id)) counts.set(t.parent_id, (counts.get(t.parent_id) ?? 0) + 1);
    return counts;
  }, [tasks, subtasks]);
  const doneCount = useMemo(() => subtasks.filter(isDone).length, [subtasks]);

  // The drop handler reads the latest order without re-registering the monitor on every change.
  const latest = useRef(subtasks);
  useLayoutEffect(() => {
    latest.current = subtasks;
  });
  useEffect(() => {
    if (!canEdit) return;
    return monitorForElements({
      canMonitor: ({ source }) => source.data.type === 'subtask' && source.data.parentId === task.id,
      onDrop({ source, location }) {
        const target = location.current.dropTargets[0];
        if (!target || target.data.type !== 'subtask') return;
        const siblings = latest.current.filter((s) => s.id !== source.data.id);
        const i = siblings.findIndex((s) => s.id === target.data.id);
        if (i < 0) return;
        const index = extractClosestEdge(target.data) === 'bottom' ? i + 1 : i;
        void updateTasks([source.data.id as string], { rank: rankForIndex(siblings, index) });
      },
    });
  }, [canEdit, task.id]);

  if (!subtasks.length && !canEdit) return null;

  return (
    <section aria-labelledby={headingId} className={sectionClass}>
      <SectionHeader
        id={headingId}
        icon={<ListTree size={14} />}
        title="Subtasks"
        count={subtasks.length || undefined}
        extra={<Progress done={doneCount} total={subtasks.length} label="Subtasks done" />}
        actions={
          canEdit && !adding ? (
            <button onClick={() => setAdding(true)} className="flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-3 hover:bg-hover hover:text-ink">
              <Plus size={13} /> Add
            </button>
          ) : null
        }
      />
      {loading && !tasks.length ? (
        <div className="space-y-1.5 py-1" aria-busy="true" aria-label="Loading subtasks">
          {[70, 50].map((w) => (
            <div key={w} className="h-7 animate-pulse rounded-md bg-muted" style={{ width: `${w}%` }} />
          ))}
        </div>
      ) : (
        <div role="list" className="-mx-1">
          {subtasks.map((sub) => (
            <div role="listitem" key={sub.id}>
              <SubtaskRow sub={sub} parentId={task.id} canEdit={canEdit} ctx={ctx} childCount={childCounts.get(sub.id) ?? 0} onOpen={open} />
            </div>
          ))}
        </div>
      )}
      {canEdit &&
        (adding ? (
          <div className="mt-1 pl-5">
            <InlineAdd listId={task.list_id} defaults={{ parent_id: task.id }} rankAfterKey={subtasks[subtasks.length - 1]?.rank ?? null} onDone={() => setAdding(false)} placeholder="Subtask name, then Enter (Esc to finish)" />
          </div>
        ) : (
          !subtasks.length && (
            <button onClick={() => setAdding(true)} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-ink-4 hover:bg-hover hover:text-ink-2">
              <Plus size={14} /> Break this task into smaller steps
            </button>
          )
        ))}
    </section>
  );
}
