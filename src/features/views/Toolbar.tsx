import { ArrowDownUp, ArrowDown, ArrowUp, Columns3, Eye, EyeOff, ListFilter, ListTree, Plus, RotateCcw, Rows3, Save, Search, UserRound, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { EngineContext } from '../../engine/context';
import { isGroupable, type FieldDef } from '../../engine/fields';
import { countRules } from '../../engine/filter';
import { cn } from '../../lib/cn';
import type { SortRule, ViewConfig, ViewType } from '../../lib/types';
import { Button } from '../../ui/Button';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { Segmented, Switch } from '../../ui/misc';
import { defaultConfig } from './config';
import { defaultColumnSettings } from './table/columns';
import { FilterBuilder } from './FilterBuilder';

function ToolButton({ icon, children, active, count, ...rest }: { icon: ReactNode; children?: ReactNode; active?: boolean; count?: number } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      data-active={active || undefined}
      // On phones only the icon shows, so the label must come from somewhere.
      aria-label={typeof children === 'string' ? children : undefined}
      title={typeof children === 'string' ? children : undefined}
      className={cn(
        'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] whitespace-nowrap transition-colors',
        active ? 'bg-accent-soft text-accent-ink' : 'text-ink-2 hover:bg-hover hover:text-ink',
      )}
      {...rest}
    >
      {icon}
      {children && <span className="hidden sm:inline">{children}</span>}
      {!!count && <span className="rounded bg-accent px-1 text-[10px] leading-4 font-semibold text-white">{count}</span>}
    </button>
  );
}

function SortEditor({ sorts, fields, onChange }: { sorts: SortRule[]; fields: FieldDef[]; onChange: (s: SortRule[]) => void }) {
  const sortable = fields.filter((f) => f.id !== 'title' || true);
  return (
    <div className="w-80 p-3">
      <div className="mb-2 text-[13px] font-semibold">Sort</div>
      {sorts.length === 0 && <p className="mb-2 text-xs text-ink-3">Tasks are in manual order (drag to reorder). Add a sort to order them by a field instead.</p>}
      <div className="space-y-1.5">
        {sorts.map((s, i) => (
          <div key={i} className="flex items-center gap-1.5">
            <select aria-label={`Sort ${i + 1} field`} className="h-7 min-w-0 flex-1 rounded-md border border-line bg-panel px-1.5 text-xs" value={s.field} onChange={(e) => onChange(sorts.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)))}>
              {sortable.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <button className="flex h-7 items-center gap-1 rounded-md border border-line px-2 text-xs hover:bg-hover" onClick={() => onChange(sorts.map((x, j) => (j === i ? { ...x, dir: x.dir === 'asc' ? 'desc' : 'asc' } : x)))}>
              {s.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
              {s.dir === 'asc' ? 'Ascending' : 'Descending'}
            </button>
            <button aria-label="Remove sort" className="rounded p-1 text-ink-4 hover:bg-hover hover:text-ink" onClick={() => onChange(sorts.filter((_, j) => j !== i))}>
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
      <Button size="xs" variant="ghost" className="mt-2" icon={<Plus size={12} />} onClick={() => onChange([...sorts, { field: sorts.length ? 'priority' : 'due_at', dir: 'asc' }])}>
        Add sort
      </Button>
    </div>
  );
}

function GroupEditor({ value, fields, onChange, listCount }: { value: string; fields: FieldDef[]; onChange: (v: string) => void; listCount: number }) {
  const options = fields.filter(isGroupable).filter((f) => f.id !== 'list' || listCount > 1);
  return (
    <div className="max-h-80 w-56 overflow-y-auto p-1">
      <div className="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Group by</div>
      {[{ id: 'none', name: 'None' } as Pick<FieldDef, 'id' | 'name'>, ...options].map((f) => (
        <button key={f.id} className={cn('flex h-8 w-full items-center rounded-md px-2 text-left text-[13px] hover:bg-hover', value === f.id && 'font-medium text-accent-ink')} onClick={() => onChange(f.id)}>
          {f.name}
        </button>
      ))}
    </div>
  );
}

function ColumnsEditor({ config, fields, onChange, type }: { config: ViewConfig; fields: FieldDef[]; onChange: (c: ViewConfig) => void; type: ViewType }) {
  // Match what each view shows when nothing is saved, so toggling one field keeps the rest.
  const current = config.columns ?? (type === 'table' ? defaultColumnSettings(fields) : (defaultConfig(type).columns ?? []));
  const shown = current.filter((c) => !c.hidden).map((c) => c.field);
  const toggle = (id: string) => {
    const cols = current;
    const existing = cols.find((c) => c.field === id);
    if (existing) onChange({ ...config, columns: cols.map((c) => (c.field === id ? { ...c, hidden: !c.hidden } : c)) });
    else onChange({ ...config, columns: [...cols, { field: id }] });
  };
  const candidates = fields.filter((f) => f.id !== 'title');
  return (
    <div className="max-h-96 w-64 overflow-y-auto p-1">
      <div className="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Fields shown</div>
      {candidates.map((f) => {
        const on = shown.includes(f.id);
        return (
          <button key={f.id} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-hover" onClick={() => toggle(f.id)}>
            {on ? <Eye size={14} className="text-accent" /> : <EyeOff size={14} className="text-ink-4" />}
            <span className={cn('flex-1 truncate', !on && 'text-ink-3')}>{f.name}</span>
            {!f.builtin && <span className="text-[10px] text-ink-4 uppercase">{f.type.replace('_', ' ')}</span>}
          </button>
        );
      })}
    </div>
  );
}

export type ToolbarProps = {
  type: ViewType;
  config: ViewConfig;
  onChange: (c: ViewConfig) => void;
  fields: FieldDef[];
  ctx: EngineContext;
  listIds: readonly string[];
  search: string;
  onSearch: (q: string) => void;
  dirty: boolean;
  canSave: boolean;
  onSave: () => void;
  onReset: () => void;
  extra?: ReactNode;
  onAddTask?: () => void;
};

export function Toolbar({ type, config, onChange, fields, ctx, listIds, search, onSearch, dirty, canSave, onSave, onReset, extra, onAddTask }: ToolbarProps) {
  const [searchOpen, setSearchOpen] = useState(!!search);
  const filterCount = countRules(config.filter);
  const sorts = config.sorts ?? [];
  const groupable = type === 'list' || type === 'board' || type === 'table' || type === 'gantt';
  const groupField = config.groupBy && config.groupBy !== 'none' ? fields.find((f) => f.id === config.groupBy) : null;
  // Options only lights up when it differs from what this kind of view does out of the box.
  const defaults = defaultConfig(type);
  const optionsChanged = (config.showSubtasks ?? 'nested') !== (defaults.showSubtasks ?? 'nested') || !!config.showClosed !== !!defaults.showClosed;

  return (
    <div className="flex items-center gap-1 border-b border-line px-3 py-1.5 md:px-4">
      {/* The tools scroll sideways when space runs out; Save and Add task stay pinned on the right. */}
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
      {searchOpen ? (
        <div className="flex h-7 w-44 shrink-0 items-center gap-1.5 rounded-md border border-line bg-panel px-2 focus-within:border-accent">
          <Search size={13} className="text-ink-3" />
          <input
            autoFocus
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-ink-4"
            placeholder="Search tasks…"
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onSearch('');
                setSearchOpen(false);
              }
            }}
          />
          <button aria-label="Close search" onClick={() => { onSearch(''); setSearchOpen(false); }} className="text-ink-4 hover:text-ink">
            <X size={12} />
          </button>
        </div>
      ) : (
        <ToolButton icon={<Search size={14} />} onClick={() => setSearchOpen(true)} aria-label="Search">
          Search
        </ToolButton>
      )}

      <Popover>
        <PopoverTrigger asChild>
          <ToolButton icon={<ListFilter size={14} />} active={filterCount > 0} count={filterCount}>
            Filter
          </ToolButton>
        </PopoverTrigger>
        <PopoverContent>
          <FilterBuilder value={config.filter} onChange={(filter) => onChange({ ...config, filter })} fields={fields} ctx={ctx} listIds={listIds} />
        </PopoverContent>
      </Popover>

      <Popover>
        <PopoverTrigger asChild>
          <ToolButton icon={<ArrowDownUp size={14} />} active={sorts.length > 0} count={sorts.length}>
            Sort
          </ToolButton>
        </PopoverTrigger>
        <PopoverContent>
          <SortEditor sorts={sorts} fields={fields} onChange={(s) => onChange({ ...config, sorts: s.length ? s : undefined })} />
        </PopoverContent>
      </Popover>

      {groupable && (
        <Popover>
          <PopoverTrigger asChild>
            <ToolButton icon={<Rows3 size={14} />} active={!!groupField && type !== 'board'}>
              {type === 'board' ? `Columns: ${groupField?.name ?? 'Status'}` : groupField ? `Group: ${groupField.name}` : 'Group'}
            </ToolButton>
          </PopoverTrigger>
          <PopoverContent>
            <GroupEditor value={config.groupBy ?? 'none'} fields={fields} listCount={listIds.length} onChange={(groupBy) => onChange({ ...config, groupBy, collapsedGroups: [] })} />
          </PopoverContent>
        </Popover>
      )}

      {(type === 'list' || type === 'table' || type === 'board') && (
        <Popover>
          <PopoverTrigger asChild>
            <ToolButton icon={<Columns3 size={14} />}>Fields</ToolButton>
          </PopoverTrigger>
          <PopoverContent>
            <ColumnsEditor config={config} fields={fields} onChange={onChange} type={type} />
          </PopoverContent>
        </Popover>
      )}

      <Popover>
        <PopoverTrigger asChild>
          <ToolButton icon={<ListTree size={14} />} active={optionsChanged}>
            Options
          </ToolButton>
        </PopoverTrigger>
        <PopoverContent className="w-72 space-y-3 p-3">
          <div>
            <div className="mb-1.5 text-xs font-medium text-ink-2">Subtasks</div>
            <Segmented
              value={config.showSubtasks ?? 'nested'}
              onChange={(v) => onChange({ ...config, showSubtasks: v })}
              options={[
                { value: 'nested', label: 'Nested' },
                { value: 'separate', label: 'As tasks' },
                { value: 'hidden', label: 'Hidden' },
              ]}
            />
          </div>
          <label className="flex items-center justify-between text-[13px]">
            Show done and closed tasks
            <Switch checked={!!config.showClosed} onChange={(v) => onChange({ ...config, showClosed: v })} label="Show closed" />
          </label>
        </PopoverContent>
      </Popover>

      <ToolButton icon={<UserRound size={14} />} active={!!config.meMode} onClick={() => onChange({ ...config, meMode: !config.meMode })} title="Only tasks assigned to me">
        Me
      </ToolButton>

      {extra}

      </div>
      {dirty && (
        // Icons on a phone, where the toolbar has no room for the words.
        <div className="flex shrink-0 items-center gap-1">
          <Button size="sm" variant="ghost" onClick={onReset} aria-label="Reset" title="Discard unsaved changes" icon={<RotateCcw size={13} className="sm:hidden" />}>
            <span className="hidden sm:inline">Reset</span>
          </Button>
          {canSave && (
            <Button size="sm" variant="secondary" onClick={onSave} aria-label="Save view" title="Save these settings to the view" icon={<Save size={13} className="sm:hidden" />}>
              <span className="hidden sm:inline">Save view</span>
            </Button>
          )}
        </div>
      )}
      {onAddTask && (
        <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={onAddTask} className="ml-1">
          <span className="hidden sm:inline">Add task</span>
        </Button>
      )}
    </div>
  );
}
