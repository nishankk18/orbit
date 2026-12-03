/**
 * Invite people: several addresses at once, a role, and for guests what to share with them and how
 * much they can do there. Invite links are shown once, right after creation, because only a hash
 * of the token is stored.
 */
import { CircleAlert, Copy, Mail, UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';

import { createInvite, type InviteDelivery } from '../../data/structure';
import { useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { PERM, type WorkspaceRole } from '../../lib/types';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Label, Textarea } from '../../ui/Input';
import { Segmented } from '../../ui/misc';
import { inviteLink, parseEmails, ROLES } from './logic';
import { NodeTreePicker } from './NodeTreePicker';
import { copyText, CopyField, Select } from './ui';
import { SeatNote } from '../billing/SeatNote';

type InviteRole = Exclude<WorkspaceRole, 'owner'>;
type Result = { email: string; link?: string; error?: string; delivery?: InviteDelivery };

const PERMS = [
  { value: String(PERM.view), label: 'Can view' },
  { value: String(PERM.comment), label: 'Can comment' },
  { value: String(PERM.edit), label: 'Can edit' },
] as const;

export function InviteDialog({ open, onOpenChange, memberEmails }: { open: boolean; onOpenChange: (o: boolean) => void; memberEmails: ReadonlySet<string> }) {
  const { workspace } = useWs();
  const [text, setText] = useState('');
  const [role, setRole] = useState<InviteRole>('member');
  const [nodes, setNodes] = useState<string[]>([]);
  const [perm, setPerm] = useState<string>(String(PERM.edit));
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [results, setResults] = useState<Result[] | null>(null);

  const parsed = useMemo(() => parseEmails(text), [text]);
  const already = parsed.valid.filter((e) => memberEmails.has(e));
  const toInvite = parsed.valid.filter((e) => !memberEmails.has(e));
  const needsNodes = role === 'guest' && !nodes.length;
  const canSend = toInvite.length > 0 && !needsNodes && !busy;

  async function send() {
    if (!canSend) return;
    setBusy(true);
    setDone(0);
    const out: Result[] = [];
    const grants = role === 'guest' ? nodes.map((node_id) => ({ node_id, perm: Number(perm) })) : [];
    // One at a time: each is its own transaction and its own result line.
    for (const email of toInvite) {
      try {
        // Silent: a failed address is reported on its own line below, not as a toast as well.
        const created = await createInvite(workspace.id, email, role, grants, { silent: true });
        out.push({ email, link: inviteLink(window.location.origin, created.token), delivery: await created.emailed });
      } catch (e) {
        out.push({ email, error: errorMessage(e) });
      }
      setDone(out.length);
    }
    setBusy(false);
    setResults(out);
  }

  // Back to the form: addresses that failed stay, so they can be fixed and sent again.
  function reset() {
    const failed = (results ?? []).filter((r) => !r.link).map((r) => r.email);
    setText(failed.join(', '));
    if (!failed.length) setNodes([]);
    setResults(null);
  }

  const links = results?.filter((r) => r.link) ?? [];

  if (results) {
    return (
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={links.length ? (links.length === 1 ? 'Invite created' : `${links.length} invites created`) : 'No invites were created'}
        description={links.length ? 'Each link works once, for that address, for 14 days.' : undefined}
        className="max-w-xl"
        footer={
          <>
            <Button variant="ghost" className="mr-auto" onClick={reset}>
              {links.length === results.length ? 'Invite more' : 'Try again'}
            </Button>
            {links.length > 1 && (
              <Button icon={<Copy size={14} />} onClick={() => void copyText(links.map((l) => `${l.email}: ${l.link}`).join('\n'), 'Links')}>
                Copy all
              </Button>
            )}
            <Button variant="primary" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </>
        }
      >
        <ul className="space-y-3">
          {results.map((r) => (
            <li key={r.email}>
              <div className="mb-1 flex items-center gap-1.5 text-[13px] font-medium">
                <Mail size={13} className="shrink-0 text-ink-3" />
                <span className="truncate">{r.email}</span>
              </div>
              {r.link ? (
                <>
                  <CopyField value={r.link} label={`Copy invite link for ${r.email}`} what="Invite link" />
                  <p className={cn('mt-1 text-xs', r.delivery?.status === 'sent' ? 'text-ok' : 'text-ink-3')}>
                    {r.delivery?.status === 'sent' ? 'Invite emailed.' : `Not emailed.${r.delivery?.reason ? ` ${r.delivery.reason.replace(/\.$/, '')}.` : ''} Send them this link.`}
                  </p>
                </>
              ) : (
                <p className="flex items-start gap-1.5 text-xs text-danger">
                  <CircleAlert size={12} className="mt-0.5 shrink-0" />
                  {r.error}
                </p>
              )}
            </li>
          ))}
        </ul>
        {links.length > 0 && <p className="mt-4 text-xs text-ink-3">Links are not shown again. If one gets lost, create a new link from Pending invites.</p>}
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title="Invite people"
      description={`Add people to ${workspace.name}. Each gets a personal link.`}
      className="max-w-xl"
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" icon={<UserPlus size={14} />} loading={busy} disabled={!canSend} onClick={() => void send()}>
            {busy ? `Inviting ${done + 1} of ${toInvite.length}…` : toInvite.length > 1 ? `Invite ${toInvite.length} people` : 'Invite'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div>
          <label htmlFor="invite-emails" className="mb-1 block text-xs font-medium text-ink-2">
            Email addresses
          </label>
          <Textarea
            id="invite-emails"
            autoFocus
            rows={3}
            value={text}
            disabled={busy}
            aria-describedby="invite-emails-help"
            placeholder="sam@company.com, alex@company.com"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send();
            }}
          />
          <div id="invite-emails-help" className="mt-1.5 flex flex-wrap gap-1" aria-live="polite">
            {!text.trim() && <span className="text-xs text-ink-3">Separate addresses with commas, spaces or new lines.</span>}
            {toInvite.map((e) => (
              <span key={e} className="inline-flex h-5 items-center rounded bg-accent-soft px-1.5 text-[11px] text-accent-ink">
                {e}
              </span>
            ))}
            {already.map((e) => (
              <span key={e} className="inline-flex h-5 items-center rounded bg-muted px-1.5 text-[11px] text-ink-3 line-through" title="Already in this workspace">
                {e}
              </span>
            ))}
            {parsed.invalid.map((e) => (
              <span key={e} className="inline-flex h-5 items-center rounded bg-danger-soft px-1.5 text-[11px] text-danger" title="Not an email address">
                {e}
              </span>
            ))}
          </div>
          {already.length > 0 && <p className="mt-1 text-xs text-ink-3">{already.length === 1 ? `${already[0]} is` : `${already.length} people are`} already in this workspace.</p>}
          {parsed.invalid.length > 0 && <p className="mt-1 text-xs text-danger">Fix or remove {parsed.invalid.length === 1 ? 'the address' : 'the addresses'} marked in red.</p>}
        </div>

        <div>
          <label htmlFor="invite-role" className="mb-1 block text-xs font-medium text-ink-2">
            Role
          </label>
          <Select id="invite-role" className="w-full" value={role} disabled={busy} onChange={(e) => setRole(e.target.value as InviteRole)} aria-describedby="invite-role-hint">
            {ROLES.filter((r) => r.id !== 'owner').map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </Select>
          <p id="invite-role-hint" className="mt-1 text-xs text-ink-3">
            {ROLES.find((r) => r.id === role)?.hint}. Owners are made from existing members.
          </p>
          <SeatNote role={role} count={toInvite.length} />
        </div>

        {role === 'guest' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="mb-0!">Share with them</Label>
              <div role="group" aria-label="What guests can do">
                <Segmented value={perm} onChange={setPerm} options={PERMS.map((p) => ({ value: p.value, label: p.label }))} />
              </div>
            </div>
            <NodeTreePicker multiple selected={nodes} onChange={setNodes} />
            <p className={cn('text-xs', needsNodes && toInvite.length ? 'text-warn' : 'text-ink-3')}>
              {nodes.length === 1 ? '1 item shared, with everything inside it.' : nodes.length ? `${nodes.length} items shared, with everything inside them.` : 'Pick at least one space, folder or list. Guests see nothing else.'}
            </p>
          </div>
        )}
      </form>
    </Dialog>
  );
}
