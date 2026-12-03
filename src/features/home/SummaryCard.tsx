/**
 * The at-a-glance card: overdue, due today and this week, and a strip of the next seven days whose
 * selected day lists what is due.
 */
import { useState } from 'react';

import { cn } from '../../lib/cn';
import { formatTime } from '../../lib/dates';
import { useFieldEnv } from '../fields/env';
import { StatusIcon } from '../fields/pickers';
import type { AgendaDay, SectionKey, Summary } from './myWork';

const DAY_LIMIT = 5;

function Stat({ label, value, tone, onClick }: { label: string; value: number; tone: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      disabled={!value}
      className="flex min-w-0 flex-col items-start rounded-lg bg-subtle px-2.5 py-2 text-left transition-colors enabled:hover:bg-hover disabled:cursor-default"
    >
      <span className={cn('text-xl leading-7 font-semibold tabular-nums', value ? tone : 'text-ink-4')}>{value}</span>
      <span className="truncate text-[11px] text-ink-3">{label}</span>
    </button>
  );
}

export function SummaryCard({ summary, days, loading, now, onJump, onOpen }: { summary: Summary; days: AgendaDay[]; loading: boolean; now: Date; onJump: (key: SectionKey) => void; onOpen: (id: string) => void }) {
  const env = useFieldEnv();
  const [picked, setPicked] = useState<string | null>(null);
  const day = days.find((d) => d.key === picked) ?? days[0];
  const busiest = Math.max(1, ...days.map((d) => d.tasks.length));

  return (
    <section aria-labelledby="home-summary-title" className="rounded-xl border border-line bg-panel p-4 shadow-card">
      <h2 id="home-summary-title" className="mb-3 text-[13px] font-semibold">
        At a glance
      </h2>
      <div className={cn('grid grid-cols-3 gap-2', loading && 'animate-pulse')}>
        <Stat label="Overdue" value={summary.overdue} tone="text-danger" onClick={() => onJump('overdue')} />
        <Stat label="Due today" value={summary.today} tone="text-warn" onClick={() => onJump('today')} />
        <Stat label="This week" value={summary.thisWeek} tone="text-accent" onClick={() => onJump('next7')} />
      </div>

      <div className="mt-4">
        <h3 className="mb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Next 7 days</h3>
        <div className="grid grid-cols-7 gap-1">
          {days.map((d) => {
            const selected = d.key === day?.key;
            const n = d.tasks.length;
            return (
              <button
                key={d.key}
                aria-pressed={selected}
                aria-label={`${d.weekdayLong}, ${d.label}: ${n ? `${n} ${n === 1 ? 'task' : 'tasks'} due` : 'nothing due'}`}
                onClick={() => setPicked(d.key)}
                className={cn('flex flex-col items-center gap-0.5 rounded-lg pt-1.5 pb-2 transition-colors', selected ? 'bg-accent-soft' : 'hover:bg-hover')}
              >
                <span className={cn('text-[10px] font-medium uppercase', selected ? 'text-accent-ink' : 'text-ink-4')}>{d.weekday}</span>
                <span className={cn('flex size-6 items-center justify-center rounded-full text-[13px] font-semibold tabular-nums', d.isToday ? 'bg-accent text-white' : selected ? 'text-accent-ink' : 'text-ink')}>{d.date}</span>
                {/* Load bar: how full the day is relative to the busiest day ahead. */}
                <span className="mt-0.5 h-1 w-5 overflow-hidden rounded-full bg-muted" aria-hidden>
                  {n > 0 && <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.max(25, (n / busiest) * 100)}%` }} />}
                </span>
              </button>
            );
          })}
        </div>

        {day && (
          // Polite: picking a day on the strip announces what is due without moving focus.
          <div className="mt-3" aria-live="polite">
            <div className="mb-1 text-xs text-ink-3">
              {day.isToday ? 'Today' : day.weekdayLong}, {day.label}
            </div>
            {day.tasks.length === 0 ? (
              <p className="py-1 text-[13px] text-ink-4">{loading ? 'Loading…' : 'Nothing due.'}</p>
            ) : (
              <ul className="space-y-px">
                {day.tasks.slice(0, DAY_LIMIT).map((t) => (
                  <li key={t.id}>
                    <button onClick={() => onOpen(t.id)} className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-[13px] transition-colors hover:bg-hover">
                      <StatusIcon status={env.statusById.get(t.status_id ?? '')} size={13} />
                      <span className="min-w-0 flex-1 truncate">{t.title || 'Untitled'}</span>
                      {!t.due_all_day && t.due_at && (
                        <span className={cn('shrink-0 text-xs tabular-nums', new Date(t.due_at).getTime() < now.getTime() ? 'text-danger' : 'text-ink-4')}>{formatTime(t.due_at, env.tz)}</span>
                      )}
                    </button>
                  </li>
                ))}
                {day.tasks.length > DAY_LIMIT && (
                  <li>
                    <button onClick={() => onJump(day.isToday ? 'today' : 'next7')} className="rounded px-1.5 pt-1 text-xs text-ink-3 hover:text-ink hover:underline">
                      +{day.tasks.length - DAY_LIMIT} more
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
