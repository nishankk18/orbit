/**
 * My tasks on Home: collapsible sections by due date, each row with its status, where it lives,
 * priority, due date and quick actions. Sections reveal rows in pages so a long backlog never puts
 * thousands of rows in the DOM.
 */
import { CalendarClock, CalendarDays, CalendarRange, Check, ChevronRight, CircleAlert, CircleCheck, CircleDashed, RotateCcw, Sun, type LucideIcon } from 'lucide-react';
import { memo, useRef, useState, type MouseEvent } from 'react';
import { toast } from 'sonner';

import { updateTasks } from '../../data/mutations';
import type { EngineContext } from '../../engine/context';
import { cn } from '../../lib/cn';
import { dueState, formatTaskDate } from '../../lib/dates';
import { PRIORITIES, type TaskRow } from '../../lib/types';
import { IconButton } from '../../ui/Button';
import { Popover, PopoverAnchor, PopoverContent } from '../../ui/Popover';
import { DatePicker } from '../fields/DatePicker';
import { useFieldEnv } from '../fields/env';
import { PriorityFlag, PriorityPicker, StatusIcon, StatusPicker } from '../fields/pickers';
import { RowMenuButton } from '../views/common';
import { completeStatus, isClosed, reopenStatus, SECTION_LABELS, type SectionKey } from './myWork';

const PAGE = 30;
const MORE = 100;

const META: Record<SectionKey, { icon: LucideIcon; tone: string; empty: string }> = {
  overdue: { icon: CircleAlert, tone: 'text-danger', empty: 'Nothing overdue.' },
  today: { icon: Sun, tone: 'text-warn', empty: 'Nothing due today.' },
  next7: { icon: CalendarDays, tone: 'text-accent', empty: 'Nothing due this week.' },
  later: { icon: CalendarRange, tone: 'text-ink-3', empty: 'Nothing scheduled later.' },
  none: { icon: CircleDashed, tone: 'text-ink-3', empty: 'Every task has a due date.' },
  done: { icon: CircleCheck, tone: 'text-ok', empty: 'Nothing completed in the last 7 days.' },
};

export const sectionDomId = (key: SectionKey) => `home-section-${key}`;

/**
 * Completing (or reopening) a row moves it to another section. When that was done from the
 * keyboard, hand focus to a neighbour first so it does not fall back to the top of the page.
 */
function keepFocusNearby(e: MouseEvent<HTMLElement>): void {
  // detail is 0 for a click synthesised from Enter or Space.
  if (e.detail !== 0) return;
  const row = e.currentTarget.closest('[role="listitem"]');
  const section = row?.closest('section');
  const sibling = row?.nextElementSibling ?? row?.previousElementSibling;
  // With no row left, this section may hide (only Today stays), so prefer the next one's heading.
  const target = sibling?.querySelector<HTMLElement>('[data-main]') ?? section?.nextElementSibling?.querySelector<HTMLElement>('h3 button') ?? section?.querySelector<HTMLElement>('h3 button');
  target?.focus();
}

// ---------------------------------------------------------------------------------------------
// Row
// ---------------------------------------------------------------------------------------------

// `now` rather than the whole engine context: the context changes with every task in the loaded
// lists, and a row only needs the clock.
type RowProps = { task: TaskRow; crumb: string; parentTitle: string | undefined; now: Date; onOpen: (id: string) => void };

const MyTaskRow = memo(function MyTaskRow({ task, crumb, parentTitle, now, onOpen }: RowProps) {
  const env = useFieldEnv();
  const [dateOpen, setDateOpen] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const statuses = env.statusesForList(task.list_id);
  const status = env.statusById.get(task.status_id ?? '');
  const canEdit = env.perm(task.list_id) >= 3;
  const done = isClosed(task);
  const state = dueState(task.due_at, task.due_all_day, done, env.tz, now);
  const dueLabel = task.due_at ? formatTaskDate(task.due_at, task.due_all_day, env.tz, now) : '';
  const priority = PRIORITIES.find((p) => p.value === task.priority);
  const title = task.title || 'Untitled';

  function toggleDone(e: MouseEvent<HTMLButtonElement>) {
    const target = done ? reopenStatus(statuses) : completeStatus(statuses);
    if (!target) {
      toast.error(done ? 'This list has no open status to move the task back to.' : 'This list has no done status yet.');
      return;
    }
    keepFocusNearby(e);
    void updateTasks([task.id], { status_id: target.id }, { undo: done ? 'Task reopened' : 'Task completed' });
  }

  function toggleDate(e: MouseEvent<HTMLButtonElement>) {
    opener.current = e.currentTarget;
    setDateOpen((v) => !v);
  }

  const chipTone = state === 'overdue' ? 'bg-danger-soft text-danger' : state === 'today' ? 'bg-warn-soft text-warn' : 'text-ink-3';
  const chipBody = (
    <>
      <CalendarDays size={12} aria-hidden />
      {dueLabel}
    </>
  );

  return (
    <div
      role="listitem"
      className="group/row relative flex min-h-11 items-center gap-2 rounded-lg px-2 py-1 transition-colors hover:bg-hover/70 has-[[data-main]:focus-visible]:ring-2 has-[[data-main]:focus-visible]:ring-accent/50 sm:min-h-9"
    >
      {canEdit ? (
        <StatusPicker statuses={statuses} value={task.status_id} onChange={(id) => void updateTasks([task.id], { status_id: id })}>
          <button aria-label={`Status: ${status?.name ?? 'none'}. Change status`} className="relative z-[1] flex size-6 shrink-0 items-center justify-center rounded hover:bg-active">
            <StatusIcon status={status} />
          </button>
        </StatusPicker>
      ) : (
        <span className="flex size-6 shrink-0 items-center justify-center" title={status?.name}>
          <StatusIcon status={status} />
          <span className="sr-only">Status: {status?.name ?? 'none'}</span>
        </span>
      )}

      {/* The title stretches over the whole row, so the row is one click target without nesting buttons. */}
      <button data-main onClick={() => onOpen(task.id)} className="min-w-0 flex-1 text-left outline-none after:absolute after:inset-0 after:rounded-lg after:content-['']">
        {/* The title keeps its width (up to most of the row); where the task lives gives way first.
            In a narrow column (a phone, a tablet beside the sidebar) it goes underneath instead. */}
        <span className="flex min-w-0 flex-col @lg/tasks:flex-row @lg/tasks:items-baseline @lg/tasks:gap-2">
          <span className={cn('truncate text-[13px] @lg/tasks:max-w-[80%] @lg/tasks:shrink-0', done && 'text-ink-3 line-through decoration-ink-4')}>{title}</span>
          <span className="min-w-0 truncate text-[11px] text-ink-4 @lg/tasks:flex-1 @lg/tasks:text-xs">
            <span className="sr-only">in </span>
            {crumb}
            {parentTitle && <> › {parentTitle}</>}
          </span>
        </span>
      </button>

      {/* Only the controls take clicks; a click anywhere else here (gaps, read-only chips) reaches
          the title underneath and opens the task. */}
      <div className="pointer-events-none relative z-[1] flex shrink-0 items-center gap-1 [&_button]:pointer-events-auto">
        {/* Not FieldCell: its card variant renders the flag as a button with no accessible name. */}
        {priority &&
          (canEdit ? (
            <PriorityPicker value={task.priority} onChange={(p) => void updateTasks([task.id], { priority: p })}>
              <button aria-label={`Priority: ${priority.label}. Change priority`} title={priority.label} className="flex size-6 items-center justify-center rounded hover:bg-hover">
                <PriorityFlag priority={task.priority} size={13} />
              </button>
            </PriorityPicker>
          ) : (
            <span className="flex size-6 items-center justify-center">
              <PriorityFlag priority={task.priority} size={13} />
              <span className="sr-only">Priority: {priority.label}</span>
            </span>
          ))}
        <Popover open={dateOpen} onOpenChange={setDateOpen}>
          <PopoverAnchor asChild>
            <span className="flex items-center">
              {task.due_at &&
                (canEdit ? (
                  <button
                    aria-label={`Due ${dueLabel}. Change due date`}
                    aria-haspopup="dialog"
                    aria-expanded={dateOpen}
                    onClick={toggleDate}
                    className={cn('flex h-6 items-center gap-1 rounded-md px-1.5 text-xs whitespace-nowrap tabular-nums transition-colors', chipTone, state !== 'overdue' && state !== 'today' && 'hover:bg-hover hover:text-ink-2')}
                  >
                    {chipBody}
                  </button>
                ) : (
                  <span className={cn('flex h-6 items-center gap-1 rounded-md px-1.5 text-xs whitespace-nowrap tabular-nums', chipTone)}>
                    <span className="sr-only">Due </span>
                    {chipBody}
                  </span>
                ))}
            </span>
          </PopoverAnchor>
          <PopoverContent
            align="end"
            className="p-0"
            // The openers toggle: a press on the one that opened it must not close and reopen it.
            onPointerDownOutside={(e) => {
              if (opener.current?.contains(e.target as Node)) e.preventDefault();
            }}
            onCloseAutoFocus={(e) => {
              // Two buttons open this picker; hand focus back to whichever did.
              e.preventDefault();
              opener.current?.focus();
            }}
          >
            <DatePicker
              label="Due date"
              value={{ iso: task.due_at, allDay: task.due_all_day }}
              tz={env.tz}
              weekStart={env.weekStart}
              onChange={(v) => void updateTasks([task.id], { due_at: v.iso, due_all_day: v.allDay })}
              onClose={() => setDateOpen(false)}
            />
          </PopoverContent>
        </Popover>
        {canEdit && (
          <div className="flex items-center gap-0.5 sm:opacity-0 sm:group-focus-within/row:opacity-100 sm:group-hover/row:opacity-100 sm:has-[[aria-expanded=true]]:opacity-100 pointer-coarse:opacity-100">
            {/* On phones the date chip already reschedules; keep the row uncluttered. */}
            <span className={task.due_at ? 'hidden sm:flex' : 'flex'}>
              <IconButton label={task.due_at ? 'Reschedule' : 'Set due date'} aria-haspopup="dialog" aria-expanded={dateOpen} onClick={toggleDate}>
                <CalendarClock size={14} />
              </IconButton>
            </span>
            <IconButton label={done ? 'Reopen' : 'Mark complete'} onClick={toggleDone} className={done ? undefined : 'hover:text-ok'}>
              {done ? <RotateCcw size={14} /> : <Check size={15} />}
            </IconButton>
          </div>
        )}
        <span className="hidden sm:flex [&_button:focus-visible]:opacity-100 pointer-coarse:[&_button]:opacity-100">
          <RowMenuButton task={task} />
        </span>
      </div>
    </div>
  );
});

// ---------------------------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------------------------

export type SectionProps = {
  sectionKey: SectionKey;
  tasks: readonly TaskRow[];
  collapsed: boolean;
  onToggle: () => void;
  crumbs: ReadonlyMap<string, string>;
  ctx: EngineContext;
  onOpen: (id: string) => void;
};

export function Section({ sectionKey, tasks, collapsed, onToggle, crumbs, ctx, onOpen }: SectionProps) {
  const [limit, setLimit] = useState(PAGE);
  const meta = META[sectionKey];
  const id = sectionDomId(sectionKey);
  const shown = tasks.slice(0, limit);
  const rest = tasks.length - shown.length;

  return (
    <section id={id} aria-labelledby={`${id}-label`} className="scroll-mt-3">
      <h3>
        <button aria-expanded={!collapsed} aria-controls={`${id}-list`} onClick={onToggle} className="flex h-9 w-full items-center gap-2 rounded-md px-2 text-left transition-colors hover:bg-hover">
          <ChevronRight size={14} aria-hidden className={cn('shrink-0 text-ink-4 transition-transform', !collapsed && 'rotate-90')} />
          <meta.icon size={14} aria-hidden className={cn('shrink-0', meta.tone)} />
          <span id={`${id}-label`} className="text-[13px] font-semibold">
            {SECTION_LABELS[sectionKey]}
          </span>
          <span className="text-xs text-ink-4 tabular-nums">
            {tasks.length}
            <span className="sr-only"> {tasks.length === 1 ? 'task' : 'tasks'}</span>
          </span>
        </button>
      </h3>
      {!collapsed && (
        <div id={`${id}-list`} className="pb-2">
          {tasks.length === 0 ? (
            <p className="py-2 pl-[52px] text-[13px] text-ink-4">{meta.empty}</p>
          ) : (
            <div role="list" aria-labelledby={`${id}-label`} className="@container/tasks">
              {shown.map((t) => (
                <MyTaskRow key={t.id} task={t} crumb={crumbs.get(t.list_id) ?? ''} parentTitle={t.parent_id ? ctx.tasksById.get(t.parent_id)?.title : undefined} now={ctx.now} onOpen={onOpen} />
              ))}
            </div>
          )}
          {rest > 0 && (
            <button onClick={() => setLimit((l) => l + MORE)} className="mt-0.5 ml-10 flex h-7 items-center rounded-md px-2 text-[13px] text-ink-3 transition-colors hover:bg-hover hover:text-ink">
              Show {Math.min(MORE, rest)} more
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function SectionsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading your tasks" className="space-y-1">
      <div className="mb-1 h-4 w-28 animate-pulse rounded bg-muted" />
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="flex h-9 items-center gap-3 px-2">
          <span className="size-3.5 shrink-0 animate-pulse rounded-full bg-muted" />
          <span className="h-3 animate-pulse rounded bg-muted" style={{ width: `${40 + ((i * 17) % 35)}%` }} />
          <span className="flex-1" />
          <span className="h-3 w-12 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}
