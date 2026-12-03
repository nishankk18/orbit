import { Globe, Lock, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { createInvite, grantAccess, revokeAccess, updateNode } from '../../data/structure';
import { useGrants, usePeople, useTree, useWs } from '../../data/workspace';
import { permOn } from '../../data/workspace';
import type { OrbitNode } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Input, Label } from '../../ui/Input';
import { Switch } from '../../ui/misc';
import { PublicLinkSection } from '../portal/PublicLink';

const PERMS = [
  { value: 1, label: 'Can view' },
  { value: 2, label: 'Can comment' },
  { value: 3, label: 'Can edit' },
  { value: 4, label: 'Full access' },
];

export function ShareDialog({ node, open, onOpenChange }: { node: OrbitNode; open: boolean; onOpenChange: (o: boolean) => void }) {
  const ws = useWs();
  const tree = useTree(ws.workspace.id);
  const people = usePeople(ws.workspace.id);
  const grants = useGrants(ws.workspace.id).data ?? [];
  const [adding, setAdding] = useState('');
  const [perm, setPerm] = useState(3);
  const [guestEmail, setGuestEmail] = useState('');
  const [guestLink, setGuestLink] = useState<string | null>(null);
  const [guestEmailed, setGuestEmailed] = useState<boolean | null>(null);
  const canManage = permOn(node.id, ws, tree, grants) >= 4;
  const here = grants.filter((g) => g.node_id === node.id);
  const inherited = node.private_path.filter((id) => id !== node.id).length > 0;
  const noun = node.kind;

  async function inviteGuest() {
    try {
      const invite = await createInvite(ws.workspace.id, guestEmail.trim(), 'guest', [{ node_id: node.id, perm: Math.min(perm, 3) }]);
      setGuestLink(`${window.location.origin}/invite/${invite.token}`);
      setGuestEmail('');
      const delivery = await invite.emailed;
      setGuestEmailed(delivery.status === 'sent');
    } catch {
      // createInvite already explained the problem.
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Share “${node.name}”`} description={`Control who can see and edit this ${noun}.`} className="max-w-md">
      <div className="space-y-5">
        <div className="flex items-center gap-3 rounded-xl border border-line p-3">
          <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-ink-2">{node.is_private ? <Lock size={15} /> : <Globe size={15} />}</span>
          <span className="flex-1">
            <span className="block text-[13px] font-medium">{node.is_private ? 'Private' : 'Everyone in the workspace'}</span>
            <span className="block text-xs text-ink-3">
              {node.is_private ? 'Only the people below (and admins) can see it.' : inherited ? 'Inside a private item: only people with access to it can see this.' : 'All members can see and edit. Guests need to be added.'}
            </span>
          </span>
          {canManage && <Switch checked={node.is_private} label="Private" onChange={(v) => void updateNode(ws.workspace.id, node.id, { is_private: v })} />}
        </div>

        {canManage && (
          <div>
            <Label>Add people</Label>
            {/* On a phone the person gets a row of its own, so names are not cut to a few letters. */}
            <div className="flex flex-wrap gap-2 sm:flex-nowrap">
              <select aria-label="Person" className="h-8 min-w-0 flex-1 basis-full rounded-lg border border-line bg-panel px-2 text-[13px] sm:basis-0" value={adding} onChange={(e) => setAdding(e.target.value)}>
                <option value="">Choose a person…</option>
                {people
                  .filter((p) => !here.some((g) => g.user_id === p.user_id))
                  .map((p) => (
                    <option key={p.user_id} value={p.user_id}>
                      {p.profile.display_name} {p.role === 'guest' ? '(guest)' : ''}
                    </option>
                  ))}
              </select>
              <select aria-label="Permission" className="h-8 flex-1 rounded-lg border border-line bg-panel px-2 text-[13px] sm:flex-none" value={perm} onChange={(e) => setPerm(Number(e.target.value))}>
                {PERMS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
              <Button variant="primary" disabled={!adding} onClick={() => void grantAccess(ws.workspace.id, node.id, adding, perm).then(() => setAdding(''))}>
                Add
              </Button>
            </div>
          </div>
        )}

        <div className="space-y-1">
          {here.length === 0 && <p className="text-xs text-ink-3">Nobody has been given access to this {noun} directly.</p>}
          {here.map((g) => {
            const p = people.find((x) => x.user_id === g.user_id);
            return (
              <div key={g.id} className="flex items-center gap-2.5 rounded-lg px-1 py-1.5">
                <Avatar person={p?.profile} size="lg" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{p?.profile.display_name ?? 'Former member'}</span>
                  <span className="block truncate text-xs text-ink-3">{p?.profile.email}</span>
                </span>
                {canManage ? (
                  <>
                    <select aria-label={`Permission for ${p?.profile.display_name ?? 'this person'}`} className="h-7 rounded-md border border-line bg-panel px-1.5 text-xs" value={g.perm} onChange={(e) => void grantAccess(ws.workspace.id, node.id, g.user_id, Number(e.target.value))}>
                      {PERMS.map((x) => (
                        <option key={x.value} value={x.value}>
                          {x.label}
                        </option>
                      ))}
                    </select>
                    <button aria-label="Remove access" className="rounded-md p-1 text-ink-3 hover:bg-hover hover:text-danger" onClick={() => void revokeAccess(ws.workspace.id, g.id)}>
                      <Trash2 size={14} />
                    </button>
                  </>
                ) : (
                  <span className="text-xs text-ink-3">{PERMS.find((x) => x.value === g.perm)?.label}</span>
                )}
              </div>
            );
          })}
        </div>

        {canManage && <PublicLinkSection node={node} />}

        {(ws.role === 'owner' || ws.role === 'admin') && (
          <div className="border-t border-line pt-4">
            <Label>Invite a guest to just this {noun}</Label>
            <p className="mb-2 text-xs text-ink-3">Guests are free and only see what you share with them: ideal for clients and contractors.</p>
            <div className="flex gap-2">
              <Input type="email" aria-label="Guest email" placeholder="client@company.com" value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} />
              <Button variant="secondary" disabled={!guestEmail.includes('@')} onClick={() => void inviteGuest()}>
                Invite
              </Button>
            </div>
            {guestLink && (
              <button className="mt-2 w-full truncate rounded-lg bg-accent-soft px-2 py-1.5 text-left font-mono text-[11px] text-accent-ink" onClick={() => { void navigator.clipboard.writeText(guestLink); toast.success('Invite link copied'); }}>
                {guestLink}
              </button>
            )}
            {guestLink && guestEmailed !== null && (
              <p className="mt-1 text-xs text-ink-3">{guestEmailed ? 'We emailed the invite too.' : 'Not emailed: send them this link.'}</p>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
