/**
 * The filter editor: rules and one level of nested groups, each joined by AND or OR. Every field
 * offers the operators that make sense for its kind, and a value input to match.
 */
import { Plus, Trash2, X } from 'lucide-react';

import type { EngineContext } from '../../engine/context';
import { getField, type FieldDef } from '../../engine/fields';
import { defaultOperator, emptyFilter, ME, newId, operatorsFor } from '../../engine/filter';
import { allDayISO, dayKeyOf } from '../../lib/dates';
import { PRIORITIES, type FilterGroup, type FilterRule } from '../../lib/types';
import { Button } from '../../ui/Button';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { DatePicker } from '../fields/DatePicker';
import { useFieldEnv, type FieldEnv } from '../fields/env';
import { OptionChip } from '../fields/pickers';
import { Avatar } from '../../ui/Avatar';
import { Check } from 'lucide-react';

type Option = { id: string; label: string; color?: string; avatar?: boolean };

export function optionsFor(field: FieldDef, env: FieldEnv, listIds: readonly string[]): Option[] {
  switch (field.type) {
    case 'status': {
      const seen = new Map<string, Option>();
      for (const l of listIds) for (const s of env.statusesForList(l)) seen.set(s.id, { id: s.id, label: s.name, color: s.color });
      return [...seen.values()];
    }
    case 'priority':
      return PRIORITIES.map((p) => ({ id: String(p.value), label: p.label, color: p.color }));
    case 'tags': {
      const seen = new Map<string, Option>();
      for (const l of listIds) for (const t of env.tagsForList(l)) seen.set(t.id, { id: t.id, label: t.name, color: t.color });
      return [...seen.values()];
    }
    case 'list':
      return listIds.map((id) => ({ id, label: env.tree.byId.get(id)?.name ?? 'List', color: env.tree.byId.get(id)?.color ?? undefined }));
    case 'group': {
      const out: Option[] = [];
      for (const l of listIds) for (const g of env.groupsForList(l)) out.push({ id: g.id, label: g.name, color: g.color });
      return out;
    }
    case 'assignees':
    case 'created_by':
    case 'people':
      return [{ id: ME, label: 'Me', avatar: true }, ...env.people.map((p) => ({ id: p.id, label: p.display_name, color: p.color, avatar: true }))];
  }
  return (field.custom?.config.options ?? []).map((o) => ({ id: o.id, label: o.label, color: o.color }));
}

function MultiSelect({ options, value, onChange, env }: { options: Option[]; value: string[]; onChange: (v: string[]) => void; env: FieldEnv }) {
  const label = value.length === 0 ? 'Select…' : value.length === 1 ? (options.find((o) => o.id === value[0])?.label ?? '1 selected') : `${value.length} selected`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="h-7 min-w-[120px] flex-1 truncate rounded-md border border-line bg-panel px-2 text-left text-xs hover:bg-hover">{label}</button>
      </PopoverTrigger>
      <PopoverContent className="max-h-72 w-56 overflow-y-auto p-1">
        {options.map((o) => {
          const on = value.includes(o.id);
          return (
            <button
              key={o.id}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-hover"
              onClick={() => onChange(on ? value.filter((x) => x !== o.id) : [...value, o.id])}
            >
              {o.avatar ? (
                o.id === ME ? <Avatar person={env.peopleById.get(env.me)} size="sm" tooltip={false} /> : <Avatar person={env.peopleById.get(o.id)} size="sm" tooltip={false} />
              ) : o.color ? (
                <OptionChip option={{ id: o.id, label: o.label, color: o.color }} />
              ) : null}
              {(o.avatar || !o.color) && <span className="flex-1 truncate">{o.label}</span>}
              {!o.avatar && o.color && <span className="flex-1" />}
              {on && <Check size={14} className="text-accent" />}
            </button>
          );
        })}
        {!options.length && <div className="px-2 py-2 text-xs text-ink-3">No options</div>}
      </PopoverContent>
    </Popover>
  );
}

function ValueInput({ rule, field, onChange, listIds }: { rule: FilterRule; field: FieldDef; onChange: (value: unknown) => void; listIds: readonly string[] }) {
  const env = useFieldEnv();
  const op = operatorsFor(field).find((o) => o.id === rule.op);
  if (!op || op.input === 'none') return <div className="flex-1" />;
  if (op.input === 'text' || op.input === 'number') {
    return (
      <input
        className="h-7 min-w-[120px] flex-1 rounded-md border border-line bg-panel px-2 text-xs outline-none focus:border-accent"
        type={op.input === 'number' ? 'number' : 'text'}
        placeholder="Value"
        value={(rule.value as string | number | undefined) ?? ''}
        onChange={(e) => onChange(op.input === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)}
      />
    );
  }
  if (op.input === 'date') {
    const day = typeof rule.value === 'string' ? rule.value : null;
    return (
      <Popover>
        <PopoverTrigger asChild>
          <button className="h-7 min-w-[120px] flex-1 rounded-md border border-line bg-panel px-2 text-left text-xs hover:bg-hover">{day ?? 'Pick a date'}</button>
        </PopoverTrigger>
        <PopoverContent className="p-0">
          <DatePicker value={{ iso: day ? allDayISO(day) : null, allDay: true }} tz={env.tz} weekStart={env.weekStart} onChange={(v) => onChange(v.iso ? dayKeyOf(v.iso, v.allDay, env.tz) : null)} />
        </PopoverContent>
      </Popover>
    );
  }
  return <MultiSelect env={env} options={optionsFor(field, env, listIds)} value={Array.isArray(rule.value) ? (rule.value as string[]) : []} onChange={onChange} />;
}

function RuleRow({ rule, fields, ctx, listIds, onChange, onRemove }: { rule: FilterRule; fields: FieldDef[]; ctx: EngineContext; listIds: readonly string[]; onChange: (r: FilterRule) => void; onRemove: () => void }) {
  const field = getField(rule.field, ctx) ?? fields[0]!;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select
        aria-label="Filter field"
        // On a phone the field and operator share a line and the value takes the next.
        className="h-7 min-w-0 flex-1 basis-[104px] rounded-md border border-line bg-panel px-1.5 text-xs sm:w-[130px] sm:flex-none"
        value={field.id}
        onChange={(e) => {
          const f = fields.find((x) => x.id === e.target.value)!;
          onChange({ ...rule, field: f.id, op: defaultOperator(f), value: undefined });
        }}
      >
        {fields.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      <select aria-label="Filter operator" className="h-7 min-w-0 flex-1 basis-[120px] rounded-md border border-line bg-panel px-1.5 text-xs sm:w-[150px] sm:flex-none" value={rule.op} onChange={(e) => onChange({ ...rule, op: e.target.value })}>
        {operatorsFor(field).map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      <ValueInput rule={rule} field={field} listIds={listIds} onChange={(value) => onChange({ ...rule, value })} />
      <button aria-label="Remove filter" className="rounded p-1 text-ink-4 hover:bg-hover hover:text-ink" onClick={onRemove}>
        <X size={13} />
      </button>
    </div>
  );
}

function GroupEditor({ group, fields, ctx, listIds, onChange, onRemove, depth }: { group: FilterGroup; fields: FieldDef[]; ctx: EngineContext; listIds: readonly string[]; onChange: (g: FilterGroup) => void; onRemove?: () => void; depth: number }) {
  const set = (rules: FilterGroup['rules']) => onChange({ ...group, rules });
  const newRule = (): FilterRule => ({ kind: 'rule', id: newId(), field: 'status', op: 'any_of', value: [] });
  return (
    <div className={depth > 0 ? 'rounded-lg border border-line bg-subtle p-2' : ''}>
      <div className="space-y-1.5">
        {group.rules.map((r, i) => (
          <div key={r.id} className="flex items-start gap-1.5">
            <div className="w-12 shrink-0 pt-1 text-right text-xs text-ink-3">
              {i === 0 ? (
                'Where'
              ) : i === 1 ? (
                <select aria-label="Match" className="h-6 rounded border border-line bg-panel text-xs" value={group.join} onChange={(e) => onChange({ ...group, join: e.target.value as 'and' | 'or' })}>
                  <option value="and">and</option>
                  <option value="or">or</option>
                </select>
              ) : (
                group.join
              )}
            </div>
            <div className="min-w-0 flex-1">
              {r.kind === 'rule' ? (
                <RuleRow rule={r} fields={fields} ctx={ctx} listIds={listIds} onChange={(next) => set(group.rules.map((x) => (x.id === r.id ? next : x)))} onRemove={() => set(group.rules.filter((x) => x.id !== r.id))} />
              ) : (
                <GroupEditor group={r} fields={fields} ctx={ctx} listIds={listIds} depth={depth + 1} onChange={(next) => set(group.rules.map((x) => (x.id === r.id ? next : x)))} onRemove={() => set(group.rules.filter((x) => x.id !== r.id))} />
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1 pl-12">
        <Button size="xs" variant="ghost" icon={<Plus size={12} />} onClick={() => set([...group.rules, newRule()])}>
          Add filter
        </Button>
        {depth === 0 && (
          <Button size="xs" variant="ghost" icon={<Plus size={12} />} onClick={() => set([...group.rules, { ...emptyFilter(), join: group.join === 'and' ? 'or' : 'and', rules: [newRule()] }])}>
            Add group
          </Button>
        )}
        {onRemove && (
          <Button size="xs" variant="ghost" icon={<Trash2 size={12} />} onClick={onRemove}>
            Remove group
          </Button>
        )}
      </div>
    </div>
  );
}

export function FilterBuilder({ value, onChange, fields, ctx, listIds }: { value: FilterGroup | undefined; onChange: (f: FilterGroup | undefined) => void; fields: FieldDef[]; ctx: EngineContext; listIds: readonly string[] }) {
  const group = value ?? emptyFilter();
  const filterable = fields.filter((f) => !['title', 'number'].includes(f.id) || f.id === 'title');
  return (
    <div className="w-[min(640px,calc(100vw-24px))] p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-[13px] font-semibold">Filters</span>
        {group.rules.length > 0 && (
          <button className="text-xs text-ink-3 hover:text-ink" onClick={() => onChange(undefined)}>
            Clear all
          </button>
        )}
      </div>
      {group.rules.length === 0 && <p className="mb-2 text-xs text-ink-3">Show only the tasks you care about. Filters you add here are yours until you save the view.</p>}
      <GroupEditor group={group} fields={filterable} ctx={ctx} listIds={listIds} depth={0} onChange={(g) => onChange(g.rules.length ? g : undefined)} />
    </div>
  );
}
