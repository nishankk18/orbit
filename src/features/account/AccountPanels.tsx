/**
 * The account half of My profile: setting or changing the password, and deleting the account.
 * Deleting first asks the database what it would do to each workspace I own alone, so a blocked
 * deletion is explained (with the way out) before I type anything.
 */
import { KeyRound, Trash2, TriangleAlert } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { accountDeletionCheck, deleteMyAccount, passwordError, setPassword } from '../../data/account';
import { useAuth } from '../../data/session';
import { errorMessage } from '../../lib/errors';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Input } from '../../ui/Input';
import { Spinner } from '../../ui/misc';
import { Panel, Row } from '../settings/ui';

export function PasswordPanel() {
  const [password, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const invalid = passwordError(password, confirm);

  async function save(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (invalid) return;
    setBusy(true);
    try {
      await setPassword(password);
      setPw('');
      setConfirm('');
      setTouched(false);
      toast.success('Password saved. Use it next time you sign in.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} noValidate>
      <Panel title="Password" description="Set a password to sign in without an email link, or change the one you have.">
        <Row label="New password" htmlFor="account-password" hint="At least 8 characters.">
          <Input id="account-password" type="password" autoComplete="new-password" className="max-w-sm" value={password} onChange={(e) => setPw(e.target.value)} />
        </Row>
        <Row label="Confirm password" htmlFor="account-password-confirm">
          <Input id="account-password-confirm" type="password" autoComplete="new-password" className="max-w-sm" value={confirm} aria-invalid={touched && !!invalid} onChange={(e) => setConfirm(e.target.value)} />
          {touched && invalid && password && <p className="mt-1 text-xs text-danger">{invalid}</p>}
        </Row>
        <div className="flex items-center justify-end border-t border-line bg-subtle px-4 py-2.5">
          <Button type="submit" variant="primary" icon={<KeyRound size={14} />} loading={busy} disabled={!password}>
            Save password
          </Button>
        </div>
      </Panel>
    </form>
  );
}

function DeleteAccountDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const email = useAuth((s) => s.session?.user.email ?? '');
  const navigate = useNavigate();
  // Mounted only while open, and never cached, so every opening asks afresh.
  const check = useQuery({ queryKey: ['account-deletion-check'], queryFn: accountDeletionCheck, gcTime: 0, retry: false });
  const impact = check.data ?? null;
  const loadError = check.error ? errorMessage(check.error) : null;
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  const blocked = impact?.filter((w) => w.outcome !== 'deleted') ?? [];
  const goes = impact?.filter((w) => w.outcome === 'deleted') ?? [];
  const matches = !!email && typed.trim().toLowerCase() === email.toLowerCase();

  async function remove() {
    if (!matches || blocked.length) return;
    setBusy(true);
    try {
      await deleteMyAccount(typed);
      toast.success('Your account was deleted.');
      navigate('/signin', { replace: true });
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !busy && onOpenChange(o)}
      title="Delete your account?"
      description="This cannot be undone."
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="danger" icon={<Trash2 size={14} />} loading={busy} disabled={!impact || !!blocked.length || !matches} onClick={() => void remove()}>
            Delete my account
          </Button>
        </>
      }
    >
      {!impact && !loadError && (
        <div className="flex h-24 items-center justify-center">
          <Spinner />
        </div>
      )}
      {loadError && (
        <p className="text-[13px] text-danger">
          {loadError}{' '}
          <button className="text-accent-ink hover:underline" onClick={() => void check.refetch()}>
            Try again
          </button>
        </p>
      )}
      {impact && blocked.length > 0 && (
        <div className="space-y-2" role="status">
          <p className="flex items-start gap-1.5 text-[13px] text-warn">
            <TriangleAlert size={14} className="mt-0.5 shrink-0" />
            Before you can delete your account:
          </p>
          <ul className="space-y-2">
            {blocked.map((w) => (
              <li key={w.workspace_id} className="rounded-lg bg-subtle px-3 py-2 text-[13px] text-ink-2">
                {w.outcome === 'blocked' ? (
                  <>
                    You are the only owner of <span className="font-medium text-ink">{w.name}</span>, which has other people in it.{' '}
                    <Link to={`/w/${w.slug}/settings/general`} className="text-accent-ink hover:underline" onClick={() => onOpenChange(false)}>
                      Transfer ownership or delete it
                    </Link>
                  </>
                ) : (
                  <>
                    <span className="font-medium text-ink">{w.name}</span> still has a paid subscription.{' '}
                    <Link to={`/w/${w.slug}/settings/billing`} className="text-accent-ink hover:underline" onClick={() => onOpenChange(false)}>
                      Cancel it in Billing
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {impact && !blocked.length && (
        <div className="space-y-3 text-[13px] text-ink-2">
          <p>You will be removed from every workspace and signed out. Tasks and comments you wrote stay with your teams, shown as “Deleted user”.</p>
          {goes.length > 0 && (
            <p>
              {goes.length === 1 ? 'This workspace has only you in it and will be deleted too: ' : 'These workspaces have only you in them and will be deleted too: '}
              <span className="font-medium text-ink">{goes.map((w) => w.name).join(', ')}</span>.
            </p>
          )}
          <div>
            <label htmlFor="delete-account-email" className="mb-1 block text-xs font-medium text-ink-2">
              Type <span className="font-semibold text-ink">{email}</span> to confirm
            </label>
            <Input id="delete-account-email" type="email" autoComplete="off" value={typed} disabled={busy} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void remove()} />
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function DeleteAccountPanel() {
  const [open, setOpen] = useState(false);
  return (
    <Panel title="Delete account" tone="danger">
      <Row label="Delete my account" hint="Removes you from every workspace and deletes your profile. This cannot be undone.">
        <Button variant="secondary" className="text-danger! hover:bg-danger-soft!" icon={<Trash2 size={14} />} onClick={() => setOpen(true)}>
          Delete my account…
        </Button>
      </Row>
      {open && <DeleteAccountDialog open onOpenChange={setOpen} />}
    </Panel>
  );
}
