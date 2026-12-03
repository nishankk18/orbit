/**
 * What sits behind a workload cell: that person's tasks for the day (or their unscheduled tasks),
 * each opening the task panel and each one quick reassign away from someone with more room.
 */
import { ArrowRightLeft, UserRoundPlus, UserRoundX } from 'lucide-react';
import { useRef } from 'react';

import { updateTasks } from '../../../data/mutations';
import { cn } from '../../../lib/cn';
import { formatDayKey, type DayKey } from '../../../lib/dates';
import type { Profile, TaskRow } from '../../../lib/types';
import { Avatar } from '../../../ui/Avatar';
import { useFieldEnv } from '../../fields/env';
import { PeoplePicker, StatusIcon } from '../../fields/pickers';
import { describeAmount, formatAmount, formatPercent, loadLevel, reassignPatch, UNASSIGNED, type WorkloadMetric } from './compute';

const LEVEL_TEXT = { empty: 'text-ink-3', ok: 'text-ok', warn: 'text-warn', over: 'text-danger' } as const;

function reassign(task: TaskRow, from: string, to: string | null, toName?: string): void {
  const patch = reassignPatch(from, to);
  if (!patch) return;
  const verb = from === UNASSIGNED ? 'Assigned' : 'Reassigned';
  void updateTasks([task.id], patch, { undo: !to ? 'Assignee removed' : toName ? `${verb} to ${toName}` : `Task ${verb.toLowerCase()}` });
}

function Reassign({ task, personKey, people, onDone }: { task: TaskRow; personKey: string; people: Profile[]; onDone: () => void }) {
  const env = useFieldEnv();
  if (env.perm(task.list_id) < 3) return null;
  const unassigned = personKey === UNASSIGNED;
  const verb = unassigned ? 'Assign' : 'Reassign';
  return (
    <PeoplePicker
      people={people}
      me={env.me}
      multiple={false}
      value={unassigned ? [] : [personKey]}
      onChange={(ids) => {
        reassign(task, personKey, ids[0] ?? null, ids[0] ? env.peopleById.get(ids[0])?.display_name : undefined);
        onDone();
      }}
    >
      <button
        type="button"
        aria-label={`${verb} ${task.title || 'Untitled'}`}
        title={verb}
        className="flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-ink-3 hover:bg-active hover:text-ink data-[state=open]:bg-active data-[state=open]:text-ink"
      >
        {unassigned ? <UserRoundPlus size={12} aria-hidden /> : <ArrowRightLeft size={12} aria-hidden />}
        <span className="hidden sm:inline">{verb}</span>
      </button>
    </PeoplePicker>
  );
}

export type CellItem = { task: TaskRow; amount: number };

export function CellDetails({
  personKey,
  profile,
  name,
  day,
  items,
  load,
  capacity,
  measured,
  metric,
  people,
  onOpenTask,
}: {
  personKey: string;
  profile: Profile | null;
  name: string;
  /** False for Unassigned and for someone who has left: they have no hours to compare with. */
  measured: boolean;
  /** Null for the unscheduled cell. */
  day: DayKey | null;
  items: CellItem[];
  load: number;
  capacity: number;
  metric: WorkloadMetric;
  /** Who work can be handed to: the people the workload has rows for. */
  people: Profile[];
  onOpenTask: (id: string) => void;
}) {
  const env = useFieldEnv();
  const root = useRef<HTMLDivElement>(null);
  const level = !measured || !day ? 'empty' : loadLevel(load, capacity);
  const free = capacity - load;

  // A reassigned task leaves this list, taking the focused picker with it; keep the keyboard here.
  const keepFocus = () =>
    requestAnimationFrame(() => {
      const el = root.current;
      if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
    });

  return (
    <div ref={root} tabIndex={-1} className="flex max-h-[min(440px,var(--radix-popover-content-available-height,70vh))] w-80 max-w-[calc(100vw-16px)] flex-col outline-none">
      <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-3 py-2.5">
        {profile ? (
          <Avatar person={profile} size="md" tooltip={false} />
        ) : (
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-ink-3" aria-hidden>
            <UserRoundX size={13} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold">{name}</div>
          <div className="text-xs text-ink-3">{day ? formatDayKey(day, { weekday: true }) : 'Unscheduled: no start or due date'}</div>
        </div>
        {(load > 0 || capacity > 0) && (
          <div className="shrink-0 text-right">
            <div className={cn('text-[13px] font-semibold tabular-nums', LEVEL_TEXT[level])}>
              {formatAmount(load, metric)}
              {day && measured && capacity > 0 && <span className="font-normal text-ink-3"> / {formatAmount(capacity, metric)}</span>}
            </div>
            {day && measured && <div className="text-[11px] text-ink-3">{capacity > 0 ? formatPercent(load, capacity) : 'Day off'}</div>}
          </div>
        )}
      </div>
      {items.length ? (
        <ul className="min-h-0 flex-1 overflow-y-auto p-1" aria-label={`${name}’s tasks`}>
          {items.map(({ task, amount }) => {
            const status = env.statusById.get(task.status_id ?? '');
            const noValue = metric !== 'count' && amount <= 0;
            const showAmount = metric !== 'count' || amount < 1;
            return (
              <li key={task.id} className="flex items-center gap-1.5 rounded-md py-0.5 pr-1 pl-1.5 hover:bg-hover">
                <span role="img" className="flex size-5 shrink-0 items-center justify-center" aria-label={status?.name ?? 'No status'}>
                  <StatusIcon status={status} />
                </span>
                <button
                  type="button"
                  onClick={() => onOpenTask(task.id)}
                  className={cn('h-7 min-w-0 flex-1 truncate rounded text-left text-[13px] hover:underline', (task.status_category === 'done' || task.status_category === 'closed') && 'text-ink-3 line-through decoration-ink-4')}
                >
                  {task.title || <span className="text-ink-4">Untitled</span>}
                </button>
                {showAmount && (
                  <span
                    className={cn('shrink-0 text-xs tabular-nums', noValue ? 'text-ink-4' : 'text-ink-2')}
                    title={noValue ? (metric === 'estimate' ? 'No estimate' : 'No points') : `${describeAmount(amount, metric)}${day ? ' on this day' : ''}`}
                  >
                    {noValue ? (
                      <>
                        <span aria-hidden>—</span>
                        <span className="sr-only">{metric === 'estimate' ? 'no estimate' : 'no points'}</span>
                      </>
                    ) : (
                      formatAmount(amount, metric)
                    )}
                  </span>
                )}
                <Reassign task={task} personKey={personKey} people={people} onDone={keepFocus} />
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="px-3 py-5 text-center text-[13px] text-ink-3">
          {!day ? 'Every task has a date.' : measured && capacity <= 0 ? 'Day off.' : 'Nothing scheduled.'}
          {day && measured && free > 0 && (
            <div className="mt-0.5 text-xs text-ink-4">
              {describeAmount(free, metric)} free
            </div>
          )}
        </div>
      )}
    </div>
  );
}
