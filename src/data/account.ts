/**
 * Account lifecycle and billing: passwords, deleting my account, transferring and deleting a
 * workspace, the JSON export, plan entitlements and the Polar checkout/portal links. Database work
 * goes through RPCs (supabase/migrations/20261117101000_account_billing.sql); deleting an account
 * and billing go through the Worker (worker/account.ts, worker/billing.ts).
 */
import { useQuery } from '@tanstack/react-query';

import { errorMessage } from '../lib/errors';
import { supabase } from '../lib/supabase';
import { queryClient } from './queryClient';
import { signOut } from './session';
import { wsKeys } from './workspace';

// ---------------------------------------------------------------------------------------------
// The Worker
// ---------------------------------------------------------------------------------------------

/** POST to /api as the signed-in user; throws an Error carrying the server's readable message. */
export async function callApi<T>(path: string, body: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Your session expired. Sign in again.');
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Orbit could not reach its server. Check your connection and try again.');
  }
  const json = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !json) {
    throw new Error(json?.error ?? (response.status === 404 ? 'This needs the Orbit server, which is not running here.' : 'Something went wrong on our side. Please try again.'));
  }
  return json;
}

// ---------------------------------------------------------------------------------------------
// Plans and entitlements
// ---------------------------------------------------------------------------------------------

export type PlanId = 'free' | 'pro' | 'business';

export type Entitlements = {
  workspace_id: string;
  plan: PlanId;
  plan_name: string;
  seat_price_cents: number;
  member_limit: number | null;
  seats_used: number;
  guests: number;
  pending_seat_invites: number;
  subscription_status: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
};

export type Plan = { id: PlanId; name: string; seat_price_cents: number; member_limit: number | null; rank: number };

export const entitlementKey = (ws: string) => wsKeys.table(ws, 'entitlements');

export function useEntitlements(ws: string, opts: { pollWhileFree?: boolean } = {}) {
  return useQuery({
    refetchInterval: (q) => (opts.pollWhileFree && q.state.data?.plan === 'free' ? 3000 : false),
    queryKey: entitlementKey(ws),
    queryFn: async (): Promise<Entitlements | null> => {
      const { data, error } = await supabase.from('workspace_entitlements').select('*').eq('workspace_id', ws).maybeSingle();
      if (error) throw error;
      return data as Entitlements | null;
    },
    // Seats change with every invite and role change: cheap to ask again whenever it is shown.
    staleTime: 0,
  });
}

export function usePlans() {
  return useQuery({
    queryKey: ['plans'],
    queryFn: async (): Promise<Plan[]> => {
      const { data, error } = await supabase.from('plans').select('*').order('rank');
      if (error) throw error;
      return data as Plan[];
    },
    staleTime: Infinity,
  });
}

/** Seats left before the plan's member limit, counting pending seat invites; null is unlimited. */
export function seatsLeft(e: Pick<Entitlements, 'member_limit' | 'seats_used' | 'pending_seat_invites'>): number | null {
  return e.member_limit === null ? null : Math.max(0, e.member_limit - e.seats_used - e.pending_seat_invites);
}

export const formatPrice = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

export type BillingLink = { configured: true; url: string } | { configured: false; message: string };

export const startCheckout = (ws: string, plan: Exclude<PlanId, 'free'>) => callApi<BillingLink>('/api/billing/checkout', { workspaceId: ws, plan });
export const openBillingPortal = (ws: string) => callApi<BillingLink>('/api/billing/portal', { workspaceId: ws });

// ---------------------------------------------------------------------------------------------
// Workspace lifecycle
// ---------------------------------------------------------------------------------------------

export async function transferOwnership(ws: string, userId: string): Promise<void> {
  const { error } = await supabase.rpc('transfer_ownership', { p_workspace: ws, p_user: userId });
  if (error) throw error;
  await Promise.all([queryClient.invalidateQueries({ queryKey: wsKeys.table(ws, 'workspace_members') }), queryClient.invalidateQueries({ queryKey: wsKeys.list() })]);
}

export async function deleteWorkspace(ws: string, confirmName: string): Promise<void> {
  const { error } = await supabase.rpc('delete_workspace', { p_workspace: ws, p_confirm_name: confirmName });
  if (error) throw error;
}

/** Builds the export on the server (owners and admins) and saves it as a .json file. */
export async function downloadWorkspaceExport(ws: string, slug: string): Promise<void> {
  const { data, error } = await supabase.rpc('export_workspace', { p_workspace: ws });
  if (error) throw error;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `orbit-${slug}-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Some browsers start the download after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------------------------------------------------------------------------------------------
// My account
// ---------------------------------------------------------------------------------------------

export type DeletionImpact = { workspace_id: string; name: string; slug: string; outcome: 'blocked' | 'paid' | 'deleted' };

export async function accountDeletionCheck(): Promise<DeletionImpact[]> {
  const { data, error } = await supabase.rpc('account_deletion_check');
  if (error) throw error;
  return (data ?? []) as unknown as DeletionImpact[];
}

export async function deleteMyAccount(email: string): Promise<void> {
  await callApi<{ deleted: true }>('/api/account/delete', { email });
  // The user no longer exists; drop this browser's session and everything cached for it.
  await signOut().catch(() => undefined);
}

export const PASSWORD_MIN = 8;

export function passwordError(password: string, confirm: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password !== confirm) return 'The passwords do not match.';
  return null;
}

/** Sets or changes the signed-in user's password (also finishes a reset-link sign-in). */
export async function setPassword(password: string): Promise<void> {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    // Supabase refuses re-using the current password with a terse code.
    if (/different from the old password|same_password/i.test(error.message + (error.code ?? ''))) throw new Error('Choose a password you have not used for this account before.');
    if (/weak|pwned/i.test(error.message + (error.code ?? ''))) throw new Error('That password is too easy to guess. Choose a longer or less common one.');
    throw new Error(errorMessage(error));
  }
}
