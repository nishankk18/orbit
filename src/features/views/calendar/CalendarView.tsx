/**
 * Calendar view: tasks on their dates by month or week, dragged to reschedule, with the tasks that
 * have no date waiting in a side panel. Which date it plots is the view's `dateField`; a task with
 * both a start and a due date spans from one to the other. Phones get a dot grid and an agenda.
 *
 * Every drop goes through one monitor here (resolveDrop → patchForDrop), so the month grid, the
 * week's all-day strip and time grid, and the Unscheduled panel all agree on what a drop means.
 */
import { monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import type { DragLocation } from '@atlaskit/pragmatic-drag-and-drop/types';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Inbox, ListFilter } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';

import { useNow } from '../../../data/engine';
import { updateTasks } from '../../../data/mutations';
import { findCachedTask } from '../../../data/tasks';
import { addDays, todayKey, type DayKey } from '../../../lib/dates';
import { cn } from '../../../lib/cn';
import type { TaskRow } from '../../../lib/types';
import { useSelection } from '../../../stores/selection';
import { Button, IconButton } from '../../../ui/Button';
import { Menu, MenuCheckItem, MenuContent, MenuTrigger } from '../../../ui/Menu';
import { Spinner, Switch } from '../../../ui/misc';
import { useFieldEnv } from '../../fields/env';
import { useOpenTask } from '../../task/open';
import { useLocalSet } from '../common';
import type { ViewProps } from '../types';
import { isCalDrag, previewStore, requestRefocus, type CalDragData } from './dnd';
import { patchForDrop, resolveDrop, type DropTarget } from './drop';
import { collectItems, lastRankIn, overlapping, type CalItem } from './items';
import { monthWeeks, rangeTitle, stepAnchor, visibleDays, weekDays, type CalendarMode } from './layout';
import { MobileCalendar } from './MobileCalendar';
import { MonthView, type Creating } from './MonthView';
import { CalendarProvider, useIsMobile, type CalendarCtx } from './parts';
import { nudgeMove, placeTask, shiftPatch, type DateField } from './placement';
import { UnscheduledPanel } from './UnscheduledPanel';
import { PX_PER_MIN, WeekView } from './WeekView';

const DATE_FIELDS: { value: DateField; label: string }[] = [
  { value: 'due_at', label: 'Due date' },
  { value: 'start_at', label: 'Start date' },
];

function readTarget(data: Record<string | symbol, unknown>): DropTarget | null {
  if (data.type === 'cal-unscheduled') return { type: 'cal-unscheduled' };
  if (data.type === 'cal-days') return { type: 'cal-days', days: data.days as DayKey[], allDay: !!data.allDay };
  if (data.type === 'cal-time') return { type: 'cal-time', days: data.days as DayKey[] };
  return null;
}

export default function CalendarView({ view, config, setConfig, model, tasks, defaultListId, loading }: ViewProps) {
  const env = useFieldEnv();
  const openTask = useOpenTask();
  const mobile = useIsMobile();
  const now = useNow();
  const { tz, weekStart } = env;
  const today = todayKey(tz, now);
  const mode: CalendarMode = config.calendarMode ?? 'month';
  const field: DateField = config.dateField ?? 'due_at';

  const rootRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<DayKey>(today);
  // The day keyboard focus sits on (desktop month) or the day whose agenda shows (phones).
  const [focusDay, setFocusDay] = useState<DayKey>(today);
  const [creatingState, setCreating] = useState<Creating>(null);
  // Switching between month and week keeps the day you were on in view (and a phone's agenda in
  // its grid) rather than jumping back to wherever the other mode was anchored.
  const [shownMode, setShownMode] = useState(mode);
  if (shownMode !== mode) {
    setShownMode(mode);
    setAnchor(focusDay);
  }
  const [prefs, togglePref] = useLocalSet(`calendar.${view.id}`);
  const showWeekends = !prefs.has('hide-weekends');
  const panelOpen = prefs.has('unscheduled');
  const creating = creatingState && !mobile ? creatingState : null;

  const { placed, unscheduled } = useMemo(() => collectItems(model, field, tz), [model, field, tz]);

  const weeks = useMemo(() => {
    if (mode === 'week') return [visibleDays(weekDays(anchor, weekStart), showWeekends)];
    return monthWeeks(anchor, weekStart).map((w) => visibleDays(w, showWeekends));
  }, [mode, anchor, weekStart, showWeekends]);
  const first = weeks[0]?.[0] ?? anchor;
  const lastWeek = weeks[weeks.length - 1] ?? [];
  const last = lastWeek[lastWeek.length - 1] ?? anchor;
  const rangeItems = useMemo(() => overlapping(placed, first, last), [placed, first, last]);
  const title = rangeTitle(mode, anchor, weeks[0] ?? []);

  const canCreate = !!defaultListId && env.perm(defaultListId) >= 3;

  // The drop monitor and the context callbacks are created once and read the latest state through
  // this ref, so a task edit or opening a task does not re-render every chip on screen.
  const byId = useMemo(() => new Map(placed.map((i) => [i.task.id, i])), [placed]);
  const looseById = useMemo(() => new Map(unscheduled.map((t) => [t.id, t])), [unscheduled]);
  const snapshot = { byId, looseById, field, tz, perm: env.perm, tasks, defaultListId, openTask, showWeekends, first, last };
  const latest = useRef(snapshot);
  useLayoutEffect(() => {
    latest.current = snapshot;
  });

  const lastRank = useCallback(() => lastRankIn(latest.current.tasks, latest.current.defaultListId), []);

  const nudge = useCallback((item: CalItem, days: number, minutes: number) => {
    const { tz: zone, field: f, perm, showWeekends: weekends, first: from, last: to } = latest.current;
    if (perm(item.task.list_id) < 3) return;
    // Keys can come faster than the chip re-renders (key repeat): build on the last move, which is
    // already in the cache, not on the dates the chip last drew.
    const task = findCachedTask(item.task.id) ?? item.task;
    const p = task === item.task ? item.p : placeTask(task, f, zone);
    if (!p) return;
    const move = nudgeMove(p, days, minutes, !weekends);
    if (!move) return;
    const patch = shiftPatch(task, move.days, move.minutes, zone);
    if (!Object.keys(patch).length) return;
    // The task re-renders in its new cell; have it take keyboard focus back, and follow it when
    // the move takes it off screen.
    requestRefocus(task.id);
    const start = addDays(p.start, move.days);
    const end = addDays(p.end, move.days);
    const reveal = end < from ? end : start > to ? start : null;
    if (reveal) {
      setAnchor(reveal);
      setFocusDay(reveal);
    }
    void updateTasks([task.id], patch, { undo: 'Task rescheduled' });
  }, []);

  const activate = useCallback((taskId: string, e: MouseEvent | KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey) useSelection.getState().toggle(taskId);
    else latest.current.openTask(taskId);
  }, []);

  const ctx = useMemo<CalendarCtx>(
    () => ({ field, tz, today, now, dragEnabled: !mobile, createIn: canCreate ? defaultListId : null, lastRank, activate, nudge }),
    [field, tz, today, now, mobile, canCreate, defaultListId, lastRank, activate, nudge],
  );

  useEffect(() => {
    const resolve = (data: CalDragData, location: DragLocation) => {
      const record = location.dropTargets[0];
      const target = record ? readTarget(record.data) : null;
      if (!record || !target) return null;
      const item = latest.current.byId.get(data.id);
      const task: TaskRow | undefined = item?.task ?? latest.current.looseById.get(data.id);
      if (!task) return null;
      const rect = record.element.getBoundingClientRect();
      const drop = resolveDrop(target, { x: location.input.clientX, y: location.input.clientY, rect, pxPerMin: PX_PER_MIN }, data, item?.p ?? null);
      return drop ? { drop, task, placement: item?.p ?? null } : null;
    };
    const showPreview = (data: CalDragData, location: DragLocation) => {
      const r = resolve(data, location);
      const p = r?.drop.preview ?? null;
      previewStore.set(p?.kind === 'time' ? { ...p, title: r!.task.title } : p);
    };
    return monitorForElements({
      canMonitor: ({ source }) => isCalDrag(source.data),
      onDrag: ({ source, location }) => showPreview(source.data as CalDragData, location.current),
      onDropTargetChange: ({ source, location }) => showPreview(source.data as CalDragData, location.current),
      onDrop: ({ source, location }) => {
        previewStore.set(null);
        const r = resolve(source.data as CalDragData, location.current);
        if (!r) return;
        const { field: f, tz: zone, perm } = latest.current;
        if (perm(r.task.list_id) < 3) return;
        const result = patchForDrop(r.drop, r.task, r.placement, f, zone);
        if (result) void updateTasks([r.task.id], result.patch, { undo: result.label });
      },
    });
  }, []);

  useEffect(() => () => previewStore.set(null), []);

  function go(dir: -1 | 1): DayKey {
    const day = stepAnchor(mode, focusDay, dir);
    setCreating(null);
    setAnchor((a) => stepAnchor(mode, a, dir));
    setFocusDay(day);
    return day;
  }

  function goToday(): DayKey {
    setCreating(null);
    setAnchor(today);
    setFocusDay(today);
    return today;
  }

  // Changing the period from the keyboard re-renders the cell or task that had focus as another
  // element; put focus on the new day (or the calendar) so the next key still lands here.
  function keepFocus(day: DayKey) {
    requestAnimationFrame(() => {
      const root = rootRef.current;
      const active = document.activeElement as HTMLElement | null;
      if (!root || (active && active !== root && root.contains(active) && !active.dataset.day)) return;
      (root.querySelector<HTMLElement>(`[data-day="${day}"]`) ?? root).focus();
    });
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const t = e.target as HTMLElement;
    // A key the app's shortcuts already used (the "t" of "g t") is not also the calendar's.
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || t.closest('input, textarea, [contenteditable=true], [role=dialog], [role=menu]')) return;
    if (e.key === 't') keepFocus(goToday());
    else if (e.key === 'n' || e.key === 'j') keepFocus(go(1));
    else if (e.key === 'p' || e.key === 'k') keepFocus(go(-1));
    else if (e.key === 'Escape') useSelection.getState().clear();
    else return;
    e.preventDefault();
  }

  const unit = mode === 'month' ? 'month' : 'week';
  const fieldLabel = DATE_FIELDS.find((f) => f.value === field)!.label;

  let body;
  if (loading && !tasks.length) {
    body = (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  } else if (mobile) {
    body = (
      <MobileCalendar
        weeks={weeks}
        anchor={mode === 'month' ? anchor : null}
        items={rangeItems}
        selected={focusDay}
        onSelect={setFocusDay}
        onSwipe={go}
      />
    );
  } else if (mode === 'week') {
    body = <WeekView days={weeks[0] ?? []} items={rangeItems} creating={creating} setCreating={setCreating} />;
  } else {
    body = (
      <MonthView
        weeks={weeks}
        anchor={anchor}
        items={rangeItems}
        showWeekends={showWeekends}
        focusDay={focusDay}
        setFocusDay={setFocusDay}
        reveal={(day) => {
          setCreating(null);
          setAnchor(day);
        }}
        creating={creating}
        setCreating={setCreating}
      />
    );
  }

  return (
    <CalendarProvider value={ctx}>
      <div ref={rootRef} tabIndex={-1} role="region" aria-label={view.name} className="flex h-full min-h-0 flex-col outline-none" onKeyDown={onKeyDown}>
        <div className="flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 border-b border-line px-3 py-2 md:px-4">
          {/* Sized by its content (flex-auto, not flex-1), so when the row runs out of room the
              controls wrap below instead of sliding over the title and the Next button. */}
          <div className="flex w-full min-w-0 flex-auto items-center gap-1.5 sm:w-auto">
            <Button size="sm" onClick={goToday} title="Today (T)">
              Today
            </Button>
            <div className="flex shrink-0 items-center">
              <IconButton label={`Previous ${unit}`} onClick={() => go(-1)}>
                <ChevronLeft size={16} />
              </IconButton>
              <IconButton label={`Next ${unit}`} onClick={() => go(1)}>
                <ChevronRight size={16} />
              </IconButton>
            </div>
            <h2 className="min-w-0 truncate text-[15px] font-semibold tracking-tight" aria-live="polite">
              {title}
            </h2>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Menu modal={false}>
              <MenuTrigger asChild>
                <Button size="sm" variant="ghost" icon={<CalendarDays size={14} />} aria-label={`Plotting by ${fieldLabel.toLowerCase()}`}>
                  <span className="hidden sm:inline">{fieldLabel}</span>
                  <ChevronDown size={13} className="text-ink-4" />
                </Button>
              </MenuTrigger>
              <MenuContent align="end" className="w-48">
                {DATE_FIELDS.map((f) => (
                  <MenuCheckItem key={f.value} checked={field === f.value} onSelect={() => f.value !== field && setConfig({ ...config, dateField: f.value })}>
                    {f.label}
                  </MenuCheckItem>
                ))}
              </MenuContent>
            </Menu>
            <label className="flex h-7 items-center gap-2 rounded-md px-2 text-[13px] text-ink-2 hover:bg-hover" title="Show weekends">
              {/* A word even on phones: an icon here sat next to the date field's near-identical one. */}
              <span>Weekends</span>
              <Switch checked={showWeekends} onChange={(on) => togglePref('hide-weekends', !on)} label="Show weekends" />
            </label>
            <Button
              size="sm"
              variant={panelOpen ? 'subtle' : 'ghost'}
              aria-pressed={panelOpen}
              aria-label={`Unscheduled tasks, ${unscheduled.length}`}
              onClick={() => togglePref('unscheduled')}
              icon={<Inbox size={14} />}
            >
              <span className="hidden sm:inline">Unscheduled</span>
              <span className={cn('rounded-full px-1.5 text-[11px] leading-4 font-semibold tabular-nums', unscheduled.length ? 'bg-accent-soft text-accent-ink' : 'bg-muted text-ink-3')}>{unscheduled.length}</span>
            </Button>
          </div>
        </div>
        {model.total === 0 && tasks.length > 0 && (
          <div className="flex shrink-0 items-center gap-1.5 border-b border-line bg-subtle px-4 py-1.5 text-xs text-ink-3">
            <ListFilter size={12} aria-hidden /> No tasks match the current search and filters.
          </div>
        )}
        <div className="relative flex min-h-0 flex-1">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">{body}</div>
          {panelOpen && <UnscheduledPanel tasks={unscheduled} overlay={mobile} onClose={() => togglePref('unscheduled', false)} />}
        </div>
      </div>
    </CalendarProvider>
  );
}
