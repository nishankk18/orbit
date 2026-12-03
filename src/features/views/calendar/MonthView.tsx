/**
 * Month grid: six weeks of day cells with tasks as chips, multi-day tasks as bars packed into
 * lanes, and "+N more" when a day runs out of room. Each week row is one drop target; the day is
 * worked out from where the pointer is, so dropping on a chip lands on the day beneath it.
 */
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { Plus } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import { addDays, addMonths, isoWeekday, monthShort, parseDayKey, weekdayShort, type DayKey } from '../../../lib/dates';
import { cn } from '../../../lib/cn';
import { isCalDrag, usePreview } from './dnd';
import { itemsOnDay, overlapping, type CalItem } from './items';
import { clipToRow, isWeekend, lanesThatFit, longDayLabel, packRow, sameMonth, type RowItem } from './layout';
import { CreatePopover, RowBars, SLOT, useCal } from './parts';

/** Space above the first chip for the day number. */
const HEAD = 24;
const MIN_ROW = 96;
const WEEKDAYS_H = 28;

export type Creating = { day: DayKey; minute: number | null } | null;

type MonthProps = {
  weeks: DayKey[][];
  anchor: DayKey;
  items: CalItem[];
  showWeekends: boolean;
  focusDay: DayKey;
  setFocusDay: (day: DayKey) => void;
  /** Jump the grid to show a day that keyboard focus moved past. */
  reveal: (day: DayKey) => void;
  creating: Creating;
  setCreating: (c: Creating) => void;
};

export function MonthView({ weeks, anchor, items, showWeekends, focusDay, setFocusDay, reveal, creating, setCreating }: MonthProps) {
  const cal = useCal();
  const bodyRef = useRef<HTMLDivElement>(null);
  const [bodyH, setBodyH] = useState(0);
  const cols = weeks[0]?.length ?? 7;

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    setBodyH(el.clientHeight);
    const ro = new ResizeObserver(([entry]) => entry && setBodyH(entry.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    return autoScrollForElements({ element: el, canScroll: ({ source }) => isCalDrag(source.data) });
  }, []);

  const rowH = Math.max(MIN_ROW, Math.floor((bodyH ? bodyH - WEEKDAYS_H : MIN_ROW * weeks.length) / weeks.length));
  const lanes = lanesThatFit(rowH, HEAD, SLOT, 2);
  const rows = useMemo(() => weeks.map((days) => (days.length ? overlapping(items, days[0]!, days[days.length - 1]!) : [])), [weeks, items]);
  const gridDays = useMemo(() => new Set(weeks.flat()), [weeks]);
  // One cell is always tabbable: the focused day when it is on screen, else today, else the 1st.
  const rovingDay = gridDays.has(focusDay) ? focusDay : gridDays.has(cal.today) ? cal.today : (weeks.flat().find((d) => sameMonth(d, anchor)) ?? weeks[0]?.[0] ?? focusDay);

  const focusCell = useCallback((day: DayKey) => {
    requestAnimationFrame(() => bodyRef.current?.querySelector<HTMLElement>(`[data-day="${day}"]`)?.focus());
  }, []);

  function step(day: DayKey, n: number): DayKey {
    let next = addDays(day, n);
    // With weekends hidden, sideways moves hop over them.
    while (!showWeekends && isWeekend(next)) next = addDays(next, Math.sign(n) || 1);
    return next;
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const el = e.target as HTMLElement;
    const day = el.dataset.day;
    if (!day || e.altKey || e.metaKey || e.ctrlKey) return;
    let next: DayKey | null = null;
    switch (e.key) {
      case 'ArrowLeft':
        next = step(day, -1);
        break;
      case 'ArrowRight':
        next = step(day, 1);
        break;
      case 'ArrowUp':
        next = addDays(day, -7);
        break;
      case 'ArrowDown':
        next = addDays(day, 7);
        break;
      case 'PageUp':
        next = addMonths(day, -1);
        break;
      case 'PageDown':
        next = addMonths(day, 1);
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        if (cal.createIn) setCreating({ day, minute: null });
        return;
      default:
        return;
    }
    e.preventDefault();
    if (!showWeekends && isWeekend(next)) next = step(next, 1);
    setFocusDay(next);
    if (!gridDays.has(next) || e.key === 'PageUp' || e.key === 'PageDown') reveal(next);
    focusCell(next);
  }

  return (
    <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col overflow-y-auto" onKeyDown={onKeyDown}>
      {/* Inside the scroller (and sticky) so its columns line up with the rows whether or not a scrollbar shows. */}
      <div className="sticky top-0 z-[3] grid h-7 shrink-0 border-b border-line bg-canvas" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-hidden>
        {(weeks[0] ?? []).map((d) => (
          <div key={d} className="truncate px-2 text-[11px] leading-7 font-medium tracking-wide text-ink-3 uppercase">
            {weekdayShort(isoWeekday(d))}
          </div>
        ))}
      </div>
      {weeks.map((days, i) => (
        <MonthRow
          key={days[0] ?? i}
          days={days}
          items={rows[i]!}
          height={rowH}
          lanes={lanes}
          anchor={anchor}
          focusDay={days.includes(rovingDay) ? rovingDay : null}
          creatingDay={creating && creating.minute === null && days.includes(creating.day) ? creating.day : null}
          setCreating={setCreating}
          setFocusDay={setFocusDay}
          focusCell={focusCell}
        />
      ))}
    </div>
  );
}

type RowProps = {
  days: DayKey[];
  items: CalItem[];
  height: number;
  lanes: number;
  anchor: DayKey;
  focusDay: DayKey | null;
  creatingDay: DayKey | null;
  setCreating: (c: Creating) => void;
  setFocusDay: (day: DayKey) => void;
  focusCell: (day: DayKey) => void;
};

const MonthRow = memo(function MonthRow({ days, items, height, lanes, anchor, focusDay, creatingDay, setCreating, setFocusDay, focusCell }: RowProps) {
  const cal = useCal();
  const ref = useRef<HTMLDivElement>(null);
  const cols = days.length;
  const byId = useMemo(() => new Map(items.map((i) => [i.task.id, i])), [items]);

  const layout = useMemo(() => {
    const rowItems: RowItem[] = [];
    for (const it of items) {
      const c = clipToRow(it.p.start, it.p.end, days);
      if (c) rowItems.push({ id: it.task.id, ...c, minute: it.p.timed ? it.p.startMin : -1, order: it.order });
    }
    return packRow(rowItems, cols, lanes);
  }, [items, days, cols, lanes]);

  const counts = useMemo(() => days.map((d) => items.reduce((n, i) => (i.p.start <= d && i.p.end >= d ? n + 1 : n), 0)), [days, items]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return dropTargetForElements({
      element: el,
      canDrop: ({ source }) => isCalDrag(source.data),
      getData: () => ({ type: 'cal-days', days, allDay: false }),
    });
  }, [days]);

  return (
    <div ref={ref} className="relative grid shrink-0 grow border-b border-line" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, minHeight: height }}>
      {days.map((d, c) => (
        <DayCell
          key={d}
          day={d}
          inMonth={sameMonth(d, anchor)}
          isToday={d === cal.today}
          focused={d === focusDay}
          count={counts[c]!}
          creating={d === creatingDay}
          onCreate={() => {
            setFocusDay(d);
            if (cal.createIn) setCreating({ day: d, minute: null });
          }}
          onCloseCreate={(back) => {
            setCreating(null);
            if (back) focusCell(d);
          }}
        />
      ))}
      <RowBars layout={layout} byId={byId} days={days} top={HEAD} lanes={lanes} dayItems={(day) => itemsOnDay(items, day)} />
    </div>
  );
});

type CellProps = {
  day: DayKey;
  inMonth: boolean;
  isToday: boolean;
  focused: boolean;
  count: number;
  creating: boolean;
  onCreate: () => void;
  onCloseCreate: (refocus: boolean) => void;
};

const DayCell = memo(function DayCell({ day, inMonth, isToday, focused, count, creating, onCreate, onCloseCreate }: CellProps) {
  const cal = useCal();
  const highlighted = usePreview((p) => p?.kind === 'days' && p.from <= day && p.to >= day);
  const { m, d } = parseDayKey(day);
  const summary = `${longDayLabel(day)}${isToday ? ', today' : ''}, ${count ? `${count} task${count === 1 ? '' : 's'}` : 'no tasks'}`;
  const canCreate = !!cal.createIn;
  return (
    <div
      data-day={day}
      role={canCreate ? 'button' : 'group'}
      tabIndex={focused ? 0 : -1}
      aria-label={canCreate ? `${summary}. Press Enter to add a task.` : summary}
      aria-current={isToday ? 'date' : undefined}
      onClick={onCreate}
      className={cn(
        'group/day relative min-w-0 border-l border-line transition-colors first:border-l-0 focus-visible:outline-offset-[-2px]',
        // Exclusive, so the drop highlight wins on dimmed and weekend days too.
        highlighted ? 'bg-accent-soft' : !inMonth ? 'bg-subtle' : isWeekend(day) && 'bg-subtle/50',
      )}
    >
      <div className="flex h-6 items-center justify-between px-1.5">
        <span
          className={cn(
            'flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs tabular-nums',
            isToday ? 'bg-accent font-semibold text-white' : inMonth ? 'text-ink-2' : 'text-ink-4',
          )}
        >
          {d === 1 ? `${monthShort(m)} ${d}` : d}
        </span>
        {canCreate && <Plus size={13} className="text-ink-4 opacity-0 transition-opacity group-hover/day:opacity-100" aria-hidden />}
      </div>
      {creating && (
        <CreatePopover day={day} minute={null} onClose={onCloseCreate}>
          <div className="pointer-events-none absolute inset-0 rounded-sm ring-2 ring-accent ring-inset" />
        </CreatePopover>
      )}
    </div>
  );
});
