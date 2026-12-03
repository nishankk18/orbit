/**
 * One Kanban card: title, the view's fields (editable in place), activity badges and a menu. The
 * whole card drags; dropping on its top or bottom half places cards before or after it.
 */
import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { preserveOffsetOnSource } from '@atlaskit/pragmatic-drag-and-drop/utils/preserve-offset-on-source';
import { setCustomNativeDragPreview } from '@atlaskit/pragmatic-drag-and-drop/utils/set-custom-native-drag-preview';
import { attachClosestEdge, extractClosestEdge, type Edge } from '@atlaskit/pragmatic-drag-and-drop-hitbox/closest-edge';
import { AlignLeft, CalendarPlus, Check, CornerDownRight, Flag, ListChecks, ListTree, MessageSquare, MoreHorizontal, Paperclip, Pencil, Repeat, Tag, UserRoundPlus, type LucideIcon } from 'lucide-react';
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';

import { updateTasks } from '../../../data/mutations';
import type { TaskPatch } from '../../../data/reconcile';
import { isDone, type EngineContext } from '../../../engine/context';
import type { FieldDef } from '../../../engine/fields';
import { cn } from '../../../lib/cn';
import type { TaskRow } from '../../../lib/types';
import { useSelection } from '../../../stores/selection';
import { Popover, PopoverContent, PopoverTrigger } from '../../../ui/Popover';
import { DatePicker } from '../../fields/DatePicker';
import { FieldCell } from '../../fields/FieldCell';
import { useFieldEnv } from '../../fields/env';
import { PeoplePicker, PriorityPicker, StatusIcon, StatusPicker, TagPicker } from '../../fields/pickers';
import { TaskMenu } from '../common';
import { isEmptyValue } from './boardModel';

/** Drag data a board card carries; matches List so the sidebar accepts drops onto lists. */
export type TaskDragData = { type: 'task'; id: string; ids: string[]; groupKey: string; listId: string; parentId: string | null };

// Fields that offer a one-click "set" button on hover while empty; the rest only show when set.
const QUICK_SET = new Set(['assignees', 'due_at', 'start_at', 'priority', 'tags']);

// Shown while the card is hovered or has keyboard focus. Focus from a click does not count: a card
// clicked to select it would otherwise keep its buttons out after the pointer has left.
const revealed =
  'group-hover/card:pointer-events-auto group-hover/card:opacity-100 group-focus-visible/card:pointer-events-auto group-focus-visible/card:opacity-100 group-has-[:focus-visible]/card:pointer-events-auto group-has-[:focus-visible]/card:opacity-100';

// Hidden otherwise, and never on touch screens, where an invisible button would swallow the tap
// that should open the task.
const revealOnHover = cn('pointer-events-none opacity-0 pointer-coarse:hidden', revealed);

function QuickSetButton({ label, icon: Icon, faint, ...rest }: { label: string; icon: LucideIcon; faint?: boolean } & React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      onClick={(e) => {
        e.stopPropagation();
        rest.onClick?.(e);
      }}
      className={cn(
        'flex size-6 items-center justify-center rounded text-ink-4 transition-opacity hover:bg-hover hover:text-ink-2 data-[state=open]:pointer-events-auto data-[state=open]:opacity-100',
        // On a card with nothing set they are the only thing below the title: a faint row reads as
        // "nothing set yet" where an invisible one leaves a blank band.
        faint ? cn('opacity-50 pointer-coarse:hidden', revealed) : revealOnHover,
      )}
    >
      <Icon size={14} aria-hidden />
    </button>
  );
}

/** The empty state of a quick-set field: an icon that opens the same picker FieldCell uses. */
function QuickSet({ field, task, faint }: { field: FieldDef; task: TaskRow; faint: boolean }) {
  const env = useFieldEnv();
  const [dateOpen, setDateOpen] = useState(false);
  const update = (patch: TaskPatch) => void updateTasks([task.id], patch);
  switch (field.type) {
    case 'assignees':
      return (
        <PeoplePicker people={env.people} me={env.me} value={task.assignee_ids} onChange={(ids) => update({ assignee_ids: ids })}>
          <QuickSetButton label="Assign" faint={faint} icon={UserRoundPlus} />
        </PeoplePicker>
      );
    case 'priority':
      return (
        <PriorityPicker value={task.priority} onChange={(p) => update({ priority: p })}>
          <QuickSetButton label="Set priority" faint={faint} icon={Flag} />
        </PriorityPicker>
      );
    case 'tags':
      return (
        <TagPicker tags={env.tagsForList(task.list_id)} value={task.tag_ids} onChange={(ids) => update({ tag_ids: ids })} onCreate={(name) => env.createTagIn(task.list_id, name)}>
          <QuickSetButton label="Add tags" faint={faint} icon={Tag} />
        </TagPicker>
      );
    case 'due_at':
    case 'start_at': {
      const due = field.type === 'due_at';
      return (
        <Popover open={dateOpen} onOpenChange={setDateOpen}>
          <PopoverTrigger asChild>
            <QuickSetButton label={due ? 'Set due date' : 'Set start date'} faint={faint} icon={CalendarPlus} />
          </PopoverTrigger>
          <PopoverContent className="p-0" onClick={(e) => e.stopPropagation()}>
            <DatePicker
              label={field.name}
              value={{ iso: null, allDay: true }}
              tz={env.tz}
              weekStart={env.weekStart}
              onChange={(v) => update(due ? { due_at: v.iso, due_all_day: v.allDay } : { start_at: v.iso, start_all_day: v.allDay })}
              onClose={() => setDateOpen(false)}
            />
          </PopoverContent>
        </Popover>
      );
    }
  }
  return null;
}

function Badge({ icon: Icon, label, className, children }: { icon: LucideIcon; label: string; className?: string; children?: ReactNode }) {
  return (
    <span title={label} className={cn('inline-flex h-5 items-center gap-0.5 text-[11px] text-ink-3 tabular-nums', className)}>
      <Icon size={12} aria-hidden />
      {children != null && <span aria-hidden>{children}</span>}
      <span className="sr-only">{label}</span>
    </span>
  );
}

function Badges({ task, subtasks }: { task: TaskRow; subtasks: number }) {
  const checklistDone = task.checklist_total > 0 && task.checklist_done === task.checklist_total;
  return (
    <>
      {subtasks > 0 && (
        <Badge icon={ListTree} label={`${subtasks} subtask${subtasks === 1 ? '' : 's'}`}>
          {subtasks}
        </Badge>
      )}
      {task.checklist_total > 0 && (
        <Badge icon={ListChecks} label={`Checklist: ${task.checklist_done} of ${task.checklist_total} done`} className={cn(checklistDone && 'text-ok')}>
          {task.checklist_done}/{task.checklist_total}
        </Badge>
      )}
      {task.has_description && <Badge icon={AlignLeft} label="Has a description" />}
      {task.comment_count > 0 && (
        <Badge icon={MessageSquare} label={`${task.comment_count} comment${task.comment_count === 1 ? '' : 's'}`}>
          {task.comment_count}
        </Badge>
      )}
      {task.attachment_count > 0 && (
        <Badge icon={Paperclip} label={`${task.attachment_count} attachment${task.attachment_count === 1 ? '' : 's'}`}>
          {task.attachment_count}
        </Badge>
      )}
      {task.recurrence && <Badge icon={Repeat} label="Repeats" />}
    </>
  );
}

function TitleEditor({ task, onDone }: { task: TaskRow; onDone: (byKeyboard: boolean) => void }) {
  const [value, setValue] = useState(task.title);
  // Enter and Escape unmount the editor, and some browsers then fire blur: settle exactly once, so
  // Escape really discards and Enter does not write twice.
  const settled = useRef(false);
  const finish = (save: boolean, byKeyboard = false) => {
    if (settled.current) return;
    settled.current = true;
    onDone(byKeyboard);
    if (save && value.trim() && value.trim() !== task.title) void updateTasks([task.id], { title: value.trim() });
  };

  return (
    <textarea
      autoFocus
      aria-label="Task name"
      rows={2}
      className="min-w-0 flex-1 resize-none rounded-md border border-accent bg-panel px-1.5 py-1 text-[13px] leading-snug outline-none"
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setValue(e.target.value.replace(/\n/g, ' '))}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(true, true);
        }
        if (e.key === 'Escape') finish(false, true);
      }}
    />
  );
}

/** A lifted copy of the card under the pointer, with a count when several cards travel together. */
function renderPreview(source: HTMLElement, count: number) {
  return ({ container }: { container: HTMLElement }) => {
    const wrap = document.createElement('div');
    wrap.className = 'relative p-2';
    wrap.style.width = `${source.offsetWidth + 16}px`;
    if (count > 1) {
      const behind = document.createElement('div');
      behind.className = 'absolute inset-2 translate-x-1.5 translate-y-1.5 rounded-lg border border-line bg-panel shadow-card';
      wrap.appendChild(behind);
    }
    const clone = source.cloneNode(true) as HTMLElement;
    clone.removeAttribute('data-card-id');
    clone.classList.remove('opacity-40', 'opacity-75', 'shadow-card');
    clone.classList.add('shadow-lift');
    clone.style.transform = 'rotate(1.5deg)';
    wrap.appendChild(clone);
    if (count > 1) {
      const badge = document.createElement('span');
      badge.className = 'absolute top-0 right-0 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-semibold text-white shadow-card';
      badge.textContent = String(count);
      wrap.appendChild(badge);
    }
    container.appendChild(wrap);
  };
}

export type BoardCardProps = {
  task: TaskRow;
  groupKey: string;
  fields: FieldDef[];
  ctx: EngineContext;
  /** Show the clickable status icon (when the columns are not statuses). */
  showStatus: boolean;
  subtasks: number;
  /** False for a parent shown only because one of its subtasks matched the filter. */
  matched: boolean;
  /** Part of the drag in progress. */
  dimmed: boolean;
  /** The one card in the board that Tab lands on. */
  tabStop: boolean;
  /** Manual order: show where a drop will land. Sorted boards only change the column. */
  manual: boolean;
  /** Can tasks be dropped into this card's column at all? */
  droppable: boolean;
  position: number;
  setSize: number;
  hintId: string;
  onCardClick: (e: React.MouseEvent, id: string, groupKey: string) => void;
  onCardFocus: (id: string, groupKey: string) => void;
};

export const BoardCard = memo(function BoardCard({ task, groupKey, fields, ctx, showStatus, subtasks, matched, dimmed, tabStop, manual, droppable, position, setSize, hintId, onCardClick, onCardFocus }: BoardCardProps) {
  const env = useFieldEnv();
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState<Edge | null>(null);
  const [editing, setEditing] = useState(false);
  const selected = useSelection((s) => s.ids.has(task.id));
  const canEdit = env.perm(task.list_id) >= 3;
  const done = isDone(task);
  const status = env.statusById.get(task.status_id ?? '');
  const parent = task.parent_id ? ctx.tasksById.get(task.parent_id) : undefined;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target = dropTargetForElements({
      element: el,
      // A card is a target for itself too: otherwise the column underneath catches a card dropped
      // back where it started and sends it to the bottom.
      canDrop: ({ source }) => droppable && source.data.type === 'task',
      getData: ({ input, element }) => attachClosestEdge({ type: 'board-card', id: task.id, groupKey }, { input, element, allowedEdges: ['top', 'bottom'] }),
      // Keeps the line showing while the pointer crosses the gap between two cards.
      getIsSticky: () => true,
      // No line beside a card that is itself travelling: dropping there leaves things as they are.
      onDrag: ({ self, source }) => setEdge((source.data as TaskDragData).ids?.includes(task.id) || source.data.id === task.id ? null : extractClosestEdge(self.data)),
      onDragLeave: () => setEdge(null),
      onDrop: () => setEdge(null),
    });
    if (!canEdit || editing) return target;
    return combine(
      target,
      draggable({
        element: el,
        getInitialData: (): TaskDragData => {
          const sel = useSelection.getState().ids;
          const ids = sel.has(task.id) && sel.size > 1 ? [...sel] : [task.id];
          return { type: 'task', id: task.id, ids, groupKey, listId: task.list_id, parentId: task.parent_id };
        },
        onGenerateDragPreview: ({ nativeSetDragImage, location, source }) => {
          const sel = useSelection.getState().ids;
          const count = sel.has(task.id) ? Math.max(1, sel.size) : 1;
          const offset = preserveOffsetOnSource({ element: source.element, input: location.current.input });
          setCustomNativeDragPreview({
            nativeSetDragImage,
            // The preview is padded by 8px so its shadow and tilt are not clipped.
            getOffset: (args) => {
              const o = offset(args);
              return { x: o.x + 8, y: o.y + 8 };
            },
            render: renderPreview(source.element, count),
          });
        },
      }),
    );
  }, [task.id, task.list_id, task.parent_id, groupKey, canEdit, editing, droppable]);

  // Values first, then the hover-only "set" buttons: an invisible button between two values would
  // leave a hole in the row (a lone flag floating mid-card when the assignee and date are empty).
  const set = fields.filter((f) => !isEmptyValue(f, f.get(task, ctx)));
  const unset = canEdit ? fields.filter((f) => QUICK_SET.has(f.type) && !set.includes(f)) : [];
  const badges = subtasks > 0 || task.checklist_total > 0 || task.has_description || task.comment_count > 0 || task.attachment_count > 0 || !!task.recurrence;
  // Nothing but the "set" buttons: shown faintly with a pointer, and not at all on touch screens.
  const onlyQuickSet = !set.length && !badges;
  const shown = [...set.map((f) => <FieldCell key={f.id} field={f} task={task} ctx={ctx} variant="card" />), ...unset.map((f) => <QuickSet key={f.id} field={f} task={task} faint={onlyQuickSet} />)];
  const hasMeta = shown.length > 0 || badges;
  const title = task.title || 'Untitled';

  return (
    <div
      ref={ref}
      role="listitem"
      tabIndex={tabStop ? 0 : -1}
      data-card-id={task.id}
      data-group-key={groupKey}
      aria-label={`${title}${selected ? ', selected' : ''}${done ? ', done' : ''}`}
      aria-describedby={hintId}
      aria-posinset={position}
      aria-setsize={setSize}
      onClick={(e) => {
        // Clicks inside pickers and menus bubble here through React portals; only the card counts.
        if (!editing && ref.current?.contains(e.target as Node)) onCardClick(e, task.id, groupKey);
      }}
      onFocus={(e) => e.target === e.currentTarget && onCardFocus(task.id, groupKey)}
      onKeyDown={(e) => {
        if (e.key === 'F2' && e.target === e.currentTarget && canEdit) {
          e.preventDefault();
          setEditing(true);
        }
      }}
      className={cn(
        'group/card relative rounded-lg border p-2.5 text-[13px] shadow-card transition-[border-color,background-color,opacity] outline-none select-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-subtle dark:focus-visible:ring-offset-sidebar',
        selected ? 'border-accent bg-accent-soft' : cn('border-line hover:border-line-strong', done ? 'bg-subtle' : 'bg-panel'),
        dimmed ? 'opacity-40' : (done || !matched) && !selected && 'opacity-75 hover:opacity-100',
      )}
    >
      {edge && manual && (
        <div aria-hidden className={cn('pointer-events-none absolute -inset-x-px z-10 h-0.5 rounded-full bg-accent', edge === 'top' ? '-top-[5px]' : '-bottom-[5px]')}>
          <span className="absolute -top-[3px] -left-1 size-2 rounded-full border-2 border-accent bg-canvas" />
        </div>
      )}
      {selected && (
        <span aria-hidden className="absolute -top-1.5 -left-1.5 flex size-4 items-center justify-center rounded-full bg-accent text-white shadow-card">
          <Check size={10} strokeWidth={3} />
        </span>
      )}

      {parent && (
        <div className="mb-1 flex min-w-0 items-center gap-1 pr-6 text-[11px] text-ink-4">
          <CornerDownRight size={11} className="shrink-0" aria-hidden />
          <span className="truncate">{parent.title || 'Untitled'}</span>
        </div>
      )}

      <div className={cn('flex items-start gap-1.5', !editing && 'pr-6')}>
        {showStatus &&
          (canEdit ? (
            <StatusPicker statuses={env.statusesForList(task.list_id)} value={task.status_id} onChange={(id) => void updateTasks([task.id], { status_id: id })}>
              <button type="button" aria-label={`Status: ${status?.name ?? 'none'}`} title={status?.name} onClick={(e) => e.stopPropagation()} className="-my-0.5 -ml-0.5 flex size-[22px] shrink-0 items-center justify-center rounded hover:bg-active">
                <StatusIcon status={status} />
              </button>
            </StatusPicker>
          ) : (
            <span className="flex size-[18px] shrink-0 items-center justify-center" title={status?.name}>
              <StatusIcon status={status} />
            </span>
          ))}
        {editing ? (
          <TitleEditor
            task={task}
            onDone={(byKeyboard) => {
              setEditing(false);
              // Back to the card, so the arrow keys carry on from here; a click elsewhere keeps its focus.
              if (byKeyboard) ref.current?.focus({ preventScroll: true });
            }}
          />
        ) : (
          <span className={cn('line-clamp-3 min-w-0 font-medium break-words text-ink', done && 'text-ink-3 line-through decoration-ink-4', !task.title && 'text-ink-4')}>{title}</span>
        )}
      </div>

      {hasMeta && (
        <div className={cn('mt-2 flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1', onlyQuickSet && 'pointer-coarse:hidden')}>
          {shown}
          <span className="ml-auto flex items-center gap-2 pl-1">
            <Badges task={task} subtasks={subtasks} />
          </span>
        </div>
      )}

      {/* Shown on hover over the end of the title, on the card's own colour so the text does not
          run underneath. A click on the card opens the task, so renaming in place needs a button. */}
      {!editing && (
        <div
          className={cn(
            'absolute top-1.5 right-1.5 flex items-center gap-0.5 rounded-md opacity-0 group-hover/card:opacity-100 group-focus-visible/card:opacity-100 group-has-[:focus-visible]/card:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:opacity-100',
            selected ? 'bg-accent-soft' : done ? 'bg-subtle' : 'bg-panel',
          )}
        >
          {canEdit && (
            <button
              type="button"
              aria-label={`Rename ${title}`}
              title="Rename (F2)"
              onClick={(e) => {
                e.stopPropagation();
                setEditing(true);
              }}
              className={cn('flex size-6 items-center justify-center rounded-md text-ink-3 hover:bg-active hover:text-ink', revealOnHover)}
            >
              <Pencil size={13} aria-hidden />
            </button>
          )}
          <TaskMenu task={task}>
            <button type="button" aria-label={`Actions for ${title}`} onClick={(e) => e.stopPropagation()} className="flex size-6 items-center justify-center rounded-md text-ink-3 hover:bg-active hover:text-ink">
              <MoreHorizontal size={14} />
            </button>
          </TaskMenu>
        </div>
      )}
    </div>
  );
});
