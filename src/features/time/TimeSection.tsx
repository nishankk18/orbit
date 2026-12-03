/**
 * The task panel's Time section: start or stop my timer, log time by hand ("1h 30m" on a day,
 * billable, with a note), and the task's entries. Tracked time is shown against the estimate.
 */
import { CircleDollarSign, Play, Plus, Square, Timer, Trash2 } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { addEntry, deleteEntry, startTimer, stopTimer, useNow, useRunningTimer, useTaskTime, type TimeEntry } from '../../data/time';
import { formatDayKey, formatMinutes, dayKeyOfInstant, parseDuration, todayKey } from '../../lib/dates';
import { cn } from '../../lib/cn';
import type { TaskRow } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Button, IconButton } from '../../ui/Button';
import { Input } from '../../ui/Input';
import { useFieldEnv } from '../fields/env';
import { SectionHeader, sectionClass } from '../task/Subtasks';
import { entryMinutes, formatClock, formatTotal, manualRange } from './model';

const MAX_MANUAL = 24 * 60;

export function TimeSection({ task, canEdit }: { task: TaskRow; canEdit: boolean }) {
  const env = useFieldEnv();
  const headingId = useId();
  const entries = useTaskTime(task.id);
  const running = useRunningTimer(env.wsId, env.me).data ?? null;
  const mineHere = running?.task_id === task.id ? running : null;
  const anyRunning = (entries.data ?? []).some((e) => !e.ended_at);
  const now = useNow(!!mineHere || anyRunning);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);

  const list = entries.data ?? [];
  const tracked = entries.data ? list.reduce((s, e) => s + entryMinutes(e, now), 0) : task.time_tracked_min;
  const estimate = task.estimate_min;
  const admin = env.role === 'owner' || env.role === 'admin';

  if (!canEdit && !list.length && !tracked) return null;

  async function toggle() {
    setBusy(true);
    if (mineHere) await stopTimer(task.id);
    else {
      const switched = running && running.task_id !== task.id ? running.task?.title || 'another task' : null;
      if (await startTimer(task.id, running?.task_id) && switched) toast.success(`Timer started. Stopped the one on “${switched}”.`);
    }
    setBusy(false);
  }

  return (
    <section aria-labelledby={headingId} className={sectionClass} data-testid="time-section">
      <SectionHeader
        id={headingId}
        icon={<Timer size={14} />}
        title="Time"
        count={tracked && !estimate ? formatMinutes(tracked) : undefined}
        extra={estimate ? <EstimateBar tracked={tracked} estimate={estimate} /> : undefined}
        actions={
          canEdit && (
            <>
              <Button size="xs" variant="ghost" icon={<Plus size={13} />} onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
                Add time
              </Button>
              <Button
                size="xs"
                variant={mineHere ? 'danger' : 'secondary'}
                loading={busy}
                icon={mineHere ? <Square size={11} fill="currentColor" /> : <Play size={12} fill="currentColor" />}
                onClick={() => void toggle()}
                aria-label={mineHere ? 'Stop timer' : 'Start timer'}
              >
                {mineHere ? <span className="tabular-nums">{formatClock(now - new Date(mineHere.started_at).getTime())}</span> : 'Start timer'}
              </Button>
            </>
          )
        }
      />
      {adding && <ManualEntry taskId={task.id} onDone={() => setAdding(false)} />}
      {entries.isLoading ? (
        <div className="h-8 animate-pulse rounded-md bg-muted" aria-busy="true" aria-label="Loading time entries" />
      ) : entries.error ? (
        <div className="flex items-center gap-2 text-xs text-ink-3">
          Could not load time entries.
          <button className="text-accent-ink hover:underline" onClick={() => void entries.refetch()}>
            Retry
          </button>
        </div>
      ) : list.length ? (
        <ul className="divide-y divide-line rounded-lg border border-line" aria-label="Time entries">
          {list.map((e) => (
            <EntryRow key={e.id} entry={e} now={now} canDelete={admin || (e.user_id === env.me && canEdit)} />
          ))}
        </ul>
      ) : (
        !adding && <p className="text-xs text-ink-4">No time tracked yet. Start the timer, or add time you already spent.</p>
      )}
    </section>
  );
}

function EstimateBar({ tracked, estimate }: { tracked: number; estimate: number }) {
  const pct = Math.min(100, Math.round((tracked / estimate) * 100));
  const over = tracked > estimate;
  return (
    <span className="flex items-center gap-2">
      <span role="progressbar" aria-label="Tracked against estimate" aria-valuemin={0} aria-valuemax={estimate} aria-valuenow={Math.min(tracked, estimate)} className="h-1.5 w-20 overflow-hidden rounded-full bg-muted sm:w-28">
        <span className={cn('block h-full rounded-full', over ? 'bg-danger' : 'bg-accent')} style={{ width: `${pct}%` }} />
      </span>
      <span className={cn('text-xs tabular-nums', over ? 'text-danger' : 'text-ink-3')}>
        {formatTotal(tracked)} of {formatMinutes(estimate)}
        {over && ' (over estimate)'}
      </span>
    </span>
  );
}

function EntryRow({ entry, now, canDelete }: { entry: TimeEntry; now: number; canDelete: boolean }) {
  const env = useFieldEnv();
  const person = env.peopleById.get(entry.user_id);
  const day = dayKeyOfInstant(entry.started_at, env.tz);
  const today = todayKey(env.tz);
  const running = !entry.ended_at;
  return (
    <li className="flex min-h-9 items-center gap-2 px-2.5 py-1.5 text-[13px]">
      <Avatar person={person} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="truncate text-ink-2">{entry.user_id === env.me ? 'You' : (person?.display_name ?? 'Former member')}</span>
          <span className="text-xs text-ink-4">{day === today ? 'Today' : formatDayKey(day, { weekday: true })}</span>
        </div>
        {entry.note && <p className="truncate text-xs text-ink-3">{entry.note}</p>}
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

function ManualEntry({ taskId, onDone }: { taskId: string; onDone: () => void }) {
  const env = useFieldEnv();
  const today = todayKey(env.tz);
  const [duration, setDuration] = useState('');
  const [day, setDay] = useState(today);
  const [billable, setBillable] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const ids = useId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const minutes = parseDuration(duration);
    if (!minutes || minutes <= 0) return setError('Enter a duration like 45m, 1h 30m or 2h.');
    if (minutes > MAX_MANUAL) return setError('Add at most 24 hours at a time.');
    if (!day || day > today) return setError('Pick today or an earlier day.');
    setSaving(true);
    const ok = await addEntry({ task_id: taskId, ...manualRange(day, minutes, env.tz), billable, note: note.trim() });
    setSaving(false);
    if (ok) {
      toast.success(`Added ${formatMinutes(minutes)}`);
      onDone();
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onDone())}
      className="mb-2 space-y-2 rounded-lg border border-line bg-subtle/60 p-2.5"
      aria-label="Add time"
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-[7rem_10rem_1fr]">
        <label className="min-w-0">
          <span className="mb-1 block text-xs font-medium text-ink-2">Duration</span>
          <Input
            autoFocus
            value={duration}
            onChange={(e) => (setDuration(e.target.value), setError(null))}
            placeholder="1h 30m"
            aria-invalid={!!error}
            aria-describedby={error ? `${ids}-err` : undefined}
          />
        </label>
        <label className="min-w-0">
          <span className="mb-1 block text-xs font-medium text-ink-2">Date</span>
          <Input type="date" value={day} max={today} onChange={(e) => (setDay(e.target.value), setError(null))} />
        </label>
        <label className="col-span-2 min-w-0 sm:col-span-1">
          <span className="mb-1 block text-xs font-medium text-ink-2">Note</span>
          <Input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="What did you work on? (optional)" />
        </label>
      </div>
      {error && (
        <p id={`${ids}-err`} role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[13px] text-ink-2">
          <input type="checkbox" checked={billable} onChange={(e) => setBillable(e.target.checked)} className="size-3.5 accent-accent" />
          Billable
        </label>
        <div className="ml-auto flex gap-1.5">
          <Button size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" type="submit" loading={saving}>
            Add time
          </Button>
        </div>
      </div>
    </form>
  );
}
