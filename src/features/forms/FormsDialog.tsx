/**
 * A list's intake forms: the forms it has, and a builder for one (questions from the list's custom
 * fields and the built-in task properties, defaults for the tasks it creates, a live preview).
 */
import { ArrowDown, ArrowLeft, ArrowUp, ClipboardList, ExternalLink, Link2, Plus, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { createForm, deleteForm, formUrl, updateForm, useForms, type FormInput, type IntakeForm } from '../../data/forms';
import { statusesFor, useFields, usePeople, useStatuses, useTree, useWs } from '../../data/workspace';
import type { OrbitNode } from '../../lib/types';
import { Button, IconButton } from '../../ui/Button';
import { ConfirmDialog, Dialog } from '../../ui/Dialog';
import { Input, Label, Textarea } from '../../ui/Input';
import { EmptyState, Segmented, Spinner, Switch } from '../../ui/misc';
import { FormView } from './FormView';
import { BUILTINS, DEFAULT_FIELDS, formableFields, questionsFor, settingKey, type FormQuestionSetting } from './model';

const selectClass = 'h-8 w-full rounded-lg border border-line bg-panel px-2 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/20';

function copyLink(token: string) {
  void navigator.clipboard.writeText(formUrl(token)).then(
    () => toast.success('Form link copied'),
    () => toast.error('Could not copy the link. Open the form and copy it from the address bar.'),
  );
}

function FormRow({ form, listId, onEdit, onDelete }: { form: IntakeForm; listId: string; onEdit: () => void; onDelete: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
      <button className="min-w-0 flex-1 text-left" onClick={onEdit}>
        <div className="truncate text-[13px] font-medium hover:underline">{form.name}</div>
        <div className="text-xs text-ink-3">{form.enabled ? 'Accepting responses' : 'Turned off'}</div>
      </button>
      <Switch checked={form.enabled} onChange={(v) => void updateForm(listId, form.id, { enabled: v })} label={form.enabled ? `Turn off ${form.name}` : `Turn on ${form.name}`} />
      <IconButton label="Copy link" onClick={() => copyLink(form.public_token)}>
        <Link2 size={14} />
      </IconButton>
      <IconButton label="Delete form" onClick={onDelete} className="hover:text-danger">
        <Trash2 size={14} />
      </IconButton>
    </div>
  );
}

function QuestionRow({ s, index, count, fieldName, onChange, onMove, onRemove }: { s: FormQuestionSetting; index: number; count: number; fieldName: string; onChange: (s: FormQuestionSetting) => void; onMove: (d: -1 | 1) => void; onRemove: () => void }) {
  const isTitle = s.builtin === 'title';
  return (
    <li className="rounded-lg border border-line p-2.5">
      <div className="flex items-center gap-1.5">
        <Input aria-label={`Question ${index + 1} label`} value={s.label} maxLength={200} placeholder={fieldName} onChange={(e) => onChange({ ...s, label: e.target.value })} className="h-7 flex-1" />
        <IconButton label="Move up" disabled={index === 0} onClick={() => onMove(-1)}>
          <ArrowUp size={14} />
        </IconButton>
        <IconButton label="Move down" disabled={index === count - 1} onClick={() => onMove(1)}>
          <ArrowDown size={14} />
        </IconButton>
        <IconButton label="Remove question" disabled={isTitle} onClick={onRemove}>
          <X size={14} />
        </IconButton>
      </div>
      <Input aria-label={`Question ${index + 1} help text`} value={s.help ?? ''} maxLength={500} placeholder="Help text (optional)" onChange={(e) => onChange({ ...s, help: e.target.value })} className="mt-1.5 h-7 text-xs" />
      <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-ink-3">
        <span className="truncate">{fieldName}</span>
        <label className="flex shrink-0 items-center gap-2">
          {isTitle ? 'Always required' : 'Required'}
          <Switch checked={isTitle || !!s.required} onChange={(v) => !isTitle && onChange({ ...s, required: v })} label={`Question ${index + 1} required`} />
        </label>
      </div>
    </li>
  );
}

function FormEditor({ node, form, onDone }: { node: OrbitNode; form: IntakeForm | null; onDone: () => void }) {
  const { workspace } = useWs();
  const tree = useTree(workspace.id);
  const statuses = statusesFor(node.id, tree, useStatuses(workspace.id).data ?? []);
  const people = usePeople(workspace.id).filter((p) => p.role !== 'guest');
  const allFields = useFields(workspace.id).data;
  const fields = useMemo(() => formableFields(allFields ?? [], [...node.ancestor_ids, node.id]), [allFields, node]);
  const [draft, setDraft] = useState<FormInput>(() =>
    form
      ? { name: form.name, description: form.description, fields: form.fields, enabled: form.enabled, default_assignee: form.default_assignee, default_status: form.default_status, submit_message: form.submit_message }
      : { name: `${node.name} request`.slice(0, 120), description: '', fields: DEFAULT_FIELDS, enabled: true, default_assignee: null, default_status: null, submit_message: '' },
  );
  const [saved, setSaved] = useState(form);
  // What was last saved (or loaded): leaving with anything else asks first.
  const [baseline, setBaseline] = useState(draft);
  const [leaving, setLeaving] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(baseline);
  const [tab, setTab] = useState<'build' | 'preview'>('build');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<FormInput>) => setDraft((d) => ({ ...d, ...patch }));
  const setFields = (f: FormQuestionSetting[]) => set({ fields: f });

  const used = new Set(draft.fields.map(settingKey));
  const addable = [
    ...BUILTINS.filter((b) => !used.has(b.id)).map((b) => ({ key: b.id, label: b.label })),
    ...fields.filter((f) => !used.has(f.id)).map((f) => ({ key: f.id, label: f.name })),
  ];
  const nameOf = (s: FormQuestionSetting) => (s.builtin ? `Task ${BUILTINS.find((b) => b.id === s.builtin)?.label.toLowerCase()}` : `Field: ${fields.find((f) => f.id === s.field_id)?.name ?? 'removed'}`);
  // Questions whose field was deleted (or no longer reaches this list) are dropped on save.
  const live = draft.fields.filter((s) => s.builtin || fields.some((f) => f.id === s.field_id));

  async function save() {
    if (!draft.name.trim()) return toast.error('Give the form a name.');
    setBusy(true);
    const input = { ...draft, name: draft.name.trim(), fields: allFields ? live : draft.fields };
    let ok = false;
    if (saved) {
      ok = await updateForm(node.id, saved.id, input);
      if (ok) toast.success('Form saved');
    } else {
      const created = await createForm(node.id, input);
      ok = !!created;
      if (created) {
        setSaved(created);
        toast.success('Form created. Copy its link to share it.');
      }
    }
    if (ok) {
      setDraft(input);
      setBaseline(input);
    }
    setBusy(false);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" icon={<ArrowLeft size={14} />} onClick={() => (dirty ? setLeaving(true) : onDone())}>
          All forms
        </Button>
        <div className="flex-1" />
        <Segmented value={tab} onChange={setTab} options={[{ value: 'build', label: 'Build' }, { value: 'preview', label: 'Preview' }]} />
      </div>

      {tab === 'preview' ? (
        <div className="rounded-xl border border-line bg-sidebar p-4">
          <p className="mb-3 text-xs text-ink-3">This is what people see. Submitting here only checks the answers; nothing is saved.</p>
          <div className="rounded-xl border border-line bg-panel p-4">
            <FormView name={draft.name || 'Untitled form'} description={draft.description} questions={questionsFor(live, fields)} successMessage={draft.submit_message} />
          </div>
        </div>
      ) : (
        <>
          <div>
            <Label>Form name</Label>
            <Input aria-label="Form name" autoFocus={!form} value={draft.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} />
          </div>
          <div>
            <Label>Intro text (optional)</Label>
            <Textarea aria-label="Intro text" rows={2} maxLength={2000} value={draft.description} placeholder="Tell people what this form is for." onChange={(e) => set({ description: e.target.value })} />
          </div>

          <div>
            <Label>Questions</Label>
            <ul className="space-y-1.5">
              {draft.fields.map((s, i) => (
                <QuestionRow
                  key={settingKey(s)}
                  s={s}
                  index={i}
                  count={draft.fields.length}
                  fieldName={nameOf(s)}
                  onChange={(next) => setFields(draft.fields.map((x, j) => (j === i ? next : x)))}
                  onMove={(d) => {
                    const next = [...draft.fields];
                    [next[i], next[i + d]] = [next[i + d], next[i]];
                    setFields(next);
                  }}
                  onRemove={() => setFields(draft.fields.filter((_, j) => j !== i))}
                />
              ))}
            </ul>
            {addable.length > 0 ? (
              <select
                aria-label="Add a question"
                className={`${selectClass} mt-2`}
                value=""
                onChange={(e) => {
                  const a = addable.find((x) => x.key === e.target.value);
                  if (!a) return;
                  const builtin = BUILTINS.find((b) => b.id === a.key)?.id;
                  setFields([...draft.fields, builtin ? { builtin, label: a.label } : { field_id: a.key, label: a.label }]);
                }}
              >
                <option value="">+ Add a question…</option>
                {addable.map((a) => (
                  <option key={a.key} value={a.key}>
                    {a.label}
                  </option>
                ))}
              </select>
            ) : (
              <p className="mt-2 text-xs text-ink-3">Every available field is on the form. Add custom fields to this list to ask more.</p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label>Assign new tasks to</Label>
              <select aria-label="Assign new tasks to" className={selectClass} value={draft.default_assignee ?? ''} onChange={(e) => set({ default_assignee: e.target.value || null })}>
                <option value="">Nobody</option>
                {people.map((p) => (
                  <option key={p.user_id} value={p.user_id}>
                    {p.profile.display_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>Status of new tasks</Label>
              <select aria-label="Status of new tasks" className={selectClass} value={draft.default_status ?? ''} onChange={(e) => set({ default_status: e.target.value || null })}>
                <option value="">The list’s first status</option>
                {statuses.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="-mt-1.5 text-xs text-ink-3">The assignee is notified of every response. With nobody assigned, the form’s creator is.</p>

          <div>
            <Label>Thank-you message (optional)</Label>
            <Textarea aria-label="Thank-you message" rows={2} maxLength={1000} value={draft.submit_message} placeholder="Thanks! Your response was sent." onChange={(e) => set({ submit_message: e.target.value })} />
          </div>

          <label className="flex items-center justify-between gap-3 text-[13px]">
            <span>
              Accepting responses
              <span className="block text-xs text-ink-3">When off, the link shows that the form is not available.</span>
            </span>
            <Switch checked={draft.enabled} onChange={(v) => set({ enabled: v })} label="Accepting responses" />
          </label>
        </>
      )}

      <div className="sticky -bottom-4 -mx-5 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-panel px-5 py-3">
        {saved && (
          <>
            <Button size="sm" variant="ghost" icon={<ExternalLink size={14} />} onClick={() => window.open(formUrl(saved.public_token), '_blank', 'noopener')}>
              Open
            </Button>
            <Button size="sm" variant="ghost" icon={<Link2 size={14} />} onClick={() => copyLink(saved.public_token)}>
              Copy link
            </Button>
          </>
        )}
        <Button size="sm" variant="primary" loading={busy} onClick={() => void save()}>
          {saved ? 'Save changes' : 'Create form'}
        </Button>
      </div>
      {leaving && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setLeaving(false)}
          danger
          title="Discard your changes?"
          description={saved ? 'Your edits to this form are not saved yet.' : 'This form has not been created yet.'}
          confirmLabel="Discard changes"
          onConfirm={onDone}
        />
      )}
    </div>
  );
}

export function FormsDialog({ node, open, onOpenChange }: { node: OrbitNode; open: boolean; onOpenChange: (o: boolean) => void }) {
  const forms = useForms(node.id);
  const [editing, setEditing] = useState<IntakeForm | 'new' | null>(null);
  const [removing, setRemoving] = useState<IntakeForm | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Forms for ${node.name}`} description="Share a form with anyone, even without an Orbit account. Each response becomes a task in this list." className="max-w-xl">
      {editing ? (
        <FormEditor key={editing === 'new' ? 'new' : editing.id} node={node} form={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
      ) : forms.isLoading ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : forms.isError ? (
        <div className="py-6 text-center text-[13px] text-ink-2">
          Forms could not load.{' '}
          <button className="text-accent-ink hover:underline" onClick={() => void forms.refetch()}>
            Try again
          </button>
        </div>
      ) : (forms.data ?? []).length === 0 ? (
        <EmptyState
          icon={<ClipboardList size={20} />}
          title="No forms yet"
          action={
            <Button variant="primary" icon={<Plus size={14} />} onClick={() => setEditing('new')}>
              New form
            </Button>
          }
        >
          Collect requests, bug reports or client briefs. Every response lands here as a task.
        </EmptyState>
      ) : (
        <div className="space-y-2">
          {forms.data!.map((f) => (
            <FormRow key={f.id} form={f} listId={node.id} onEdit={() => setEditing(f)} onDelete={() => setRemoving(f)} />
          ))}
          <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setEditing('new')}>
            New form
          </Button>
        </div>
      )}
      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setRemoving(null)}
          danger
          title={`Delete “${removing.name}”?`}
          description="Its link stops working straight away. Tasks it already created stay in the list."
          confirmLabel="Delete form"
          onConfirm={() => void deleteForm(node.id, removing.id)}
        />
      )}
    </Dialog>
  );
}
