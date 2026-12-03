/**
 * Week: a column per day, an all-day strip on top (all-day tasks and multi-day spans) and a
 * scrollable 24-hour grid where timed tasks sit at their time, as tall as their estimate.
 * Dragging a block snaps to quarter hours and shows a ghost of where it will land; dragging its
 * bottom edge changes how long it lasts.
 */
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { ChevronDown, ChevronUp, Plus } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

import { updateTasks } from '../../../data/mutations';
import { formatDayKey, isoWeekday, parseDayKey, weekdayShort, zonedParts, type DayKey } from '../../../lib/dates';
import { cn } from '../../../lib/cn';
import { isCalDrag, usePreview, useCalendarDrag, useRefocus } from './dnd';
import { itemsOnDay, type CalItem } from './items';
import { clipToRow, DAY_MIN, hourLabel, isWeekend, layoutTimed, longDayLabel, minuteLabel, packRow, slotStart, SNAP_MIN, timeRangeLabel, type RowItem, type TimedBox } from './layout';
import type { Creating } from './MonthView';
import { CreatePopover, KEYS_HINT, onTaskKey, RowBars, SLOT, tint, useCal, useTaskFacts } from './parts';
import { resizePatch } from './placement';

const HOUR = 48;
export const PX_PER_MIN = HOUR / 60;
/** Short tasks still get a block tall enough to read and grab. */
const MIN_BLOCK = 20;
const MIN_BLOCK_MIN = MIN_BLOCK / PX_PER_MIN;
const ALL_DAY_LANES = 3;
const EMPTY: CalItem[] = [];

const HOUR_LINES = {
  backgroundImage: `linear-gradient(to bottom, var(--line) 0, var(--line) 1px, transparent 1px), linear-gradient(to bottom, transparent ${HOUR / 2}px, color-mix(in srgb, var(--line) 45%, transparent) ${HOUR / 2}px, color-mix(in srgb, var(--line) 45%, transparent) ${HOUR / 2 + 1}px, transparent ${HOUR / 2 + 1}px)`,
  backgroundSize: `100% ${HOUR}px`,
};

type WeekProps = {
  days: DayKey[];
  items: CalItem[];
  creating: Creating;
  setCreating: (c: Creating) => void;
};

export function WeekView({ days, items, creating, setCreating }: WeekProps) {
  const cal = useCal();
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const cols = days.length;
  const template = { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` };

  const { allDay, timedByDay } = useMemo(() => {
    const allDay: CalItem[] = [];
    const timedByDay = new Map<DayKey, CalItem[]>();
    for (const it of items) {
      if (!it.p.timed) allDay.push(it);
      else {
        const list = timedByDay.get(it.p.start);
        if (list) list.push(it);
        else timedByDay.set(it.p.start, [it]);
      }
    }
    return { allDay, timedByDay };
  }, [items]);

  const allDayById = useMemo(() => new Map(allDay.map((i) => [i.task.id, i])), [allDay]);
  const fullLayout = useMemo(() => {
    const rowItems: RowItem[] = [];
    for (const it of allDay) {
      const c = clipToRow(it.p.start, it.p.end, days);
      if (c) rowItems.push({ id: it.task.id, ...c, minute: -1, order: it.order });
    }
    return { rowItems, all: packRow(rowItems, cols) };
  }, [allDay, days, cols]);
  const collapsible = fullLayout.all.lanes > ALL_DAY_LANES;
  const layout = useMemo(() => (expanded || !collapsible ? fullLayout.all : packRow(fullLayout.rowItems, cols, ALL_DAY_LANES)), [expanded, collapsible, fullLayout, cols]);
  const allDayLanes = expanded || !collapsible ? Math.max(1, layout.lanes) : ALL_DAY_LANES;

  // Open at the working day rather than at midnight.
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 7 * HOUR - 8;
  }, []);

  useEffect(() => {
    const scroller = scrollRef.current;
    const grid = gridRef.current;
    if (!scroller || !grid) return;
    return combine(
      autoScrollForElements({ element: scroller, canScroll: ({ source }) => isCalDrag(source.data) }),
      dropTargetForElements({ element: grid, canDrop: ({ source }) => isCalDrag(source.data), getData: () => ({ type: 'cal-time', days }) }),
    );
  }, [days]);

  const nowMin = useMemo(() => {
    const { hour, minute } = zonedParts(cal.now, cal.tz);
    return hour * 60 + minute;
  }, [cal.now, cal.tz]);

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto" role="region" aria-label="Week">
      <div className="sticky top-0 z-[5] border-b border-line bg-canvas">
        <div className="flex">
          <div className="w-14 shrink-0" />
          <div className="grid flex-1" style={template}>
            {days.map((d) => (
              <DayHeader key={d} day={d} onAdd={() => setCreating({ day: d, minute: null })} />
            ))}
          </div>
        </div>
        <div className="flex border-t border-line">
          <div className="flex w-14 shrink-0 flex-col items-end gap-0.5 py-1 pr-2 text-[11px] text-ink-4">
            <span>All day</span>
            {collapsible && (
              <button
                type="button"
                aria-label={expanded ? 'Show fewer all-day tasks' : 'Show every all-day task'}
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
                className="flex size-5 items-center justify-center rounded text-ink-3 hover:bg-hover hover:text-ink"
              >
                {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>
            )}
          </div>
          <div className={cn('min-w-0 flex-1', expanded && 'max-h-[40vh] overflow-y-auto')}>
            <AllDayRow
              days={days}
              layout={layout}
              lanes={allDayLanes}
              byId={allDayById}
              allDay={allDay}
              creatingDay={creating && creating.minute === null ? creating.day : null}
              setCreating={setCreating}
            />
          </div>
        </div>
      </div>
      <div className="flex select-none">
        <div className="relative w-14 shrink-0" style={{ height: 24 * HOUR }} aria-hidden>
          {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
            <span key={h} className="absolute right-2 -translate-y-1/2 text-[11px] text-ink-4 tabular-nums" style={{ top: h * HOUR }}>
              {hourLabel(h)}
            </span>
          ))}
        </div>
        <div ref={gridRef} className="relative grid flex-1" style={{ ...template, ...HOUR_LINES, height: 24 * HOUR }}>
          {days.map((d) => (
            <DayColumn
              key={d}
              day={d}
              items={timedByDay.get(d) ?? EMPTY}
              nowMin={d === cal.today ? nowMin : null}
              creatingMinute={creating && creating.day === d && creating.minute !== null ? creating.minute : null}
              setCreating={setCreating}
            />
          ))}
          <TimeGhost days={days} />
        </div>
      </div>
    </div>
  );
}

function DayHeader({ day, onAdd }: { day: DayKey; onAdd: () => void }) {
  const cal = useCal();
  const isToday = day === cal.today;
  return (
    <div className="group/head relative flex min-w-0 items-center justify-center gap-1.5 border-l border-line py-1.5" aria-current={isToday ? 'date' : undefined}>
      <span className={cn('text-[11px] font-medium tracking-wide uppercase', isToday ? 'text-accent-ink' : 'text-ink-3')}>{weekdayShort(isoWeekday(day))}</span>
      <span className={cn('flex size-6 items-center justify-center rounded-full text-[13px] font-semibold tabular-nums', isToday ? 'bg-accent text-white' : 'text-ink')}>{parseDayKey(day).d}</span>
      {cal.createIn && (
        <button
          type="button"
          data-add-day={day}
          aria-label={`Add an all-day task on ${longDayLabel(day)}`}
          onClick={onAdd}
          className="absolute right-1 flex size-5 items-center justify-center rounded text-ink-4 opacity-0 group-hover/head:opacity-100 hover:bg-hover hover:text-ink focus-visible:opacity-100"
        >
          <Plus size={13} />
        </button>
      )}
    </div>
  );
}

type AllDayProps = {
  days: DayKey[];
  layout: ReturnType<typeof packRow>;
  lanes: number;
  byId: Map<string, CalItem>;
  allDay: CalItem[];
  creatingDay: DayKey | null;
  setCreating: (c: Creating) => void;
};

function AllDayRow({ days, layout, lanes, byId, allDay, creatingDay, setCreating }: AllDayProps) {
  const cal = useCal();
  const ref = useRef<HTMLDivElement>(null);
  const cols = days.length;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return dropTargetForElements({ element: el, canDrop: ({ source }) => isCalDrag(source.data), getData: () => ({ type: 'cal-days', days, allDay: true }) });
  }, [days]);
  return (
    <div ref={ref} className="relative grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, height: lanes * SLOT + 6 }}>
      {days.map((d) => (
        <AllDayCell
          key={d}
          day={d}
          creating={d === creatingDay}
          onCreate={() => cal.createIn && setCreating({ day: d, minute: null })}
          onClose={(back) => {
            setCreating(null);
            // Escape returns keyboard users to the day's add button they came from.
            if (back) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-add-day="${d}"]`)?.focus());
          }}
        />
      ))}
      <RowBars layout={layout} byId={byId} days={days} top={3} lanes={lanes} dayItems={(day) => itemsOnDay(allDay, day)} />
    </div>
  );
}

function AllDayCell({ day, creating, onCreate, onClose }: { day: DayKey; creating: boolean; onCreate: () => void; onClose: (refocus: boolean) => void }) {
  const highlighted = usePreview((p) => p?.kind === 'days' && p.from <= day && p.to >= day);
  return (
    <div onClick={onCreate} className={cn('relative min-w-0 border-l border-line transition-colors', highlighted ? 'bg-accent-soft' : isWeekend(day) && 'bg-subtle/50')}>
      {creating && (
        <CreatePopover day={day} minute={null} onClose={onClose}>
          <div className="pointer-events-none absolute inset-0 ring-2 ring-accent ring-inset" />
        </CreatePopover>
      )}
    </div>
  );
}

type ColumnProps = {
  day: DayKey;
  items: CalItem[];
  nowMin: number | null;
  creatingMinute: number | null;
  setCreating: (c: Creating) => void;
};

const DayColumn = memo(function DayColumn({ day, items, nowMin, creatingMinute, setCreating }: ColumnProps) {
  const cal = useCal();
  const boxes = useMemo(
    () => layoutTimed(items.map((i) => ({ id: i.task.id, start: i.p.startMin, end: Math.min(DAY_MIN, i.p.startMin + Math.max(i.p.durMin, MIN_BLOCK_MIN)) }))),
    [items],
  );
  return (
    <div
      role="group"
      aria-label={longDayLabel(day)}
      className={cn('relative min-w-0 border-l border-line', isWeekend(day) && 'bg-subtle/40')}
      onClick={(e) => {
        if (e.target !== e.currentTarget || !cal.createIn) return;
        const r = e.currentTarget.getBoundingClientRect();
        setCreating({ day, minute: slotStart((e.clientY - r.top) / PX_PER_MIN) });
      }}
    >
      {items.map((it) => (
        <EventBlock key={it.task.id} item={it} box={boxes.get(it.task.id) ?? { col: 0, cols: 1, span: 1 }} />
      ))}
      {nowMin !== null && (
        <div className="pointer-events-none absolute inset-x-0 z-[3] border-t-2 border-danger" style={{ top: nowMin * PX_PER_MIN - 1 }} aria-hidden>
          <span className="absolute -top-[5px] -left-[5px] size-2 rounded-full bg-danger" />
        </div>
      )}
      {creatingMinute !== null && (
        <CreatePopover day={day} minute={creatingMinute} onClose={() => setCreating(null)}>
          <div
            className="pointer-events-none absolute inset-x-1 z-[2] rounded-md border border-dashed border-accent bg-accent-soft px-1.5 text-xs leading-5 font-medium text-accent-ink"
            style={{ top: creatingMinute * PX_PER_MIN, height: 30 * PX_PER_MIN - 1 }}
          >
            {minuteLabel(creatingMinute)}
          </div>
        </CreatePopover>
      )}
    </div>
  );
});

const EventBlock = memo(function EventBlock({ item, box }: { item: CalItem; box: TimedBox }) {
  const { task, p } = item;
  const { cal, done, overdue, color, canEdit, selected } = useTaskFacts(task);
  const ref = useRef<HTMLDivElement>(null);
  const resizingRef = useRef(false);
  // A live end while the bottom edge is dragged; it only applies while the task still has the end
  // it had when the resize began, so the committed edit takes over without a flicker back.
  const [resize, setResize] = useState<{ base: number; end: number } | null>(null);
  useRefocus(ref, task.id);
  const dragging = useCalendarDrag(ref, {
    task,
    enabled: canEdit && cal.dragEnabled,
    hideNativePreview: true,
    anchorDay: () => p.start,
    grabMin: (input, el) => (input.clientY - el.getBoundingClientRect().top) / PX_PER_MIN,
    canDrag: () => !resizingRef.current,
  });

  const baseEnd = p.startMin + p.durMin;
  const end = Math.min(DAY_MIN, resize && resize.base === baseEnd ? resize.end : baseEnd);
  const top = p.startMin * PX_PER_MIN;
  const height = Math.max(MIN_BLOCK, (end - p.startMin) * PX_PER_MIN) - 1;
  const compact = height < 34;
  const when = timeRangeLabel(p.startMin, end);
  const titleClass = done ? 'text-ink-3 line-through decoration-ink-4' : overdue ? 'text-danger' : 'text-ink';

  function onResizeStart(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    resizingRef.current = true;
    const startY = e.clientY;
    let last = baseEnd;
    const move = (ev: PointerEvent) => {
      const raw = baseEnd + (ev.clientY - startY) / PX_PER_MIN;
      last = Math.max(p.startMin + SNAP_MIN, Math.min(DAY_MIN, Math.round(raw / SNAP_MIN) * SNAP_MIN));
      setResize({ base: baseEnd, end: last });
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      resizingRef.current = false;
      if (last === baseEnd) return setResize(null);
      // The optimistic edit lands synchronously, so the override is already moot once this settles;
      // clearing it then keeps an Undo back to the old end from resurrecting it.
      void updateTasks([task.id], resizePatch(p, last, cal.tz), { undo: p.ranged ? 'Task rescheduled' : 'Estimate changed' }).finally(() => setResize(null));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  }

  return (
    <div
      ref={ref}
      role="button"
      tabIndex={0}
      aria-label={`${task.title || 'Untitled'}, ${formatDayKey(p.start, { weekday: true })}, ${when}${done ? ', done' : ''}${overdue ? ', overdue' : ''}`}
      aria-keyshortcuts={canEdit ? KEYS_HINT : undefined}
      title={`${task.title}\n${when}`}
      onClick={(e) => cal.activate(task.id, e)}
      onKeyDown={(e) => onTaskKey(e, item, cal, { minutes: true })}
      className={cn(
        'absolute z-[1] overflow-hidden rounded-md border-l-[3px] px-1.5 text-xs leading-4 select-none hover:z-[2] focus-visible:z-[2]',
        // Exclusive pairs: with both classes present Tailwind's own order decides, and the selection
        // ring lost to the canvas one.
        selected ? 'ring-2 ring-accent' : 'ring-1 ring-canvas',
        dragging ? 'opacity-40' : done && 'opacity-60',
      )}
      style={{
        top,
        height,
        left: `calc(${(box.col / box.cols) * 100}% + 1px)`,
        width: `calc(${(box.span / box.cols) * 100}% - 3px)`,
        borderLeftColor: color,
        background: tint(color, 18),
      }}
    >
      {compact ? (
        // One line that truncates as a whole, so a narrow block (overlapping tasks share the column)
        // still shows the start of its title rather than only its time.
        <div className="truncate pt-0.5">
          <span className={cn('font-medium', titleClass)}>{task.title || 'Untitled'}</span>
          <span className="ml-1 text-ink-3 tabular-nums">{minuteLabel(p.startMin)}</span>
        </div>
      ) : (
        <div className="pt-1">
          <div className={cn('truncate font-medium', titleClass)}>{task.title || 'Untitled'}</div>
          <div className="truncate text-ink-3 tabular-nums">{when}</div>
        </div>
      )}
      {canEdit && cal.dragEnabled && (
        <div aria-hidden onPointerDown={onResizeStart} onClick={(e) => e.stopPropagation()} className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize touch-none" />
      )}
    </div>
  );
});

/** Where a dragged task will land, snapped to the quarter hour. */
function TimeGhost({ days }: { days: DayKey[] }) {
  const preview = usePreview((p) => (p?.kind === 'time' ? p : null));
  if (!preview) return null;
  const col = days.indexOf(preview.day);
  if (col < 0) return null;
  const end = Math.min(DAY_MIN, preview.start + preview.dur);
  return (
    <div
      className="pointer-events-none absolute z-[4] overflow-hidden rounded-md border border-accent bg-accent-soft px-1.5 pt-0.5 text-xs leading-4 shadow-lift"
      style={{ top: preview.start * PX_PER_MIN, height: Math.max(MIN_BLOCK, (end - preview.start) * PX_PER_MIN) - 1, left: `calc(${(col / days.length) * 100}% + 2px)`, width: `calc(${100 / days.length}% - 4px)` }}
      aria-hidden
    >
      {preview.title && <div className="truncate font-medium text-ink">{preview.title}</div>}
      <div className="truncate font-medium text-accent-ink tabular-nums">{timeRangeLabel(preview.start, end)}</div>
    </div>
  );
}
