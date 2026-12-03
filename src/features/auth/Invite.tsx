import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { queryClient } from '../../data/queryClient';
import { signOut, useAuth } from '../../data/session';
import { errorMessage } from '../../lib/errors';
import { supabase } from '../../lib/supabase';
import { Button } from '../../ui/Button';
import { AuthLayout } from './AuthLayout';
import { rememberWorkspace, Splash } from './guards';

type Preview = { workspace_name: string; workspace_color: string; inviter_name: string | null; email: string; role: string; expired: boolean; accepted: boolean };

export default function Invite() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const { session, loading } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = useQuery({
    queryKey: ['invite', token],
    queryFn: async (): Promise<Preview | null> => {
      const { data, error: err } = await supabase.rpc('invite_preview', { p_token: token });
      if (err) throw err;
      return (data as unknown as Preview) ?? null;
    },
  });

  if (loading || preview.isLoading) return <Splash />;
  const p = preview.data;
  if (!p) {
    return (
      <AuthLayout title="This invite link does not work" subtitle="It may have been revoked or mistyped. Ask whoever invited you for a new link.">
        <Link to="/" className="text-[13px] text-accent-ink hover:underline">
          Go to Orbit
        </Link>
      </AuthLayout>
    );
  }

  const myEmail = session?.user.email?.toLowerCase();
  const wrongAccount = session && myEmail !== p.email.toLowerCase();

  async function accept() {
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase.rpc('accept_invite', { p_token: token });
    setBusy(false);
    if (err) return setError(errorMessage(err));
    const result = data as unknown as { slug: string };
    await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
    rememberWorkspace(result.slug);
    navigate(`/w/${result.slug}/home`, { replace: true });
  }

  const role = p.role === 'guest' ? 'a guest' : p.role === 'admin' ? 'an admin' : 'a member';

  return (
    <AuthLayout
      title={`Join ${p.workspace_name}`}
      subtitle={
        <>
          {p.inviter_name ? `${p.inviter_name} invited you` : 'You were invited'} to join as {role}.
        </>
      }
    >
      {p.expired ? (
        <p className="text-[13px] text-ink-2">This invite has expired. Ask {p.inviter_name ?? 'your admin'} to send a new one.</p>
      ) : !session ? (
        <div className="space-y-3">
          <p className="text-[13px] text-ink-2">
            Sign in as <span className="font-medium text-ink">{p.email}</span> to accept.
          </p>
          <Button variant="primary" className="w-full" onClick={() => navigate(`/signin?next=${encodeURIComponent(`/invite/${token}`)}&email=${encodeURIComponent(p.email)}`)}>
            Continue
          </Button>
        </div>
      ) : wrongAccount ? (
        <div className="space-y-3">
          <p className="text-[13px] text-ink-2">
            This invite is for <span className="font-medium text-ink">{p.email}</span>, but you are signed in as <span className="font-medium text-ink">{myEmail}</span>.
          </p>
          <Button variant="secondary" className="w-full" onClick={() => void signOut()}>
            Sign out and switch account
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">{error}</p>}
          <Button variant="primary" className="w-full" loading={busy} onClick={accept}>
            {p.accepted ? 'Open workspace' : `Join ${p.workspace_name}`}
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}
