import { ChevronLeft, ChevronRight, Clock, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import {
  addDays,
  addMonths,
  allDayISO,
  dayKeyOf,
  eachDay,
  formatTaskDate,
  isoWeekday,
  monthShort,
  parseDayKey,
  startOfMonth,
  startOfWeek,
  todayKey,
  weekdayShort,
  zonedISO,
  zonedParts,
  type DayKey,
} from '../../lib/dates';
import { cn } from '../../lib/cn';
import { parseDateText } from '../../lib/nlp';

export type DateValue = { iso: string | null; allDay: boolean };

export function DatePicker({ value, onChange, tz, weekStart = 1, onClose, label }: { value: DateValue; onChange: (v: DateValue) => void; tz: string; weekStart?: number; onClose?: () => void; label?: string }) {
  const today = todayKey(tz);
  const selected = dayKeyOf(value.iso, value.allDay, tz);
  const [month, setMonth] = useState<DayKey>(startOfMonth(selected ?? today));
  const [text, setText] = useState('');
  const initialTime = value.iso && !value.allDay ? zonedParts(value.iso, tz) : null;
  const [time, setTime] = useState(initialTime ? `${String(initialTime.hour).padStart(2, '0')}:${String(initialTime.minute).padStart(2, '0')}` : '');
  const [showTime, setShowTime] = useState(!!initialTime);
  // The day the arrow keys move around the grid (a roving tab stop), and whether to focus it.
  const [cursor, setCursor] = useState<DayKey>(selected ?? today);
  const grid = useRef<HTMLDivElement>(null);
  const focusCursor = useRef(false);

  useEffect(() => {
    if (!focusCursor.current) return;
    focusCursor.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${cursor}"]`)?.focus();
  }, [cursor, month]);

  const moveCursor = (to: DayKey) => {
    const day = grid.current?.querySelector<HTMLButtonElement>(`[data-day="${to}"]`);
    // Same day already rendered (ArrowDown from the text box): React would bail out of the
    // update and the effect would never run, so focus it now.
    if (to === cursor && day && to.slice(0, 7) === month.slice(0, 7)) return day.focus();
    focusCursor.current = true;
    setCursor(to);
    if (to.slice(0, 7) !== month.slice(0, 7)) setMonth(startOfMonth(to));
  };

  const onGridKey = (e: KeyboardEvent) => {
    const step: Record<string, () => DayKey> = {
      ArrowLeft: () => addDays(cursor, -1),
      ArrowRight: () => addDays(cursor, 1),
      ArrowUp: () => addDays(cursor, -7),
      ArrowDown: () => addDays(cursor, 7),
      Home: () => startOfWeek(cursor, weekStart),
      End: () => addDays(startOfWeek(cursor, weekStart), 6),
      PageUp: () => addMonths(cursor, -1),
      PageDown: () => addMonths(cursor, 1),
    };
    const next = step[e.key];
    if (!next) return;
    e.preventDefault();
    moveCursor(next());
  };

  const days = useMemo(() => {
    const first = startOfWeek(month, weekStart);
    return eachDay(first, addDays(first, 41));
  }, [month, weekStart]);

  const commit = (day: DayKey | null, t = showTime ? time : '') => {
    if (!day) return onChange({ iso: null, allDay: true });
    if (t) {
      const [h, m] = t.split(':').map(Number);
      onChange({ iso: zonedISO(day, h ?? 9, m ?? 0, tz), allDay: false });
    } else onChange({ iso: allDayISO(day), allDay: true });
  };

  const parsed = text.trim() ? parseDateText(text, tz) : null;
  // Saturday, or today when it is already the weekend.
  const weekend = isoWeekday(today) >= 6 ? today : addDays(today, 6 - isoWeekday(today));
  const quick: [string, DayKey][] = [
    ['Today', today],
    ['Tomorrow', addDays(today, 1)],
    ['This weekend', weekend],
    ['Next week', addDays(startOfWeek(today, weekStart), 7)],
    ['In 2 weeks', addDays(today, 14)],
  ];
  const { y, m } = parseDayKey(month);
  // One Tab stop in the grid: the cursor when it is on screen, else the 1st of the month.
  const tabStop = days.includes(cursor) ? cursor : month;

  return (
    <div className="flex w-[300px] flex-col sm:w-[460px] sm:flex-row">
      <div className="border-b border-line p-1.5 sm:w-[150px] sm:border-r sm:border-b-0">
        {label && <div className="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{label}</div>}
        <div className="flex flex-wrap gap-0.5 sm:flex-col">
          {quick.map(([name, day]) => (
            <button key={name} className="flex h-7 items-center justify-between gap-3 rounded-md px-2 text-left text-[13px] hover:bg-hover" onClick={() => { commit(day); onClose?.(); }}>
              {name}
              <span className="hidden text-xs text-ink-4 sm:inline">{weekdayShort(isoWeekday(day))}</span>
            </button>
          ))}
          {value.iso && (
            <button className="flex h-7 items-center gap-1.5 rounded-md px-2 text-left text-[13px] text-danger hover:bg-danger-soft" onClick={() => { commit(null); onClose?.(); }}>
              <X size={13} /> Clear
            </button>
          )}
        </div>
      </div>
      <div className="flex-1 p-3">
        <input
          autoFocus
          className="mb-2 h-8 w-full rounded-lg border border-line bg-panel px-2.5 text-[13px] outline-none placeholder:text-ink-4 focus:border-accent"
          placeholder="Type a date: next fri 3pm"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && parsed) {
              onChange(parsed);
              onClose?.();
            }
            if (e.key === 'ArrowDown' && !parsed) {
              e.preventDefault();
              moveCursor(cursor);
            }
          }}
        />
        {parsed && <div className="-mt-1 mb-2 px-1 text-xs text-accent-ink">↵ {formatTaskDate(parsed.iso, parsed.allDay, tz)}</div>}
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[13px] font-semibold">
            {monthShort(m)} {y}
          </span>
          <span className="flex">
            <button aria-label="Previous month" className="rounded p-1 text-ink-3 hover:bg-hover" onClick={() => setMonth(addMonths(month, -1))}>
              <ChevronLeft size={15} />
            </button>
            <button className="rounded px-1.5 text-xs text-ink-3 hover:bg-hover" onClick={() => setMonth(startOfMonth(today))}>
              Today
            </button>
            <button aria-label="Next month" className="rounded p-1 text-ink-3 hover:bg-hover" onClick={() => setMonth(addMonths(month, 1))}>
              <ChevronRight size={15} />
            </button>
          </span>
        </div>
        <div className="grid grid-cols-7 text-center text-[11px] text-ink-4">
          {days.slice(0, 7).map((d) => (
            <div key={d} className="py-1">
              {weekdayShort(isoWeekday(d)).slice(0, 2)}
            </div>
          ))}
        </div>
        <div ref={grid} role="group" aria-label={`${monthShort(m)} ${y}`} className="grid grid-cols-7 gap-y-0.5" onKeyDown={onGridKey}>
          {days.map((d) => {
            const inMonth = d.slice(0, 7) === month.slice(0, 7);
            const isSel = d === selected;
            const { y: dy, m: dm, d: dd } = parseDayKey(d);
            return (
              <button
                key={d}
                type="button"
                data-day={d}
                tabIndex={d === tabStop ? 0 : -1}
                aria-label={`${weekdayShort(isoWeekday(d))} ${monthShort(dm)} ${dd}, ${dy}`}
                aria-pressed={isSel}
                onFocus={() => setCursor(d)}
                onClick={() => {
                  commit(d);
                  if (!showTime) onClose?.();
                }}
                className={cn(
                  'mx-auto flex size-8 items-center justify-center rounded-lg text-[13px] focus-visible:outline-offset-0',
                  isSel ? 'bg-accent font-semibold text-white' : d === today ? 'font-semibold text-accent ring-1 ring-accent/40' : inMonth ? 'text-ink hover:bg-hover' : 'text-ink-4 hover:bg-hover',
                )}
              >
                {parseDayKey(d).d}
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex items-center gap-2 border-t border-line pt-2">
          {showTime ? (
            <>
              <Clock size={14} className="text-ink-3" />
              <input
                type="time"
                className="h-7 rounded-md border border-line bg-panel px-1.5 text-[13px]"
                value={time}
                onChange={(e) => {
                  setTime(e.target.value);
                  commit(selected ?? today, e.target.value);
                }}
              />
              <button className="text-xs text-ink-3 hover:text-ink" onClick={() => { setShowTime(false); setTime(''); commit(selected ?? today, ''); }}>
                Remove time
              </button>
            </>
          ) : (
            <button className="flex items-center gap-1.5 text-xs text-ink-3 hover:text-ink" onClick={() => { setShowTime(true); setTime('09:00'); commit(selected ?? today, '09:00'); }}>
              <Clock size={13} /> Add a time
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
