/**
 * The task's properties: built-in fields, repeat, watchers, who made it, and every custom field
 * that applies to its list. Each value is the same FieldCell the views use, so editing here and in
 * a list behaves identically. Empty fields can be hidden (a per-person preference) and new fields
 * added without leaving the task.
 */
import {
  CalendarClock,
  CalendarDays,
  CircleCheckBig,
  Clock,
  Eye,
  Flag,
  Gauge,
  Layers,
  List,
  Plus,
  Repeat,
  Tag,
  Timer,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';

import { setWatching, updateTasks } from '../../data/mutations';
import type { TaskPatch } from '../../data/reconcile';
import type { EngineContext } from '../../engine/context';
import { BUILTIN_FIELDS, fieldsForScope, type FieldDef } from '../../engine/fields';
import { formatTaskDate } from '../../lib/dates';
import { cn } from '../../lib/cn';
import { describeRecurrence } from '../../lib/recurrence';
import type { CustomField, TaskRow } from '../../lib/types';
import { Avatar, AvatarStack } from '../../ui/Avatar';
import { Switch } from '../../ui/misc';
import { Tooltip } from '../../ui/Tooltip';
import { useFieldEnv } from '../fields/env';
import { FieldCell } from '../fields/FieldCell';
import { FieldEditorDialog, fieldTypeIcon } from '../fields/FieldEditorDialog';
import { PeoplePicker } from '../fields/pickers';
import { useLocalSet } from '../views/common';
import { FieldFiles } from './Attachments';
import { RecurrenceEditor } from './RecurrenceEditor';

// ---------------------------------------------------------------------------------------------
// Emptiness (for "Hide empty fields")
// ---------------------------------------------------------------------------------------------

export function isEmptyValue(v: unknown): boolean {
  if (v == null || v === '' || v === false) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'number') return Number.isNaN(v);
  if (typeof v === 'object' && !(v instanceof Date)) {
    // Location and date values are objects; empty ones carry no address or instant.
    const o = v as { address?: unknown; at?: unknown };
    if ('address' in o) return !o.address;
    if ('at' in o) return !o.at;
  }
  return false;
}

/**
 * A watcher edit as additions and removals rather than the whole list, so it cannot undo a follow
 * someone else made in the meantime. Null when nothing changed.
 */
export function watcherPatch(current: readonly string[], next: readonly string[]): TaskPatch | null {
  const add = next.filter((id) => !current.includes(id));
  const remove = current.filter((id) => !next.includes(id));
  if (!add.length && !remove.length) return null;
  return { ...(add.length ? { watcher_ids_add: add } : {}), ...(remove.length ? { watcher_ids_remove: remove } : {}) };
}

/** Whether a field has nothing to show for this task. Files live in attachments, so never "empty" here. */
export function isFieldEmpty(field: FieldDef, task: TaskRow, ctx: EngineContext): boolean {
  if (field.type === 'files') return false;
  if (field.type === 'priority') return !task.priority;
  return isEmptyValue(field.get(task, ctx));
}

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------

const BUILTIN_ROWS: { id: string; label: string; icon: LucideIcon }[] = [
  { id: 'assignees', label: 'Assignees', icon: Users },
  { id: 'start_at', label: 'Start date', icon: CalendarClock },
  { id: 'due_at', label: 'Due date', icon: CalendarDays },
  { id: 'priority', label: 'Priority', icon: Flag },
  { id: 'tags', label: 'Tags', icon: Tag },
  { id: 'estimate', label: 'Time estimate', icon: Timer },
  { id: 'points', label: 'Sprint points', icon: Gauge },
];

function Row({ icon: Icon, label, labelAction, children, title }: { icon: LucideIcon; label: string; labelAction?: () => void; children: ReactNode; title?: string }) {
  const labelBody = (
    <>
      <Icon size={14} className="shrink-0 text-ink-4" aria-hidden />
      <span className="truncate">{label}</span>
    </>
  );
  return (
    <div className="grid min-h-9 grid-cols-[minmax(96px,34%)_minmax(0,1fr)] items-center gap-1 sm:grid-cols-[124px_minmax(0,1fr)]" role="group" aria-label={label}>
      {labelAction ? (
        <button onClick={labelAction} title={title ?? `Edit “${label}”`} className="flex h-8 min-w-0 items-center gap-2 rounded-md px-1 text-left text-[13px] text-ink-3 hover:bg-hover hover:text-ink-2">
          {labelBody}
        </button>
      ) : (
        <div className="flex h-8 min-w-0 items-center gap-2 px-1 text-[13px] text-ink-3" title={title}>
          {labelBody}
        </div>
      )}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Special rows
// ---------------------------------------------------------------------------------------------

function Watchers({ task, canEdit }: { task: TaskRow; canEdit: boolean }) {
  const env = useFieldEnv();
  const watching = task.watcher_ids.includes(env.me);
  const people = task.watcher_ids.map((id) => env.peopleById.get(id));
  const stack = task.watcher_ids.length ? <AvatarStack people={people} size="sm" max={5} /> : <span className="text-ink-4">Nobody</span>;
  return (
    <div className="flex min-h-8 items-center gap-2">
      {canEdit ? (
        <PeoplePicker
          people={env.people}
          me={env.me}
          value={task.watcher_ids}
          onChange={(ids) => {
            const patch = watcherPatch(task.watcher_ids, ids);
            if (patch) void updateTasks([task.id], patch);
          }}
        >
          <button aria-label={`Watchers: ${task.watcher_ids.length}. Edit`} className="flex min-h-8 min-w-0 items-center rounded-md px-2 text-[13px] hover:bg-hover">
            {stack}
          </button>
        </PeoplePicker>
      ) : (
        <span className="flex min-h-8 items-center px-2 text-[13px]">{stack}</span>
      )}
      {/* Anyone who can see the task can follow it (set_watching needs only view access). */}
      <button
        aria-pressed={watching}
        onClick={() => void setWatching(task.id, !watching, env.me)}
        className={cn('ml-auto flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium transition-colors', watching ? 'text-ink-3 hover:bg-hover hover:text-ink' : 'bg-accent-soft text-accent-ink hover:bg-accent/15')}
      >
        <Eye size={12} aria-hidden /> {watching ? 'Unfollow' : 'Follow'}
      </button>
    </div>
  );
}

function RepeatValue({ task, canEdit }: { task: TaskRow; canEdit: boolean }) {
  const env = useFieldEnv();
  const body = (
    <button disabled={!canEdit} aria-label={task.recurrence ? `Repeats: ${describeRecurrence(task.recurrence)}. Edit` : 'Doesn’t repeat. Set up repeat'} className="flex min-h-8 w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-[13px] hover:bg-hover disabled:cursor-default disabled:hover:bg-transparent">
      {task.recurrence ? (
        <>
          <Repeat size={13} className="shrink-0 text-accent" aria-hidden />
          <span className="truncate text-ink-2">{describeRecurrence(task.recurrence)}</span>
        </>
      ) : (
        <span className="text-ink-4">Doesn’t repeat</span>
      )}
    </button>
  );
  if (!canEdit) return body;
  return (
    <RecurrenceEditor task={task} tz={env.tz} weekStart={env.weekStart} onSave={(patch) => void updateTasks([task.id], patch, { undo: patch.recurrence ? 'Repeat updated' : 'Repeat removed' })}>
      {body}
    </RecurrenceEditor>
  );
}

/** The exact moment, in the person's own zone (not the browser's), for hover titles. */
function exactTime(iso: string, tz: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return new Date(iso).toLocaleString();
  }
}

function Created({ task, ctx }: { task: TaskRow; ctx: EngineContext }) {
  const env = useFieldEnv();
  const creator = task.created_by ? env.peopleById.get(task.created_by) : undefined;
  const when = formatTaskDate(task.created_at, false, env.tz, ctx.now);
  return (
    <span className="flex min-h-8 min-w-0 items-center gap-1.5 px-2 py-1 text-[13px]" title={exactTime(task.created_at, env.tz)}>
      {creator && <Avatar person={creator} size="sm" tooltip={false} />}
      {/* In a narrow column the time drops under the name rather than squeezing it to "A…". */}
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 leading-4">
        <span className="max-w-full truncate text-ink-2">{creator?.display_name ?? (task.created_by ? 'Former member' : 'Orbit')}</span>
        <span className="whitespace-nowrap text-ink-4">{when}</span>
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Grid
// ---------------------------------------------------------------------------------------------

export function Properties({ task, ctx, canEdit }: { task: TaskRow; ctx: EngineContext; canEdit: boolean }) {
  const env = useFieldEnv();
  const [prefs, togglePref] = useLocalSet('task.properties');
  const hideEmpty = prefs.has('hideEmpty');
  const [dialog, setDialog] = useState<{ field?: CustomField } | null>(null);
  // Fields added from here stay visible even while empty fields are hidden.
  const [justAdded, setJustAdded] = useState<string[]>([]);
  const hasGroups = env.groupsForList(task.list_id).length > 0;

  const customFields = useMemo(() => fieldsForScope([task.list_id], ctx).filter((f) => !f.builtin), [task.list_id, ctx]);
  const canManage = (f: CustomField) => (f.scope_id ? env.perm(f.scope_id) >= 3 : env.role === 'owner' || env.role === 'admin');

  type Entry = { key: string; empty: boolean; node: ReactNode };
  const entries: Entry[] = [];
  for (const r of BUILTIN_ROWS) {
    const field = BUILTIN_FIELDS.get(r.id)!;
    entries.push({
      key: r.id,
      empty: isFieldEmpty(field, task, ctx),
      node: (
        <Row icon={r.icon} label={r.label}>
          <FieldCell field={field} task={task} ctx={ctx} variant="panel" />
        </Row>
      ),
    });
  }
  entries.push({
    key: 'repeat',
    empty: !task.recurrence,
    node: (
      <Row icon={Repeat} label="Repeat">
        <RepeatValue task={task} canEdit={canEdit} />
      </Row>
    ),
  });
  entries.push({
    key: 'list',
    empty: false,
    node: (
      <Row icon={List} label="List">
        <FieldCell field={BUILTIN_FIELDS.get('list')!} task={task} ctx={ctx} variant="panel" />
      </Row>
    ),
  });
  if (hasGroups) {
    entries.push({
      key: 'group',
      empty: !task.group_id,
      node: (
        <Row icon={Layers} label="Group">
          <FieldCell field={BUILTIN_FIELDS.get('group')!} task={task} ctx={ctx} variant="panel" />
        </Row>
      ),
    });
  }
  entries.push({
    key: 'watchers',
    empty: false,
    node: (
      <Row icon={Eye} label="Watchers">
        <Watchers task={task} canEdit={canEdit} />
      </Row>
    ),
  });
  entries.push({
    key: 'created',
    empty: false,
    node: (
      <Row icon={Clock} label="Created">
        <Created task={task} ctx={ctx} />
      </Row>
    ),
  });
  if (task.completed_at) {
    entries.push({
      key: 'completed',
      empty: false,
      node: (
        <Row icon={CircleCheckBig} label="Completed">
          <span className="flex min-h-8 items-center px-2 text-[13px] text-ink-2" title={exactTime(task.completed_at, env.tz)}>
            {formatTaskDate(task.completed_at, false, env.tz, ctx.now)}
          </span>
        </Row>
      ),
    });
  }
  for (const f of customFields) {
    const cf = f.custom!;
    const Icon = fieldTypeIcon(cf.type);
    const manage = canManage(cf);
    entries.push({
      key: f.id,
      empty: isFieldEmpty(f, task, ctx) && !justAdded.includes(f.id),
      node: (
        <Row icon={Icon} label={cf.name} title={cf.description || undefined} labelAction={manage ? () => setDialog({ field: cf }) : undefined}>
          {cf.type === 'files' ? <FieldFiles task={task} field={cf} canEdit={canEdit} /> : <FieldCell field={f} task={task} ctx={ctx} variant="panel" />}
        </Row>
      ),
    });
  }

  const shown = hideEmpty ? entries.filter((e) => !e.empty) : entries;
  const hiddenCount = entries.length - shown.length;

  // Two columns whenever the grid itself has the room (the panel, a narrow page), one in the full
  // page's side column or on a phone: sized by its container, wherever it is placed.
  return (
    <div className="@container">
      <div className="grid gap-x-6 @lg:grid-cols-2">
        {shown.map((e) => (
          <div key={e.key}>{e.node}</div>
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
        <label className="flex h-7 items-center gap-2 text-xs text-ink-3">
          <Switch checked={hideEmpty} onChange={(v) => togglePref('hideEmpty', v)} label="Hide empty fields" />
          Hide empty fields
        </label>
        {hideEmpty && hiddenCount > 0 && (
          <button onClick={() => togglePref('hideEmpty', false)} className="h-7 rounded-md px-1.5 text-xs text-ink-3 hover:bg-hover hover:text-ink">
            Show {hiddenCount} hidden
          </button>
        )}
        {canEdit && (
          <Tooltip content="Add a custom field to this list">
            <button onClick={() => setDialog({})} className="ml-auto flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-3 hover:bg-hover hover:text-ink">
              <Plus size={13} /> Add field
            </button>
          </Tooltip>
        )}
      </div>
      {dialog && (
        <FieldEditorDialog
          key={dialog.field?.id ?? 'new'}
          open
          onOpenChange={(o) => !o && setDialog(null)}
          field={dialog.field}
          defaultScope={task.list_id}
          onSaved={(f) => !dialog.field && setJustAdded((ids) => [...ids, f.id])}
        />
      )}
    </div>
  );
}
