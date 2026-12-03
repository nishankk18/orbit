/**
 * Bulk actions for the selected tasks: one request (one batch, one Undo) per action.
 */
import { Archive, ArrowRightLeft, CalendarDays, CircleDot, Flag, Repeat, Tag, Trash2, UserPlus, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';

import { trashTasks, updateTasks } from '../../data/mutations';
import { todayKey } from '../../lib/dates';
import type { TaskRow } from '../../lib/types';
import { useSelection } from '../../stores/selection';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { DatePicker } from '../fields/DatePicker';
import { useFieldEnv } from '../fields/env';
import { ListChooser } from '../fields/LocationPicker';
import { PeopleList, PriorityPicker, StatusList, TagPicker } from '../fields/pickers';
import { RecurrenceEditor } from '../task/RecurrenceEditor';
import { repeatBatches } from './repeat';

function BarButton({ icon, children, ...rest }: { icon: ReactNode; children: string } & Omit<ComponentProps<'button'>, 'children'>) {
  return (
    // Below md only the icon shows, so the name and tooltip carry the label.
    <button {...rest} aria-label={children} title={children} className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[13px] text-ink-2 hover:bg-hover hover:text-ink md:px-2.5">
      {icon}
      <span className="hidden md:inline">{children}</span>
    </button>
  );
}

export function BulkBar({ tasks }: { tasks: TaskRow[] }) {
  const env = useFieldEnv();
  const ids = useSelection((s) => s.ids);
  const clear = useSelection((s) => s.clear);
  const [open, setOpen] = useState<string | null>(null);
  const selected = useMemo(() => tasks.filter((t) => ids.has(t.id)), [tasks, ids]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && ids.size && !(e.target as HTMLElement).closest('input, textarea, [contenteditable=true], [role=dialog]')) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ids.size, clear]);

  if (!selected.length) return null;
  const list = selected.map((t) => t.id);
  const n = selected.length;
  const first = selected[0]!;
  const label = (what: string) => `${what} on ${n} task${n === 1 ? '' : 's'}`;
  const editable = selected.every((t) => env.perm(t.list_id) >= 3);
  const close = () => setOpen(null);
  // The editor starts from the shared rule when every selected task has the same one.
  const sameRule = selected.every((t) => JSON.stringify(t.recurrence) === JSON.stringify(first.recurrence));

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-3">
      <div className="pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-xl border border-line bg-panel p-1 shadow-lift animate-pop">
        <span className="flex shrink-0 items-center gap-2 px-1.5 text-[13px] font-medium sm:px-2">
          <span className="flex size-5 items-center justify-center rounded-md bg-accent text-[11px] text-white">{n}</span>
          <span className="hidden sm:inline">selected</span>
        </span>
        <div className="mx-0.5 h-5 w-px shrink-0 bg-line sm:mx-1" />
        {editable && (
          <>
            <Popover open={open === 'status'} onOpenChange={(o) => setOpen(o ? 'status' : null)}>
              <PopoverTrigger asChild>
                <BarButton icon={<CircleDot size={14} />}>Status</BarButton>
              </PopoverTrigger>
              <PopoverContent side="top" className="p-0">
                <StatusList statuses={env.statusesForList(first.list_id)} value={null} onSelect={(id) => { close(); void updateTasks(list, { status_id: id }, { undo: label('Status changed') }); }} />
              </PopoverContent>
            </Popover>
            <Popover open={open === 'people'} onOpenChange={(o) => setOpen(o ? 'people' : null)}>
              <PopoverTrigger asChild>
                <BarButton icon={<UserPlus size={14} />}>Assign</BarButton>
              </PopoverTrigger>
              <PopoverContent side="top" className="p-0">
                <PeopleList people={env.people} me={env.me} value={[]} onToggle={(id) => { close(); void updateTasks(list, { assignee_ids_add: [id] }, { undo: label('Assigned') }); }} />
              </PopoverContent>
            </Popover>
            <Popover open={open === 'date'} onOpenChange={(o) => setOpen(o ? 'date' : null)}>
              <PopoverTrigger asChild>
                <BarButton icon={<CalendarDays size={14} />}>Due date</BarButton>
              </PopoverTrigger>
              <PopoverContent side="top" className="p-0">
                <DatePicker label="Due date" value={{ iso: null, allDay: true }} tz={env.tz} weekStart={env.weekStart} onClose={close} onChange={(v) => void updateTasks(list, { due_at: v.iso, due_all_day: v.allDay }, { undo: label('Due date set') })} />
              </PopoverContent>
            </Popover>
            <PriorityPicker value={0} onChange={(p) => void updateTasks(list, { priority: p }, { undo: label('Priority set') })}>
              <span>
                <BarButton icon={<Flag size={14} />}>Priority</BarButton>
              </span>
            </PriorityPicker>
            <TagPicker tags={env.tagsForList(first.list_id)} value={[]} onChange={(tagIds) => tagIds.length && void updateTasks(list, { tag_ids_add: tagIds }, { undo: label('Tagged') })} onCreate={(name) => env.createTagIn(first.list_id, name)}>
              <span>
                <BarButton icon={<Tag size={14} />}>Tag</BarButton>
              </span>
            </TagPicker>
            <RecurrenceEditor
              task={{ ...first, recurrence: sameRule ? first.recurrence : null }}
              tz={env.tz}
              weekStart={env.weekStart}
              onSave={(patch) => {
                const rule = patch.recurrence ?? null;
                // Dated and undated tasks may need separate updates; each Undo names only its own tasks.
                for (const b of repeatBatches(selected, rule, todayKey(env.tz)))
                  void updateTasks(b.ids, b.patch, { undo: `${rule ? 'Repeat set' : 'Repeat removed'} on ${b.ids.length} task${b.ids.length === 1 ? '' : 's'}` });
              }}
            >
              <span>
                <BarButton icon={<Repeat size={14} />}>Repeat</BarButton>
              </span>
            </RecurrenceEditor>
            <Popover open={open === 'move'} onOpenChange={(o) => setOpen(o ? 'move' : null)}>
              <PopoverTrigger asChild>
                <BarButton icon={<ArrowRightLeft size={14} />}>Move</BarButton>
              </PopoverTrigger>
              <PopoverContent side="top" className="p-0">
                <ListChooser onSelect={(listId) => { close(); void updateTasks(list, { list_id: listId }, { undo: `Moved ${n} task${n === 1 ? '' : 's'} to ${env.tree.byId.get(listId)?.name}` }); clear(); }} />
              </PopoverContent>
            </Popover>
            <BarButton icon={<Archive size={14} />} onClick={() => { void updateTasks(list, { archived: true }, { undo: `Archived ${n} task${n === 1 ? '' : 's'}` }); clear(); }}>
              Archive
            </BarButton>
            <BarButton icon={<Trash2 size={14} />} onClick={() => { void trashTasks(list); clear(); }}>
              Delete
            </BarButton>
          </>
        )}
        <div className="mx-0.5 h-5 w-px shrink-0 bg-line sm:mx-1" />
        <button aria-label="Clear selection" onClick={clear} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-3 hover:bg-hover hover:text-ink">
          <X size={15} />
        </button>
      </div>
    </div>
  );
}
