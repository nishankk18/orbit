/**
 * Custom fields: every field in the workspace, grouped by where it applies (the whole workspace, a
 * space, a folder or a list), created and edited with the same dialog the views use.
 */
import { ChevronRight, Pencil, Plus, Search, Shapes } from 'lucide-react';
import { useMemo, useState } from 'react';

import { useFields, useTree, useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import type { CustomField, OrbitNode } from '../../lib/types';
import { Button, IconButton } from '../../ui/Button';
import { EmptyState, Spinner } from '../../ui/misc';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { FIELD_TYPES, FieldEditorDialog, fieldTypeIcon } from '../fields/FieldEditorDialog';
import { useFieldEnv } from '../fields/env';
import { NodeIcon } from '../nodes/NodeIcon';
import { isAdminRole } from './logic';
import { NodeTreePicker } from './NodeTreePicker';
import { Notice, SectionHeader } from './ui';

type Group = { scope: OrbitNode | null; path: OrbitNode[]; fields: CustomField[]; order: string };

function groupFields(fields: readonly CustomField[], byId: ReadonlyMap<string, OrbitNode>): Group[] {
  const groups = new Map<string, Group>();
  for (const f of fields) {
    const scope = f.scope_id ? byId.get(f.scope_id) : null;
    // A field on something in Trash (or out of reach) applies nowhere I can see.
    if (scope === undefined) continue;
    const key = scope?.id ?? '';
    let g = groups.get(key);
    if (!g) {
      const path = scope ? [...scope.ancestor_ids.flatMap((id) => byId.get(id) ?? []), scope] : [];
      g = { scope, path, fields: [], order: scope ? path.map((n) => n.rank).join('/') : '' };
      groups.set(key, g);
    }
    g.fields.push(f);
  }
  const out = [...groups.values()];
  for (const g of out) g.fields.sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a.name.localeCompare(b.name)));
  return out.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
}

type Editing = { field?: CustomField; scope: string | null; n: number };

export function FieldsSection() {
  const { workspace, role } = useWs();
  const env = useFieldEnv();
  const tree = useTree(workspace.id);
  const fields = useFields(workspace.id);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Editing | null>(null);
  const [choosing, setChoosing] = useState(false);
  const admin = isAdminRole(role);

  // useTree returns a fresh object each render; its node map is what stays stable.
  const groups = useMemo(() => groupFields(fields.data ?? [], tree.byId), [fields.data, tree.byId]);
  const q = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      q
        ? groups
            .map((g) => ({ ...g, fields: g.fields.filter((f) => f.name.toLowerCase().includes(q) || f.description.toLowerCase().includes(q) || g.path.some((n) => n.name.toLowerCase().includes(q))) }))
            .filter((g) => g.fields.length)
        : groups,
    [groups, q],
  );
  const total = groups.reduce((s, g) => s + g.fields.length, 0);
  const canEditScope = (scope: string | null) => (scope ? env.perm(scope) >= 3 : admin);
  const canCreateAnywhere = admin || [...tree.byId.values()].some((n) => env.perm(n.id) >= 3);
  const open = (e: Omit<Editing, 'n'>) => setEditing({ ...e, n: Date.now() });

  const newButton = admin ? (
    <Button variant="primary" icon={<Plus size={14} />} onClick={() => open({ scope: null })}>
      New field
    </Button>
  ) : canCreateAnywhere ? (
    <Popover open={choosing} onOpenChange={setChoosing}>
      <PopoverTrigger asChild>
        <Button variant="primary" icon={<Plus size={14} />}>
          New field
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(320px,calc(100vw-32px))] p-2">
        <p className="px-1 pb-2 text-xs text-ink-3">Where should the field apply?</p>
        <NodeTreePicker
          autoFocus
          selected={[]}
          selectable={(n) => env.perm(n.id) >= 3}
          onChange={([id]) => {
            setChoosing(false);
            if (id) open({ scope: id });
          }}
        />
      </PopoverContent>
    </Popover>
  ) : null;

  return (
    <div>
      <SectionHeader title="Custom fields" description="Fields add your own columns to tasks. A field applies to everything inside the place it is created." actions={newButton} />
      {!canCreateAnywhere && <Notice>You can see the fields you have access to. Ask an admin to add or change them.</Notice>}

      {/* Scoped fields need the tree to be placed: without it they would look missing. */}
      {fields.isLoading || tree.loading ? (
        <div className="flex h-40 items-center justify-center">
          <Spinner />
        </div>
      ) : fields.error ? (
        <EmptyState title="Could not load fields" action={<Button onClick={() => void fields.refetch()}>Try again</Button>} />
      ) : !total ? (
        <EmptyState icon={<Shapes size={20} />} title="No custom fields yet" action={newButton}>
          Track anything with fields: budgets, links, ratings, dropdowns, people and formulas.
        </EmptyState>
      ) : (
        <>
          {total > 6 && (
            <label className="relative mb-4 block sm:w-72">
              <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-4" />
              <input
                type="search"
                aria-label="Search fields"
                placeholder="Search fields…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-8 w-full rounded-lg border border-line bg-panel pr-2 pl-8 text-[13px] outline-none placeholder:text-ink-4 focus:border-accent focus:ring-2 focus:ring-accent/20"
              />
            </label>
          )}
          {!visible.length && <p className="py-8 text-center text-[13px] text-ink-3">No field matches “{search.trim()}”.</p>}
          {visible.map((g) => {
            const editable = canEditScope(g.scope?.id ?? null);
            return (
              <section key={g.scope?.id ?? 'ws'} className="mb-5 overflow-hidden rounded-xl border border-line bg-panel" aria-label={g.scope ? g.path.map((n) => n.name).join(' / ') : 'Whole workspace'}>
                <div className="flex items-center gap-2 border-b border-line bg-subtle px-3 py-2">
                  <div className="flex min-w-0 flex-1 items-center gap-1 text-[13px]">
                    {g.scope ? (
                      g.path.map((n, i) => (
                        <span key={n.id} className="flex min-w-0 items-center gap-1">
                          {i > 0 && <ChevronRight size={12} className="shrink-0 text-ink-4" />}
                          <NodeIcon node={n} size="sm" />
                          <span className={cn('truncate', i === g.path.length - 1 ? 'font-medium text-ink' : 'text-ink-3')}>{n.name}</span>
                        </span>
                      ))
                    ) : (
                      <span className="font-medium text-ink">Whole workspace</span>
                    )}
                  </div>
                  <span className="shrink-0 text-xs text-ink-4">{g.fields.length}</span>
                  {editable && (
                    <IconButton label={`Add a field to ${g.scope?.name ?? 'the whole workspace'}`} onClick={() => open({ scope: g.scope?.id ?? null })}>
                      <Plus size={14} />
                    </IconButton>
                  )}
                </div>
                <ul className="divide-y divide-line">
                  {g.fields.map((f) => {
                    const Icon = fieldTypeIcon(f.type);
                    const typeLabel = FIELD_TYPES.find((t) => t.type === f.type)?.label ?? f.type;
                    const body = (
                      <>
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted text-ink-2" aria-hidden>
                          <Icon size={14} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <span className="truncate text-[13px] font-medium text-ink">{f.name}</span>
                            <span className="shrink-0 text-xs text-ink-4">{typeLabel}</span>
                          </span>
                          {f.description && <span className="block truncate text-xs text-ink-3">{f.description}</span>}
                        </span>
                      </>
                    );
                    return (
                      <li key={f.id}>
                        {editable ? (
                          <button type="button" className="group flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-hover" onClick={() => open({ field: f, scope: f.scope_id })} aria-label={`Edit ${f.name} (${typeLabel})`}>
                            {body}
                            <Pencil size={13} className="shrink-0 text-ink-4 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
                          </button>
                        ) : (
                          <div className="flex items-center gap-3 px-3 py-2.5">{body}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </>
      )}

      {editing && (
        <FieldEditorDialog
          key={editing.n}
          open
          onOpenChange={(o) => !o && setEditing(null)}
          field={editing.field}
          defaultScope={editing.scope}
        />
      )}
    </div>
  );
}
