/**
 * Plans shown on the public pricing page. The product only gates the member count by plan
 * (public.plans in the billing migration), so every product feature belongs in Free.
 * Prices are per paid member (seat) per month, in USD.
 */
export type Plan = { id: 'free' | 'pro' | 'business'; name: string; price: number; blurb: string; features: string[] };

export const FREE_MEMBER_LIMIT = 5;

export const PLANS: Plan[] = [
  {
    id: 'free',
    name: 'Free',
    price: 0,
    blurb: 'For small teams getting organised.',
    features: [
      `Up to ${FREE_MEMBER_LIMIT} members`,
      'Unlimited tasks, lists and spaces',
      'List, Board, Table, Calendar, Gantt and Workload views',
      'Custom fields, formulas and rollups',
      'Private spaces, folders and lists',
      'Unlimited free guests and clients',
      'AI and automations included',
      'CSV import and export',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    price: 8,
    blurb: 'For growing teams that run projects together.',
    features: [
      'Unlimited members, billed per seat',
      'Everything in Free',
      'Priority email support',
    ],
  },
  {
    id: 'business',
    name: 'Business',
    price: 14,
    blurb: 'For companies that need control and oversight.',
    features: ['Everything in Pro', 'Pay by invoice', 'Single sign-on (SAML), coming soon', 'Audit log, coming soon', 'Support with a named contact'],
  },
];

/** Monthly bill: exactly one seat per paid member, no minimums or bundles. Guests never count. */
export function monthlyTotal(plan: Plan, members: number): number {
  const seats = Math.max(0, Math.floor(members));
  return plan.price * seats;
}
