/**
 * General: the workspace's name, colour and task ID prefix (admins edit, everyone else reads), and
 * leaving the workspace.
 */
import { LogOut, TriangleAlert } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { queryClient } from '../../data/queryClient';
import { removeMember, updateWorkspace } from '../../data/structure';
import { useMembers, useWs, wsKeys, type MyWorkspace } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/Dialog';
import { Input } from '../../ui/Input';
import { Swatches } from '../../ui/misc';
import { isAdminRole, leaveError, normalizePrefix, PREFIX_MAX, prefixError } from './logic';
import { CopyField, Notice, Panel, Row, SectionHeader } from './ui';
import { OwnerDangerRows } from '../account/WorkspaceLifecycle';

type WorkspacePatch = { name?: string; color?: string; task_prefix?: string };

/** Members see the values in fields that do not look editable. */
const READ_ONLY = 'disabled:cursor-not-allowed disabled:bg-subtle disabled:text-ink-2';

/** Apply to the cached workspace first so the sidebar and every task ID update at once. */
async function saveWorkspace(id: string, patch: WorkspacePatch): Promise<boolean> {
  const key = wsKeys.list();
  const prev = queryClient.getQueryData<MyWorkspace[]>(key);
  if (prev) queryClient.setQueryData(key, prev.map((w) => (w.id === id ? { ...w, ...patch } : w)));
  try {
    await updateWorkspace(id, patch);
    return true;
  } catch {
    // updateWorkspace has already said why.
    if (prev) queryClient.setQueryData(key, prev);
    return false;
  }
}

export function GeneralSection() {
  const { workspace, role, me } = useWs();
  const navigate = useNavigate();
  const members = useMembers(workspace.id).data ?? [];
  const admin = isAdminRole(role);
  // Drafts are null until edited, so changes made elsewhere show through until then.
  const [draftName, setDraftName] = useState<string | null>(null);
  const [draftPrefix, setDraftPrefix] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);

  const name = draftName ?? workspace.name;
  const prefix = draftPrefix ?? workspace.task_prefix;
  const nameError = !name.trim() ? 'Enter a name.' : null;
  const pError = prefixError(prefix);
  const dirty = name.trim() !== workspace.name || prefix !== workspace.task_prefix;
  const ownerCount = members.filter((m) => m.role === 'owner').length;
  const blockedLeave = members.length ? leaveError(role, ownerCount) : null;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!admin || !dirty || nameError || pError) return;
    const patch: WorkspacePatch = {};
    if (name.trim() !== workspace.name) patch.name = name.trim();
    if (prefix !== workspace.task_prefix) patch.task_prefix = prefix;
    setSaving(true);
    const ok = await saveWorkspace(workspace.id, patch);
    setSaving(false);
    if (ok) {
      setDraftName(null);
      setDraftPrefix(null);
      toast.success('Workspace updated');
    }
  }

  async function leave() {
    setLeaving(true);
    try {
      await removeMember(workspace.id, me);
      // Drop it from my list before leaving, so "/" does not send me straight back.
      queryClient.setQueryData<MyWorkspace[]>(wsKeys.list(), (list) => list?.filter((w) => w.id !== workspace.id));
      toast.success(`You left ${workspace.name}`);
      navigate('/', { replace: true });
      queryClient.removeQueries({ queryKey: ['ws', workspace.id] });
      void queryClient.invalidateQueries({ queryKey: wsKeys.list() });
    } catch {
      // removeMember has already said why.
      setLeaving(false);
    }
  }

  return (
    <div>
      <SectionHeader title="General" description="How this workspace is named and labelled for everyone in it." />
      {!admin && <Notice>Only owners and admins can change these settings.</Notice>}

      <form onSubmit={(e) => void save(e)}>
        <Panel>
          <Row label="Workspace name" htmlFor="ws-name">
            <Input id="ws-name" className={READ_ONLY} value={name} maxLength={80} disabled={!admin} aria-invalid={!!nameError} onChange={(e) => setDraftName(e.target.value)} />
            {nameError && draftName !== null && <p className="mt-1 text-xs text-danger">{nameError}</p>}
          </Row>
          <Row label="Colour" hint="Used for the workspace's icon.">
            <div className="flex items-center gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ background: workspace.color }} aria-hidden>
                {(name.trim() || workspace.name).slice(0, 1).toUpperCase()}
              </span>
              {admin ? (
                <div role="group" aria-label="Workspace colour">
                  <Swatches value={workspace.color} onChange={(color) => color !== workspace.color && void saveWorkspace(workspace.id, { color })} />
                </div>
              ) : (
                <span className="font-mono text-xs text-ink-3">{workspace.color}</span>
              )}
            </div>
          </Row>
          <Row label="Task ID prefix" htmlFor="ws-prefix" hint={`Up to ${PREFIX_MAX} letters and digits, starting with a letter.`}>
            <div className="flex flex-wrap items-center gap-3">
              <div className="w-28">
                <Input
                  id="ws-prefix"
                  className={`font-mono uppercase ${READ_ONLY}`}
                  value={prefix}
                  disabled={!admin}
                  aria-invalid={!!pError}
                  aria-describedby="ws-prefix-preview"
                  onChange={(e) => setDraftPrefix(normalizePrefix(e.target.value))}
                />
              </div>
              <span id="ws-prefix-preview" className="text-xs text-ink-3">
                Task IDs look like{' '}
                <span className={cn('rounded bg-muted px-1.5 py-0.5 font-mono text-[12px]', pError ? 'text-ink-4' : 'text-ink')}>{`${prefix || 'ORB'}-123`}</span>
              </span>
            </div>
            {pError && draftPrefix !== null ? (
              <p className="mt-1 text-xs text-danger">{pError}</p>
            ) : (
              prefix !== workspace.task_prefix && <p className="mt-1 text-xs text-ink-3">Every task's ID changes to the new prefix. Numbers stay the same and old links keep working.</p>
            )}
          </Row>
          <Row label="Workspace URL" hint="Set when the workspace was created.">
            <CopyField value={`${window.location.origin}/w/${workspace.slug}`} label="Copy workspace URL" what="Workspace URL" />
          </Row>
          {admin && (
            <div className="flex items-center justify-end gap-2 border-t border-line bg-subtle px-4 py-2.5">
              {dirty && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setDraftName(null);
                    setDraftPrefix(null);
                  }}
                >
                  Discard
                </Button>
              )}
              <Button type="submit" variant="primary" loading={saving} disabled={!dirty || !!nameError || !!pError}>
                Save changes
              </Button>
            </div>
          )}
        </Panel>
      </form>

      <Panel title="Danger zone" tone="danger">
        <Row label="Leave workspace" hint="You lose access to everything in it. Your tasks and comments stay.">
          <div className="flex min-w-0 flex-col items-start gap-2">
            <Button
              variant="secondary"
              className="max-w-full min-w-0 shrink text-danger! hover:bg-danger-soft!"
              icon={<LogOut size={14} className="shrink-0" />}
              disabled={!!blockedLeave}
              loading={leaving}
              onClick={() => setConfirmLeave(true)}
            >
              {/* A long workspace name truncates rather than running out of the panel on a phone. */}
              <span className="min-w-0 truncate">Leave {workspace.name}</span>
            </Button>
            {blockedLeave && (
              <p className="flex items-start gap-1.5 text-xs text-warn">
                <TriangleAlert size={12} className="mt-0.5 shrink-0" />
                {blockedLeave}
              </p>
            )}
          </div>
        </Row>
        <OwnerDangerRows />
      </Panel>

      <ConfirmDialog
        open={confirmLeave}
        onOpenChange={setConfirmLeave}
        danger
        title={`Leave ${workspace.name}?`}
        description="You will lose access to its spaces, lists and tasks. To come back, someone will need to invite you again."
        confirmLabel="Leave workspace"
        onConfirm={() => void leave()}
      />
    </div>
  );
}
