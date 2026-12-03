/**
 * The Automations panel for a space, folder or list (node menu → Automations…): the rules that
 * apply here, starter templates, a "When … and … then …" sentence builder, on/off switches and each
 * rule's run history. Mounted once in the shell and opened through useAutomationsDialog.
 */
import { AlertCircle, ArrowLeft, CheckCircle2, History, Pencil, Plus, Trash2, X, Zap } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { create } from 'zustand';

import { createAutomation, deleteAutomation, updateAutomation, useAutomationRuns, useAutomations, type Automation } from '../../data/automations';
import { pathOf, permOn, spaceOf, statusesFor, useGrants, usePeople, useStatuses, useTags, useTree, useWs } from '../../data/workspace';
import { relativeTime } from '../../lib/dates';
import type { OrbitNode } from '../../lib/types';
import { Button, IconButton } from '../../ui/Button';
import { ConfirmDialog, Dialog } from '../../ui/Dialog';
import { Input, Label, Textarea } from '../../ui/Input';
import { EmptyState, Spinner, Switch } from '../../ui/misc';
import { useOpenTask } from '../task/open';
import {
  ACTIONS,
  CONDITION_FIELDS,
  PRIORITY_OPTIONS,
  TRIGGERS,
  blankAction,
  blankCondition,
  describe,
  emptyDraft,
  presets,
  problem,
  type ActionType,
  type AutomationAction,
  type AutomationCondition,
  type ConditionField,
  type Draft,
  type Names,
} from './model';

export const useAutomationsDialog = create<{ nodeId: string | null; show(nodeId: string | null): void }>((set) => ({
  nodeId: null,
  show: (nodeId) => set({ nodeId }),
}));

export function AutomationsHost() {
  const { nodeId, show } = useAutomationsDialog();
  const { workspace } = useWs();
  const tree = useTree(workspace.id);
  const node = nodeId ? tree.byId.get(nodeId) : undefined;
  if (!node) return null;
  return <AutomationsDialog key={node.id} node={node} onClose={() => show(null)} />;
}

type View = { kind: 'list' } | { kind: 'edit'; id: string | null; draft: Draft } | { kind: 'runs'; id: string };

type Option = { value: string; label: string };

/** Everything the builder offers for this node: its statuses, people, the space's tags, editable lists. */
function useEnv(node: OrbitNode) {
  const { workspace, me, role } = useWs();
  const tree = useTree(workspace.id);
  const grants = useGrants(workspace.id).data;
  const allStatuses = useStatuses(workspace.id).data;
  const statuses = statusesFor(node.id, tree, allStatuses ?? []);
  const people = usePeople(workspace.id);
  const space = spaceOf(tree, node.id);
  const tags = (useTags(workspace.id).data ?? []).filter((t) => t.space_id === space?.id);
  return useMemo(() => {
    const perm = (id: string) => permOn(id, { role, me }, tree, grants ?? []);
    const lists = [...tree.byId.values()]
      .filter((n) => n.kind === 'list' && perm(n.id) >= 3)
      .map((n) => ({ value: n.id, label: pathOf(tree, n.id).map((p) => p.name).join(' / ') }))
      .sort((a, b) => a.label.localeCompare(b.label));
    const peopleOptions = people.map((p) => ({ value: p.user_id, label: p.user_id === me ? `Me (${p.profile.display_name})` : p.profile.display_name }));
    const names: Names = {
      status: (id) => allStatuses?.find((s) => s.id === id)?.name ?? 'a deleted status',
      person: (id) => (id === me ? 'me' : people.find((p) => p.user_id === id)?.profile.display_name ?? 'a former member'),
      tag: (id) => tags.find((t) => t.id === id)?.name ?? 'a deleted tag',
      list: (id) => tree.byId.get(id ?? '')?.name ?? 'a list you cannot see',
    };
    return {
      ws: workspace.id,
      me,
      tree,
      perm,
      names,
      statuses,
      statusOptions: statuses.map((s) => ({ value: s.id, label: s.name })),
      peopleOptions,
      tagOptions: tags.map((t) => ({ value: t.id, label: t.name })),
      lists,
    };
  }, [workspace.id, me, role, tree, grants, statuses, allStatuses, people, tags]);
}

type Env = ReturnType<typeof useEnv>;

function AutomationsDialog({ node, onClose }: { node: OrbitNode; onClose: () => void }) {
  const env = useEnv(node);
  const scopeIds = useMemo(() => [...node.ancestor_ids, node.id], [node.ancestor_ids, node.id]);
  const query = useAutomations(env.ws, scopeIds);
  const [view, setView] = useState<View>({ kind: 'list' });
  const canCreate = env.perm(node.id) >= 4;
  const editing = view.kind === 'edit' ? view : null;
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const issue = editing ? problem(editing.draft) : null;

  const save = async () => {
    if (!editing) return;
    setTried(true);
    if (issue) return;
    setSaving(true);
    const input = clean(editing.draft);
    const ok = editing.id ? await updateAutomation(env.ws, editing.id, input) : await createAutomation(env.ws, node.id, input);
    setSaving(false);
    if (ok) {
      setTried(false);
      setView({ kind: 'list' });
    }
  };

  const title = editing ? (editing.id ? 'Edit automation' : 'New automation') : view.kind === 'runs' ? 'Run history' : `Automations in “${node.name}”`;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      description={view.kind === 'list' ? 'Rules that act on tasks for you. They run on every task here and in everything inside it, with no limit on runs.' : undefined}
      className="max-w-2xl"
      footer={
        editing ? (
          <>
            {tried && issue && (
              <p role="alert" className="mr-auto text-xs text-danger">
                {issue}
              </p>
            )}
            <Button onClick={() => setView({ kind: 'list' })}>Cancel</Button>
            <Button variant="primary" loading={saving} onClick={() => void save()}>
              {editing.id ? 'Save changes' : 'Create automation'}
            </Button>
          </>
        ) : undefined
      }
    >
      {editing ? (
        <Builder env={env} draft={editing.draft} onChange={(draft) => setView({ ...editing, draft })} />
      ) : view.kind === 'runs' ? (
        <Runs automation={query.data?.find((a) => a.id === view.id)} id={view.id} onBack={() => setView({ kind: 'list' })} onOpenTask={onClose} />
      ) : query.isLoading ? (
        <div className="flex justify-center py-12">
          <Spinner />
        </div>
      ) : query.isError ? (
        <EmptyState icon={<AlertCircle size={20} />} title="Automations could not be loaded" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>
          Check your connection and try again.
        </EmptyState>
      ) : (
        <div className="space-y-5">
          {query.data!.length > 0 ? (
            <div className="space-y-2">
              {canCreate && (
                <div className="flex justify-end">
                  <Button size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => setView({ kind: 'edit', id: null, draft: emptyDraft() })}>
                    New automation
                  </Button>
                </div>
              )}
              <ul className="space-y-2" aria-label="Automations">
                {query.data!.map((a) => (
                  <AutomationRow
                    key={a.id}
                    a={a}
                    env={env}
                    inherited={a.scope_node_id !== node.id ? env.tree.byId.get(a.scope_node_id)?.name ?? 'a parent' : null}
                    onEdit={() => setView({ kind: 'edit', id: a.id, draft: { name: a.name, trigger: a.trigger, conditions: a.conditions, actions: a.actions } })}
                    onRuns={() => setView({ kind: 'runs', id: a.id })}
                  />
                ))}
              </ul>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-line px-4 py-6 text-center">
              <Zap size={20} className="mx-auto mb-2 text-ink-3" />
              <div className="text-[13px] font-medium">No automations yet</div>
              <p className="mt-0.5 text-xs text-ink-3">
                {canCreate ? 'Start from a template below, or build your own.' : 'People with full access to this ' + node.kind + ' can add automations.'}
              </p>
              {canCreate && (
                <Button size="sm" variant="primary" className="mt-3" icon={<Plus size={14} />} onClick={() => setView({ kind: 'edit', id: null, draft: emptyDraft() })}>
                  New automation
                </Button>
              )}
            </div>
          )}
          {canCreate && (
            <section aria-labelledby="automation-templates">
              <h3 id="automation-templates" className="mb-2 text-xs font-semibold tracking-wide text-ink-2 uppercase">
                Start from a template
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {presets(env.me, env.statuses).map((p) => (
                  <button
                    key={p.id}
                    className="flex items-start gap-2 rounded-xl border border-line p-3 text-left hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                    onClick={() => {
                      setTried(false);
                      setView({ kind: 'edit', id: null, draft: structuredClone(p.draft) });
                    }}
                  >
                    <Zap size={14} className="mt-0.5 shrink-0 text-accent" />
                    <span className="min-w-0">
                      <span className="block text-[13px] font-medium text-ink">{p.title}</span>
                      <span className="block text-xs text-ink-3">{describe(p.draft, { ...env.names, status: (id) => (id ? env.names.status(id) : 'a status you choose'), person: (id) => (id ? env.names.person(id) : 'someone you choose') })}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** Drop keys the chosen trigger, conditions and actions do not use, so stale picks are not saved. */
function clean(d: Draft): Draft {
  const t = d.trigger;
  const trigger =
    t.type === 'status_changed' ? (t.done ? { type: t.type, done: true } : t.status_id ? { type: t.type, status_id: t.status_id } : { type: t.type })
    : t.type === 'assignee_added' && t.user_id ? { type: t.type, user_id: t.user_id }
    : t.type === 'priority_changed' && t.priority != null ? { type: t.type, priority: t.priority }
    : { type: t.type };
  const conditions = d.conditions.map((c) => {
    const op = CONDITION_FIELDS.find((f) => f.value === c.field)?.ops.find((o) => o.value === c.op);
    return op?.needsValue ? c : { field: c.field, op: c.op };
  });
  const actions = d.actions.map((a) => ({ ...a, text: a.text?.trim() || undefined, title: a.title?.trim() || undefined }));
  return { name: d.name.trim(), trigger, conditions, actions: JSON.parse(JSON.stringify(actions)) as AutomationAction[] };
}

function AutomationRow({ a, env, inherited, onEdit, onRuns }: { a: Automation; env: Env; inherited: string | null; onEdit: () => void; onRuns: () => void }) {
  const canEdit = env.perm(a.scope_node_id) >= 4;
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="flex items-start gap-3 rounded-xl border border-line p-3">
      <div className="pt-0.5">
        {canEdit ? (
          <Switch checked={a.enabled} label={a.enabled ? `Turn off “${a.name}”` : `Turn on “${a.name}”`} onChange={(on) => void updateAutomation(env.ws, a.id, { enabled: on })} />
        ) : (
          <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-ink-3">{a.enabled ? 'On' : 'Off'}</span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium text-ink">{a.name}</div>
        <p className="text-xs text-ink-2">{describe(a, env.names)}</p>
        <p className="mt-0.5 text-[11px] text-ink-4">
          {a.run_count ? `Ran ${a.run_count.toLocaleString()} ${a.run_count === 1 ? 'time' : 'times'}${a.last_run_at ? `, last ${relativeTime(a.last_run_at)}` : ''}` : 'Has not run yet'}
          {inherited && ` · Set on “${inherited}”`}
        </p>
      </div>
      <div className="flex shrink-0 items-center">
        <IconButton label="Run history" onClick={onRuns}>
          <History size={14} />
        </IconButton>
        {canEdit && (
          <>
            <IconButton label="Edit" onClick={onEdit}>
              <Pencil size={14} />
            </IconButton>
            <IconButton label="Delete" className="hover:text-danger" onClick={() => setConfirm(true)}>
              <Trash2 size={14} />
            </IconButton>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        danger
        title={`Delete “${a.name}”?`}
        description="It stops running right away, and its run history is deleted. Changes it already made stay."
        confirmLabel="Delete automation"
        onConfirm={() => void deleteAutomation(env.ws, a.id)}
      />
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------------------------

function Select({ label, value, onChange, options, placeholder }: { label: string; value: string | undefined; onChange: (v: string) => void; options: Option[]; placeholder?: string }) {
  return (
    <select
      aria-label={label}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
      className="h-7 max-w-full min-w-0 rounded-md border border-line bg-panel px-1.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 pointer-coarse:text-base"
    >
      {placeholder !== undefined && (
        <option value="" disabled>
          {placeholder}
        </option>
      )}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function Clause({ word, children }: { word: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <div className="w-11 shrink-0 pt-1 text-xs font-semibold tracking-wide text-accent uppercase">{word}</div>
      <div className="min-w-0 flex-1 space-y-2">{children}</div>
    </div>
  );
}

function Row({ children, onRemove, removeLabel }: { children: ReactNode; onRemove: () => void; removeLabel: string }) {
  return (
    <div className="flex items-start gap-1.5 rounded-lg bg-subtle p-1.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-[13px] text-ink-2">{children}</div>
      <IconButton label={removeLabel} size="xs" className="mt-1" onClick={onRemove}>
        <X size={12} />
      </IconButton>
    </div>
  );
}

const PRIORITY_SELECT = PRIORITY_OPTIONS.map((p) => ({ value: String(p.value), label: p.label }));

function Builder({ env, draft, onChange }: { env: Env; draft: Draft; onChange: (d: Draft) => void }) {
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const t = draft.trigger;
  const setCondition = (i: number, c: AutomationCondition) => set({ conditions: draft.conditions.map((x, j) => (j === i ? c : x)) });
  const setAction = (i: number, a: AutomationAction) => set({ actions: draft.actions.map((x, j) => (j === i ? a : x)) });
  const complete = !problem(draft);

  return (
    <div className="space-y-4">
      <div>
        <Label>Name</Label>
        <Input autoFocus={!draft.name} value={draft.name} maxLength={120} placeholder="For example: Assign new bugs to Sam" onChange={(e) => set({ name: e.target.value })} />
      </div>

      <Clause word="When">
        <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-ink-2">
          <Select label="Trigger" value={t.type} options={TRIGGERS} onChange={(v) => set({ trigger: { type: v as Draft['trigger']['type'] } })} />
          {t.type === 'status_changed' && (
            <Select
              label="Status"
              value={t.done ? 'done' : t.status_id === undefined ? '*' : t.status_id}
              placeholder="choose a status…"
              options={[{ value: '*', label: 'to any status' }, { value: 'done', label: 'to any done status' }, ...env.statusOptions.map((s) => ({ value: s.value, label: `to ${s.label}` }))]}
              onChange={(v) => set({ trigger: { type: 'status_changed', ...(v === 'done' ? { done: true } : v === '*' ? {} : { status_id: v }) } })}
            />
          )}
          {t.type === 'priority_changed' && (
            <Select
              label="Priority"
              value={t.priority == null ? '*' : String(t.priority)}
              options={[{ value: '*', label: 'to any priority' }, ...PRIORITY_SELECT.map((p) => ({ value: p.value, label: `to ${p.label}` }))]}
              onChange={(v) => set({ trigger: { type: 'priority_changed', ...(v === '*' ? {} : { priority: Number(v) }) } })}
            />
          )}
          {t.type === 'assignee_added' && (
            <Select label="Person" value={t.user_id ?? '*'} options={[{ value: '*', label: 'anyone' }, ...env.peopleOptions]} onChange={(v) => set({ trigger: { type: 'assignee_added', ...(v === '*' ? {} : { user_id: v }) } })} />
          )}
        </div>
        {t.type === 'due_date_arrives' && <p className="text-xs text-ink-3">Checked every 15 minutes, once per task, for tasks that are not done.</p>}
      </Clause>

      <Clause word="And">
        {draft.conditions.map((c, i) => {
          const field = CONDITION_FIELDS.find((f) => f.value === c.field)!;
          const op = field.ops.find((o) => o.value === c.op);
          const values = c.field === 'status' ? env.statusOptions : c.field === 'priority' ? PRIORITY_SELECT : c.field === 'assignee' ? env.peopleOptions : env.tagOptions;
          return (
            <Row key={i} removeLabel="Remove condition" onRemove={() => set({ conditions: draft.conditions.filter((_, j) => j !== i) })}>
              <span>{c.field === 'subtask' ? 'the task' : c.field === 'due' ? 'the due date' : `the ${field.label}`}</span>
              <Select label="Comparison" value={c.op} options={field.ops} onChange={(v) => setCondition(i, { ...c, op: v })} />
              {op?.needsValue && <Select label="Value" value={c.value} placeholder="choose…" options={values} onChange={(v) => setCondition(i, { ...c, value: v })} />}
              {op?.needsValue && c.field === 'tag' && values.length === 0 && <span className="text-xs text-ink-4">This space has no tags yet.</span>}
            </Row>
          );
        })}
        <Select
          label="Add a condition"
          value=""
          placeholder={draft.conditions.length ? '+ Add another condition…' : '+ Add a condition (optional)…'}
          options={CONDITION_FIELDS.map((f) => ({ value: f.value, label: f.value === 'subtask' ? 'Subtask or not' : f.value === 'due' ? 'Due date' : f.label[0]!.toUpperCase() + f.label.slice(1) }))}
          onChange={(v) => set({ conditions: [...draft.conditions, blankCondition(v as ConditionField)] })}
        />
      </Clause>

      <Clause word="Then">
        {draft.actions.map((a, i) => (
          <Row key={i} removeLabel="Remove action" onRemove={() => set({ actions: draft.actions.filter((_, j) => j !== i) })}>
            <Select label="Action" value={a.type} options={ACTIONS} onChange={(v) => setAction(i, blankAction(v as ActionType))} />
            <ActionValue env={env} a={a} onChange={(next) => setAction(i, next)} />
          </Row>
        ))}
        <Select label="Add an action" value="" placeholder="+ Add an action…" options={ACTIONS.map((x) => ({ value: x.value, label: x.label[0]!.toUpperCase() + x.label.slice(1) }))} onChange={(v) => set({ actions: [...draft.actions, blankAction(v as ActionType)] })} />
      </Clause>

      {complete && (
        <p className="rounded-lg bg-accent-soft px-3 py-2 text-xs text-ink-2">
          <span className="font-medium text-ink">Reads as: </span>
          {describe(draft, env.names)}
        </p>
      )}
    </div>
  );
}

function ActionValue({ env, a, onChange }: { env: Env; a: AutomationAction; onChange: (a: AutomationAction) => void }) {
  switch (a.type) {
    case 'set_status':
      return <Select label="Status" value={a.status_id} placeholder="choose a status…" options={env.statusOptions} onChange={(v) => onChange({ ...a, status_id: v })} />;
    case 'set_priority':
      return <Select label="Priority" value={a.priority == null ? undefined : String(a.priority)} options={PRIORITY_SELECT} onChange={(v) => onChange({ ...a, priority: Number(v) })} />;
    case 'add_assignee':
    case 'remove_assignee':
      return <Select label="Person" value={a.user_id} placeholder="choose someone…" options={env.peopleOptions} onChange={(v) => onChange({ ...a, user_id: v })} />;
    case 'set_due':
      return (
        <span className="flex items-center gap-1.5">
          <Input
            type="number"
            aria-label="Days from today"
            min={0}
            max={3650}
            className="h-7 w-16"
            value={Number.isFinite(a.days) ? a.days : ''}
            onChange={(e) => onChange({ ...a, days: e.target.value === '' ? NaN : Math.trunc(Number(e.target.value)) })}
          />
          <span>days from today</span>
        </span>
      );
    case 'move_to_list':
      return <Select label="List" value={a.list_id} placeholder="choose a list…" options={env.lists} onChange={(v) => onChange({ ...a, list_id: v })} />;
    case 'add_tag':
      return env.tagOptions.length ? (
        <Select label="Tag" value={a.tag_id} placeholder="choose a tag…" options={env.tagOptions} onChange={(v) => onChange({ ...a, tag_id: v })} />
      ) : (
        <span className="text-xs text-ink-4">This space has no tags yet. Add some in Settings → Tags.</span>
      );
    case 'add_comment':
      return <Textarea aria-label="Comment" rows={2} maxLength={5000} placeholder="What should the comment say?" value={a.text ?? ''} onChange={(e) => onChange({ ...a, text: e.target.value })} />;
    case 'create_subtask':
      return <Input aria-label="Subtask name" maxLength={500} placeholder="Subtask name" className="h-7 min-w-40 flex-1" value={a.title ?? ''} onChange={(e) => onChange({ ...a, title: e.target.value })} />;
  }
}

// ---------------------------------------------------------------------------------------------
// Run history
// ---------------------------------------------------------------------------------------------

function Runs({ automation, id, onBack, onOpenTask }: { automation: Automation | undefined; id: string; onBack: () => void; onOpenTask: () => void }) {
  const runs = useAutomationRuns(id);
  const openTask = useOpenTask();
  const { workspace } = useWs();
  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <IconButton label="Back to automations" onClick={onBack}>
          <ArrowLeft size={14} />
        </IconButton>
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium">{automation?.name ?? 'Automation'}</div>
          <div className="text-[11px] text-ink-4">The last 100 runs are kept.</div>
        </div>
      </div>
      {runs.isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : runs.isError ? (
        <EmptyState icon={<AlertCircle size={20} />} title="Run history could not be loaded" action={<Button onClick={() => void runs.refetch()}>Try again</Button>} />
      ) : runs.data!.length === 0 ? (
        <EmptyState icon={<History size={20} />} title="No runs yet">
          Runs appear here as tasks change.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line" aria-label="Runs">
          {runs.data!.map((r) => (
            <li key={r.id} className="flex items-start gap-2 px-3 py-2">
              {r.ok ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-ok" aria-label="Succeeded" /> : <AlertCircle size={14} className="mt-0.5 shrink-0 text-danger" aria-label="Failed" />}
              <div className="min-w-0 flex-1">
                {r.task ? (
                  <button
                    className="block max-w-full truncate text-left text-[13px] text-ink hover:underline"
                    onClick={() => {
                      onOpenTask();
                      openTask(r.task!.id);
                    }}
                  >
                    <span className="text-ink-4 tabular-nums">
                      {workspace.task_prefix}-{r.task.number}
                    </span> {r.task.title || 'Untitled'}
                  </button>
                ) : (
                  <span className="text-[13px] text-ink-3">A task that was deleted or that you cannot see</span>
                )}
                {!r.ok && <p className="text-xs text-danger">{r.error ?? 'It could not finish.'}</p>}
              </div>
              <span className="shrink-0 text-[11px] text-ink-4">{relativeTime(r.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
