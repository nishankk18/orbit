/**
 * Settings > Billing: the workspace's plan, seats and guests, and the way to upgrade (a Polar
 * checkout) or manage an existing subscription (Polar's customer portal). Everyone can see the
 * plan; owners and admins change it. Plan state comes from workspace_entitlements, which only the
 * Polar webhook moves, so after paying the page polls briefly until it catches up.
 */
import { Check, CreditCard, ExternalLink, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';

import { formatPrice, openBillingPortal, startCheckout, useEntitlements, usePlans, type BillingLink, type Entitlements, type Plan, type PlanId } from '../../data/account';
import { useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/errors';
import { Button } from '../../ui/Button';
import { Spinner } from '../../ui/misc';
import { Notice, Panel, Row, SectionHeader } from '../settings/ui';

const PAID = new Set(['active', 'trialing', 'past_due']);

const longDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });

function statusLine(e: Entitlements): string | null {
  if (e.plan === 'free' || !e.subscription_status) return null;
  if (e.subscription_status === 'past_due') return 'Your last payment did not go through. Update your payment method to keep this plan.';
  if (e.cancel_at_period_end && e.current_period_end) return `Cancelled. Stays on ${e.plan_name} until ${longDate(e.current_period_end)}, then moves to Free.`;
  if (e.subscription_status === 'trialing' && e.current_period_end) return `Trial ends ${longDate(e.current_period_end)}.`;
  if (e.current_period_end) return `Renews ${longDate(e.current_period_end)}.`;
  return null;
}

function features(plan: Plan): string[] {
  return [plan.member_limit ? `Up to ${plan.member_limit} members` : 'Unlimited members', 'Guests are always free', 'AI and automations included'];
}

function PlanCard({ plan, current, seats, action }: { plan: Plan; current: boolean; seats: number; action: React.ReactNode }) {
  return (
    <div className={cn('flex flex-col rounded-xl border p-4', current ? 'border-accent bg-accent-soft/40' : 'border-line bg-panel')}>
      <div className="flex items-center gap-2">
        <h4 className="text-[14px] font-semibold text-ink">{plan.name}</h4>
        {current && <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-semibold text-white uppercase">Current</span>}
      </div>
      <p className="mt-1 text-[13px] text-ink-2">
        {plan.seat_price_cents ? (
          <>
            <span className="text-lg font-semibold text-ink">{formatPrice(plan.seat_price_cents)}</span> per seat / month
          </>
        ) : (
          <>
            <span className="text-lg font-semibold text-ink">$0</span> forever
          </>
        )}
      </p>
      {plan.seat_price_cents > 0 && <p className="text-xs text-ink-3">{`About ${formatPrice(plan.seat_price_cents * Math.max(seats, 1))} a month for your ${Math.max(seats, 1)} ${seats === 1 ? 'seat' : 'seats'}`}</p>}
      <ul className="mt-3 mb-4 flex-1 space-y-1.5">
        {features(plan).map((f) => (
          <li key={f} className="flex items-start gap-1.5 text-[13px] text-ink-2">
            <Check size={14} className="mt-0.5 shrink-0 text-ok" />
            {f}
          </li>
        ))}
      </ul>
      {action}
    </div>
  );
}

export default function BillingSection() {
  const { workspace, role } = useWs();
  const [params] = useSearchParams();
  const justPaid = params.get('checkout') === 'success';
  // After checkout the webhook may land a moment after the redirect: poll until the plan moves.
  const entitlements = useEntitlements(workspace.id, { pollWhileFree: justPaid });
  const plans = usePlans();
  const [busy, setBusy] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState<string | null>(null);
  const admin = role === 'owner' || role === 'admin';
  const e = entitlements.data;

  const waiting = justPaid && e?.plan === 'free';

  async function go(key: string, request: () => Promise<BillingLink>) {
    setBusy(key);
    try {
      const link = await request();
      if (link.configured) {
        window.location.assign(link.url);
        return;
      }
      setNotConfigured(link.message);
    } catch (err) {
      toast.error(errorMessage(err));
    }
    setBusy(null);
  }

  if (entitlements.isLoading || plans.isLoading) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (!e || !plans.data) {
    return (
      <div className="py-10 text-center text-[13px] text-ink-3">
        Could not load billing details.{' '}
        <button className="text-accent-ink hover:underline" onClick={() => void Promise.all([entitlements.refetch(), plans.refetch()])}>
          Try again
        </button>
      </div>
    );
  }

  const current = plans.data.find((p) => p.id === e.plan);
  const paid = e.plan !== 'free' && !!e.subscription_status && PAID.has(e.subscription_status);
  const status = statusLine(e);

  function action(plan: Plan) {
    if (plan.id === e!.plan) return <Button disabled>Current plan</Button>;
    if (!admin) return null;
    if (paid) {
      // Switching or cancelling a live subscription happens in Polar's portal, which prorates.
      return (
        <Button loading={busy === 'portal-' + plan.id} disabled={!!busy} icon={<ExternalLink size={14} />} onClick={() => void go('portal-' + plan.id, () => openBillingPortal(workspace.id))}>
          {plan.id === 'free' ? 'Cancel in billing portal' : `Switch to ${plan.name}`}
        </Button>
      );
    }
    if (plan.id === 'free') return null;
    return (
      <Button variant="primary" loading={busy === plan.id} disabled={!!busy} icon={<Sparkles size={14} />} onClick={() => void go(plan.id, () => startCheckout(workspace.id, plan.id as Exclude<PlanId, 'free'>))}>
        Upgrade to {plan.name}
      </Button>
    );
  }

  return (
    <div>
      <SectionHeader
        title="Billing"
        description="Pay only for members. Guests are always free, and AI and automations are included in every plan."
        actions={
          admin && paid ? (
            <Button icon={<CreditCard size={14} />} loading={busy === 'portal'} disabled={!!busy} onClick={() => void go('portal', () => openBillingPortal(workspace.id))}>
              Manage billing
            </Button>
          ) : undefined
        }
      />
      {justPaid && <Notice>{waiting ? 'Thanks! Your payment went through. Your new plan shows here in a moment…' : `Thanks! ${workspace.name} is now on ${e.plan_name}.`}</Notice>}
      {notConfigured && <Notice tone="warn">{notConfigured}</Notice>}
      {!admin && <Notice>Only owners and admins can change the plan.</Notice>}

      <Panel title="Current plan">
        <Row label="Plan" hint={status ?? undefined}>
          <div className="flex h-8 items-center text-[13px] font-medium text-ink">{current?.name ?? e.plan_name}</div>
        </Row>
        <Row label="Member seats" hint={e.member_limit ? 'Owners, admins and members each take a seat. Pending invites hold one too.' : 'Owners, admins and members each take a paid seat.'}>
          <div className="text-[13px] text-ink">
            {e.member_limit ? `${e.seats_used} of ${e.member_limit} used` : `${e.seats_used} ${e.seats_used === 1 ? 'seat' : 'seats'}`}
            {e.pending_seat_invites > 0 && <span className="text-ink-3">{` · ${e.pending_seat_invites} pending ${e.pending_seat_invites === 1 ? 'invite' : 'invites'}`}</span>}
          </div>
          {e.member_limit && (
            <div className="mt-1.5 h-1.5 max-w-sm overflow-hidden rounded-full bg-muted" role="presentation">
              <div className={cn('h-full rounded-full', e.seats_used + e.pending_seat_invites >= e.member_limit ? 'bg-warn' : 'bg-accent')} style={{ width: `${Math.min(100, ((e.seats_used + e.pending_seat_invites) / e.member_limit) * 100)}%` }} />
            </div>
          )}
        </Row>
        <Row label="Guests" hint="People you share specific spaces, folders or lists with.">
          <div className="text-[13px] text-ink">
            {e.guests} {e.guests === 1 ? 'guest' : 'guests'} <span className="text-ink-3">· free</span>
          </div>
        </Row>
      </Panel>

      <h3 className="mb-3 text-[13px] font-semibold text-ink">Plans</h3>
      <div className="mb-6 grid gap-3 @3xl/settings:grid-cols-3">
        {plans.data.map((p) => (
          <PlanCard key={p.id} plan={p} current={p.id === e.plan} seats={e.seats_used} action={action(p)} />
        ))}
      </div>
    </div>
  );
}
