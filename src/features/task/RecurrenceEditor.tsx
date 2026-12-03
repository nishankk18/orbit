/**
 * The repeat editor: common presets in one click, or a custom rule (every n days/weeks/months/
 * years, which weekdays, which day of the month), when the next task appears (on completion or on
 * schedule) and when the series ends. The preview uses the same nextOccurrence() the database
 * mirrors, so the dates shown are the dates that will be created.
 *
 * Kept free of data hooks (the caller passes the task, zone and a save callback) so its rule
 * building can be tested directly.
 */
import { Repeat, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { TaskPatch } from '../../data/reconcile';
import { cn } from '../../lib/cn';
import {
  addMonths,
  allDayISO,
  dayKeyOf,
  formatDayKey,
  formatTime,
  isoWeekday,
  parseDayKey,
  todayKey,
  WEEKDAY_NAMES,
  weekdayShort,
  zonedISO,
  type DayKey,
} from '../../lib/dates';
import { firstOccurrence } from '../../lib/nlp';
import { describeRecurrence, upcoming } from '../../lib/recurrence';
import type { Recurrence, TaskRow } from '../../lib/types';
import { Button } from '../../ui/Button';
import { Segmented } from '../../ui/misc';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';

type DatedTask = Pick<TaskRow, 'recurrence' | 'due_at' | 'due_all_day' | 'start_at' | 'start_all_day'>;

export type Preset = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly' | 'custom';
type Freq = Recurrence['freq'];
type MonthMode = 'day' | 'last' | 'nth';
type EndMode = 'never' | 'until' | 'count';

export type RecurrenceDraft = {
  freq: Freq;
  interval: number;
  weekdays: number[];
  monthMode: MonthMode;
  monthday: number;
  nth: { n: number; weekday: number };
  mode: Recurrence['mode'];
  end: EndMode;
  untilDay: DayKey;
  count: number;
};

// ---------------------------------------------------------------------------------------------
// Pure rule building
// ---------------------------------------------------------------------------------------------

const ORDINAL = ['', 'first', 'second', 'third', 'fourth'];
const NTH_CHOICES = [1, 2, 3, 4, -1];

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${s}`;
}

/** The day a rule is read against: the task's due date, else its start date, else today. */
export function anchorDay(task: Omit<DatedTask, 'recurrence'>, tz: string, today: DayKey): DayKey {
  return dayKeyOf(task.due_at, task.due_all_day, tz) ?? dayKeyOf(task.start_at, task.start_all_day, tz) ?? today;
}

/** Whether the date a rule repeats is a timed one (so the rule needs the person's zone). */
export function isTimed(task: Omit<DatedTask, 'recurrence'>): boolean {
  if (task.due_at) return !task.due_all_day;
  return !!task.start_at && !task.start_all_day;
}

/** "The 2nd Tuesday" of the day's month; a fifth occurrence reads as "the last". */
export function nthWeekdayOf(day: DayKey): { n: number; weekday: number } {
  const { d } = parseDayKey(day);
  const n = Math.ceil(d / 7);
  return { n: n > 4 ? -1 : n, weekday: isoWeekday(day) };
}

type Shape = Pick<Recurrence, 'freq' | 'interval' | 'weekdays' | 'monthday' | 'nth'>;

export function presetRule(preset: Exclude<Preset, 'custom'>, day: DayKey): Shape {
  switch (preset) {
    case 'daily':
      return { freq: 'day', interval: 1 };
    case 'weekdays':
      return { freq: 'week', interval: 1, weekdays: [1, 2, 3, 4, 5] };
    case 'weekly':
      return { freq: 'week', interval: 1, weekdays: [isoWeekday(day)] };
    case 'monthly':
      return { freq: 'month', interval: 1, monthday: parseDayKey(day).d };
    case 'yearly':
      return { freq: 'year', interval: 1 };
  }
}

function sameShape(a: Shape, b: Shape): boolean {
  const days = (r: Shape) => [...(r.weekdays ?? [])].sort().join(',');
  return (
    a.freq === b.freq &&
    Math.max(1, a.interval || 1) === Math.max(1, b.interval || 1) &&
    days(a) === days(b) &&
    (a.freq !== 'month' || ((a.monthday ?? null) === (b.monthday ?? null) && JSON.stringify(a.nth ?? null) === JSON.stringify(b.nth ?? null)))
  );
}

/** Which preset a rule is, read against the task's day ("weekly" means weekly on that weekday). */
export function presetOf(rec: Recurrence | null, day: DayKey): Preset | null {
  if (!rec) return null;
  for (const p of ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const) {
    if (sameShape(rec, presetRule(p, day))) return p;
  }
  return 'custom';
}

export function presetLabel(preset: Exclude<Preset, 'custom'>, day: DayKey): string {
  switch (preset) {
    case 'daily':
      return 'Daily';
    case 'weekdays':
      return 'Every weekday (Mon–Fri)';
    case 'weekly':
      return `Weekly on ${WEEKDAY_NAMES[isoWeekday(day) - 1]}`;
    case 'monthly':
      return `Monthly on the ${ordinal(parseDayKey(day).d)}`;
    case 'yearly':
      return `Yearly on ${formatDayKey(day)}`;
  }
}

export function draftFrom(rec: Recurrence | null, day: DayKey): RecurrenceDraft {
  const nth = rec?.nth ?? nthWeekdayOf(day);
  // All-day rules end at 23:59 UTC of their last day; timed ones at 23:59 in the rule's zone.
  const untilDay = rec?.until ? (rec.tz ? dayKeyOf(rec.until, false, rec.tz)! : rec.until.slice(0, 10)) : addMonths(day, 3);
  return {
    freq: rec?.freq ?? 'week',
    interval: Math.max(1, rec?.interval ?? 1),
    weekdays: rec?.weekdays?.length ? [...rec.weekdays].sort() : [isoWeekday(day)],
    monthMode: rec?.nth ? 'nth' : rec?.monthday === -1 ? 'last' : 'day',
    monthday: rec?.monthday && rec.monthday > 0 ? rec.monthday : parseDayKey(day).d,
    nth,
    mode: rec?.mode ?? 'on_complete',
    end: rec?.until ? 'until' : rec?.count ? 'count' : 'never',
    untilDay,
    count: rec?.count ?? 10,
  };
}

/** Apply a preset to a draft, keeping how and when the series runs. */
export function applyPreset(draft: RecurrenceDraft, preset: Exclude<Preset, 'custom'>, day: DayKey): RecurrenceDraft {
  const shape = presetRule(preset, day);
  return {
    ...draft,
    freq: shape.freq,
    interval: 1,
    weekdays: shape.weekdays ?? draft.weekdays,
    monthMode: 'day',
    monthday: shape.monthday ?? draft.monthday,
  };
}

/**
 * The rule to store. Only the fields the frequency uses are kept; timed tasks carry the zone so
 * "9am" stays 9am across DST; a series that already spawned its next task stays marked.
 */
export function toRecurrence(draft: RecurrenceDraft, opts: { timed: boolean; tz: string; previous?: Recurrence | null }): Recurrence {
  const rec: Recurrence = { freq: draft.freq, interval: Math.min(99, Math.max(1, Math.floor(draft.interval) || 1)), mode: draft.mode };
  if (draft.freq === 'week' && draft.weekdays.length) rec.weekdays = [...new Set(draft.weekdays)].sort();
  if (draft.freq === 'month') {
    if (draft.monthMode === 'nth') rec.nth = { ...draft.nth };
    else rec.monthday = draft.monthMode === 'last' ? -1 : Math.min(31, Math.max(1, Math.floor(draft.monthday) || 1));
  }
  if (opts.timed) rec.tz = opts.tz;
  if (draft.end === 'until') rec.until = opts.timed ? zonedISO(draft.untilDay, 23, 59, opts.tz) : `${draft.untilDay}T23:59:59.000Z`;
  if (draft.end === 'count') rec.count = Math.min(999, Math.max(1, Math.floor(draft.count) || 1));
  if (opts.previous?.spawned) rec.spawned = true;
  return rec;
}

/** Where the series starts: the task's own date, or (for an undated task) the rule's first day. */
export function seriesStart(rec: Recurrence, task: Omit<DatedTask, 'recurrence'>, today: DayKey): { iso: string; allDay: boolean; isNew: boolean } {
  if (task.due_at) return { iso: task.due_at, allDay: task.due_all_day, isNew: false };
  if (task.start_at) return { iso: task.start_at, allDay: task.start_all_day, isNew: false };
  return { iso: allDayISO(firstOccurrence(rec, today)), allDay: true, isNew: true };
}

/** The next few dates the series will produce after the current one, honouring its end. */
export function previewDates(rec: Recurrence, start: { iso: string; allDay: boolean; isNew: boolean }, n = 3): string[] {
  const head = start.isNew ? [start.iso] : [];
  // A count includes the current task, so a series of 1 has nothing after it.
  const room = rec.count ? Math.max(0, rec.count - 1 + head.length) : Infinity;
  const want = Math.min(n, room);
  if (want <= 0) return [];
  const rest = upcoming(rec, start.iso, start.allDay, Math.max(0, want - head.length));
  return [...head, ...rest].slice(0, want);
}

/** The task patch that saves a rule: a recurring task must have a date to repeat from. */
export function recurrencePatch(rec: Recurrence | null, task: Omit<DatedTask, 'recurrence'>, today: DayKey): TaskPatch {
  if (!rec) return { recurrence: null };
  if (task.due_at || task.start_at) return { recurrence: rec };
  return { recurrence: rec, due_at: allDayISO(firstOccurrence(rec, today)), due_all_day: true };
}

// ---------------------------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------------------------

const UNITS: { value: Freq; one: string; many: string }[] = [
  { value: 'day', one: 'day', many: 'days' },
  { value: 'week', one: 'week', many: 'weeks' },
  { value: 'month', one: 'month', many: 'months' },
  { value: 'year', one: 'year', many: 'years' },
];

const fieldClass = 'h-7 rounded-md border border-line bg-panel px-1.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20';

function previewLabel(iso: string, allDay: boolean, tz: string): string {
  const day = dayKeyOf(iso, allDay, tz)!;
  const label = formatDayKey(day, { weekday: true, year: day.slice(0, 4) !== todayKey(tz).slice(0, 4) });
  return allDay ? label : `${label}, ${formatTime(iso, tz)}`;
}

function EditorBody({ task, tz, weekStart, onSave, onClose }: { task: DatedTask; tz: string; weekStart: number; onSave: (patch: TaskPatch) => void; onClose: () => void }) {
  const today = todayKey(tz);
  const day = anchorDay(task, tz, today);
  const timed = isTimed(task);
  const [draft, setDraft] = useState(() => draftFrom(task.recurrence, day));
  const [preset, setPreset] = useState<Preset>(() => presetOf(task.recurrence, day) ?? 'weekly');
  const set = (patch: Partial<RecurrenceDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setPreset('custom');
  };

  const rule = toRecurrence(draft, { timed, tz, previous: task.recurrence });
  const start = seriesStart(rule, task, today);
  const dates = previewDates(rule, start);
  const weekOrder = Array.from({ length: 7 }, (_, i) => ((weekStart - 1 + i) % 7) + 1);
  const nthLabel = draft.nth.n === -1 ? 'last' : ORDINAL[draft.nth.n];
  const presets = (['daily', 'weekdays', 'weekly', 'monthly', 'yearly'] as const).map((p) => ({ id: p, label: presetLabel(p, day) }));

  function save(e?: React.FormEvent) {
    e?.preventDefault();
    onSave(recurrencePatch(rule, task, today));
    onClose();
  }

  return (
    // Never taller than the room the popover has on its side of the trigger, so Save and Cancel
    // stay on screen and the options scroll instead.
    <form onSubmit={save} className="flex max-h-[min(640px,var(--radix-popover-content-available-height,calc(100dvh-16px)))] w-[min(344px,calc(100vw-16px))] flex-col">
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <Repeat size={14} className="text-ink-3" aria-hidden />
        <span className="text-[13px] font-semibold">Repeat</span>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-2.5">
        <fieldset>
          <legend className="sr-only">Pattern</legend>
          <div className="space-y-0.5">
            {[...presets, { id: 'custom' as const, label: 'Custom…' }].map((p) => (
              <label key={p.id} className={cn('flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover', preset === p.id && 'bg-accent-soft text-accent-ink hover:bg-accent-soft')}>
                <input
                  type="radio"
                  name="recurrence-preset"
                  className="accent-accent"
                  checked={preset === p.id}
                  onChange={() => {
                    if (p.id !== 'custom') setDraft((d) => applyPreset(d, p.id, day));
                    setPreset(p.id);
                  }}
                />
                {p.label}
              </label>
            ))}
          </div>
        </fieldset>

        {preset === 'custom' && (
          <div className="space-y-2.5 rounded-lg border border-line bg-subtle p-2.5">
            <div className="flex items-center gap-2 text-[13px]">
              <span className="text-ink-2">Every</span>
              <input
                type="number"
                min={1}
                max={99}
                inputMode="numeric"
                aria-label="Interval"
                className={cn(fieldClass, 'w-14')}
                value={draft.interval}
                onChange={(e) => set({ interval: Number(e.target.value) })}
              />
              <select aria-label="Unit" className={cn(fieldClass, 'pr-6')} value={draft.freq} onChange={(e) => set({ freq: e.target.value as Freq })}>
                {UNITS.map((u) => (
                  <option key={u.value} value={u.value}>
                    {draft.interval === 1 ? u.one : u.many}
                  </option>
                ))}
              </select>
            </div>
            {draft.freq === 'week' && (
              <div role="group" aria-label="On these days" className="flex gap-1">
                {weekOrder.map((wd) => {
                  const on = draft.weekdays.includes(wd);
                  return (
                    <button
                      key={wd}
                      type="button"
                      aria-pressed={on}
                      aria-label={WEEKDAY_NAMES[wd - 1]}
                      onClick={() => set({ weekdays: on ? draft.weekdays.filter((x) => x !== wd) : [...draft.weekdays, wd].sort() })}
                      className={cn('flex h-7 flex-1 items-center justify-center rounded-md text-xs font-medium transition-colors', on ? 'bg-accent text-white' : 'bg-panel text-ink-2 ring-1 ring-line hover:bg-hover')}
                    >
                      {weekdayShort(wd).slice(0, 2)}
                    </button>
                  );
                })}
              </div>
            )}
            {draft.freq === 'month' && (
              <fieldset className="space-y-1 text-[13px]">
                <legend className="sr-only">Day of the month</legend>
                <label className="flex h-7 items-center gap-2">
                  <input type="radio" name="month-mode" className="accent-accent" checked={draft.monthMode === 'day'} onChange={() => set({ monthMode: 'day' })} />
                  On day
                  <input
                    type="number"
                    min={1}
                    max={31}
                    inputMode="numeric"
                    aria-label="Day of month"
                    className={cn(fieldClass, 'w-14')}
                    value={draft.monthday}
                    onFocus={() => set({ monthMode: 'day' })}
                    onChange={(e) => set({ monthday: Number(e.target.value), monthMode: 'day' })}
                  />
                </label>
                <label className="flex h-7 items-center gap-2">
                  <input type="radio" name="month-mode" className="accent-accent" checked={draft.monthMode === 'last'} onChange={() => set({ monthMode: 'last' })} />
                  On the last day
                </label>
                <div className="flex h-7 items-center gap-2">
                  <input type="radio" name="month-mode" aria-label={`On the ${nthLabel} ${WEEKDAY_NAMES[draft.nth.weekday - 1]}`} className="accent-accent" checked={draft.monthMode === 'nth'} onChange={() => set({ monthMode: 'nth' })} />
                  <span aria-hidden>On the</span>
                  <select aria-label="Which week of the month" className={fieldClass} value={draft.nth.n} onFocus={() => set({ monthMode: 'nth' })} onChange={(e) => set({ monthMode: 'nth', nth: { ...draft.nth, n: Number(e.target.value) } })}>
                    {NTH_CHOICES.map((n) => (
                      <option key={n} value={n}>
                        {n === -1 ? 'last' : ORDINAL[n]}
                      </option>
                    ))}
                  </select>
                  <select aria-label="Weekday" className={cn(fieldClass, 'min-w-0')} value={draft.nth.weekday} onFocus={() => set({ monthMode: 'nth' })} onChange={(e) => set({ monthMode: 'nth', nth: { ...draft.nth, weekday: Number(e.target.value) } })}>
                    {weekOrder.map((wd) => (
                      <option key={wd} value={wd}>
                        {WEEKDAY_NAMES[wd - 1]}
                      </option>
                    ))}
                  </select>
                </div>
                {draft.monthMode === 'day' && draft.monthday >= 29 && <p className="pl-6 text-[11px] text-ink-4">Shorter months use their last day.</p>}
              </fieldset>
            )}
          </div>
        )}

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Create the next task</div>
          <Segmented
            value={draft.mode}
            onChange={(mode) => setDraft((d) => ({ ...d, mode }))}
            options={[
              { value: 'on_complete', label: 'When this one is done' },
              { value: 'on_schedule', label: 'On schedule' },
            ]}
          />
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Ends</div>
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              value={draft.end}
              onChange={(end) => setDraft((d) => ({ ...d, end }))}
              options={[
                { value: 'never', label: 'Never' },
                { value: 'until', label: 'On date' },
                { value: 'count', label: 'After' },
              ]}
            />
            {draft.end === 'until' && (
              <input type="date" aria-label="End date" className={fieldClass} value={draft.untilDay} min={day} onChange={(e) => e.target.value && setDraft((d) => ({ ...d, untilDay: e.target.value }))} />
            )}
            {draft.end === 'count' && (
              <span className="flex items-center gap-1.5 text-[13px] text-ink-2">
                <input
                  type="number"
                  min={1}
                  max={999}
                  inputMode="numeric"
                  aria-label="Number of times"
                  className={cn(fieldClass, 'w-16')}
                  value={draft.count}
                  onChange={(e) => setDraft((d) => ({ ...d, count: Number(e.target.value) }))}
                />
                times
              </span>
            )}
          </div>
        </div>

        <div className="rounded-lg bg-subtle px-2.5 py-2" aria-live="polite">
          <div className="text-[13px] font-medium text-ink">{describeRecurrence(rule)}</div>
          {dates.length ? (
            <div className="mt-0.5 text-xs text-ink-3">
              {start.isNew ? 'Starts ' : 'Next: '}
              {dates.map((iso) => previewLabel(iso, start.allDay, tz)).join(' · ')}
            </div>
          ) : (
            <div className="mt-0.5 text-xs text-ink-3">No more dates after this task.</div>
          )}
          {start.isNew && <div className="mt-1 text-[11px] text-ink-4">This task has no date, so it will be due on the first one.</div>}
          {draft.freq === 'week' && !draft.weekdays.length && <div className="mt-1 text-[11px] text-ink-4">Repeats on the same weekday as the task.</div>}
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-line px-3 py-2.5">
        {task.recurrence && (
          <Button
            variant="ghost"
            size="sm"
            className="text-danger hover:text-danger"
            icon={<Trash2 size={13} />}
            onClick={() => {
              onSave(recurrencePatch(null, task, today));
              onClose();
            }}
          >
            Remove
          </Button>
        )}
        <span className="flex-1" />
        <Button variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" size="sm" type="submit">
          {task.recurrence ? 'Save' : 'Repeat'}
        </Button>
      </div>
    </form>
  );
}

export function RecurrenceEditor({ task, tz, weekStart, onSave, children }: { task: DatedTask; tz: string; weekStart: number; onSave: (patch: TaskPatch) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="p-0" onClick={(e) => e.stopPropagation()}>
        {open && <EditorBody task={task} tz={tz} weekStart={weekStart} onSave={onSave} onClose={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}
