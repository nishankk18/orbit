/**
 * The small pickers every view shares: status, priority, people, tags and options. Each is a
 * searchable, keyboard-friendly list (cmdk) inside a popover.
 */
import { Command } from 'cmdk';
import { Check, Flag, Plus, X } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';

import { cn } from '../../lib/cn';
import { inkOn } from '../../lib/contrast';
import { PRIORITIES, type FieldOption, type Profile, type Status, type Tag } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';

// ---------------------------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------------------------

export function StatusIcon({ status, size = 14 }: { status: Pick<Status, 'color' | 'category'> | undefined; size?: number }) {
  const color = status?.color ?? 'var(--ink-4)';
  const r = size / 2 - 1.25;
  const c = size / 2;
  if (!status || status.category === 'todo') {
    return (
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" aria-hidden>
        <circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth="1.75" strokeDasharray={status ? undefined : '2 2'} />
      </svg>
    );
  }
  if (status.category === 'active') {
    const inner = r - 2.25;
    return (
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" aria-hidden>
        <circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth="1.75" />
        <path d={`M ${c} ${c} L ${c} ${c - inner} A ${inner} ${inner} 0 0 1 ${c} ${c + inner} Z`} fill={color} />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" aria-hidden>
      <circle cx={c} cy={c} r={r + 0.75} fill={color} />
      {status.category === 'done' ? (
        <path d={`M ${c - r * 0.45} ${c} L ${c - r * 0.1} ${c + r * 0.38} L ${c + r * 0.5} ${c - r * 0.35}`} fill="none" stroke="white" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d={`M ${c - r * 0.35} ${c - r * 0.35} L ${c + r * 0.35} ${c + r * 0.35} M ${c + r * 0.35} ${c - r * 0.35} L ${c - r * 0.35} ${c + r * 0.35}`} stroke="white" strokeWidth="1.5" strokeLinecap="round" />
      )}
    </svg>
  );
}

export function StatusPill({ status, className }: { status: Status | undefined; className?: string }) {
  return (
    <span
      className={cn('inline-flex h-6 max-w-full items-center gap-1.5 rounded-md px-2 text-xs font-medium whitespace-nowrap', className)}
      style={{ background: status ? `color-mix(in srgb, ${status.color} 16%, transparent)` : 'var(--muted)', color: status ? `color-mix(in srgb, ${status.color} 45%, var(--ink))` : 'var(--ink-3)' }}
    >
      <StatusIcon status={status} size={12} />
      <span className="truncate">{status?.name ?? 'No status'}</span>
    </span>
  );
}

const itemClass = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] outline-none data-[selected=true]:bg-hover';
const inputClass = 'h-9 w-full border-b border-line bg-transparent px-3 text-[13px] outline-none placeholder:text-ink-4 pointer-coarse:text-base';

export function StatusList({ statuses, value, onSelect }: { statuses: Status[]; value: string | null; onSelect: (id: string) => void }) {
  const groups: [string, Status[]][] = [
    ['Not started', statuses.filter((s) => s.category === 'todo')],
    ['Active', statuses.filter((s) => s.category === 'active')],
    ['Done', statuses.filter((s) => s.category === 'done' || s.category === 'closed')],
  ];
  return (
    <Command loop className="w-56">
      <Command.Input autoFocus placeholder="Change status…" className={inputClass} />
      <Command.List className="max-h-72 overflow-y-auto p-1">
        <Command.Empty className="px-2 py-3 text-xs text-ink-3">No matching status</Command.Empty>
        {groups.map(([label, items]) =>
          items.length ? (
            <Command.Group key={label} heading={label} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-1.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-ink-3 [&_[cmdk-group-heading]]:uppercase">
              {items.map((s) => (
                <Command.Item key={s.id} value={s.name} onSelect={() => onSelect(s.id)} className={itemClass}>
                  <StatusIcon status={s} />
                  <span className="flex-1 truncate">{s.name}</span>
                  {s.id === value && <Check size={14} className="text-accent" />}
                </Command.Item>
              ))}
            </Command.Group>
          ) : null,
        )}
      </Command.List>
    </Command>
  );
}

export function StatusPicker({ statuses, value, onChange, children }: { statuses: Status[]; value: string | null; onChange: (id: string) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="p-0" onClick={(e) => e.stopPropagation()}>
        <StatusList
          statuses={statuses}
          value={value}
          onSelect={(id) => {
            onChange(id);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------------------------
// Priority
// ---------------------------------------------------------------------------------------------

export function PriorityFlag({ priority, showLabel, size = 14 }: { priority: number; showLabel?: boolean; size?: number }) {
  const p = PRIORITIES.find((x) => x.value === priority);
  if (!p) return showLabel ? <span className="flex items-center gap-1.5 text-ink-4"><Flag size={size} /> <span className="text-xs">No priority</span></span> : <Flag size={size} className="text-ink-4" />;
  return (
    <span className="flex items-center gap-1.5" style={{ color: p.color }}>
      <Flag size={size} fill="currentColor" />
      {showLabel && <span className="text-xs font-medium text-ink-2">{p.label}</span>}
    </span>
  );
}

export function PriorityPicker({ value, onChange, children }: { value: number; onChange: (p: number) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const current = PRIORITIES.find((p) => p.value === value)?.label;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        className="w-44 p-1"
        onClick={(e) => e.stopPropagation()}
        // No search box here, so focus the list itself: cmdk listens for the arrow keys on it.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          root.current?.focus();
        }}
      >
        <Command loop ref={root} tabIndex={-1} defaultValue={current} className="outline-none">
          <Command.List>
            {PRIORITIES.map((p) => (
              <Command.Item key={p.value} value={p.label} onSelect={() => { onChange(p.value); setOpen(false); }} className={itemClass}>
                <Flag size={14} fill={p.color} style={{ color: p.color }} />
                <span className="flex-1">{p.label}</span>
                {p.value === value && <Check size={14} className="text-accent" />}
              </Command.Item>
            ))}
            <Command.Item value="Clear" onSelect={() => { onChange(0); setOpen(false); }} className={cn(itemClass, 'text-ink-3')}>
              <X size={14} /> Clear
            </Command.Item>
          </Command.List>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------------------------

export function PeopleList({ people, value, onToggle, me, multiple = true }: { people: Profile[]; value: string[]; onToggle: (id: string) => void; me?: string; multiple?: boolean }) {
  const sorted = [...people].sort((a, b) => (a.id === me ? -1 : b.id === me ? 1 : a.display_name.localeCompare(b.display_name)));
  return (
    <Command loop className="w-60">
      <Command.Input autoFocus placeholder={multiple ? 'Assign people…' : 'Choose a person…'} className={inputClass} />
      <Command.List className="max-h-72 overflow-y-auto p-1">
        <Command.Empty className="px-2 py-3 text-xs text-ink-3">Nobody matches</Command.Empty>
        {sorted.map((p) => (
          <Command.Item key={p.id} value={`${p.display_name} ${p.email ?? ''}`} onSelect={() => onToggle(p.id)} className={itemClass}>
            <Avatar person={p} size="sm" tooltip={false} />
            <span className="flex-1 truncate">
              {p.display_name}
              {p.id === me && <span className="text-ink-4"> (you)</span>}
            </span>
            {value.includes(p.id) && <Check size={14} className="text-accent" />}
          </Command.Item>
        ))}
      </Command.List>
    </Command>
  );
}

export function PeoplePicker({ people, value, onChange, me, multiple = true, children, open: openProp, onOpenChange }: { people: Profile[]; value: string[]; onChange: (ids: string[]) => void; me?: string; multiple?: boolean; children: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = onOpenChange ?? setOpenState;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="p-0" onClick={(e) => e.stopPropagation()}>
        <PeopleList
          people={people}
          value={value}
          me={me}
          multiple={multiple}
          onToggle={(id) => {
            if (!multiple) {
              onChange(value.includes(id) ? [] : [id]);
              setOpen(false);
            } else onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------------------------
// Tags and options
// ---------------------------------------------------------------------------------------------

export function TagChip({ tag, onRemove }: { tag: Pick<Tag, 'name' | 'color'>; onRemove?: () => void }) {
  return (
    <span className="inline-flex h-5 max-w-[140px] items-center gap-1 rounded px-1.5 text-[11px] font-medium" style={{ background: `color-mix(in srgb, ${tag.color} 18%, transparent)`, color: `color-mix(in srgb, ${tag.color} 45%, var(--ink))` }}>
      <span className="truncate">{tag.name}</span>
      {onRemove && (
        <button aria-label={`Remove ${tag.name}`} onClick={(e) => { e.stopPropagation(); onRemove(); }} className="opacity-60 hover:opacity-100">
          <X size={10} />
        </button>
      )}
    </span>
  );
}

export function OptionChip({ option }: { option: FieldOption }) {
  return (
    <span className="inline-flex h-5 max-w-[140px] items-center rounded px-1.5 text-[11px] font-medium" style={{ background: option.color || '#94a3b8', color: inkOn(option.color || '#94a3b8') }}>
      <span className="truncate">{option.label}</span>
    </span>
  );
}

export function TagPicker({ tags, value, onChange, onCreate, children }: { tags: Tag[]; value: string[]; onChange: (ids: string[]) => void; onCreate?: (name: string) => Promise<string | null>; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const exact = tags.some((t) => t.name.toLowerCase() === search.trim().toLowerCase());
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="p-0" onClick={(e) => e.stopPropagation()}>
        <Command loop className="w-56">
          <Command.Input autoFocus value={search} onValueChange={setSearch} placeholder="Search or create a tag…" className={inputClass} />
          <Command.List className="max-h-72 overflow-y-auto p-1">
            {tags.map((t) => (
              <Command.Item key={t.id} value={t.name} onSelect={() => onChange(value.includes(t.id) ? value.filter((x) => x !== t.id) : [...value, t.id])} className={itemClass}>
                <TagChip tag={t} />
                <span className="flex-1" />
                {value.includes(t.id) && <Check size={14} className="text-accent" />}
              </Command.Item>
            ))}
            {onCreate && search.trim() && !exact && (
              <Command.Item
                value={`create ${search}`}
                onSelect={async () => {
                  const id = await onCreate(search.trim());
                  if (id) onChange([...value, id]);
                  setSearch('');
                }}
                className={itemClass}
              >
                <Plus size={14} className="text-ink-3" /> Create “{search.trim()}”
              </Command.Item>
            )}
            {!tags.length && !search && <div className="px-2 py-3 text-xs text-ink-3">No tags in this space yet. Type to create one.</div>}
          </Command.List>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function OptionPicker({ options, value, multiple, onChange, children }: { options: FieldOption[]; value: string[]; multiple?: boolean; onChange: (ids: string[]) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="p-0" onClick={(e) => e.stopPropagation()}>
        <Command loop className="w-56">
          <Command.Input autoFocus placeholder="Search options…" className={inputClass} />
          <Command.List className="max-h-72 overflow-y-auto p-1">
            <Command.Empty className="px-2 py-3 text-xs text-ink-3">No options. Add them in the field's settings.</Command.Empty>
            {options.map((o) => (
              <Command.Item
                key={o.id}
                value={o.label}
                onSelect={() => {
                  if (multiple) onChange(value.includes(o.id) ? value.filter((x) => x !== o.id) : [...value, o.id]);
                  else {
                    onChange(value.includes(o.id) ? [] : [o.id]);
                    setOpen(false);
                  }
                }}
                className={itemClass}
              >
                <OptionChip option={o} />
                <span className="flex-1" />
                {value.includes(o.id) && <Check size={14} className="text-accent" />}
              </Command.Item>
            ))}
          </Command.List>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
