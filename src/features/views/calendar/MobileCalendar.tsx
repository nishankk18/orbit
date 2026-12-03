/**
 * The calendar on a phone: a compact grid with a coloured dot per task (status colour), and the
 * tapped day's agenda underneath. Swipe the grid sideways to change month or week.
 */
import { Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import { addDays, isoWeekday, parseDayKey, type DayKey } from '../../../lib/dates';
import { cn } from '../../../lib/cn';
import { useFieldEnv } from '../../fields/env';
import { InlineAdd } from '../common';
import { itemsOnDay, type CalItem } from './items';
import { longDayLabel, sameMonth } from './layout';
import { AgendaRow, createDefaults, statusColor, useCal } from './parts';

const WEEKDAY_INITIALS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MAX_DOTS = 3;

type Props = {
  weeks: DayKey[][];
  /** The month being shown, for dimming the days around it; null in week mode. */
  anchor: DayKey | null;
  items: CalItem[];
  selected: DayKey;
  onSelect: (day: DayKey) => void;
  onSwipe: (dir: -1 | 1) => void;
};

export function MobileCalendar({ weeks, anchor, items, selected, onSelect, onSwipe }: Props) {
  const cal = useCal();
  const env = useFieldEnv();
  const [adding, setAdding] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const cols = weeks[0]?.length ?? 7;

  const dots = useMemo(() => {
    const out = new Map<DayKey, { colors: string[]; count: number }>();
    const first = weeks[0]?.[0];
    const last = weeks[weeks.length - 1]?.[weeks[weeks.length - 1]!.length - 1];
    if (!first || !last) return out;
    for (const it of items) {
      const to = it.p.end < last ? it.p.end : last;
      for (let d = it.p.start > first ? it.p.start : first; d <= to; d = addDays(d, 1)) {
        let entry = out.get(d);
        if (!entry) out.set(d, (entry = { colors: [], count: 0 }));
        entry.count++;
        if (entry.colors.length < MAX_DOTS) entry.colors.push(statusColor(env, it.task));
      }
    }
    return out;
  }, [items, weeks, env]);

  const agenda = useMemo(() => itemsOnDay(items, selected), [items, selected]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div
        className="border-b border-line px-1 pb-1"
        onTouchStart={(e) => {
          const t = e.touches[0];
          touch.current = t ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchEnd={(e) => {
          const start = touch.current;
          const t = e.changedTouches[0];
          touch.current = null;
          if (!start || !t) return;
          const dx = t.clientX - start.x;
          const dy = t.clientY - start.y;
          if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx < 0 ? 1 : -1);
        }}
      >
        <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-hidden>
          {(weeks[0] ?? []).map((d) => (
            <div key={d} className="py-1.5 text-center text-[11px] font-medium text-ink-4">
              {WEEKDAY_INITIALS[isoWeekday(d) - 1]}
            </div>
          ))}
        </div>
        {weeks.map((days, w) => (
          <div key={days[0] ?? w} className="grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {days.map((d) => {
              const info = dots.get(d);
              const isSelected = d === selected;
              const isToday = d === cal.today;
              const inMonth = anchor ? sameMonth(d, anchor) : true;
              const count = info?.count ?? 0;
              return (
                <button
                  key={d}
                  type="button"
                  data-day={d}
                  onClick={() => {
                    setAdding(false);
                    onSelect(d);
                  }}
                  aria-pressed={isSelected}
                  aria-current={isToday ? 'date' : undefined}
                  aria-label={`${longDayLabel(d)}${isToday ? ', today' : ''}, ${count ? `${count} task${count === 1 ? '' : 's'}` : 'no tasks'}`}
                  className="flex h-12 flex-col items-center gap-1 rounded-lg pt-1"
                >
                  <span
                    className={cn(
                      'flex size-7 items-center justify-center rounded-full text-[13px] tabular-nums',
                      isSelected ? 'bg-accent font-semibold text-white' : isToday ? 'font-semibold text-accent-ink ring-1 ring-accent' : inMonth ? 'text-ink' : 'text-ink-4',
                    )}
                  >
                    {parseDayKey(d).d}
                  </span>
                  <span className="flex h-1.5 items-center gap-0.5" aria-hidden>
                    {info?.colors.map((c, i) => <span key={i} className="size-1.5 rounded-full" style={{ background: c }} />)}
                    {count > MAX_DOTS && <span className="size-1 rounded-full bg-ink-4" />}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <section aria-label={`Tasks on ${longDayLabel(selected)}`} className="px-2 pt-3 pb-24">
        {/* min-h-7 keeps the row as tall as the Add button, which hides while the input is open. */}
        <div className="mb-1 flex min-h-7 items-center gap-2 px-1.5">
          <h3 className="truncate text-[13px] font-semibold">{selected === cal.today ? `Today · ${longDayLabel(selected)}` : longDayLabel(selected)}</h3>
          <span className="text-xs text-ink-4">{agenda.length}</span>
          <div className="flex-1" />
          {cal.createIn && !adding && (
            <button type="button" onClick={() => setAdding(true)} className="flex h-7 items-center gap-1 rounded-md px-2 text-[13px] text-ink-3 hover:bg-hover hover:text-ink">
              <Plus size={14} /> Add
            </button>
          )}
        </div>
        {agenda.length ? (
          <div role="group" aria-label="Agenda">
            {agenda.map((it) => (
              <AgendaRow key={it.task.id} item={it} day={selected} menu={false} />
            ))}
          </div>
        ) : (
          !adding && <div className="px-2 py-8 text-center text-[13px] text-ink-3">Nothing scheduled{cal.createIn ? '. Tap Add to plan something.' : '.'}</div>
        )}
        {/* After the rows, so new tasks appear above it and closing it (a tap on a task blurs it)
            moves nothing the tap is on: above them it pulled the rows away before the click landed. */}
        {adding && cal.createIn && (
          <div className="mt-1 px-1">
            <InlineAdd listId={cal.createIn} defaults={createDefaults(cal.field, selected, null, cal.tz)} rankAfterKey={cal.lastRank()} onDone={() => setAdding(false)} placeholder="Task name, then Enter" />
          </div>
        )}
      </section>
    </div>
  );
}
