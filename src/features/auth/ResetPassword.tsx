/**
 * /reset-password: asks for an email and sends a reset link; the link signs the person in on this
 * page (PKCE, so it must be opened in the browser that asked for it) and they choose a new password.
 */
import { KeyRound, Mail } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { passwordError, setPassword } from '../../data/account';
import { useAuth } from '../../data/session';
import { errorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import { Button } from '../../ui/Button';
import { Input, Label } from '../../ui/Input';
import { AuthLayout } from './AuthLayout';
import { Splash } from './guards';

function Alert({ children }: { children: string }) {
  return (
    <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">
      {children}
    </p>
  );
}

function NewPasswordForm({ email }: { email: string | undefined }) {
  const navigate = useNavigate();
  const [password, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const invalid = passwordError(password, confirm);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      await setPassword(password);
      toast.success('Password updated. You are signed in.');
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Choose a new password" subtitle={email ? <>For <span className="font-medium text-ink">{email}</span>.</> : undefined}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3" noValidate>
        <div>
          <label htmlFor="new-password" className="mb-1 block text-xs font-medium text-ink-2">
            New password
          </label>
          <Input id="new-password" type="password" autoFocus autoComplete="new-password" value={password} onChange={(e) => setPw(e.target.value)} aria-describedby="new-password-hint" />
          <p id="new-password-hint" className="mt-1 text-xs text-ink-3">At least 8 characters.</p>
        </div>
        <div>
          <label htmlFor="confirm-password" className="mb-1 block text-xs font-medium text-ink-2">
            Confirm new password
          </label>
          <Input id="confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-invalid={touched && !!invalid} />
        </div>
        {touched && invalid && <Alert>{invalid}</Alert>}
        {error && <Alert>{error}</Alert>}
        <Button type="submit" variant="primary" className="w-full" icon={<KeyRound size={14} />} loading={busy}>
          Save password
        </Button>
      </form>
    </AuthLayout>
  );
}

export default function ResetPassword() {
  const { session, loading } = useAuth();
  const [params] = useSearchParams();
  // Arrived from a reset link that did not sign anyone in: expired, used, or another browser.
  const [badLink] = useState(() => params.has('code') || params.has('error') || params.has('error_description'));
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (loading) return <Splash />;
  if (session) return <NewPasswordForm email={session.user.email} />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` });
    setBusy(false);
    if (err) setError(errorMessage(err));
    else setSent(true);
  }

  if (sent) {
    return (
      <AuthLayout title="Check your email" subtitle={<>If an account exists for <span className="font-medium text-ink">{email.trim()}</span>, we sent it a link to reset the password.</>}>
        <div className="flex flex-col items-center gap-3 py-2 text-center text-[13px] text-ink-3">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
            <Mail size={22} />
          </div>
          Open it in this browser. The link works once and expires in an hour.
          <Button variant="ghost" size="sm" onClick={() => setSent(false)}>
            Use a different email
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Reset your password" subtitle="We will email you a link to choose a new one." footer={<Link to="/signin" className="hover:text-ink">Back to sign in</Link>}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        {badLink && <Alert>That reset link has expired or was already used. Enter your email to get a new one.</Alert>}
        <div>
          <Label>Work email</Label>
          <Input type="email" required autoFocus autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Work email" />
        </div>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" variant="primary" className="w-full" loading={busy}>
          Email me a reset link
        </Button>
      </form>
    </AuthLayout>
  );
}
