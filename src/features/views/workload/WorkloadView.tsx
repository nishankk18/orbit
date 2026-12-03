/**
 * Workload view: a row per person and a column per day, showing how much of each person's capacity
 * their scheduled work takes. Load comes from the view's own filtered tasks, spread over the days
 * each one runs (see compute.ts). Click a day to see it and rebalance with a quick reassign; click a
 * person to change their working hours. Rows are virtualised and the person column stays put while
 * the days scroll sideways, so a large team on a phone still works.
 */
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import { CalendarOff, ChevronLeft, ChevronRight, SlidersHorizontal, UserRoundX } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { useMembers, usePeople, useProfiles, useWs } from '../../../data/workspace';
import { cn } from '../../../lib/cn';
import { addDays, diffDays, formatDayKey, isoWeekday, monthShort, parseDayKey, startOfWeek, todayKey, weekdayShort, type DayKey } from '../../../lib/dates';
import type { Member, Profile } from '../../../lib/types';
import { Avatar } from '../../../ui/Avatar';
import { Button, IconButton } from '../../../ui/Button';
import { Input } from '../../../ui/Input';
import { EmptyState, Segmented, Spinner, Switch } from '../../../ui/misc';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '../../../ui/Popover';
import { useOpenTask } from '../../task/open';
import { useLocalSet } from '../common';
import type { ViewProps } from '../types';
import { CapacityEditor } from './CapacityEditor';
import { CellDetails, type CellItem } from './CellDetails';
import {
  computeWorkload,
  dayCapacity,
  describeAmount,
  describeCell,
  fillRatio,
  formatAmount,
  hasWork,
  isWeekend,
  loadLevel,
  SPAN_DAYS,
  spanDays,
  spanLabel,
  tasksOnDay,
  UNASSIGNED,
  type CapacityPrefs,
  type LoadLevel,
  type PersonLoad,
  type WorkloadMetric,
  type WorkloadSpan,
  workloadTasks,
} from './compute';
import { gridLayout, type GridLayout } from './layout';
import { useCapacityPrefs } from './prefs';

const ROW_H = 52;
const HEADER_H = 44;

type PersonRow = {
  /** A user id, or UNASSIGNED. */
  key: string;
  name: string;
  profile: Profile | null;
  /** Null for Unassigned and for someone who has left the workspace: nothing to measure against. */
  member: Member | null;
  isMe: boolean;
  load: PersonLoad | undefined;
  /** Capacity on each day of the span, in the metric's unit. */
  caps: number[];
  capTotal: number;
};

/** Which cell's details are open; tied to the span it was opened in, so navigating closes it. */
type OpenCell = { key: string; col: number; start: DayKey; span: WorkloadSpan };

type Measurable = { getBoundingClientRect: () => DOMRect; contextElement?: Element };

const CELL_BG: Record<LoadLevel, string> = { empty: '', ok: 'bg-ok-soft/70', warn: 'bg-warn-soft', over: 'bg-danger-soft' };
const BAR_BG: Record<LoadLevel, string> = { empty: 'bg-ink-4', ok: 'bg-ok', warn: 'bg-warn', over: 'bg-danger' };

const SPAN_OPTIONS: { value: WorkloadSpan; label: string }[] = [
  { value: 'week', label: 'Week' },
  { value: 'two_weeks', label: '2 weeks' },
  { value: 'month', label: 'Month' },
];

const SPAN_NOUN: Record<WorkloadSpan, string> = { week: 'week', two_weeks: 'two weeks', month: 'four weeks' };

function useElementWidth(el: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    // clientWidth leaves out the scrollbar, so the columns refit when one appears.
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  // Until the observer reports, read the element directly so the first painted frame already fits.
  return width || el?.clientWidth || 0;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------------------------
// Toolbar pieces
// ---------------------------------------------------------------------------------------------

function PrefsForm({ prefs, onChange }: { prefs: CapacityPrefs; onChange: (p: CapacityPrefs) => void }) {
  const [text, setText] = useState({ points: String(prefs.points), count: String(prefs.count) });
  const parse = (t: string): number | null => {
    const n = Number(t.trim().replace(',', '.'));
    return t.trim() !== '' && Number.isFinite(n) && n > 0 && n <= 999 ? n : null;
  };
  const field = (key: 'points' | 'count', label: string) => {
    const bad = parse(text[key]) === null;
    return (
      <label className="flex items-center justify-between gap-3 text-[13px] text-ink-2">
        {label}
        <Input
          inputMode="decimal"
          value={text[key]}
          aria-invalid={bad}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            setText((t) => ({ ...t, [key]: e.target.value }));
            const n = parse(e.target.value);
            if (n !== null) onChange({ ...prefs, [key]: n });
          }}
          className={cn('h-7 w-16 text-right tabular-nums', bad && 'border-danger focus:border-danger focus:ring-danger/20')}
        />
      </label>
    );
  };
  return (
    <div className="w-64 space-y-2 p-3">
      <div>
        <div className="text-[13px] font-semibold">Capacity per working day</div>
        <p className="mt-0.5 text-xs text-ink-3">A personal setting, applied to everyone. Days off still follow each person’s hours.</p>
      </div>
      {field('points', 'Points')}
      {field('count', 'Tasks')}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Grid pieces
// ---------------------------------------------------------------------------------------------

function DayHeader({ day, width, weekend, today }: { day: DayKey; width: number; weekend: boolean; today: boolean }) {
  const { m, d } = parseDayKey(day);
  const showMonth = d === 1 && width >= 56;
  return (
    <div
      role="columnheader"
      aria-label={formatDayKey(day, { weekday: true })}
      className={cn('flex shrink-0 flex-col items-center justify-center gap-0.5 border-r border-line/50 leading-none', weekend && 'bg-subtle')}
      style={{ width }}
    >
      <span className={cn('text-[10px] font-medium tracking-wide uppercase', today ? 'text-accent-ink' : 'text-ink-4')} aria-hidden>
        {width < 40 ? weekdayShort(isoWeekday(day)).slice(0, 2) : weekdayShort(isoWeekday(day))}
      </span>
      <span aria-hidden className={cn('flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums', today ? 'bg-accent text-white' : 'text-ink-2')}>
        {showMonth ? `${monthShort(m)} ${d}` : d}
      </span>
    </div>
  );
}

function Bar({ level, fill, className }: { level: LoadLevel; fill: number; className?: string }) {
  return (
    <span className={cn('block overflow-hidden rounded-full bg-ink/10', className)} aria-hidden>
      <span className={cn('block h-full rounded-full transition-[width] duration-200', BAR_BG[level])} style={{ width: `${Math.round(fill * 100)}%` }} />
    </span>
  );
}

type RowProps = {
  row: PersonRow;
  index: number;
  days: DayKey[];
  weekend: boolean[];
  layout: GridLayout;
  metric: WorkloadMetric;
  todayIndex: number;
  /** The roving-focus column when this row holds it, else -1. */
  activeCol: number;
  /** The column whose details are open in this row, else -1. */
  openCol: number;
  onCell: (rowIndex: number, key: string, col: number, el: HTMLElement) => void;
  onFocusCell: (rowIndex: number, col: number) => void;
  wsId: string;
  isAdmin: boolean;
  weekStart: number;
  prefs: CapacityPrefs;
};

const Row = memo(function Row({ row, index, days, weekend, layout, metric, todayIndex, activeCol, openCol, onCell, onFocusCell, wsId, isAdmin, weekStart, prefs }: RowProps) {
  const [editing, setEditing] = useState(false);
  // Unassigned work, and work still on someone who has left, has no hours to measure against.
  const unassigned = !row.member;
  const guest = row.member?.role === 'guest';
  const total = row.load?.total ?? 0;
  const totalLevel = unassigned ? 'empty' : loadLevel(total, row.capTotal);
  const cellId = (col: number) => `${index}:${col}`;
  const tab = (col: number) => (activeCol === col ? 0 : -1);
  const summary = unassigned
    ? `${describeAmount(total, metric)} in this span`
    : `${describeAmount(total, metric)} of ${describeAmount(row.capTotal, metric)} in this span`;

  const person = (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex min-w-0 items-baseline gap-1 text-[13px] font-medium">
        <span className="truncate">{row.name}</span>
        {/* On a phone the name needs the room more; the button's label still says so. */}
        {row.isMe && !layout.narrow && <span className="shrink-0 text-xs font-normal text-ink-4">you</span>}
        {guest && <span className="shrink-0 text-xs font-normal text-ink-4">guest</span>}
      </span>
      <span className="flex min-w-0 items-center gap-1.5">
        {/* A phone's person column only has room for "62.5h / 80h" beside a stub of a bar. A
            month's "152.5h / 160h" squeezes the bar, never the digits: the text only gives way
            once the bar is down to its 8px (plus the gap), so a shared squeeze cannot cost it a
            sliver and an ellipsis. */}
        {!unassigned && <Bar level={totalLevel} fill={fillRatio(total, row.capTotal)} className={cn('h-1 min-w-2 shrink', layout.narrow ? 'w-6' : 'w-14')} />}
        <span className={cn('shrink-0 truncate text-[11px] tabular-nums', unassigned ? 'max-w-full' : 'max-w-[calc(100%-0.875rem)]', totalLevel === 'over' ? 'text-danger' : 'text-ink-3')}>
          {formatAmount(total, metric)}
          {!unassigned && row.capTotal > 0 && ` / ${formatAmount(row.capTotal, metric)}`}
        </span>
      </span>
    </span>
  );

  const unscheduled = row.load?.unscheduled.length ?? 0;
  const unscheduledTotal = row.load?.unscheduledTotal ?? 0;
  const unscheduledCol = days.length + 1;

  const headerClass = 'sticky left-0 z-[2] flex shrink-0 border-r border-line bg-canvas';

  return (
    <div role="row" aria-rowindex={index + 2} className="flex border-b border-line/70" style={{ width: layout.total, height: ROW_H }}>
      {row.member && row.profile ? (
        <div role="rowheader" className={headerClass} style={{ width: layout.person }}>
          <Popover open={editing} onOpenChange={setEditing}>
            <PopoverTrigger asChild>
              <button
                type="button"
                data-cell={cellId(0)}
                tabIndex={tab(0)}
                onFocus={() => onFocusCell(index, 0)}
                // Safari does not focus a clicked button; the row must still count as the active one.
                onClick={() => onFocusCell(index, 0)}
                aria-label={`${row.name}${row.isMe ? ' (you)' : guest ? ' (guest)' : ''}: ${summary}. ${isAdmin || row.isMe ? 'Edit' : 'View'} working hours`}
                className="flex min-w-0 flex-1 items-center gap-2.5 pr-2 pl-3 text-left outline-offset-[-2px] hover:bg-hover data-[state=open]:bg-hover"
              >
                <Avatar person={row.profile} size={layout.narrow ? 'md' : 'lg'} tooltip={false} />
                {person}
              </button>
            </PopoverTrigger>
            {/* Beside the row on a desktop; below it on a phone, where the right has no room. */}
            <PopoverContent className="p-0" side={layout.narrow ? 'bottom' : 'right'} align="start" aria-label={`${row.name}’s working hours`}>
              <CapacityEditor
                wsId={wsId}
                member={row.member}
                profile={row.profile}
                isMe={row.isMe}
                canEdit={isAdmin || row.isMe}
                weekStart={weekStart}
                metric={metric}
                prefs={prefs}
                onDone={() => setEditing(false)}
              />
            </PopoverContent>
          </Popover>
        </div>
      ) : (
        // Nothing to edit for Unassigned (or a former member), so the header itself is the focus stop (and the name).
        <div
          role="rowheader"
          data-cell={cellId(0)}
          tabIndex={tab(0)}
          onFocus={() => onFocusCell(index, 0)}
          aria-label={`${row.name}: ${summary}`}
          className={cn(headerClass, 'items-center gap-2.5 pr-2 pl-3 outline-offset-[-2px]')}
          style={{ width: layout.person }}
        >
          <span className={cn('flex shrink-0 items-center justify-center rounded-full bg-muted text-ink-3', layout.narrow ? 'size-6' : 'size-8')} aria-hidden>
            <UserRoundX size={layout.narrow ? 13 : 15} />
          </span>
          {person}
        </div>
      )}

      {days.map((day, i) => {
        const load = row.load?.days[i] ?? 0;
        const count = row.load?.counts[i] ?? 0;
        const cap = row.caps[i] ?? 0;
        const level = unassigned ? 'empty' : loadLevel(load, cap);
        const width = layout.widths[i]!;
        const col = i + 1;
        const isOpen = openCol === col;
        // Weekend columns and phone months only have room for the load itself.
        const tight = width < 44;
        const showCap = !tight && !unassigned && cap > 0;
        return (
          <div
            key={i}
            role="gridcell"
            className={cn('shrink-0 border-r border-line/50 p-1', i === todayIndex ? 'bg-accent-soft/40' : (weekend[i] || (!unassigned && cap <= 0)) && 'bg-subtle')}
            style={{ width }}
          >
            <button
              type="button"
              data-cell={cellId(col)}
              tabIndex={tab(col)}
              onFocus={() => onFocusCell(index, col)}
              onClick={(e) => onCell(index, row.key, col, e.currentTarget)}
              aria-haspopup="dialog"
              aria-expanded={isOpen}
              data-level={level}
              aria-label={describeCell({ name: row.name, date: formatDayKey(day, { weekday: true }), load, capacity: cap, count, metric, unassigned })}
              className={cn(
                'relative flex h-full w-full items-center justify-center overflow-hidden rounded-md whitespace-nowrap transition-colors outline-offset-0',
                count ? (unassigned || level === 'empty' ? 'bg-muted hover:bg-active' : cn(CELL_BG[level], 'hover:brightness-[0.97] dark:hover:brightness-110')) : 'hover:bg-hover',
                isOpen && 'ring-2 ring-accent',
              )}
            >
              {count > 0 &&
                (load > 0 ? (
                  <>
                    <span className={cn('flex pb-1 leading-none tabular-nums', layout.compact ? 'flex-col items-center gap-0.5' : 'items-baseline gap-1')}>
                      <span className={cn('font-medium', tight ? 'text-[10px]' : 'text-[11px]', level === 'over' ? 'text-danger' : 'text-ink')}>{formatAmount(load, metric)}</span>
                      {showCap && <span className={cn('text-ink-3', layout.compact ? 'text-[10px]' : 'text-[11px]')}>/ {formatAmount(cap, metric)}</span>}
                    </span>
                    {!unassigned && <Bar level={level} fill={fillRatio(load, cap)} className="absolute inset-x-1.5 bottom-1 h-[3px]" />}
                  </>
                ) : (
                  // Work with no estimate (or points) still occupies the day; say so quietly.
                  <span className={cn('flex leading-none text-ink-3 tabular-nums', layout.compact ? 'flex-col items-center gap-0.5 text-[10px]' : 'gap-1 text-[11px]')}>
                    <span className={cn('font-medium', !tight && 'text-[11px]')}>{count}</span>
                    {!tight && <span>{count === 1 ? 'task' : 'tasks'}</span>}
                  </span>
                ))}
            </button>
          </div>
        );
      })}

      <div role="gridcell" className="shrink-0 p-1" style={{ width: layout.unscheduled }}>
        <button
          type="button"
          data-cell={cellId(unscheduledCol)}
          tabIndex={tab(unscheduledCol)}
          onFocus={() => onFocusCell(index, unscheduledCol)}
          onClick={(e) => onCell(index, row.key, unscheduledCol, e.currentTarget)}
          aria-haspopup="dialog"
          aria-expanded={openCol === unscheduledCol}
          aria-label={`${row.name}, unscheduled: ${unscheduled ? `${plural(unscheduled, 'task')}${metric !== 'count' && unscheduledTotal > 0 ? `, ${describeAmount(unscheduledTotal, metric)}` : ''}` : 'nothing'}`}
          className={cn(
            'flex h-full w-full items-center justify-center gap-1 rounded-md text-[11px] whitespace-nowrap tabular-nums transition-colors outline-offset-0',
            unscheduled ? 'bg-muted text-ink-2 hover:bg-active' : 'hover:bg-hover',
            openCol === unscheduledCol && 'ring-2 ring-accent',
          )}
        >
          {unscheduled > 0 &&
            (metric !== 'count' && unscheduledTotal > 0 ? (
              <>
                <span className="font-medium text-ink">{formatAmount(unscheduledTotal, metric)}</span>
                {!layout.narrow && <span className="text-ink-4">· {unscheduled}</span>}
              </>
            ) : (
              // Counting, a shared task's half-share reads oddly with no date to pin it to: show whole tasks.
              <span>{layout.narrow ? unscheduled : plural(unscheduled, 'task')}</span>
            ))}
        </button>
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------------------------

export default function WorkloadView({ view, config, setConfig, model, ctx, tasks, loading }: ViewProps) {
  const { workspace, me, role } = useWs();
  const members = useMembers(workspace.id);
  const profiles = useProfiles(workspace.id);
  const people = usePeople(workspace.id);
  const openTask = useOpenTask();
  const metric: WorkloadMetric = config.workloadMetric ?? 'estimate';
  const span: WorkloadSpan = config.workloadSpan ?? 'two_weeks';
  const [prefs, setPrefs] = useCapacityPrefs();
  // A personal lens on the view rather than part of it, so it is remembered per browser.
  const [withWorkViews, toggleWithWork] = useLocalSet('workload.onlyWithWork');
  const onlyWithWork = withWorkViews.has(view.id);
  const setOnlyWithWork = (on: boolean) => toggleWithWork(view.id, on);
  const isAdmin = role === 'owner' || role === 'admin';

  const today = todayKey(ctx.tz, ctx.now);
  // Any day inside the span being looked at; the span itself always starts on the viewer's week start.
  const [anchor, setAnchor] = useState<DayKey>(today);
  const start = startOfWeek(anchor, ctx.weekStart);
  const days = useMemo(() => spanDays(start, span), [start, span]);
  const weekend = useMemo(() => days.map(isWeekend), [days]);
  const todayIndex = diffDays(today, start);
  const label = spanLabel(days);

  const scoped = useMemo(() => workloadTasks(model), [model]);
  const loads = useMemo(() => computeWorkload(scoped, { days, metric, tz: ctx.tz }), [scoped, days, metric, ctx.tz]);

  const allRows = useMemo(() => {
    const out: PersonRow[] = [];
    const guests: PersonRow[] = [];
    const none = days.map(() => 0);
    for (const m of people) {
      const load = loads.get(m.user_id);
      // Guests are not part of the team's planning, but work already on them must not vanish from it.
      if (m.role === 'guest' && !hasWork(load)) continue;
      const caps = days.map((d) => dayCapacity(metric, m.capacity, d, prefs));
      (m.role === 'guest' ? guests : out).push({ key: m.user_id, name: m.profile.display_name, profile: m.profile, member: m, isMe: m.user_id === me, load, caps, capTotal: caps.reduce((s, c) => s + c, 0) });
    }
    out.push(...guests);
    // Removing someone leaves their tasks assigned to them; show that work so it can be handed on.
    const known = new Set((members.data ?? []).map((m) => m.user_id));
    for (const [key, load] of loads) {
      if (key !== UNASSIGNED && !known.has(key)) out.push({ key, name: 'Former member', profile: null, member: null, isMe: false, load, caps: none, capTotal: 0 });
    }
    out.push({ key: UNASSIGNED, name: 'Unassigned', profile: null, member: null, isMe: false, load: loads.get(UNASSIGNED), caps: none, capTotal: 0 });
    return out;
  }, [people, members.data, days, metric, prefs, loads, me]);
  const rows = useMemo(() => (onlyWithWork ? allRows.filter((r) => hasWork(r.load)) : allRows), [allRows, onlyWithWork]);
  const peopleCount = allRows.filter((r) => r.member).length;
  const shownCount = rows.filter((r) => r.member).length;
  // Work is handed to the team the grid shows (never to a guest), so a reassignment never vanishes from it.
  const assignable = useMemo(() => allRows.flatMap((r) => (r.profile && r.member?.role !== 'guest' ? [r.profile] : [])), [allRows]);

  // A failed background refetch keeps the team we already have; only a first load that failed is an error.
  const teamError = (members.isError && !members.data) || (profiles.isError && !profiles.data);
  const teamLoading = !teamError && (members.isLoading || (profiles.isLoading && !people.length));
  const waiting = (loading && !tasks.length) || teamLoading;
  const showGrid = !waiting && !teamError && rows.length > 0;
  const noMatches = model.total === 0 && tasks.length > 0;

  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const width = useElementWidth(scrollEl);
  const layout = useMemo(() => gridLayout(width, weekend), [width, weekend]);

  // Roving focus: one cell in the grid is tabbable, arrows move it.
  const cols = days.length + 2;
  const [active, setActive] = useState(() => ({ row: 0, col: todayIndex >= 0 && todayIndex < days.length ? todayIndex + 1 : 1 }));
  const activeRow = Math.max(0, Math.min(active.row, rows.length - 1));
  const activeCol = Math.max(0, Math.min(active.col, cols - 1));

  // One details popover for the whole grid, anchored to whichever cell opened it.
  const [open, setOpen] = useState<OpenCell | null>(null);
  const openNow = open && open.start === start && open.span === span ? open : null;
  const openRowIndex = openNow ? rows.findIndex((r) => r.key === openNow.key) : -1;

  // The tabbable cell and the cell a popover hangs from stay mounted however far the rows scroll:
  // otherwise Tab skips the grid, and the popover loses its anchor (and an open editor its state).
  const rangeExtractor = useCallback(
    (range: Range) => {
      const out = defaultRangeExtractor(range);
      for (const i of [activeRow, openRowIndex]) if (i >= 0 && i < range.count && !out.includes(i)) out.push(i);
      return out.sort((a, b) => a - b);
    },
    [activeRow, openRowIndex],
  );

  // The React Compiler is not in this build, so nothing memoises the virtualiser's functions.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => ROW_H,
    overscan: 6,
    rangeExtractor,
    // Rows sit below the sticky day header: keep it out of the maths and out of the way.
    scrollMargin: HEADER_H,
    scrollPaddingStart: HEADER_H,
  });
  const pendingFocus = useRef<{ row: number; col: number } | null>(null);
  // Today's column is brought into view on arrival, on "Today" and in each new span, which
  // matters on a phone.
  const pendingReveal = useRef(true);
  const shownSpan = useRef(`${start}:${span}`);

  useEffect(() => {
    // A new span starts at its first day (or today, when it holds today), not wherever the last
    // one was scrolled to: its columns are other days, often of another width.
    const now = `${start}:${span}`;
    if (shownSpan.current !== now) {
      shownSpan.current = now;
      if (scrollEl) scrollEl.scrollLeft = 0;
      pendingReveal.current = true;
    }
    // Runs after every render: the target row may only have mounted once the scroll caught up.
    const target = pendingFocus.current;
    if (target && scrollEl) {
      const el = scrollEl.querySelector<HTMLElement>(`[data-cell="${target.row}:${target.col}"]`);
      if (el) {
        pendingFocus.current = null;
        el.focus({ preventScroll: true });
      }
    }
    if (pendingReveal.current && showGrid && scrollEl && width > 0) {
      pendingReveal.current = false;
      if (todayIndex >= 0 && todayIndex < days.length) revealColumn(todayIndex + 1, 'start');
    }
  });

  const onFocusCell = useCallback((row: number, col: number) => {
    setActive((a) => (a.row === row && a.col === col ? a : { row, col }));
  }, []);

  /**
   * Scrolls a column into view: as little as possible for the keyboard, or (for today, when it is
   * out of sight) to the start, so the days ahead follow it rather than a sliver of the past.
   */
  function revealColumn(col: number, align: 'nearest' | 'start' = 'nearest') {
    const el = scrollEl;
    if (!el || col === 0) return;
    const left = layout.person + (col <= days.length ? layout.offsets[col - 1]! : layout.total - layout.person - layout.unscheduled);
    const w = col <= days.length ? layout.widths[col - 1]! : layout.unscheduled;
    // The person column covers the left edge of the scrollport.
    const hiddenLeft = left - layout.person < el.scrollLeft;
    const hiddenRight = left + w > el.scrollLeft + el.clientWidth;
    if (hiddenLeft || (hiddenRight && align === 'start')) el.scrollLeft = left - layout.person;
    else if (hiddenRight) el.scrollLeft = left + w - el.clientWidth;
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    // Keys typed in popovers bubble here through the React tree; only grid cells navigate.
    if (!target.dataset.cell || !e.currentTarget.contains(target)) return;
    const [r = 0, c = 0] = target.dataset.cell.split(':').map(Number);
    const last = rows.length - 1;
    const page = Math.max(1, Math.floor((e.currentTarget.clientHeight - HEADER_H) / ROW_H) - 1);
    const moves: Record<string, () => [number, number]> = {
      ArrowRight: () => [r, Math.min(cols - 1, c + 1)],
      ArrowLeft: () => [r, Math.max(0, c - 1)],
      ArrowDown: () => [Math.min(last, r + 1), c],
      ArrowUp: () => [Math.max(0, r - 1), c],
      PageDown: () => [Math.min(last, r + page), c],
      PageUp: () => [Math.max(0, r - page), c],
      Home: () => [e.ctrlKey || e.metaKey ? 0 : r, 0],
      End: () => [e.ctrlKey || e.metaKey ? last : r, cols - 1],
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    const [row, col] = move();
    setActive({ row, col });
    pendingFocus.current = { row, col };
    virtualizer.scrollToIndex(row, { align: 'auto' });
    revealColumn(col);
  }

  const anchorRef = useRef<Measurable | null>(null);
  const anchorEl = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef(true);

  const onCell = useCallback(
    (rowIndex: number, key: string, col: number, el: HTMLElement) => {
      setActive({ row: rowIndex, col });
      anchorEl.current = el;
      let last = el.getBoundingClientRect();
      // Keeps its last place if the row leaves the grid (its last task handed on with "Only people
      // with work" set); scrolling then closes it.
      anchorRef.current = { getBoundingClientRect: () => (el.isConnected ? (last = el.getBoundingClientRect()) : last), contextElement: el };
      restoreFocus.current = true;
      setOpen((prev) => (prev && prev.key === key && prev.col === col && prev.start === start && prev.span === span ? null : { key, col, start, span }));
    },
    [start, span],
  );

  const onOpenTask = useCallback(
    (id: string) => {
      // The task panel takes focus; don't pull it back to the cell.
      restoreFocus.current = false;
      setOpen(null);
      openTask(id);
    },
    [openTask],
  );

  const openRow = openNow ? (allRows.find((r) => r.key === openNow.key) ?? null) : null;
  let details: { day: DayKey | null; items: CellItem[]; load: number; capacity: number } | null = null;
  if (openNow && openRow) {
    const i = openNow.col - 1;
    details =
      i < days.length
        ? { day: days[i]!, items: tasksOnDay(openRow.load, i, days[i]!), load: openRow.load?.days[i] ?? 0, capacity: openRow.caps[i] ?? 0 }
        : { day: null, items: (openRow.load?.unscheduled ?? []).map((u) => ({ task: u.task, amount: u.share })), load: openRow.load?.unscheduledTotal ?? 0, capacity: 0 };
  }

  const go = (to: DayKey) => setAnchor(to);
  const spanLength = SPAN_DAYS[span];
  let body: ReactNode;
  if (waiting) {
    body = (
      <div className="flex h-40 items-center justify-center">
        <Spinner />
      </div>
    );
  } else if (teamError) {
    body = (
      <EmptyState
        title="Couldn’t load your team"
        action={
          <Button
            size="sm"
            onClick={() => {
              if (members.isError) void members.refetch();
              if (profiles.isError) void profiles.refetch();
            }}
          >
            Try again
          </Button>
        }
      >
        Workload needs the workspace’s members and their hours.
      </EmptyState>
    );
  } else if (!rows.length) {
    body = (
      <EmptyState
        title="No work scheduled"
        action={
          <Button size="sm" onClick={() => setOnlyWithWork(false)}>
            Show everyone
          </Button>
        }
      >
        Nobody has work scheduled for {label}
        {noMatches ? ' that matches the current filters' : ''}.
      </EmptyState>
    );
  } else {
    body = (
      <>
        <div role="row" aria-rowindex={1} className="sticky top-0 z-[3] flex border-b border-line bg-canvas" style={{ width: layout.total, height: HEADER_H }}>
          <div role="columnheader" className="sticky left-0 z-[1] flex shrink-0 items-center border-r border-line bg-canvas px-3 text-xs font-medium text-ink-3" style={{ width: layout.person }}>
            {shownCount < peopleCount ? `${shownCount} of ${plural(peopleCount, 'person', 'people')}` : plural(peopleCount, 'person', 'people')}
          </div>
          {days.map((d, i) => (
            <DayHeader key={i} day={d} width={layout.widths[i]!} weekend={weekend[i]!} today={i === todayIndex} />
          ))}
          <div role="columnheader" className="flex shrink-0 items-center justify-center gap-1 px-1 text-[11px] font-medium text-ink-3" style={{ width: layout.unscheduled }}>
            <CalendarOff size={12} aria-hidden />
            {layout.narrow ? 'No date' : 'Unscheduled'}
          </div>
        </div>
        <div role="rowgroup" className="relative" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((v) => {
            const row = rows[v.index]!;
            return (
              <div key={row.key} role="presentation" className="absolute top-0 left-0" style={{ transform: `translateY(${v.start - HEADER_H}px)` }}>
                <Row
                  row={row}
                  index={v.index}
                  days={days}
                  weekend={weekend}
                  layout={layout}
                  metric={metric}
                  todayIndex={todayIndex}
                  activeCol={v.index === activeRow ? activeCol : -1}
                  openCol={v.index === openRowIndex && openNow ? openNow.col : -1}
                  onCell={onCell}
                  onFocusCell={onFocusCell}
                  wsId={workspace.id}
                  isAdmin={isAdmin}
                  weekStart={ctx.weekStart}
                  prefs={prefs}
                />
              </div>
            );
          })}
        </div>
        <div className="h-16" />
      </>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line px-3 py-2 md:px-4">
        <Button
          size="sm"
          onClick={() => {
            if (todayIndex >= 0 && todayIndex < days.length) return revealColumn(todayIndex + 1, 'start');
            pendingReveal.current = true;
            go(today);
          }}
        >
          Today
        </Button>
        <div className="flex items-center">
          <IconButton label={`Previous ${SPAN_NOUN[span]}`} onClick={() => go(addDays(start, -spanLength))}>
            <ChevronLeft size={16} />
          </IconButton>
          <IconButton label={`Next ${SPAN_NOUN[span]}`} onClick={() => go(addDays(start, spanLength))}>
            <ChevronRight size={16} />
          </IconButton>
        </div>
        <h2 className="text-[13px] font-semibold whitespace-nowrap tabular-nums" aria-live="polite">
          {label}
        </h2>
        <div className="flex-1" />
        <div role="group" aria-label="Span">
          <Segmented value={span} onChange={(v) => setConfig({ ...config, workloadSpan: v })} options={SPAN_OPTIONS} />
        </div>
        {metric !== 'estimate' && (
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="ghost" icon={<SlidersHorizontal size={13} />} aria-label={`Capacity: ${metric === 'points' ? `${prefs.points} points` : `${prefs.count} tasks`} per day`}>
                {metric === 'points' ? `${prefs.points} pts/day` : `${prefs.count} tasks/day`}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="p-0" aria-label="Capacity per working day">
              <PrefsForm prefs={prefs} onChange={setPrefs} />
            </PopoverContent>
          </Popover>
        )}
        <label className="flex items-center gap-2 text-xs whitespace-nowrap text-ink-2">
          <Switch checked={onlyWithWork} onChange={setOnlyWithWork} label="Only people with work" />
          <span aria-hidden>
            Only <span className="hidden sm:inline">people</span> with work
          </span>
        </label>
      </div>
      {noMatches && rows.length > 0 && <div className="border-b border-line bg-subtle px-4 py-1.5 text-xs text-ink-3">No tasks match the current search and filters.</div>}
      <div
        ref={setScrollEl}
        role={showGrid ? 'grid' : undefined}
        aria-label={showGrid ? `Workload, ${label}` : undefined}
        aria-rowcount={showGrid ? rows.length + 1 : undefined}
        aria-colcount={showGrid ? cols : undefined}
        onKeyDown={onKeyDown}
        onScroll={(e) => {
          const cellEl = anchorEl.current;
          if (!openNow || !cellEl) return;
          if (!cellEl.isConnected) return setOpen(null);
          // A popover pointing at a cell scrolled out of sight (or under the sticky header and
          // person column) points at nothing: close it rather than let it float at the edge.
          const box = e.currentTarget.getBoundingClientRect();
          const r = cellEl.getBoundingClientRect();
          if (r.bottom <= box.top + HEADER_H || r.top >= box.bottom || r.right <= box.left + layout.person || r.left >= box.right) setOpen(null);
        }}
        className="min-h-0 flex-1 overflow-auto"
      >
        <div role="presentation" style={showGrid ? { width: layout.total, minWidth: '100%' } : undefined}>
          {body}
        </div>
      </div>

      <Popover open={!!details} onOpenChange={(o) => !o && setOpen(null)}>
        <PopoverAnchor virtualRef={anchorRef} />
        {details && openRow && openNow && (
          <PopoverContent
            className="p-0"
            align="start"
            aria-label={`${openRow.name}, ${details.day ? formatDayKey(details.day, { weekday: true }) : 'unscheduled'}`}
            onInteractOutside={(e) => {
              // Clicking the open cell again closes it through its own click handler; clicking
              // anywhere else leaves focus where the click put it.
              if (anchorEl.current?.contains(e.target as Node)) e.preventDefault();
              else restoreFocus.current = false;
            }}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              if (restoreFocus.current && anchorEl.current?.isConnected) anchorEl.current.focus({ preventScroll: true });
            }}
          >
            <CellDetails
              personKey={openRow.key}
              profile={openRow.profile}
              name={openRow.name}
              day={details.day}
              items={details.items}
              load={details.load}
              capacity={details.capacity}
              measured={!!openRow.member}
              metric={metric}
              people={assignable}
              onOpenTask={onOpenTask}
            />
          </PopoverContent>
        )}
      </Popover>
    </div>
  );
}

