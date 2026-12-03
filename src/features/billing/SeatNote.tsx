/** Under the invite dialog's role: what inviting costs. Guests are free; members take a seat. */
import { Link } from 'react-router-dom';

import { formatPrice, seatsLeft, useEntitlements } from '../../data/account';
import { useWs } from '../../data/workspace';

export function SeatNote({ role, count }: { role: string; count: number }) {
  const { workspace } = useWs();
  const e = useEntitlements(workspace.id).data;
  const n = Math.max(count, 1);
  const seats = n === 1 ? 'seat' : 'seats';

  if (role === 'guest') return <p className="mt-1 text-xs text-ok">Guests are free.</p>;
  if (!e) return null;

  const left = seatsLeft(e);
  if (left === null) {
    return (
      <p className="mt-1 text-xs text-ink-3">
        Adds {n} paid {seats} ({formatPrice(e.seat_price_cents * n)} a month on {e.plan_name}).
      </p>
    );
  }
  if (left >= n) {
    return (
      <p className="mt-1 text-xs text-ink-3">
        Uses {n} member {seats}. {left} of {e.member_limit} left on the {e.plan_name} plan.
      </p>
    );
  }
  return (
    <p className="mt-1 text-xs text-warn" role="status">
      {left === 0 ? `All ${e.member_limit} member seats on the ${e.plan_name} plan are in use.` : `Only ${left} member ${left === 1 ? 'seat is' : 'seats are'} left on the ${e.plan_name} plan.`}{' '}
      <Link to={`/w/${workspace.slug}/settings/billing`} className="font-medium underline">
        Upgrade
      </Link>{' '}
      or invite them as guests, who are free.
    </p>
  );
}
