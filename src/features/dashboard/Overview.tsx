/**
 * The Overview tab: a dashboard every space, folder, list and Everything gets with no setup. Built
 * from the tasks the page already holds (kept live by realtime), plus one RPC for due dates that
 * were pushed back, which feeds the health chip.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BarChart3 } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';

import { memberName, type EngineContext } from '../../engine/context';
import { formatDayKey, formatMinutes } from '../../lib/dates';
import { cn } from '../../lib/cn';
import { supabase } from '../../lib/supabase';
import type { StatusCategory, TaskRow } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { EmptyState, Spinner } from '../../ui/misc';
import { computeOverview, HEALTH_RULE, SLIP_DAYS, UNASSIGNED, type HealthLevel, type QuickFilter } from './logic';

const CATEGORIES: { key: StatusCategory; label: string; bar: string }[] = [
  { key: 'todo', label: 'To do', bar: 'bg-ink-4' },
  { key: 'active', label: 'In progress', bar: 'bg-accent' },
  { key: 'done', label: 'Done', bar: 'bg-ok' },
  { key: 'closed', label: 'Closed', bar: 'bg-ok/50' },
];

const HEALTH: Record<HealthLevel, { label: string; className: string }> = {
  on_track: { label: 'On track', className: 'bg-ok-soft text-ok' },
  at_risk: { label: 'At risk', className: 'bg-warn-soft text-warn' },
  off_track: { label: 'Off track', className: 'bg-danger-soft text-danger' },
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function useSlipped(listIds: readonly string[], tasks: readonly TaskRow[]) {
  const sorted = useMemo(() => [...listIds].sort(), [listIds]);
  // Changes whenever a due date does (here or from a teammate via realtime), so a push-back shows at once.
  const dueSig = useMemo(() => tasks.reduce((s, t) => s + (t.due_at ? Date.parse(t.due_at) / 60_000 : 0), 0), [tasks]);
  return useQuery({
    queryKey: ['slippedTasks', sorted.join(','), dueSig],
    placeholderData: keepPreviousData,
    enabled: sorted.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('slipped_task_ids', { p_list_ids: sorted, p_days: SLIP_DAYS });
      if (error) throw error;
      return new Set(data);
    },
    staleTime: 60_000,
  });
}

function Card({ title, id, className, children, aside }: { title: string; id: string; className?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section aria-labelledby={id} className={cn('min-w-0 rounded-xl border border-line bg-panel p-4 shadow-card', className)}>
      <div className="mb-3 flex items-center gap-2">
        <h2 id={id} className="text-[13px] font-semibold">
          {title}
        </h2>
        <div className="flex-1" />
        {aside}
      </div>
      {children}
    </section>
  );
}

function Stat({ label, hint, value, tone, onClick }: { label: string; hint: string; value: number; tone: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={`${label}: ${value}. ${hint}`}
      className="flex min-w-0 flex-col items-start rounded-lg bg-subtle px-2.5 py-2 text-left transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
    >
      <span className={cn('text-xl leading-7 font-semibold tabular-nums', value ? tone : 'text-ink-4')}>{value}</span>
      <span className="truncate text-[11px] text-ink-3">{label}</span>
    </button>
  );
}

/** A horizontal bar with a label and count; `of` sets the full width. */
function BarRow({ label, value, of, color, icon }: { label: string; value: number; of: number; color?: string | null; icon?: ReactNode }) {
  return (
    <li className="flex items-center gap-2 text-[13px]">
      <span className="flex w-28 min-w-0 shrink-0 items-center gap-1.5 sm:w-32">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
        {value > 0 && <span className={cn('block h-full rounded-full', !color && 'bg-ink-4')} style={{ width: `${Math.max(4, (value / Math.max(1, of)) * 100)}%`, background: color ?? undefined }} />}
      </span>
      <span className="shrink-0 text-right text-xs text-ink-3 tabular-nums">{value}</span>
    </li>
  );
}

export default function Overview({ tasks, ctx, listIds, loading, onFilter }: { tasks: TaskRow[]; ctx: EngineContext; listIds: string[]; loading: boolean; onFilter: (key: QuickFilter) => void }) {
  const slipped = useSlipped(listIds, tasks);
  const o = useMemo(() => computeOverview(tasks, ctx, slipped.data), [tasks, ctx, slipped.data]);

  if (loading && !tasks.length) return <div className="flex h-40 items-center justify-center"><Spinner /></div>;
  if (!o.total) {
    return (
      <EmptyState icon={<BarChart3 size={20} />} title="Nothing to report yet">
        Add tasks and this overview fills in on its own: progress, due dates, who is working on what and how much gets done each week.
      </EmptyState>
    );
  }

  const health = HEALTH[o.health.level];
  const busiest = Math.max(1, ...o.people.map((p) => p.open));
  const bestWeek = Math.max(1, ...o.weeks.map((w) => w.count));
  const doneInWeeks = o.weeks.reduce((s, w) => s + w.count, 0);
  const topPriority = Math.max(1, ...o.priorities.map((p) => p.count));

  return (
    <div className="h-full overflow-y-auto" data-testid="overview">
      <div className="mx-auto grid max-w-6xl gap-3 p-3 md:grid-cols-2 md:p-4 xl:grid-cols-3">
        <Card title="Progress" id="ov-progress" className="md:col-span-2 xl:col-span-2">
          <div className="mb-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold tabular-nums">{o.percentDone}%</span>
            <span className="text-[13px] text-ink-3">done · {plural(o.total, 'task')}</span>
          </div>
          <div
            role="img"
            aria-label={`${o.percentDone}% done. ${CATEGORIES.map((c) => `${c.label}: ${o.byCategory[c.key]}`).join(', ')}.`}
            className="flex h-3 w-full overflow-hidden rounded-full bg-muted"
          >
            {CATEGORIES.map((c) => (o.byCategory[c.key] ? <span key={c.key} className={c.bar} style={{ width: `${(o.byCategory[c.key] / o.total) * 100}%` }} /> : null))}
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-3" aria-hidden>
            {CATEGORIES.map((c) => (
              <li key={c.key} className="flex items-center gap-1.5">
                <span className={cn('size-2 rounded-full', c.bar)} />
                {c.label} <span className="text-ink-2 tabular-nums">{o.byCategory[c.key]}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Project health" id="ov-health" aside={<span data-testid="health-chip" className={cn('rounded-full px-2 py-0.5 text-xs font-medium', health.className)}>{health.label}</span>}>
          <ul className="space-y-1 text-[13px] text-ink-2">
            {/* Without the history the "nothing pushed back" sentence would be a guess. */}
            {o.health.reasons.slice(0, slipped.isError ? 1 : undefined).map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          {slipped.isError && <p className="mt-1 text-xs text-ink-3">Due date history could not be loaded, so pushed-back dates are not counted.</p>}
          <p className="mt-2 text-xs text-ink-3">{HEALTH_RULE}</p>
        </Card>

        <Card title="Due dates" id="ov-due" className="md:col-span-2 xl:col-span-1">
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Overdue" hint="Show them in the List view" value={o.counts.overdue} tone="text-danger" onClick={() => onFilter('overdue')} />
            <Stat label="Due this week" hint="Show them in the List view" value={o.counts.due_this_week} tone="text-accent" onClick={() => onFilter('due_this_week')} />
            <Stat label="No due date" hint="Show them in the List view" value={o.counts.no_due_date} tone="text-ink" onClick={() => onFilter('no_due_date')} />
            <Stat label="Unassigned" hint="Show them in the List view" value={o.counts.unassigned} tone="text-warn" onClick={() => onFilter('unassigned')} />
          </div>
          <p className="mt-2 text-xs text-ink-3">Open tasks only. Select a number to see those tasks.</p>
        </Card>

        <Card title="Tasks per person" id="ov-people">
          {o.people.length === 0 ? (
            <p className="text-[13px] text-ink-4">No open tasks.</p>
          ) : (
            <ul className="space-y-2">
              {o.people.map((p) => {
                const name = p.id === UNASSIGNED ? 'Unassigned' : memberName(ctx, p.id);
                const person = ctx.members.get(p.id);
                return (
                  <li key={p.id} className="flex items-center gap-2 text-[13px]" aria-label={`${name}: ${plural(p.open, 'open task')}, ${p.overdue} overdue`}>
                    <span className="flex w-28 min-w-0 shrink-0 items-center gap-1.5 sm:w-32" aria-hidden>
                      {p.id === UNASSIGNED ? <span className="size-5 shrink-0 rounded-full border border-dashed border-line-strong" /> : <Avatar person={person ? { ...person, display_name: name } : { id: p.id, display_name: name }} size="sm" tooltip={false} />}
                      <span className="truncate">{name}</span>
                    </span>
                    <span className="flex h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                      <span className="block h-full bg-danger" style={{ width: `${(p.overdue / busiest) * 100}%` }} />
                      <span className="block h-full bg-accent" style={{ width: `${((p.open - p.overdue) / busiest) * 100}%` }} />
                    </span>
                    <span className="shrink-0 text-xs text-ink-3 tabular-nums" aria-hidden>
                      {p.open}
                      {p.overdue > 0 && <span className="text-danger"> · {p.overdue} late</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title="Completed per week" id="ov-weeks" aside={<span className="text-xs text-ink-3">{plural(doneInWeeks, 'task')} in 8 weeks</span>}>
          <ol className="flex h-36 items-end gap-1.5" aria-label="Tasks completed each week, oldest first">
            {o.weeks.map((w, i) => {
              const label = formatDayKey(w.start);
              return (
                <li key={w.start} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" aria-label={`Week of ${label}: ${plural(w.count, 'task')} completed`}>
                  {/* pt-4 keeps room for the count above the tallest bar, so every week label stays on one line. */}
                  <span className="flex min-h-0 w-full flex-1 items-end justify-center pt-4" aria-hidden>
                    <span className={cn('relative w-full max-w-8 rounded-t', i === o.weeks.length - 1 ? 'bg-accent' : 'bg-accent/60')} style={{ height: `${Math.max(w.count ? 6 : 2, (w.count / bestWeek) * 100)}%`, opacity: w.count ? 1 : 0.35 }}>
                      {w.count > 0 && <span className="absolute inset-x-0 -top-4 text-center text-[11px] text-ink-3 tabular-nums">{w.count}</span>}
                    </span>
                  </span>
                  <span className="w-full truncate text-center text-[10px] text-ink-4" aria-hidden>{label}</span>
                </li>
              );
            })}
          </ol>
        </Card>

        <Card title="Time tracked" id="ov-time">
          {o.time.trackedMin === 0 && o.time.estimateMin === 0 ? (
            <p className="text-[13px] text-ink-4">No time tracked or estimated yet.</p>
          ) : (
            <>
              <div className="mb-2 flex items-baseline gap-2">
                <span className="text-2xl font-semibold tabular-nums">{formatMinutes(o.time.trackedMin)}</span>
                <span className="text-[13px] text-ink-3">{o.time.estimateMin ? `of ${formatMinutes(o.time.estimateMin)} estimated` : 'tracked, nothing estimated'}</span>
              </div>
              {o.time.estimateMin > 0 && (
                <div
                  role="img"
                  aria-label={`${Math.round((o.time.trackedMin / o.time.estimateMin) * 100)}% of the estimate used`}
                  className="h-3 w-full overflow-hidden rounded-full bg-muted"
                >
                  <span className={cn('block h-full rounded-full', o.time.trackedMin > o.time.estimateMin ? 'bg-danger' : 'bg-accent')} style={{ width: `${Math.min(100, (o.time.trackedMin / o.time.estimateMin) * 100)}%` }} />
                </div>
              )}
              <p className="mt-2 text-xs text-ink-3">{o.time.overEstimate ? `${plural(o.time.overEstimate, 'task')} went over the estimate.` : 'No task has gone over its estimate.'}</p>
            </>
          )}
        </Card>

        <Card title="Open tasks by priority" id="ov-priority">
          <ul className="space-y-2">
            {o.priorities.map((p) => (
              <BarRow key={p.value} label={p.label} value={p.count} of={topPriority} color={p.color} icon={<span className="size-2 shrink-0 rounded-full" style={{ background: p.color ?? 'var(--ink-4)' }} />} />
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
