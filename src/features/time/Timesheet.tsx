/**
 * Timesheet: my time for a week, day by day with totals, and a CSV export of the entries shown.
 * Owners and admins can look at anyone (or everyone) and pick any date range.
 */
import { ChevronLeft, ChevronRight, CircleDollarSign, Download, Timer, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { deleteEntry, SHEET_LIMIT, useNow, useTimesheet, type SheetEntry } from '../../data/time';
import { useWs } from '../../data/workspace';
import { addDays, diffDays, eachDay, formatDayKey, startOfWeek, todayKey, zonedISO, type DayKey } from '../../lib/dates';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { useUi } from '../../stores/ui';
import { Avatar } from '../../ui/Avatar';
import { Button, IconButton } from '../../ui/Button';
import { Input } from '../../ui/Input';
import { EmptyState, Spinner } from '../../ui/misc';
import { useFieldEnv } from '../fields/env';
import { formatTaskRef, useOpenTask } from '../task/open';
import { bucketByDay, entryMinutes, formatClock, formatTotal, toCsv } from './model';

const MAX_RANGE_DAYS = 366;

export default function Timesheet() {
  const { workspace } = useWs();
  const env = useFieldEnv();
  const sidebarCollapsed = useUi((s) => s.sidebarCollapsed);
  const admin = env.role === 'owner' || env.role === 'admin';
  const today = todayKey(env.tz);
  const [from, setFrom] = useState<DayKey>(() => startOfWeek(today, env.weekStart));
  const [to, setTo] = useState<DayKey>(() => addDays(startOfWeek(today, env.weekStart), 6));
  const [person, setPerson] = useState(env.me);

  const span = diffDays(to, from) + 1;
  const validRange = span >= 1 && span <= MAX_RANGE_DAYS;
  const fromISO = zonedISO(from, 0, 0, env.tz);
  const toISO = zonedISO(addDays(to, 1), 0, 0, env.tz);
  const sheet = useTimesheet(workspace.id, fromISO, toISO, person);
  const entries = useMemo(() => (validRange ? (sheet.data ?? []) : []), [sheet.data, validRange]);
  const now = useNow(entries.some((e) => !e.ended_at));
  const days = useMemo(() => (validRange ? eachDay(from, to) : []), [from, to, validRange]);
  const model = useMemo(() => bucketByDay(entries, days, env.tz, now), [entries, days, env.tz, now]);
  // A week shows every day, zeros included; a long range only the days with time.
  const shownDays = span <= 14 ? model.days : model.days.filter((d) => d.entries.length);

  useEffect(() => {
    document.title = `Timesheet · ${workspace.name} · Orbit`;
    return () => {
      document.title = `${workspace.name} · Orbit`;
    };
  }, [workspace.name]);

  function shift(dir: 1 | -1) {
    setFrom(addDays(from, dir * span));
    setTo(addDays(to, dir * span));
  }
  function thisWeek() {
    const start = startOfWeek(today, env.weekStart);
    setFrom(start);
    setTo(addDays(start, 6));
  }

  const nameOf = (id: string) => env.peopleById.get(id)?.display_name ?? 'Former member';
  const listName = (id: string | undefined) => (id ? (env.tree.byId.get(id)?.name ?? '') : '');

  function exportCsv() {
    try {
      const csv = toCsv(
        entries.map((e) => ({
          person: nameOf(e.user_id),
          taskRef: e.task ? formatTaskRef(env.prefix, e.task.number) : '',
          task: e.task?.title ?? 'Task you cannot see',
          list: listName(e.task?.list_id),
          started_at: e.started_at,
          ended_at: e.ended_at,
          minutes: entryMinutes(e, now),
          billable: e.billable,
          note: e.note,
        })),
        env.tz,
      );
      const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `timesheet-${person === 'all' ? 'everyone' : nameOf(person).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${from}-to-${to}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success(`Exported ${entries.length.toLocaleString()} ${entries.length === 1 ? 'entry' : 'entries'}`);
    } catch (e) {
      toast.error(errorMessage(e, 'Could not export the timesheet.'));
    }
  }

  const isThisWeek = from === startOfWeek(today, env.weekStart) && span === 7;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line py-3 pr-4 pl-12 md:pr-6', !sidebarCollapsed && 'md:pl-6')}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Timer size={17} className="shrink-0 text-ink-3" />
          <h1 className="text-lg font-semibold tracking-tight">Timesheet</h1>
        </div>
        <Button size="sm" icon={<Download size={14} />} onClick={exportCsv} disabled={!entries.length}>
          Export CSV
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl space-y-4 px-4 py-4 md:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <IconButton label="Previous period" onClick={() => shift(-1)} disabled={!validRange}>
                <ChevronLeft size={16} />
              </IconButton>
              <IconButton label="Next period" onClick={() => shift(1)} disabled={!validRange}>
                <ChevronRight size={16} />
              </IconButton>
              <Button size="sm" variant="ghost" onClick={thisWeek} disabled={isThisWeek}>
                This week
              </Button>
            </div>
            {admin ? (
              <div className="flex items-center gap-1.5 text-[13px] text-ink-3">
                <Input type="date" aria-label="From" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className="h-7 w-[9.5rem]" />
                <span aria-hidden>–</span>
                <Input type="date" aria-label="To" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} className="h-7 w-[9.5rem]" />
              </div>
            ) : (
              <span className="text-[13px] font-medium text-ink-2">
                {formatDayKey(from)} – {formatDayKey(to, { year: true })}
              </span>
            )}
            {admin && (
              <select
                aria-label="Person"
                value={person}
                onChange={(e) => setPerson(e.target.value)}
                className="h-7 max-w-full rounded-md border border-line bg-panel px-2 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 sm:ml-auto"
              >
                <option value={env.me}>Me</option>
                <option value="all">Everyone</option>
                {env.people
                  .filter((p) => p.id !== env.me)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.display_name}
                    </option>
                  ))}
              </select>
            )}
          </div>

          {!validRange ? (
            <EmptyState icon={<TriangleAlert size={20} />} title="Pick a shorter range" action={<Button onClick={thisWeek}>Show this week</Button>}>
              The start date must be on or before the end date, and the range at most a year.
            </EmptyState>
          ) : sheet.isLoading ? (
            <div className="flex h-40 items-center justify-center" aria-busy="true">
              <Spinner />
            </div>
          ) : sheet.error ? (
            <EmptyState icon={<TriangleAlert size={20} />} title="Could not load the timesheet" action={<Button onClick={() => void sheet.refetch()}>Try again</Button>}>
              {errorMessage(sheet.error)}
            </EmptyState>
          ) : (
            <>
              <dl className="grid grid-cols-3 gap-2" aria-label="Totals">
                <Stat label="Total" value={formatTotal(model.total)} />
                <Stat label="Billable" value={formatTotal(model.billable)} />
                <Stat label="Non-billable" value={formatTotal(model.total - model.billable)} />
              </dl>
              {entries.length >= SHEET_LIMIT && (
                <p className="rounded-lg bg-subtle px-3 py-2 text-xs text-ink-3">Showing the first {SHEET_LIMIT.toLocaleString()} entries. Pick a shorter range to see them all.</p>
              )}
              {!entries.length && span > 14 ? (
                <EmptyState icon={<Timer size={20} />} title="No time tracked">
                  Nothing was tracked in this range.
                </EmptyState>
              ) : (
                <div className="space-y-3">
                  {!entries.length && <p className="text-[13px] text-ink-3">No time tracked {isThisWeek ? 'this week' : 'in this period'} yet. Start a timer from any task, or add time on its Time section.</p>}
                  {shownDays.map((d) => (
                    <section key={d.day} aria-label={formatDayKey(d.day, { weekday: true })} className="overflow-hidden rounded-xl border border-line bg-panel">
                      <div className={cn('flex items-center gap-2 px-3 py-2 text-[13px]', d.entries.length > 0 && 'border-b border-line bg-subtle/60')}>
                        <span className={cn('font-medium', d.day === today ? 'text-accent-ink' : 'text-ink')}>{formatDayKey(d.day, { weekday: true })}</span>
                        {d.day === today && <span className="text-xs text-ink-4">Today</span>}
                        <span className={cn('ml-auto tabular-nums', d.total ? 'font-medium text-ink' : 'text-ink-4')}>{formatTotal(d.total)}</span>
                      </div>
                      {d.entries.length > 0 && (
                        <ul className="divide-y divide-line">
                          {d.entries.map((e) => (
                            <SheetRow key={e.id} entry={e} now={now} showPerson={person === 'all'} canDelete={admin || e.user_id === env.me} listName={listName(e.task?.list_id)} />
                          ))}
                        </ul>
                      )}
                    </section>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel px-3 py-2">
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className="text-base font-semibold text-ink tabular-nums sm:text-lg">{value}</dd>
    </div>
  );
}

function SheetRow({ entry, now, showPerson, canDelete, listName }: { entry: SheetEntry; now: number; showPerson: boolean; canDelete: boolean; listName: string }) {
  const env = useFieldEnv();
  const openTask = useOpenTask();
  const running = !entry.ended_at;
  const task = entry.task;
  return (
    <li className="flex min-h-10 items-center gap-2 px-3 py-1.5 text-[13px]">
      {showPerson && <Avatar person={env.peopleById.get(entry.user_id)} size="sm" />}
      <div className="min-w-0 flex-1">
        {task && !task.deleted_at ? (
          <button className="block max-w-full truncate text-left text-ink hover:underline" onClick={() => openTask(task.id)}>
            {task.title || 'Untitled task'}
          </button>
        ) : (
          <span className="block truncate text-ink-3">{task ? `${task.title || 'Untitled task'} (in Trash)` : 'A task you cannot see'}</span>
        )}
        <p className="truncate text-xs text-ink-4">{[listName, entry.note].filter(Boolean).join(' · ')}</p>
      </div>
      {entry.billable && (
        <span className="flex text-ok" title="Billable" aria-label="Billable">
          <CircleDollarSign size={14} />
        </span>
      )}
      <span className={cn('shrink-0 tabular-nums', running ? 'font-medium text-danger' : 'text-ink')}>
        {running ? formatClock(now - new Date(entry.started_at).getTime()) : formatTotal(entryMinutes(entry, now))}
      </span>
      {canDelete && !running ? (
        <IconButton size="xs" label="Delete time entry" onClick={() => void deleteEntry(entry, env.me)} className="text-ink-4 hover:text-danger">
          <Trash2 size={13} />
        </IconButton>
      ) : (
        <span className="size-5 shrink-0" aria-hidden />
      )}
    </li>
  );
}
