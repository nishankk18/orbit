/**
 * Settings > Templates: the workspace's saved templates (rename, describe, delete) and the sample
 * project. Authors manage their own templates; admins manage all of them.
 */
import { FolderClosed, LayoutTemplate, List, Orbit, Pencil, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import { deleteTemplate, updateTemplate, useTemplates, type Template } from '../../data/templates';
import { usePeople, useWs } from '../../data/workspace';
import { errorMessage } from '../../lib/errors';
import { Button, IconButton } from '../../ui/Button';
import { ConfirmDialog, Dialog } from '../../ui/Dialog';
import { Input, Label, Textarea } from '../../ui/Input';
import { EmptyState, Spinner } from '../../ui/misc';
import { Notice, Panel, SectionHeader } from '../settings/ui';
import { useSampleProject } from './useSampleProject';

const KIND = { space: { label: 'Space', icon: Orbit }, folder: { label: 'Folder', icon: FolderClosed }, list: { label: 'List', icon: List } } as const;

function EditDialog({ template, onClose }: { template: Template; onClose: () => void }) {
  const { workspace } = useWs();
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    const ok = await updateTemplate(workspace.id, template.id, { name: name.trim(), description: description.trim() });
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Edit template">
      <form onSubmit={submit} className="space-y-4">
        <div>
          <Label>Name</Label>
          <Input aria-label="Name" autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label>Description</Label>
          <Textarea aria-label="Description" rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function TemplatesSection() {
  const { workspace, me, role } = useWs();
  const guest = role === 'guest';
  const templates = useTemplates(workspace.id, !guest);
  const people = usePeople(workspace.id);
  const sample = useSampleProject();
  const [editing, setEditing] = useState<Template | null>(null);
  const [deleting, setDeleting] = useState<Template | null>(null);
  const admin = role === 'owner' || role === 'admin';
  const nameOf = (id: string | null) => people.find((p) => p.user_id === id)?.profile.display_name ?? 'a former member';

  if (guest) {
    return (
      <>
        <SectionHeader title="Templates" />
        <Notice>Guests can’t use or manage templates. Ask a workspace member to set things up for you.</Notice>
      </>
    );
  }

  let list;
  if (templates.isPending) {
    list = (
      <div className="flex h-24 items-center justify-center">
        <Spinner />
      </div>
    );
  } else if (templates.error) {
    list = (
      <EmptyState
        title="Couldn’t load templates"
        action={
          <Button size="sm" onClick={() => void templates.refetch()}>
            Try again
          </Button>
        }
      >
        {errorMessage(templates.error)}
      </EmptyState>
    );
  } else if (!templates.data.length) {
    list = (
      <EmptyState icon={<LayoutTemplate size={20} />} title="No templates yet">
        Open the menu of any space, folder or list in the sidebar and choose “Save as template”.
      </EmptyState>
    );
  } else {
    list = (
      <ul>
        {templates.data.map((t) => {
          const Icon = KIND[t.kind].icon;
          const mine = admin || t.created_by === me;
          return (
            <li key={t.id} className="group flex items-start gap-3 border-t border-line px-4 py-3 first:border-t-0">
              <Icon size={15} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-ink">{t.name}</div>
                {t.description && <p className="mt-0.5 text-xs text-ink-2">{t.description}</p>}
                <p className="mt-0.5 text-xs text-ink-3">
                  {KIND[t.kind].label} · saved by {t.created_by === me ? 'you' : nameOf(t.created_by)} on {new Date(t.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
                </p>
              </div>
              {mine && (
                <div className="flex shrink-0 gap-0.5">
                  <IconButton label={`Edit ${t.name}`} onClick={() => setEditing(t)}>
                    <Pencil size={14} />
                  </IconButton>
                  <IconButton label={`Delete ${t.name}`} className="hover:text-danger!" onClick={() => setDeleting(t)}>
                    <Trash2 size={14} />
                  </IconButton>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <>
      <SectionHeader title="Templates" description="Reuse a space, folder or list: its statuses, fields, views and tasks. Pick one under “Use a template” when creating something new." />
      <Panel title="Saved templates">{list}</Panel>
      <Panel title="Sample project" description="A small example project with tasks, subtasks and a comment, to explore Orbit without touching real work.">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <p className="min-w-0 flex-1 text-[13px] text-ink-2">{sample.has ? 'This workspace has the sample project.' : 'No sample project in this workspace.'}</p>
          {sample.has ? (
            <Button size="sm" variant="danger" loading={sample.busy} icon={<Trash2 size={14} />} onClick={() => void sample.remove()}>
              Remove sample project
            </Button>
          ) : (
            <Button size="sm" loading={sample.busy} disabled={sample.loading} onClick={() => void sample.add()}>
              Add sample project
            </Button>
          )}
        </div>
      </Panel>
      {editing && <EditDialog template={editing} onClose={() => setEditing(null)} />}
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setDeleting(null)}
          danger
          title={`Delete “${deleting.name}”?`}
          description="The template is deleted for everyone. Anything already made from it stays as it is."
          confirmLabel="Delete template"
          onConfirm={() => void deleteTemplate(workspace.id, deleting.id)}
        />
      )}
    </>
  );
}
