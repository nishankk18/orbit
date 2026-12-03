/**
 * Owner and admin tools for the workspace as a whole: the full JSON export (Import & export), and
 * in General's danger zone, transferring ownership and deleting the workspace (owner only).
 * Deleting detaches every member at once; the data is erased 30 days later by a scheduled purge.
 */
import { Crown, FileJson, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { deleteWorkspace, downloadWorkspaceExport, transferOwnership } from '../../data/account';
import { queryClient } from '../../data/queryClient';
import { useMembers, useProfiles, useWs, wsKeys, type MyWorkspace } from '../../data/workspace';
import { errorMessage } from '../../lib/errors';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Input } from '../../ui/Input';
import { Panel, Row, Select } from '../settings/ui';

export function WorkspaceExportPanel() {
  const { workspace, role } = useWs();
  const [busy, setBusy] = useState(false);
  if (role !== 'owner' && role !== 'admin') return null;

  async function download() {
    setBusy(true);
    try {
      await downloadWorkspaceExport(workspace.id, workspace.slug);
      toast.success('Export downloaded');
    } catch (err) {
      toast.error(errorMessage(err, 'Could not export the workspace. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Export the whole workspace" description="Owners and admins can download everything as one JSON file, to keep a backup or move elsewhere.">
      <Row label="Workspace data" hint="Spaces, folders and lists, tasks, comments, checklists, custom fields and their values, tags, statuses, shared views and members. Attachments are listed, not included.">
        <Button icon={<FileJson size={14} />} loading={busy} onClick={() => void download()}>
          Download JSON
        </Button>
      </Row>
    </Panel>
  );
}

function TransferDialog({ onOpenChange }: { onOpenChange: (o: boolean) => void }) {
  const { workspace, me } = useWs();
  const members = useMembers(workspace.id).data ?? [];
  const profiles = useProfiles(workspace.id).data;
  const names = useMemo(() => new Map((profiles ?? []).map((p) => [p.id, p.display_name])), [profiles]);
  const candidates = members.filter((m) => m.user_id !== me && m.role !== 'guest').sort((a, b) => (names.get(a.user_id) ?? '').localeCompare(names.get(b.user_id) ?? ''));
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);

  async function transfer() {
    if (!to) return;
    setBusy(true);
    try {
      await transferOwnership(workspace.id, to);
      toast.success(`Ownership transferred to ${names.get(to) ?? 'the new owner'}. You are now an admin.`);
      onOpenChange(false);
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title="Transfer ownership"
      description={`The new owner can manage billing and delete ${workspace.name}. You stay on as an admin.`}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" icon={<Crown size={14} />} loading={busy} disabled={!to} onClick={() => void transfer()}>
            Transfer ownership
          </Button>
        </>
      }
    >
      {candidates.length ? (
        <div>
          <label htmlFor="transfer-to" className="mb-1 block text-xs font-medium text-ink-2">
            New owner
          </label>
          <Select id="transfer-to" className="w-full" value={to} disabled={busy} onChange={(e) => setTo(e.target.value)}>
            <option value="">Choose a member…</option>
            {candidates.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {names.get(m.user_id) ?? 'Member'} ({m.role})
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <p className="text-[13px] text-ink-2">There is nobody to hand over to yet. Invite someone as a member or admin first; guests cannot own a workspace.</p>
      )}
    </Dialog>
  );
}

function DeleteWorkspaceDialog({ onOpenChange }: { onOpenChange: (o: boolean) => void }) {
  const { workspace } = useWs();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const matches = typed.trim() === workspace.name;

  async function remove() {
    if (!matches) return;
    setBusy(true);
    try {
      await deleteWorkspace(workspace.id, typed);
      queryClient.setQueryData<MyWorkspace[]>(wsKeys.list(), (list) => list?.filter((w) => w.id !== workspace.id));
      toast.success(`${workspace.name} was deleted`);
      navigate('/', { replace: true });
      queryClient.removeQueries({ queryKey: ['ws', workspace.id] });
      void queryClient.invalidateQueries({ queryKey: wsKeys.list() });
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title={`Delete ${workspace.name}?`}
      description="Everyone loses access right away, and everything in it is erased for good after 30 days."
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="danger" icon={<Trash2 size={14} />} loading={busy} disabled={!matches} onClick={() => void remove()}>
            Delete workspace
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-[13px] text-ink-2">
        <p>Download an export from Import &amp; export first if you might need the data. Until the 30 days are up, support can restore the workspace if this was a mistake.</p>
        <div>
          <label htmlFor="delete-ws-name" className="mb-1 block text-xs font-medium text-ink-2">
            Type <span className="font-semibold text-ink">{workspace.name}</span> to confirm
          </label>
          <Input id="delete-ws-name" autoComplete="off" value={typed} disabled={busy} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void remove()} />
        </div>
      </div>
    </Dialog>
  );
}

/** Rows for General's danger zone; only the owner sees them. */
export function OwnerDangerRows() {
  const { role } = useWs();
  const [dialog, setDialog] = useState<'transfer' | 'delete' | null>(null);
  if (role !== 'owner') return null;
  const close = (o: boolean) => !o && setDialog(null);
  return (
    <>
      <Row label="Transfer ownership" hint="Make another member the owner. You become an admin.">
        <Button icon={<Crown size={14} />} onClick={() => setDialog('transfer')}>
          Transfer ownership…
        </Button>
      </Row>
      <Row label="Delete workspace" hint="Everyone loses access at once. The data is erased after 30 days.">
        <Button variant="secondary" className="text-danger! hover:bg-danger-soft!" icon={<Trash2 size={14} />} onClick={() => setDialog('delete')}>
          Delete workspace…
        </Button>
      </Row>
      {dialog === 'transfer' && <TransferDialog onOpenChange={close} />}
      {dialog === 'delete' && <DeleteWorkspaceDialog onOpenChange={close} />}
    </>
  );
}
