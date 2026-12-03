/**
 * Someone's working hours per weekday: what the workload view measures their load against, and
 * which days count as days off. Admins can change anyone's; everyone else only their own (the
 * set_member_capacity RPC enforces the same rule).
 */
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { queryClient } from '../../../data/queryClient';
import { setMemberCapacity } from '../../../data/structure';
import { wsKeys } from '../../../data/workspace';
import { WEEKDAY_NAMES } from '../../../lib/dates';
import { cn } from '../../../lib/cn';
import { errorMessage } from '../../../lib/errors';
import type { Capacity, Member, Profile } from '../../../lib/types';
import { Avatar } from '../../../ui/Avatar';
import { Button } from '../../../ui/Button';
import { Input } from '../../../ui/Input';
import { formatHours, minutesOnWeekday, parseHours, weekdayOrder, weeklyMinutes, type CapacityPrefs, type WorkloadMetric } from './compute';

/** Applied to the cached member first, so the grid re-measures before the server answers. */
export async function saveCapacity(ws: string, userId: string, capacity: Capacity): Promise<void> {
  const key = wsKeys.table(ws, 'workspace_members');
  await queryClient.cancelQueries({ queryKey: key });
  const before = queryClient.getQueryData<Member[]>(key);
  queryClient.setQueryData<Member[]>(key, (rows) => rows?.map((m) => (m.user_id === userId ? { ...m, capacity } : m)));
  let saved: boolean;
  try {
    // It reports a refusal (and toasts it) by returning false rather than throwing. Its own
    // rollback only goes back to our optimistic copy, so the real one has to come from here.
    saved = (await setMemberCapacity(ws, userId, capacity)) !== false;
  } catch (e) {
    toast.error(errorMessage(e));
    saved = false;
  }
  if (!saved) {
    queryClient.setQueryData(key, before);
    // Make sure what we put back is still what the server has.
    void queryClient.invalidateQueries({ queryKey: key });
  }
}

/** Never taller than the room the popover has, wherever the person's row sits. */
const FRAME = 'flex max-h-[var(--radix-popover-content-available-height,calc(100dvh-16px))] w-72 flex-col';

const PRESETS: { label: string; minutes: number }[] = [
  { label: '8h weekdays', minutes: 480 },
  { label: '6h weekdays', minutes: 360 },
  { label: '4h weekdays', minutes: 240 },
];

export function CapacityEditor({
  wsId,
  member,
  profile,
  isMe,
  canEdit,
  weekStart,
  metric,
  prefs,
  onDone,
}: {
  wsId: string;
  member: Member;
  profile: Profile;
  isMe: boolean;
  canEdit: boolean;
  weekStart: number;
  metric: WorkloadMetric;
  prefs: CapacityPrefs;
  onDone: () => void;
}) {
  const order = weekdayOrder(weekStart);
  const [values, setValues] = useState<Record<number, string>>(() => Object.fromEntries(order.map((wd) => [wd, formatHours(minutesOnWeekday(member.capacity, wd))])));
  const parsed = order.map((wd) => parseHours(values[wd] ?? ''));
  const invalid = parsed.some((v) => v === null);
  const week = parsed.reduce<number>((s, v) => s + (v ?? 0), 0);
  const title = isMe ? 'Your capacity' : `${profile.display_name}’s capacity`;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (invalid) return;
    const capacity: Capacity = Object.fromEntries(order.map((wd, i) => [String(wd), parsed[i]!]));
    onDone();
    void saveCapacity(wsId, member.user_id, capacity);
  }

  const header = (
    <div className="flex shrink-0 items-center gap-2.5 border-b border-line px-3 py-2.5">
      <Avatar person={profile} size="lg" tooltip={false} />
      <div className="min-w-0">
        <div className="truncate text-[13px] font-semibold">{title}</div>
        <div className="text-xs text-ink-3">Hours of work per day</div>
      </div>
    </div>
  );

  const unitNote =
    metric === 'estimate' ? null : (
      <p className="px-3 pt-2 text-xs text-ink-3">
        In {metric === 'points' ? 'points' : 'tasks'}, each working day holds {metric === 'points' ? `${prefs.points} pts` : `${prefs.count} tasks`}. Days set to 0 are days off.
      </p>
    );

  if (!canEdit) {
    return (
      <div className={FRAME}>
        {header}
        <dl className="grid min-h-0 flex-1 grid-cols-[1fr_auto] content-start gap-y-1 overflow-y-auto px-3 py-2.5 text-[13px]">
          {order.map((wd) => {
            const m = minutesOnWeekday(member.capacity, wd);
            return (
              <div key={wd} className="contents">
                <dt className="text-ink-2">{WEEKDAY_NAMES[wd - 1]}</dt>
                <dd className={cn('text-right tabular-nums', m ? 'text-ink' : 'text-ink-4')}>{m ? `${formatHours(m)}h` : 'Off'}</dd>
              </div>
            );
          })}
        </dl>
        {unitNote}
        <div className="flex shrink-0 items-center justify-between border-t border-line px-3 py-2.5 text-xs text-ink-3">
          <span>{formatHours(weeklyMinutes(member.capacity))}h a week</span>
          <span>Only admins can change this.</span>
        </div>
      </div>
    );
  }

  return (
    <form className={FRAME} onSubmit={submit}>
      {header}
      {/* Only the days scroll, so Save stays in reach below a row low on a short phone. */}
      <div className="min-h-0 flex-1 overflow-y-auto pb-2.5">
        <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-3 pt-2.5">
          {order.map((wd, i) => {
            const id = `capacity-${member.user_id}-${wd}`;
            return (
              <div key={wd} className="contents">
                <label htmlFor={id} className="text-[13px] text-ink-2">
                  {WEEKDAY_NAMES[wd - 1]}
                </label>
                <span className="flex items-center gap-1.5">
                  <Input
                    id={id}
                    autoFocus={i === 0}
                    inputMode="decimal"
                    autoComplete="off"
                    value={values[wd] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [wd]: e.target.value }))}
                    onFocus={(e) => e.target.select()}
                    aria-invalid={parsed[i] === null}
                    className={cn('h-7 w-16 text-right tabular-nums', parsed[i] === null && 'border-danger focus:border-danger focus:ring-danger/20')}
                  />
                  <span className="w-2 text-xs text-ink-3">h</span>
                </span>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-1 px-3 pt-2.5">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => setValues(Object.fromEntries(order.map((wd) => [wd, wd <= 5 ? formatHours(p.minutes) : '0'])))}
              className="h-6 rounded-md bg-muted px-2 text-xs text-ink-2 hover:bg-active hover:text-ink"
            >
              {p.label}
            </button>
          ))}
        </div>
        {unitNote}
        {invalid && (
          <p role="alert" className="px-3 pt-2 text-xs text-danger">
            Enter hours between 0 and 24, like 8 or 7.5.
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-line px-3 py-2.5">
        <span className="flex-1 text-xs text-ink-3 tabular-nums">{formatHours(week)}h a week</span>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={invalid}>
          Save
        </Button>
      </div>
    </form>
  );
}
