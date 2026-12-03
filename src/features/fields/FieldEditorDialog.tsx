/**
 * Create or edit a custom field: its type, name, where it applies, and type-specific settings
 * (options, currency, rating scale, formula, relationship target, rollup).
 */
import {
  AlignLeft,
  Calculator,
  CalendarDays,
  CircleCheck,
  DollarSign,
  Gauge,
  Hash,
  Link2,
  List,
  Mail,
  MapPin,
  Network,
  Paperclip,
  Percent,
  Phone,
  Plus,
  Sigma,
  Star,
  Tags,
  Trash2,
  Type,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';

import { createField, deleteField, updateField } from '../../data/structure';
import { pathOf, useFields, useTree, useWs } from '../../data/workspace';
import { compile, FormulaError, FORMULA_FUNCTIONS, toDisplayExpression, toStoredExpression } from '../../engine/formula';
import { BUILTIN_FIELDS } from '../../engine/fields';
import { cn } from '../../lib/cn';
import { rankAfter } from '../../lib/rank';
import type { CustomField, FieldConfig, FieldOption, FieldType, RollupAggregate } from '../../lib/types';
import { Button } from '../../ui/Button';
import { ConfirmDialog, Dialog } from '../../ui/Dialog';
import { Input, Label, Textarea } from '../../ui/Input';
import { SWATCHES } from '../../ui/misc';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { ListChooser } from './LocationPicker';

export const FIELD_TYPES: { type: FieldType; label: string; icon: LucideIcon; hint: string }[] = [
  { type: 'text', label: 'Text', icon: Type, hint: 'A short line of text' },
  { type: 'long_text', label: 'Long text', icon: AlignLeft, hint: 'Paragraphs and notes' },
  { type: 'number', label: 'Number', icon: Hash, hint: 'Any number' },
  { type: 'currency', label: 'Money', icon: DollarSign, hint: 'An amount in a currency' },
  { type: 'percent', label: 'Percent', icon: Percent, hint: 'A percentage' },
  { type: 'dropdown', label: 'Dropdown', icon: List, hint: 'Pick one option' },
  { type: 'labels', label: 'Labels', icon: Tags, hint: 'Pick several options' },
  { type: 'date', label: 'Date', icon: CalendarDays, hint: 'A date, optionally with time' },
  { type: 'people', label: 'People', icon: Users, hint: 'One or more people' },
  { type: 'checkbox', label: 'Checkbox', icon: CircleCheck, hint: 'Yes or no' },
  { type: 'rating', label: 'Rating', icon: Star, hint: 'Stars, 1 to 10' },
  { type: 'progress', label: 'Progress', icon: Gauge, hint: 'A 0–100% bar' },
  { type: 'url', label: 'Website', icon: Link2, hint: 'A link' },
  { type: 'email', label: 'Email', icon: Mail, hint: 'An email address' },
  { type: 'phone', label: 'Phone', icon: Phone, hint: 'A phone number' },
  { type: 'location', label: 'Location', icon: MapPin, hint: 'An address' },
  { type: 'formula', label: 'Formula', icon: Calculator, hint: 'Calculated from other fields' },
  { type: 'relationship', label: 'Relationship', icon: Network, hint: 'Link to tasks in another list' },
  { type: 'rollup', label: 'Rollup', icon: Sigma, hint: 'Sum, count or average linked tasks' },
  { type: 'files', label: 'Files', icon: Paperclip, hint: 'Attach files to this field' },
];

export const fieldTypeIcon = (type: FieldType): LucideIcon => FIELD_TYPES.find((t) => t.type === type)?.icon ?? Type;

const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'INR', 'JPY', 'CHF', 'SEK', 'BRL', 'MXN', 'SGD'];
const AGGREGATES: { id: RollupAggregate; label: string }[] = [
  { id: 'count', label: 'Count of linked tasks' },
  { id: 'sum', label: 'Sum' },
  { id: 'avg', label: 'Average' },
  { id: 'min', label: 'Minimum' },
  { id: 'max', label: 'Maximum' },
  { id: 'percent_done', label: 'Percent done' },
  { id: 'list', label: 'List the values' },
];

function OptionsEditor({ options, onChange }: { options: FieldOption[]; onChange: (o: FieldOption[]) => void }) {
  return (
    <div className="space-y-1.5">
      {options.map((o, i) => (
        <div key={o.id} className="flex items-center gap-2">
          <Popover>
            <PopoverTrigger asChild>
              <button aria-label="Option color" className="size-5 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: o.color }} />
            </PopoverTrigger>
            <PopoverContent className="grid grid-cols-6 gap-1.5 p-2">
              {SWATCHES.map((c) => (
                <button key={c} aria-label={c} className="size-5 rounded-full" style={{ background: c }} onClick={() => onChange(options.map((x, j) => (j === i ? { ...x, color: c } : x)))} />
              ))}
            </PopoverContent>
          </Popover>
          <Input value={o.label} onChange={(e) => onChange(options.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} className="h-7" />
          <button aria-label="Remove option" className="rounded p-1 text-ink-4 hover:text-danger" onClick={() => onChange(options.filter((_, j) => j !== i))}>
            <Trash2 size={13} />
          </button>
        </div>
      ))}
      <Button
        size="xs"
        variant="ghost"
        icon={<Plus size={12} />}
        onClick={() => onChange([...options, { id: Math.random().toString(36).slice(2, 10), label: `Option ${options.length + 1}`, color: SWATCHES[options.length % SWATCHES.length]! }])}
      >
        Add option
      </Button>
    </div>
  );
}

type Scope = { id: string | null; label: string };

export function FieldEditorDialog({ open, onOpenChange, field, defaultScope, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; field?: CustomField; defaultScope?: string | null; onSaved?: (f: CustomField) => void }) {
  const { workspace, role } = useWs();
  const tree = useTree(workspace.id);
  const fieldsData = useFields(workspace.id).data;
  const allFields = useMemo(() => fieldsData ?? [], [fieldsData]);
  const [type, setType] = useState<FieldType>(field?.type ?? 'text');
  const [name, setName] = useState(field?.name ?? '');
  const [description, setDescription] = useState(field?.description ?? '');
  const [config, setConfig] = useState<FieldConfig>(field?.config ?? {});
  const [scopeId, setScopeId] = useState<string | null>(field ? field.scope_id : (defaultScope ?? null));
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // A formula names fields by name, and two spaces can each have a "Budget": the fields that apply
  // where this one lives come first, so {Budget} binds to the local one.
  const refFields = useMemo(() => {
    const where = scopeId ?? defaultScope ?? null;
    const path = new Set(where ? pathOf(tree, where).map((n) => n.id) : []);
    const others = allFields.filter((f) => f.id !== field?.id);
    const local = others.filter((f) => f.scope_id === null || path.has(f.scope_id));
    const rest = others.filter((f) => !(f.scope_id === null || path.has(f.scope_id)));
    return [
      ...['title', 'status', 'priority', 'due_at', 'start_at', 'estimate', 'points', 'created_at', 'completed_at', 'assignees'].map((id) => ({ id, name: BUILTIN_FIELDS.get(id)!.name })),
      ...[...local, ...rest].map((f) => ({ id: f.id, name: f.name })),
    ];
  }, [allFields, field?.id, scopeId, defaultScope, tree]);
  const [expression, setExpression] = useState(() => toDisplayExpression(field?.config.expression ?? '', refFields));
  const stored = toStoredExpression(expression, refFields);
  const compiled = type === 'formula' && expression.trim() ? compile(stored) : null;
  const formulaError = compiled instanceof FormulaError ? compiled.message : null;

  // Where can this field live: the default scope's chain, up to the workspace.
  const scopes: Scope[] = useMemo(() => {
    const out: Scope[] = [];
    const start = field?.scope_id ?? defaultScope;
    if (start) for (const n of pathOf(tree, start).reverse()) out.push({ id: n.id, label: `${n.name} (${n.kind})` });
    if (role === 'owner' || role === 'admin') out.push({ id: null, label: 'Whole workspace' });
    return out;
  }, [tree, field?.scope_id, defaultScope, role]);

  const relationshipFields = allFields.filter((f) => f.type === 'relationship');
  const targetCandidates = allFields.filter((f) => ['number', 'currency', 'percent', 'rating', 'progress', 'formula', 'text', 'dropdown'].includes(f.type));

  async function save() {
    if (!name.trim()) return;
    setBusy(true);
    try {
      const finalConfig: FieldConfig = { ...config, ...(type === 'formula' ? { expression: stored } : {}) };
      if (field) {
        await updateField(workspace.id, field.id, { name: name.trim(), description, config: finalConfig, scope_id: scopeId });
        onSaved?.({ ...field, name: name.trim(), description, config: finalConfig, scope_id: scopeId });
      } else {
        const siblings = allFields.filter((f) => f.scope_id === scopeId);
        const made = await createField(workspace.id, { scope_id: scopeId, type, name: name.trim(), description, config: finalConfig, rank: rankAfter(siblings[siblings.length - 1]?.rank) });
        onSaved?.(made);
      }
      onOpenChange(false);
    } catch {
      // createField / updateField already showed the error; keep the dialog open to fix it.
    } finally {
      setBusy(false);
    }
  }

  const needsOptions = type === 'dropdown' || type === 'labels';
  const saveDisabled = !name.trim() || (needsOptions && !(config.options ?? []).length) || (type === 'formula' && (!expression.trim() || !!formulaError)) || (type === 'rollup' && !config.relationship_field);

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={field ? `Edit “${field.name}”` : 'New custom field'}
        className="max-w-xl"
        footer={
          <>
            {field && (
              <Button variant="ghost" className="mr-auto text-danger" icon={<Trash2 size={14} />} onClick={() => setConfirmDelete(true)}>
                Delete field
              </Button>
            )}
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} disabled={saveDisabled} onClick={() => void save()}>
              {field ? 'Save' : 'Create field'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {!field && (
            <div>
              <Label>Type</Label>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {FIELD_TYPES.map((t) => (
                  <button
                    key={t.type}
                    title={t.hint}
                    onClick={() => {
                      setType(t.type);
                      if ((t.type === 'dropdown' || t.type === 'labels') && !config.options?.length) {
                        setConfig({ ...config, options: [{ id: 'o1', label: 'Option 1', color: SWATCHES[0]! }, { id: 'o2', label: 'Option 2', color: SWATCHES[5]! }] });
                      }
                    }}
                    className={cn('flex h-9 items-center gap-2 rounded-lg border px-2 text-left text-[13px]', type === t.type ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line hover:bg-hover')}
                  >
                    <t.icon size={14} className="shrink-0" />
                    <span className="truncate">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Name</Label>
              <Input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder={FIELD_TYPES.find((t) => t.type === type)?.label} />
            </div>
            <div>
              <Label>Applies to</Label>
              <select className="h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px]" value={scopeId ?? ''} onChange={(e) => setScopeId(e.target.value || null)}>
                {scopes.map((s) => (
                  <option key={s.id ?? 'ws'} value={s.id ?? ''}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <Label>Description (optional)</Label>
            <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What should people put here?" />
          </div>

          {needsOptions && (
            <div>
              <Label>Options</Label>
              <OptionsEditor options={config.options ?? []} onChange={(options) => setConfig({ ...config, options })} />
            </div>
          )}
          {(type === 'currency' || (type === 'formula' && config.format === 'currency')) && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Currency</Label>
                <select className="h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px]" value={config.currency ?? 'USD'} onChange={(e) => setConfig({ ...config, currency: e.target.value })}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div>
                <Label>Decimals</Label>
                <select className="h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px]" value={config.decimals ?? 2} onChange={(e) => setConfig({ ...config, decimals: Number(e.target.value) })}>
                  {[0, 1, 2].map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </select>
              </div>
            </div>
          )}
          {(type === 'number' || type === 'percent') && (
            <div className="w-40">
              <Label>Decimals</Label>
              <select className="h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px]" value={config.decimals ?? 2} onChange={(e) => setConfig({ ...config, decimals: Number(e.target.value) })}>
                {[0, 1, 2, 3, 4].map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </div>
          )}
          {type === 'rating' && (
            <div className="w-40">
              <Label>Scale</Label>
              <select className="h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px]" value={config.max ?? 5} onChange={(e) => setConfig({ ...config, max: Number(e.target.value) })}>
                {[3, 5, 10].map((d) => (
                  <option key={d} value={d}>
                    {d} stars
                  </option>
                ))}
              </select>
            </div>
          )}
          {type === 'formula' && (
            <div className="space-y-2">
              <div>
                <Label>Formula</Label>
                <Textarea
                  rows={3}
                  className={cn('font-mono text-xs', formulaError && 'border-danger')}
                  value={expression}
                  onChange={(e) => setExpression(e.target.value)}
                  placeholder="{Budget} * (100 - {Progress}) / 100"
                />
                {formulaError ? <p className="mt-1 text-xs text-danger">{formulaError}</p> : <p className="mt-1 text-xs text-ink-3">Put field names in {'{braces}'}. Use + − × ÷, comparisons, AND/OR and functions.</p>}
              </div>
              <div className="flex flex-wrap gap-1">
                {refFields.map((f) => (
                  <button key={f.id} className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-ink-2 hover:bg-active" onClick={() => setExpression(`${expression}{${f.name}}`)}>
                    {f.name}
                  </button>
                ))}
              </div>
              <details className="text-xs text-ink-3">
                <summary className="cursor-default select-none">Functions ({FORMULA_FUNCTIONS.length})</summary>
                <div className="mt-1 flex flex-wrap gap-1">
                  {FORMULA_FUNCTIONS.map((fn) => (
                    <button key={fn} className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[11px] hover:bg-hover" onClick={() => setExpression(`${expression}${fn}()`)}>
                      {fn}
                    </button>
                  ))}
                </div>
              </details>
              <div className="w-48">
                <Label>Show result as</Label>
                <select className="h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px]" value={config.format ?? 'number'} onChange={(e) => setConfig({ ...config, format: e.target.value as FieldConfig['format'] })}>
                  <option value="number">Number</option>
                  <option value="currency">Money</option>
                  <option value="percent">Percent</option>
                  <option value="text">Text</option>
                  <option value="date">Date</option>
                </select>
              </div>
            </div>
          )}
          {type === 'relationship' && (
            <div>
              <Label>Link to tasks in</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <button className="flex h-8 w-full items-center rounded-lg border border-line bg-panel px-2 text-left text-[13px] hover:bg-hover">
                    {config.list_id ? (tree.byId.get(config.list_id)?.name ?? 'A list') : 'Any list in the workspace'}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="p-0">
                  <button className="block w-full px-3 py-2 text-left text-[13px] hover:bg-hover" onClick={() => setConfig({ ...config, list_id: null })}>
                    Any list in the workspace
                  </button>
                  <ListChooser value={config.list_id} onSelect={(id) => setConfig({ ...config, list_id: id })} />
                </PopoverContent>
              </Popover>
            </div>
          )}
          {type === 'rollup' && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label>Through relationship</Label>
                <select className="h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px]" value={config.relationship_field ?? ''} onChange={(e) => setConfig({ ...config, relationship_field: e.target.value || undefined })}>
                  <option value="">Choose…</option>
                  {relationshipFields.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                {!relationshipFields.length && <p className="mt-1 text-xs text-ink-3">Create a Relationship field first.</p>}
              </div>
              <div>
                <Label>Calculate</Label>
                <select className="h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px]" value={config.aggregate ?? 'count'} onChange={(e) => setConfig({ ...config, aggregate: e.target.value as RollupAggregate })}>
                  {AGGREGATES.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              {!['count', 'percent_done'].includes(config.aggregate ?? 'count') && (
                <div>
                  <Label>Of field</Label>
                  <select className="h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px]" value={config.target_field ?? ''} onChange={(e) => setConfig({ ...config, target_field: e.target.value || undefined })}>
                    <option value="">Choose…</option>
                    {['estimate', 'points'].map((id) => (
                      <option key={id} value={id}>
                        {BUILTIN_FIELDS.get(id)!.name}
                      </option>
                    ))}
                    {targetCandidates.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>
      </Dialog>
      {field && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          danger
          title={`Delete “${field.name}”?`}
          description="Its values are removed from every task. This cannot be undone."
          confirmLabel="Delete field"
          onConfirm={() => void deleteField(workspace.id, field.id).then(() => onOpenChange(false))}
        />
      )}
    </>
  );
}
