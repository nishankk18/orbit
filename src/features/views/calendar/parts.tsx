/**
 * Pieces the month, week and phone layouts share: the calendar context, task chips and bars, the
 * "+N more" day list, agenda rows and the click-a-day task creator.
 */
import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { CalendarPlus, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { createContext, memo, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';

import { updateTasks, type NewTask } from '../../../data/mutations';
import { isDone } from '../../../engine/context';
import { allDayISO, dueState, formatDayKey, type DayKey } from '../../../lib/dates';
import { cn } from '../../../lib/cn';
import type { TaskRow } from '../../../lib/types';
import { useSelection } from '../../../stores/selection';
import { AvatarStack } from '../../../ui/Avatar';
import { IconButton } from '../../../ui/Button';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '../../../ui/Popover';
import { useFieldEnv, type FieldEnv } from '../../fields/env';
import { StatusIcon, StatusPicker } from '../../fields/pickers';
import { InlineAdd, RowMenuButton } from '../common';
import { isCalDrag, useCalendarDrag, useRefocus } from './dnd';
import type { CalItem } from './items';
import { longDayLabel, minuteLabel, timeRangeLabel, type RowLayout, type RowSegment } from './layout';
import { allDayKey, instantAt, type DateField } from './placement';

/** Height of a chip and the step between lanes. */
export const CHIP_H = 18;
export const SLOT = 20;

// ---------------------------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------------------------

export type CalendarCtx = {
  field: DateField;
  tz: string;
  today: DayKey;
  now: Date;
  /** Off on phones, where tapping a day shows its agenda instead. */
  dragEnabled: boolean;
  /** The list new tasks go to, when the viewer may add to it. */
  createIn: string | null;
  /** Highest rank in that list, read when an input opens (a getter, so task edits do not re-render every chip). */
  lastRank(): string | null;
  /** Click or Enter on a task: open it, or toggle it in the selection with Cmd/Ctrl. */
  activate(taskId: string, e: MouseEvent | KeyboardEvent): void;
  /** Keyboard rescheduling (Alt+arrows). */
  nudge(item: CalItem, days: number, minutes: number): void;
};

const Ctx = createContext<CalendarCtx | null>(null);
export const CalendarProvider = Ctx.Provider;

export function useCal(): CalendarCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useCal() outside the calendar');
  return v;
}

const MOBILE_QUERY = '(max-width: 639px)';

function subscribeMobile(cb: () => void) {
  const m = matchMedia(MOBILE_QUERY);
  m.addEventListener('change', cb);
  return () => m.removeEventListener('change', cb);
}

export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribeMobile, () => matchMedia(MOBILE_QUERY).matches);
}

// ---------------------------------------------------------------------------------------------
// Task facts
// ---------------------------------------------------------------------------------------------

export function statusColor(env: FieldEnv, task: TaskRow): string {
  return env.statusById.get(task.status_id ?? '')?.color ?? 'var(--ink-4)';
}

/** Tinted surface for bars and blocks: readable in light and dark because it mixes into the canvas. */
export const tint = (color: string, pct = 16) => `color-mix(in srgb, ${color} ${pct}%, var(--canvas))`;

/** "Oct 5 – Oct 9", "All day", "9:30am" or "9 – 10:30am". */
export function itemMeta(item: CalItem): string {
  const { p } = item;
  if (p.start !== p.end) return `${formatDayKey(p.start)} – ${formatDayKey(p.end)}`;
  if (!p.timed) return 'All day';
  return p.ranged ? timeRangeLabel(p.startMin, p.startMin + p.durMin) : minuteLabel(p.startMin);
}

function itemLabel(item: CalItem, done: boolean, overdue: boolean): string {
  const { p } = item;
  const when = p.start !== p.end ? itemMeta(item) : `${formatDayKey(p.start, { weekday: true })}${p.timed ? `, ${itemMeta(item)}` : ''}`;
  return `${item.task.title || 'Untitled'}, ${when}${done ? ', done' : ''}${overdue ? ', overdue' : ''}`;
}

/** What every rendering of a task needs: done, overdue, its status colour, edit rights, selection. */
export function useTaskFacts(task: TaskRow) {
  const env = useFieldEnv();
  const cal = useCal();
  const selected = useSelection((s) => s.ids.has(task.id));
  const done = isDone(task);
  return {
    env,
    cal,
    done,
    selected,
    overdue: dueState(task.due_at, task.due_all_day, done, cal.tz, cal.now) === 'overdue',
    color: statusColor(env, task),
    canEdit: env.perm(task.list_id) >= 3,
  };
}

/** Enter opens, X selects, Alt+arrows reschedule (by days, or by 15 minutes up and down in the time grid). */
export function onTaskKey(e: KeyboardEvent, item: CalItem, cal: CalendarCtx, opts: { minutes?: boolean } = {}) {
  if (e.target !== e.currentTarget) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    cal.activate(item.task.id, e);
    return;
  }
  if (e.key === 'x' && !e.metaKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    useSelection.getState().toggle(item.task.id);
    return;
  }
  if (!e.altKey) return;
  const moves: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: opts.minutes ? [0, -15] : [-7, 0],
    ArrowDown: opts.minutes ? [0, 15] : [7, 0],
  };
  const move = moves[e.key];
  if (!move) return;
  e.preventDefault();
  e.stopPropagation();
  cal.nudge(item, move[0], move[1]);
}

export const KEYS_HINT = 'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown';

// ---------------------------------------------------------------------------------------------
// Chips and bars across a row of days
// ---------------------------------------------------------------------------------------------

type ChipProps = { item: CalItem; seg: RowSegment; days: readonly DayKey[]; top: number; cols: number };

export const TaskChip = memo(function TaskChip({ item, seg, days, top, cols }: ChipProps) {
  const { task, p } = item;
  const { cal, done, overdue, color, canEdit, selected } = useTaskFacts(task);
  const ref = useRef<HTMLDivElement>(null);
  useRefocus(ref, task.id);
  const dragging = useCalendarDrag(ref, {
    task,
    enabled: canEdit && cal.dragEnabled,
    anchorDay: (input, el) => {
      const r = el.getBoundingClientRect();
      const n = seg.end - seg.start + 1;
      const i = Math.max(0, Math.min(n - 1, Math.floor(((input.clientX - r.left) / Math.max(1, r.width)) * n)));
      return days[seg.start + i] ?? p.start;
    },
  });
  const multi = p.start !== p.end;
  const bar = multi || !p.timed;
  const inset = (cont: boolean) => (cont ? 0 : 3);
  const style: CSSProperties = {
    top,
    left: `calc(${(seg.start / cols) * 100}% + ${inset(seg.contBefore)}px)`,
    width: `calc(${((seg.end - seg.start + 1) / cols) * 100}% - ${inset(seg.contBefore) + inset(seg.contAfter)}px)`,
    height: CHIP_H,
    background: bar ? tint(color) : undefined,
  };
  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      aria-label={itemLabel(item, done, overdue)}
      aria-keyshortcuts={canEdit ? KEYS_HINT : undefined}
      title={task.title}
      onClick={(e) => cal.activate(task.id, e)}
      onKeyDown={(e) => onTaskKey(e, item, cal)}
      style={style}
      className={cn(
        'pointer-events-auto absolute flex items-center gap-1 overflow-hidden px-1.5 text-xs leading-[18px] select-none focus-visible:outline-offset-0',
        bar ? 'font-medium hover:brightness-[0.97] dark:hover:brightness-125' : 'hover:bg-hover',
        seg.contBefore ? 'rounded-l-none' : 'rounded-l',
        seg.contAfter ? 'rounded-r-none' : 'rounded-r',
        // One opacity at a time: Tailwind orders rival utilities by name, not by their place here.
        dragging ? 'opacity-40' : done && 'opacity-60',
        selected && 'ring-1 ring-accent',
      )}
    >
      {seg.contBefore && multi ? <ChevronLeft size={11} className="-ml-1 shrink-0 text-ink-3" aria-hidden /> : <span className="size-1.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />}
      {p.timed && <span className="shrink-0 text-ink-3 tabular-nums">{minuteLabel(p.startMin)}</span>}
      <span className={cn('min-w-0 flex-1 truncate', done ? 'text-ink-3 line-through decoration-ink-4' : overdue ? 'text-danger' : 'text-ink')}>{task.title || 'Untitled'}</span>
      {seg.contAfter && multi && <ChevronRight size={11} className="-mr-1 shrink-0 text-ink-3" aria-hidden />}
    </div>
  );
});

/** Chips for one row of days plus a "+N more" per day that ran out of room. */
export function RowBars({ layout, byId, days, top, lanes, dayItems }: { layout: RowLayout; byId: Map<string, CalItem>; days: readonly DayKey[]; top: number; lanes: number; dayItems: (day: DayKey) => CalItem[] }) {
  const cols = days.length;
  return (
    <div className="pointer-events-none absolute inset-0">
      {layout.segments.map((s) => {
        const item = byId.get(s.id);
        return item ? <TaskChip key={`${s.id}:${s.start}`} item={item} seg={s} days={days} top={top + s.lane * SLOT} cols={cols} /> : null;
      })}
      {layout.more.map((n, c) =>
        n > 0 ? (
          <MorePopover
            key={days[c]}
            day={days[c]!}
            count={n}
            getItems={() => dayItems(days[c]!)}
            style={{ top: top + (lanes - 1) * SLOT, left: `calc(${(c / cols) * 100}% + 3px)`, width: `calc(${100 / cols}% - 6px)`, height: CHIP_H }}
          />
        ) : null,
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// "+N more" and day lists
// ---------------------------------------------------------------------------------------------

function MorePopover({ day, count, getItems, style }: { day: DayKey; count: number; getItems: () => CalItem[]; style: CSSProperties }) {
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  // A task dragged out of the list must be able to land on the days the popover covers, so the
  // popover fades out of the way for the drag (it stays mounted: it holds the drag source) and
  // closes on drop.
  useEffect(() => {
    if (!open) return;
    return monitorForElements({
      canMonitor: ({ source }) => isCalDrag(source.data),
      onDragStart: () => setDragging(true),
      onDrop: () => {
        setDragging(false);
        setOpen(false);
      },
    });
  }, [open]);
  // Radix positions the content inside a wrapper of the same size, and that wrapper would still
  // catch the pointer: the days under the popover could never take the drop.
  useLayoutEffect(() => {
    const wrapper = contentRef.current?.parentElement;
    if (!wrapper) return;
    wrapper.style.pointerEvents = dragging ? 'none' : '';
  }, [dragging]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${count} more tasks on ${longDayLabel(day)}`}
          className="pointer-events-auto absolute truncate rounded px-1.5 text-left text-xs font-medium text-ink-3 hover:bg-hover hover:text-ink data-[state=open]:bg-active data-[state=open]:text-ink"
          style={style}
        >
          +{count} more
        </button>
      </PopoverTrigger>
      <PopoverContent ref={contentRef} className={cn('w-80 p-0', dragging && 'pointer-events-none opacity-0')} onClick={(e) => e.stopPropagation()}>
        {open && <DayList day={day} items={getItems()} onOpenTask={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}

export function DayList({ day, items, onOpenTask }: { day: DayKey; items: CalItem[]; onOpenTask?: () => void }) {
  const cal = useCal();
  const [adding, setAdding] = useState(false);
  return (
    <div>
      <div className="flex h-10 items-center gap-2 border-b border-line pr-1.5 pl-3">
        <span className="truncate font-semibold">{longDayLabel(day)}</span>
        <span className="text-xs text-ink-4">{items.length}</span>
        <div className="flex-1" />
        {cal.createIn && (
          <IconButton label="Add a task on this day" size="sm" onClick={() => setAdding(true)}>
            <Plus size={14} />
          </IconButton>
        )}
      </div>
      <div className="max-h-80 overflow-y-auto p-1" role="group" aria-label={`Tasks on ${longDayLabel(day)}`}>
        {items.length ? items.map((it) => <AgendaRow key={it.task.id} item={it} day={day} onOpen={onOpenTask} />) : <div className="px-2 py-6 text-center text-xs text-ink-3">Nothing on this day.</div>}
      </div>
      {/* Below the list: the empty input closes when a press elsewhere blurs it, and above the
          rows that would pull them out from under the press before its click lands. */}
      {adding && cal.createIn && (
        <div className="border-t border-line p-2">
          <InlineAdd listId={cal.createIn} defaults={createDefaults(cal.field, day, null, cal.tz)} rankAfterKey={cal.lastRank()} onDone={() => setAdding(false)} placeholder="Task name" />
        </div>
      )}
    </div>
  );
}

/** One task in a day list (popover or the phone agenda): status, title, when, who. */
export const AgendaRow = memo(function AgendaRow({ item, day, onOpen, menu = true }: { item: CalItem; day: DayKey; onOpen?: () => void; menu?: boolean }) {
  const { task } = item;
  const { env, cal, done, overdue, canEdit, selected } = useTaskFacts(task);
  const ref = useRef<HTMLDivElement>(null);
  useRefocus(ref, task.id);
  const dragging = useCalendarDrag(ref, { task, enabled: canEdit && cal.dragEnabled, anchorDay: () => day });
  const status = env.statusById.get(task.status_id ?? '');
  const people = task.assignee_ids.map((id) => env.peopleById.get(id)).filter((p) => !!p);
  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      aria-label={itemLabel(item, done, overdue)}
      aria-keyshortcuts={canEdit ? KEYS_HINT : undefined}
      onClick={(e) => {
        cal.activate(task.id, e);
        if (!e.metaKey && !e.ctrlKey) onOpen?.();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget && !e.metaKey && !e.ctrlKey) onOpen?.();
        onTaskKey(e, item, cal);
      }}
      className={cn('group/row flex h-9 items-center gap-2 rounded-md px-1.5 text-[13px] select-none', selected ? 'bg-accent-soft' : 'hover:bg-hover', dragging && 'opacity-40')}
    >
      {canEdit ? (
        <StatusPicker statuses={env.statusesForList(task.list_id)} value={task.status_id} onChange={(id) => void updateTasks([task.id], { status_id: id })}>
          <button type="button" aria-label={`Status: ${status?.name ?? 'none'}`} onClick={(e) => e.stopPropagation()} className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-active">
            <StatusIcon status={status} />
          </button>
        </StatusPicker>
      ) : (
        <span className="flex size-6 shrink-0 items-center justify-center">
          <StatusIcon status={status} />
        </span>
      )}
      <span className={cn('min-w-0 flex-1 truncate', overdue && 'text-danger', done && 'text-ink-3 line-through decoration-ink-4')}>{task.title || 'Untitled'}</span>
      <span className={cn('shrink-0 text-xs tabular-nums', overdue ? 'text-danger' : 'text-ink-3')}>{itemMeta(item)}</span>
      {people.length > 0 && <AvatarStack people={people} size="sm" max={2} />}
      {menu && <RowMenuButton task={task} />}
    </div>
  );
});

// ---------------------------------------------------------------------------------------------
// Creating a task on a day or at a time
// ---------------------------------------------------------------------------------------------

export function createDefaults(field: DateField, day: DayKey, minute: number | null, tz: string): Partial<NewTask> {
  const out: Partial<NewTask> = {};
  out[field] = minute === null ? allDayISO(day) : instantAt(day, minute, tz);
  out[allDayKey(field)] = minute === null;
  return out;
}

/**
 * A small task-name input anchored to the day or slot that was clicked. Escape hands focus back
 * (`onClose(true)`) so keyboard users stay where they were.
 */
export function CreatePopover({ day, minute, onClose, children }: { day: DayKey; minute: number | null; onClose: (refocus: boolean) => void; children: ReactElement }) {
  const cal = useCal();
  const escaped = useRef(false);
  if (!cal.createIn) return null;
  const listId = cal.createIn;
  const when = `${formatDayKey(day, { weekday: true })}${minute === null ? '' : `, ${minuteLabel(minute)}`}`;
  return (
    <Popover open onOpenChange={(o) => !o && onClose(escaped.current)}>
      <PopoverAnchor asChild>{children}</PopoverAnchor>
      <PopoverContent
        className="w-72 p-2"
        onClick={(e) => e.stopPropagation()}
        // Radix hears Escape on the document before React's handlers run and unmounts the input
        // before its own Escape handler fires, so the flag has to be set here, ahead of onOpenChange.
        onEscapeKeyDown={() => {
          escaped.current = true;
        }}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <div className="mb-1.5 flex items-center gap-1.5 px-0.5 text-xs text-ink-3">
          <CalendarPlus size={13} aria-hidden />
          New task · {when}
        </div>
        <InlineAdd listId={listId} defaults={createDefaults(cal.field, day, minute, cal.tz)} rankAfterKey={cal.lastRank()} onDone={() => onClose(escaped.current)} placeholder="Task name, then Enter" />
      </PopoverContent>
    </Popover>
  );
}
