/**
 * Tasks with no date in the calendar's field. Drag one onto a day (or a time in the week view) to
 * schedule it; drag a scheduled task here to take its date away. The list is virtualised, since a
 * backlog can be most of a ten-thousand-task view.
 */
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useVirtualizer } from '@tanstack/react-virtual';
import { CalendarCheck2, CalendarX2, Inbox, Plus, X } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';

import { cn } from '../../../lib/cn';
import type { TaskRow } from '../../../lib/types';
import { useSelection } from '../../../stores/selection';
import { IconButton } from '../../../ui/Button';
import { useFieldEnv } from '../../fields/env';
import { StatusIcon } from '../../fields/pickers';
import { InlineAdd } from '../common';
import { isCalDrag, useCalendarDrag } from './dnd';
import { useCal, useTaskFacts } from './parts';

const ROW_H = 36;

export function UnscheduledPanel({ tasks, onClose, overlay }: { tasks: TaskRow[]; onClose: () => void; overlay: boolean }) {
  const cal = useCal();
  const env = useFieldEnv();
  const panelRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const [adding, setAdding] = useState(false);
  const fieldName = cal.field === 'due_at' ? 'due date' : 'start date';
  const multipleLists = tasks.some((t) => t.list_id !== tasks[0]?.list_id);

  // The React Compiler is not in this build, so nothing memoises the virtualiser's functions.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({ count: tasks.length, getScrollElement: () => scrollRef.current, estimateSize: () => ROW_H, overscan: 12 });

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    return dropTargetForElements({
      element: panel,
      // Only scheduled tasks can be dropped here (to unschedule them).
      canDrop: ({ source }) => isCalDrag(source.data) && source.data.anchorDay !== null,
      getData: () => ({ type: 'cal-unscheduled' }),
      onDragEnter: () => setOver(true),
      onDragLeave: () => setOver(false),
      onDrop: () => setOver(false),
    });
  }, []);

  const hasTasks = tasks.length > 0;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !hasTasks) return;
    return autoScrollForElements({ element: el, canScroll: ({ source }) => isCalDrag(source.data) });
  }, [hasTasks]);

  return (
    <aside
      ref={panelRef}
      aria-label="Unscheduled tasks"
      // Either positioning, never both: with `relative` and `absolute` together the stylesheet's
      // order would decide, and the phone overlay could end up squeezed beside the grid.
      className={cn('flex min-h-0 flex-col bg-canvas', overlay ? 'absolute inset-0 z-20' : 'relative w-72 shrink-0 border-l border-line')}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-1.5 pl-3">
        <Inbox size={14} className="text-ink-3" aria-hidden />
        <h2 className="text-[13px] font-semibold">Unscheduled</h2>
        <span className="text-xs text-ink-4">{tasks.length}</span>
        <div className="flex-1" />
        {cal.createIn && (
          <IconButton label="Add a task without a date" onClick={() => setAdding(true)}>
            <Plus size={15} />
          </IconButton>
        )}
        <IconButton label="Close unscheduled tasks" onClick={onClose}>
          <X size={15} />
        </IconButton>
      </div>
      {/* The input takes the hint's place at the same height: had it pushed the list down, closing
          it (a press on a task blurs it) would pull the rows away before the click landed. */}
      {(hasTasks || adding) && (
        <div className="flex h-10 shrink-0 items-center px-2">
          {adding && cal.createIn ? (
            <InlineAdd listId={cal.createIn} rankAfterKey={cal.lastRank()} onDone={() => setAdding(false)} placeholder="Task name, then Enter" />
          ) : (
            <p className="truncate px-1 text-xs text-ink-3">{cal.dragEnabled ? 'Drag a task onto the calendar to schedule it.' : 'Open a task to give it a date.'}</p>
          )}
        </div>
      )}
      {over && (
        <div className="pointer-events-none absolute inset-2 top-[52px] z-10 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-accent bg-accent-soft/90 text-center text-[13px] font-medium text-accent-ink">
          <CalendarX2 size={20} aria-hidden />
          Drop to remove the {fieldName}
        </div>
      )}
      {!hasTasks ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-2xl bg-muted text-ink-3">
            <CalendarCheck2 size={18} aria-hidden />
          </div>
          <div className="text-[13px] font-semibold">Everything is scheduled</div>
          <div className="text-xs text-ink-3">Tasks without a {fieldName} show up here.</div>
        </div>
      ) : (
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3" role="group" aria-label="Tasks without a date">
          <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {virtualizer.getVirtualItems().map((v) => {
              const task = tasks[v.index]!;
              return (
                <div key={task.id} className="absolute inset-x-0" style={{ transform: `translateY(${v.start}px)`, height: ROW_H }}>
                  <UnscheduledRow task={task} listName={multipleLists ? env.tree.byId.get(task.list_id)?.name : undefined} />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}

const UnscheduledRow = memo(function UnscheduledRow({ task, listName }: { task: TaskRow; listName?: string }) {
  const { env, cal, done, canEdit, selected } = useTaskFacts(task);
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useCalendarDrag(ref, { task, enabled: canEdit && cal.dragEnabled, anchorDay: () => null });
  const status = env.statusById.get(task.status_id ?? '');
  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      aria-label={`${task.title || 'Untitled'}${listName ? `, in ${listName}` : ''}${done ? ', done' : ''}`}
      onClick={(e) => cal.activate(task.id, e)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') cal.activate(task.id, e);
        else if (e.key === 'x' && !e.metaKey && !e.ctrlKey && !e.altKey) useSelection.getState().toggle(task.id);
        else return;
        e.preventDefault();
      }}
      className={cn(
        'flex h-full items-center gap-2 rounded-md px-1.5 text-[13px] select-none',
        selected ? 'bg-accent-soft' : 'hover:bg-hover',
        canEdit && cal.dragEnabled && 'cursor-grab active:cursor-grabbing',
        dragging && 'opacity-40',
      )}
    >
      <span className="flex size-5 shrink-0 items-center justify-center">
        <StatusIcon status={status} />
      </span>
      <span className={cn('min-w-0 flex-1 truncate', done && 'text-ink-3 line-through decoration-ink-4')}>{task.title || 'Untitled'}</span>
      {listName && <span className="max-w-24 shrink-0 truncate text-xs text-ink-4">{listName}</span>}
    </div>
  );
});
