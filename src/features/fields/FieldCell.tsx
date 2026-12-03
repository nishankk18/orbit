/**
 * Shows and edits any field of a task: built-in properties and every custom field type. Lists,
 * tables, boards and the task panel all render fields through this one component, so a field looks
 * and behaves the same everywhere.
 */
import { CalendarDays, Check, ExternalLink, Link2, Mail, Phone, Plus, Star, X } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { updateTasks } from '../../data/mutations';
import type { EngineContext } from '../../engine/context';
import { formatNumber, type FieldDef } from '../../engine/fields';
import { dueState, formatMinutes, formatTaskDate, parseDuration } from '../../lib/dates';
import { cn } from '../../lib/cn';
import type { CustomField, TaskRow } from '../../lib/types';
import { AvatarStack } from '../../ui/Avatar';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { DatePicker } from './DatePicker';
import { useFieldEnv } from './env';
import { LocationPicker } from './LocationPicker';
import { OptionChip, OptionPicker, PeoplePicker, PriorityFlag, PriorityPicker, StatusPicker, StatusPill, TagChip, TagPicker } from './pickers';
import { TaskPicker } from './TaskPicker';

export type CellVariant = 'cell' | 'panel' | 'card';

function Empty({ variant, children = 'Empty' }: { variant: CellVariant; children?: ReactNode }) {
  if (variant === 'card') return null;
  return <span className={cn('text-ink-4', variant === 'cell' && 'opacity-0 group-hover/cell:opacity-100')}>{variant === 'cell' ? '–' : children}</span>;
}

/** Per-cell settings every Shell button reads: its accessible name and whether it is a Tab stop. */
const ShellContext = createContext<{ label?: string; tabbable: boolean }>({ tabbable: true });

function Shell({ variant, children, onClick, className, editable = true, ...rest }: { variant: CellVariant; children: ReactNode; onClick?: () => void; className?: string; editable?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const shell = useContext(ShellContext);
  return (
    <button
      type="button"
      aria-label={shell.label}
      tabIndex={shell.tabbable ? undefined : -1}
      {...rest}
      disabled={!editable}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.();
      }}
      className={cn(
        'group/cell flex min-w-0 items-center gap-1.5 text-left text-[13px] disabled:cursor-default',
        variant === 'cell' && 'h-full w-full px-2 hover:bg-hover/70 disabled:hover:bg-transparent',
        variant === 'panel' && 'min-h-8 w-full rounded-md px-2 hover:bg-hover disabled:hover:bg-transparent',
        variant === 'card' && 'rounded px-0.5 hover:bg-hover',
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Click-to-edit text/number input. */
function InlineEdit({
  value,
  display,
  variant,
  type = 'text',
  placeholder,
  editable,
  onCommit,
}: {
  value: string;
  display: ReactNode;
  variant: CellVariant;
  type?: 'text' | 'number';
  placeholder?: string;
  editable: boolean;
  onCommit: (v: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) requestAnimationFrame(() => ref.current?.select());
  }, [editing]);
  // Start from the current value: it may have changed (here or elsewhere) since the last edit.
  const startEditing = () => {
    setDraft(value);
    setEditing(true);
  };
  if (editing) {
    const done = (commit: boolean) => {
      setEditing(false);
      if (commit && draft !== value) onCommit(draft);
    };
    return (
      <input
        ref={ref}
        autoFocus
        type={type === 'number' ? 'text' : 'text'}
        inputMode={type === 'number' ? 'decimal' : undefined}
        className={cn('w-full min-w-0 rounded-md border border-accent bg-panel px-2 text-[13px] outline-none', variant === 'cell' ? 'h-full' : 'h-8')}
        value={draft}
        placeholder={placeholder}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => done(true)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') done(true);
          if (e.key === 'Escape') done(false);
        }}
      />
    );
  }
  return (
    <Shell variant={variant} editable={editable} onClick={startEditing}>
      {display}
    </Shell>
  );
}

function Stars({ value, max, onChange, editable }: { value: number; max: number; onChange: (v: number | null) => void; editable: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  return (
    <span className="flex items-center" onMouseLeave={() => setHover(null)}>
      {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
        <button
          key={n}
          type="button"
          disabled={!editable}
          aria-label={`${n} star${n === 1 ? '' : 's'}`}
          onMouseEnter={() => editable && setHover(n)}
          onClick={(e) => {
            e.stopPropagation();
            onChange(n === value ? null : n);
          }}
          className="p-px"
        >
          <Star size={13} className={cn((hover ?? value) >= n ? 'fill-warn text-warn' : 'text-ink-4')} />
        </button>
      ))}
    </span>
  );
}

function ProgressBar({ value }: { value: number }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <span className="flex w-full min-w-[60px] items-center gap-2">
      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full bg-ok transition-[width]" style={{ width: `${v}%` }} />
      </span>
      <span className="w-8 text-right text-[11px] text-ink-3 tabular-nums">{Math.round(v)}%</span>
    </span>
  );
}

function setCustom(task: TaskRow, field: CustomField, value: unknown) {
  void updateTasks([task.id], { custom: { [field.id]: value === undefined ? null : value } });
}

/**
 * `tabbable={false}` keeps the cell's buttons out of the Tab order, for grids that manage focus
 * themselves (the Table moves an active cell with the arrow keys).
 */
export function FieldCell({ field, task, ctx, variant = 'cell', tabbable = true }: { field: FieldDef; task: TaskRow; ctx: EngineContext; variant?: CellVariant; tabbable?: boolean }) {
  let text = '';
  try {
    text = field.text(task, ctx);
  } catch {
    text = '';
  }
  return (
    <ShellContext.Provider value={{ label: `${field.name}: ${text || 'empty'}`, tabbable }}>
      <FieldCellInner field={field} task={task} ctx={ctx} variant={variant} />
    </ShellContext.Provider>
  );
}

function FieldCellInner({ field, task, ctx, variant }: { field: FieldDef; task: TaskRow; ctx: EngineContext; variant: CellVariant }) {
  const env = useFieldEnv();
  const editable = field.editable && env.perm(task.list_id) >= 3;
  const update = (patch: Parameters<typeof updateTasks>[1]) => void updateTasks([task.id], patch);

  // Built-in properties only: a custom field's type can share a name with one (a custom Number
  // field and the built-in Task ID are both 'number').
  if (!field.custom) switch (field.type) {
    case 'title':
      return <span className="truncate">{task.title}</span>;

    case 'status': {
      const statuses = env.statusesForList(task.list_id);
      const status = env.statusById.get(task.status_id ?? '');
      const body = (
        <Shell variant={variant} editable={editable}>
          <StatusPill status={status} />
        </Shell>
      );
      return editable ? (
        <StatusPicker statuses={statuses} value={task.status_id} onChange={(id) => update({ status_id: id })}>
          {body}
        </StatusPicker>
      ) : (
        body
      );
    }

    case 'priority': {
      const body = (
        <Shell variant={variant} editable={editable}>
          {task.priority ? <PriorityFlag priority={task.priority} showLabel={variant !== 'card'} /> : <Empty variant={variant} />}
        </Shell>
      );
      return editable ? (
        <PriorityPicker value={task.priority} onChange={(p) => update({ priority: p })}>
          {body}
        </PriorityPicker>
      ) : (
        body
      );
    }

    case 'assignees':
    case 'created_by': {
      const ids = field.type === 'assignees' ? task.assignee_ids : task.created_by ? [task.created_by] : [];
      const body = (
        <Shell variant={variant} editable={editable && field.type === 'assignees'}>
          {ids.length ? (
            <>
              <AvatarStack people={ids.map((id) => env.peopleById.get(id))} size={variant === 'panel' ? 'md' : 'sm'} max={variant === 'card' ? 3 : 4} />
              {variant === 'panel' && ids.length === 1 && <span className="truncate text-ink-2">{env.peopleById.get(ids[0]!)?.display_name}</span>}
            </>
          ) : (
            <Empty variant={variant} />
          )}
        </Shell>
      );
      return editable && field.type === 'assignees' ? (
        <PeoplePicker people={env.people} me={env.me} value={task.assignee_ids} onChange={(next) => update({ assignee_ids: next })}>
          {body}
        </PeoplePicker>
      ) : (
        body
      );
    }

    case 'due_at':
    case 'start_at': {
      const iso = field.type === 'due_at' ? task.due_at : task.start_at;
      const allDay = field.type === 'due_at' ? task.due_all_day : task.start_all_day;
      const state = field.type === 'due_at' ? dueState(iso, allDay, task.status_category === 'done' || task.status_category === 'closed', env.tz, ctx.now) : 'later';
      const color = state === 'overdue' ? 'text-danger' : state === 'today' ? 'text-warn' : 'text-ink-2';
      const shown = iso ? formatTaskDate(iso, allDay, env.tz, ctx.now) : null;
      return (
        <DateCell
          variant={variant}
          editable={editable}
          label={field.name}
          value={{ iso, allDay }}
          shown={shown}
          display={shown ? <span className={cn('truncate', color)}>{shown}</span> : null}
          onChange={(v) => update(field.type === 'due_at' ? { due_at: v.iso, due_all_day: v.allDay } : { start_at: v.iso, start_all_day: v.allDay })}
        />
      );
    }

    case 'tags': {
      const tags = env.tagsForList(task.list_id);
      const body = (
        <Shell variant={variant} editable={editable} className="overflow-hidden">
          {task.tag_ids.length ? (
            <span className={cn('flex min-w-0 gap-1 overflow-hidden', variant === 'cell' ? 'flex-nowrap' : 'flex-wrap')}>
              {task.tag_ids.map((id) => {
                const t = env.tagById.get(id);
                return t ? <TagChip key={id} tag={t} /> : null;
              })}
            </span>
          ) : (
            <Empty variant={variant} />
          )}
        </Shell>
      );
      return editable ? (
        <TagPicker tags={tags} value={task.tag_ids} onChange={(ids) => update({ tag_ids: ids })} onCreate={(name) => env.createTagIn(task.list_id, name)}>
          {body}
        </TagPicker>
      ) : (
        body
      );
    }

    case 'estimate':
      return (
        <InlineEdit
          variant={variant}
          editable={editable}
          value={task.estimate_min ? formatMinutes(task.estimate_min).replace(/\s/g, '') : ''}
          placeholder="e.g. 1h30m"
          display={task.estimate_min ? <span className="text-ink-2">{formatMinutes(task.estimate_min)}</span> : <Empty variant={variant} />}
          onCommit={(v) => update({ estimate_min: v.trim() ? parseDuration(v) : null })}
        />
      );

    case 'time_tracked':
      return (
        <Shell variant={variant} editable={false}>
          {task.time_tracked_min ? <span className="text-ink-2 tabular-nums">{formatMinutes(task.time_tracked_min)}</span> : <Empty variant={variant} />}
        </Shell>
      );

    case 'points':
      return (
        <InlineEdit
          variant={variant}
          editable={editable}
          type="number"
          value={task.points == null ? '' : String(Number(task.points))}
          display={task.points != null ? <span className="rounded bg-muted px-1.5 text-xs font-medium text-ink-2">{Number(task.points)}</span> : <Empty variant={variant} />}
          onCommit={(v) => update({ points: v.trim() === '' || Number.isNaN(Number(v)) ? null : Number(v) })}
        />
      );

    case 'list': {
      const node = env.tree.byId.get(task.list_id);
      const body = (
        <Shell variant={variant} editable={editable}>
          <span className="truncate text-ink-2">{node?.name ?? '—'}</span>
        </Shell>
      );
      return editable ? (
        <LocationPicker value={task.list_id} onChange={(listId) => listId !== task.list_id && void updateTasks([task.id], { list_id: listId }, { undo: `Moved to ${env.tree.byId.get(listId)?.name}` })}>
          {body}
        </LocationPicker>
      ) : (
        body
      );
    }

    case 'group': {
      const groups = env.groupsForList(task.list_id);
      const g = groups.find((x) => x.id === task.group_id);
      const body = (
        <Shell variant={variant} editable={editable && groups.length > 0}>
          {g ? <OptionChip option={{ id: g.id, label: g.name, color: g.color }} /> : <Empty variant={variant} />}
        </Shell>
      );
      return editable && groups.length ? (
        <OptionPicker options={groups.map((x) => ({ id: x.id, label: x.name, color: x.color }))} value={task.group_id ? [task.group_id] : []} onChange={(ids) => update({ group_id: ids[0] ?? null })}>
          {body}
        </OptionPicker>
      ) : (
        body
      );
    }

    case 'number':
      return (
        <Shell variant={variant} editable={false}>
          <span className="font-mono text-xs text-ink-3">
            {env.prefix}-{task.number || '…'}
          </span>
        </Shell>
      );

    case 'created_at':
    case 'updated_at':
    case 'completed_at': {
      const iso = field.type === 'created_at' ? task.created_at : field.type === 'updated_at' ? task.updated_at : task.completed_at;
      return (
        <Shell variant={variant} editable={false}>
          {iso ? <span className="text-ink-3">{formatTaskDate(iso, false, env.tz, ctx.now)}</span> : <Empty variant={variant} />}
        </Shell>
      );
    }
  }

  // Custom fields
  const cf = field.custom!;
  const raw = task.custom[cf.id];

  switch (cf.type) {
    case 'text':
    case 'location': {
      const text = cf.type === 'location' ? ((raw as { address?: string } | undefined)?.address ?? '') : typeof raw === 'string' ? raw : '';
      return (
        <InlineEdit
          variant={variant}
          editable={editable}
          value={text}
          display={text ? <span className="truncate text-ink">{text}</span> : <Empty variant={variant} />}
          onCommit={(v) => setCustom(task, cf, v.trim() ? (cf.type === 'location' ? { address: v.trim() } : v.trim()) : null)}
        />
      );
    }
    case 'long_text':
      return <LongTextCell variant={variant} editable={editable} value={typeof raw === 'string' ? raw : ''} onCommit={(v) => setCustom(task, cf, v.trim() ? v : null)} />;
    case 'url':
    case 'email':
    case 'phone': {
      const text = typeof raw === 'string' ? raw : '';
      const href = cf.type === 'url' ? (/^https?:\/\//.test(text) ? text : `https://${text}`) : cf.type === 'email' ? `mailto:${text}` : `tel:${text}`;
      const Icon = cf.type === 'url' ? Link2 : cf.type === 'email' ? Mail : Phone;
      return (
        <span className="group/link flex h-full w-full min-w-0 items-center">
          <InlineEdit
            variant={variant}
            editable={editable}
            value={text}
            display={text ? <span className="flex min-w-0 items-center gap-1 text-accent-ink"><Icon size={12} className="shrink-0" /><span className="truncate">{text.replace(/^https?:\/\//, '')}</span></span> : <Empty variant={variant} />}
            onCommit={(v) => setCustom(task, cf, v.trim() || null)}
          />
          {text && (
            <a href={href} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="mr-1 hidden shrink-0 rounded p-1 text-ink-3 group-hover/link:block hover:bg-hover hover:text-ink" aria-label="Open">
              <ExternalLink size={12} />
            </a>
          )}
        </span>
      );
    }
    case 'number':
    case 'currency':
    case 'percent': {
      const n = typeof raw === 'number' ? raw : null;
      return (
        <InlineEdit
          variant={variant}
          editable={editable}
          type="number"
          value={n === null ? '' : String(n)}
          display={n !== null ? <span className="w-full text-right tabular-nums">{formatNumber(n, cf)}</span> : <Empty variant={variant} />}
          onCommit={(v) => {
            const parsed = Number(v.replace(/[^0-9.-]/g, ''));
            setCustom(task, cf, v.trim() === '' || Number.isNaN(parsed) ? null : parsed);
          }}
        />
      );
    }
    case 'rating':
      // Not inside a Shell: the stars are buttons themselves, and buttons cannot nest.
      return (
        <span className={cn('flex min-w-0 items-center', variant === 'cell' && 'h-full w-full px-2', variant === 'panel' && 'min-h-8 w-full px-2')}>
          <Stars value={typeof raw === 'number' ? raw : 0} max={cf.config.max ?? 5} editable={editable} onChange={(v) => setCustom(task, cf, v)} />
        </span>
      );
    case 'progress': {
      const n = typeof raw === 'number' ? raw : null;
      return (
        <InlineEdit
          variant={variant}
          editable={editable}
          type="number"
          value={n === null ? '' : String(n)}
          placeholder="0-100"
          display={n !== null ? <ProgressBar value={n} /> : <Empty variant={variant} />}
          onCommit={(v) => {
            const parsed = Number(v);
            setCustom(task, cf, v.trim() === '' || Number.isNaN(parsed) ? null : Math.max(0, Math.min(100, parsed)));
          }}
        />
      );
    }
    case 'checkbox':
      return (
        <Shell variant={variant} editable={editable} onClick={() => setCustom(task, cf, raw ? null : true)}>
          <span className={cn('flex size-4 items-center justify-center rounded border', raw ? 'border-accent bg-accent text-white' : 'border-line-strong')}>{raw ? <Check size={11} strokeWidth={3} /> : null}</span>
        </Shell>
      );
    case 'date': {
      const d = raw as { at?: string; allDay?: boolean } | undefined;
      const shown = d?.at ? formatTaskDate(d.at, d.allDay ?? true, env.tz, ctx.now) : null;
      return (
        <DateCell
          variant={variant}
          editable={editable}
          label={cf.name}
          value={{ iso: d?.at ?? null, allDay: d?.allDay ?? true }}
          shown={shown}
          display={shown ? <span className="text-ink-2">{shown}</span> : null}
          onChange={(v) => setCustom(task, cf, v.iso ? { at: v.iso, allDay: v.allDay } : null)}
        />
      );
    }
    case 'dropdown':
    case 'labels': {
      const options = cf.config.options ?? [];
      const value = cf.type === 'dropdown' ? (typeof raw === 'string' ? [raw] : []) : Array.isArray(raw) ? (raw as string[]) : [];
      const chosen = value.map((id) => options.find((o) => o.id === id)).filter((o) => !!o);
      const body = (
        <Shell variant={variant} editable={editable} className="overflow-hidden">
          {chosen.length ? <span className={cn('flex min-w-0 gap-1 overflow-hidden', variant === 'cell' ? 'flex-nowrap' : 'flex-wrap')}>{chosen.map((o) => <OptionChip key={o.id} option={o} />)}</span> : <Empty variant={variant} />}
        </Shell>
      );
      return editable ? (
        <OptionPicker options={options} value={value} multiple={cf.type === 'labels'} onChange={(ids) => setCustom(task, cf, cf.type === 'dropdown' ? (ids[0] ?? null) : ids.length ? ids : null)}>
          {body}
        </OptionPicker>
      ) : (
        body
      );
    }
    case 'people': {
      const ids = Array.isArray(raw) ? (raw as string[]) : [];
      const body = (
        <Shell variant={variant} editable={editable}>
          {ids.length ? <AvatarStack people={ids.map((id) => env.peopleById.get(id))} size="sm" /> : <Empty variant={variant} />}
        </Shell>
      );
      return editable ? (
        <PeoplePicker people={env.people} me={env.me} value={ids} onChange={(next) => setCustom(task, cf, next.length ? next : null)}>
          {body}
        </PeoplePicker>
      ) : (
        body
      );
    }
    case 'relationship': {
      const ids = Array.isArray(raw) ? (raw as string[]) : [];
      const body = (
        <Shell variant={variant} editable={editable} className="overflow-hidden">
          {ids.length ? (
            <span className={cn('flex min-w-0 gap-1 overflow-hidden', variant === 'cell' ? 'flex-nowrap' : 'flex-wrap')}>
              {ids.map((id) => (
                <span key={id} className="inline-flex h-5 max-w-[160px] items-center gap-1 rounded border border-line bg-subtle px-1.5 text-[11px] text-ink-2">
                  <span className="truncate">{ctx.tasksById.get(id)?.title ?? 'Linked task'}</span>
                </span>
              ))}
            </span>
          ) : (
            <Empty variant={variant}>{variant === 'panel' ? <span className="flex items-center gap-1"><Plus size={12} /> Link tasks</span> : 'Empty'}</Empty>
          )}
        </Shell>
      );
      return editable ? (
        <TaskPicker selected={ids} listId={cf.config.list_id ?? null} exclude={[task.id]} onToggle={(t) => setCustom(task, cf, ids.includes(t.id) ? ids.filter((x) => x !== t.id) : [...ids, t.id])}>
          {body}
        </TaskPicker>
      ) : (
        body
      );
    }
    case 'formula':
    case 'rollup': {
      const v = field.get(task, ctx);
      let text = '';
      if (v instanceof Date) text = formatTaskDate(v.toISOString(), true, env.tz, ctx.now);
      else if (typeof v === 'number') text = formatNumber(v, cf);
      else if (typeof v === 'boolean') text = v ? 'Yes' : 'No';
      else if (v != null) text = String(v);
      return (
        <Shell variant={variant} editable={false}>
          {text ? <span className={cn('truncate text-ink-2', typeof v === 'number' && 'w-full text-right tabular-nums')}>{text}</span> : <Empty variant={variant} />}
        </Shell>
      );
    }
    case 'files':
      return (
        <Shell variant={variant} editable={false}>
          <span className="text-xs text-ink-4">Open the task to add files</span>
        </Shell>
      );
  }
  return null;
}

function DateCell({ variant, editable, value, shown, display, onChange, label }: { variant: CellVariant; editable: boolean; value: { iso: string | null; allDay: boolean }; shown: string | null; display: ReactNode; onChange: (v: { iso: string | null; allDay: boolean }) => void; label: string }) {
  const env = useFieldEnv();
  const [open, setOpen] = useState(false);
  const body = (
    // Named by the date as shown ("Tomorrow"), not the stored ISO day, so speech input matches what is on screen.
    <Shell variant={variant} editable={editable} aria-label={`${label}: ${shown ?? 'empty'}`}>
      {display ?? (variant === 'panel' ? <span className="flex items-center gap-1.5 text-ink-4"><CalendarDays size={13} /> Empty</span> : <Empty variant={variant} />)}
      {display && variant === 'panel' && editable && (
        // A mouse shortcut only (it sits inside the cell's button): keyboard and screen-reader users
        // clear the date from the picker, so it stays out of the accessibility tree.
        <span
          aria-hidden
          title="Clear date"
          className="ml-auto rounded p-0.5 text-ink-4 opacity-0 group-hover/cell:opacity-100 hover:text-ink pointer-coarse:opacity-100"
          onClick={(e) => {
            e.stopPropagation();
            onChange({ iso: null, allDay: true });
          }}
        >
          <X size={12} />
        </span>
      )}
    </Shell>
  );
  if (!editable) return body;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{body}</PopoverTrigger>
      <PopoverContent className="p-0" onClick={(e) => e.stopPropagation()}>
        <DatePicker label={label} value={value} tz={env.tz} weekStart={env.weekStart} onChange={onChange} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

function LongTextCell({ variant, editable, value, onCommit }: { variant: CellVariant; editable: boolean; value: string; onCommit: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const body = (
    <Shell variant={variant} editable={editable}>
      {value ? <span className={cn('text-ink-2', variant === 'panel' ? 'line-clamp-3 whitespace-pre-wrap' : 'truncate')}>{value}</span> : <Empty variant={variant} />}
    </Shell>
  );
  if (!editable) return body;
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) setDraft(value);
        else if (draft !== value) onCommit(draft);
        setOpen(o);
      }}
    >
      <PopoverTrigger asChild>{body}</PopoverTrigger>
      <PopoverContent className="p-2" onClick={(e) => e.stopPropagation()}>
        <textarea autoFocus rows={6} className="w-72 resize-y rounded-md border border-line bg-panel p-2 text-[13px] outline-none focus:border-accent" value={draft} onChange={(e) => setDraft(e.target.value)} />
      </PopoverContent>
    </Popover>
  );
}
