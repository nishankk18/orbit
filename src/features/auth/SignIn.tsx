import { Mail } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';

import { useAuth } from '../../data/session';
import { env } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import { Button } from '../../ui/Button';
import { Input, Label } from '../../ui/Input';
import { AuthLayout } from './AuthLayout';
import { Splash } from './guards';
import { safeNext } from './next';

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.3h5.9c-.3 1.4-1 2.5-2.2 3.3v2.8h3.6c2.1-1.9 3.3-4.8 3.3-8.2z" />
      <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.9C3.9 20.6 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.8 14.1c-.2-.7-.4-1.4-.4-2.1s.1-1.4.4-2.1V7H2.1C1.4 8.5 1 10.2 1 12s.4 3.5 1.1 5l3.7-2.9z" />
      <path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.7l3.2-3.2C17.5 2.1 15 1 12 1 7.7 1 3.9 3.4 2.1 7l3.7 2.9C6.7 7.3 9.1 5.4 12 5.4z" />
    </svg>
  );
}

export default function SignIn() {
  const { session, loading } = useAuth();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'link' | 'password'>('link');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (loading) return <Splash />;
  if (session) return <Navigate to={next} replace />;

  const redirectTo = `${window.location.origin}/signin?next=${encodeURIComponent(next)}`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'link') {
        const { error: err } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: redirectTo } });
        if (err) throw err;
        setSent(true);
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (err) throw err;
      }
    } catch (err) {
      const message = errorMessage(err);
      setError(/invalid login credentials/i.test(message) ? 'Wrong email or password. Try again, or email yourself a sign-in link.' : message);
    } finally {
      setBusy(false);
    }
  }

  async function google() {
    setError(null);
    const { error: err } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo } });
    if (err) setError(errorMessage(err));
  }

  if (sent) {
    return (
      <AuthLayout title="Check your email" subtitle={<>We sent a sign-in link to <span className="font-medium text-ink">{email}</span>.</>}>
        <div className="flex flex-col items-center gap-3 py-2 text-center text-[13px] text-ink-3">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
            <Mail size={22} />
          </div>
          Open it on this device to finish signing in. The link works once and expires in an hour.
          <Button variant="ghost" size="sm" onClick={() => setSent(false)}>
            Use a different email
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Sign in to Orbit"
      subtitle="New here? Signing in creates your account."
      footer={
        <>
          By continuing you agree to the{' '}
          <Link to="/terms" className="underline underline-offset-2 hover:text-ink">
            terms of service
          </Link>{' '}
          and{' '}
          <Link to="/privacy" className="underline underline-offset-2 hover:text-ink">
            privacy policy
          </Link>
          .
        </>
      }
    >
      {env.googleAuth && (
        <>
          <Button variant="secondary" className="w-full" onClick={google} icon={<GoogleIcon />}>
            Continue with Google
          </Button>
          <div className="my-4 flex items-center gap-3 text-xs text-ink-4">
            <div className="h-px flex-1 bg-line" /> or <div className="h-px flex-1 bg-line" />
          </div>
        </>
      )}
      <form onSubmit={submit} className="space-y-3">
        <div>
          <Label>Work email</Label>
          <Input type="email" required autoFocus autoComplete="email" placeholder="you@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {mode === 'password' && (
          <div>
            <div className="flex items-baseline justify-between">
              <Label>Password</Label>
              <Link to={`/reset-password${email.trim() ? `?email=${encodeURIComponent(email.trim())}` : ''}`} className="text-xs text-ink-3 hover:text-ink">
                Forgot password?
              </Link>
            </div>
            <Input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
        )}
        {error && (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" className="w-full" loading={busy}>
          {mode === 'link' ? 'Email me a sign-in link' : 'Sign in'}
        </Button>
      </form>
      <button className="mt-3 w-full text-center text-xs text-ink-3 hover:text-ink" onClick={() => setMode(mode === 'link' ? 'password' : 'link')}>
        {mode === 'link' ? 'Sign in with a password instead' : 'Email me a link instead'}
      </button>
    </AuthLayout>
  );
}
