import { Check } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';

import { cn } from '../../lib/cn';
import { CtaLink, MarketingLayout, usePageMeta } from './Layout';
import { FREE_MEMBER_LIMIT, monthlyTotal, PLANS } from './plans';

const money = (n: number) => `$${n.toLocaleString('en-US')}`;

function SeatCalculator() {
  const id = useId();
  const [raw, setRaw] = useState('4');
  // A workspace always has its owner, so at least 1 seat; the field snaps to the value shown on blur.
  const members = Math.min(10_000, Math.max(1, Math.floor(Number(raw) || 1)));
  return (
    <div className="mx-auto mt-14 max-w-3xl rounded-2xl border border-line bg-panel p-5 shadow-card sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <label htmlFor={id} className="text-[15px] font-semibold">
            What would my team pay?
          </label>
          <p className="mt-1 text-[13px] text-ink-3">Count the members on your team. Guests and clients are free, so leave them out.</p>
        </div>
        <input
          id={id}
          type="number"
          inputMode="numeric"
          min={1}
          max={10000}
          value={raw}
          onChange={(e) => setRaw(e.target.value)}
          onBlur={() => setRaw(String(members))}
          className="h-10 w-full rounded-lg border border-line bg-canvas px-3 text-[15px] outline-none focus:border-accent focus:ring-2 focus:ring-accent/20 sm:w-28"
        />
      </div>
      <dl className="mt-5 grid grid-cols-3 gap-3" aria-live="polite">
        {PLANS.map((p) => {
          const free = p.id === 'free';
          const fits = !free || members <= FREE_MEMBER_LIMIT;
          return (
            <div key={p.id} className="rounded-xl bg-subtle px-3 py-3">
              <dt className="text-xs text-ink-3">{p.name}</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">{fits ? `${money(monthlyTotal(p, members))}/mo` : <span className="text-[13px] font-medium text-ink-3">Over {FREE_MEMBER_LIMIT} members</span>}</dd>
            </div>
          );
        })}
      </dl>
      <p className="mt-3 text-xs text-ink-3">
        {members === 1 ? '1 member is 1 seat.' : `${members.toLocaleString('en-US')} members are ${members.toLocaleString('en-US')} seats.`} No minimums, no bundles of 5 or 10. Prices in USD, before tax.
      </p>
    </div>
  );
}

type Cell = string | true;
const COMPARE: { label: string; orbit: Cell; others: Cell }[] = [
  { label: 'Billing', orbit: 'Exactly one seat per member', others: 'Some plans sell seats in bundles or set a minimum number of seats' },
  { label: 'Guests and clients', orbit: 'Unlimited and free on every plan', others: 'Often limited, view-only, or needing paid seats on lower tiers' },
  { label: 'AI features', orbit: 'Included in every plan', others: 'Often a separate add-on charged per seat' },
  { label: 'Automations', orbit: 'Included in every plan', others: 'Often capped at a number of runs per month on lower tiers' },
  { label: 'All views on the free plan', orbit: true, others: 'Some views reserved for paid tiers' },
];

function Value({ v }: { v: Cell }) {
  if (v === true)
    return (
      <span className="inline-flex items-center gap-1.5 text-ok">
        <Check size={16} aria-hidden /> Yes
      </span>
    );
  return <>{v}</>;
}

const FAQ = [
  { q: 'What counts as a seat?', a: 'Every member of your workspace is one seat. Guests, the people outside your team you share specific spaces, folders or lists with, never count and never cost anything.' },
  { q: 'Is there a minimum number of seats?', a: 'No. A team of 4 pays for 4 seats, and a team of 1 pays for 1. We never sell seats in bundles.' },
  { q: 'What happens when I add someone mid-month?', a: 'You pay for the new seat from the day they join, prorated for the rest of the month. Adding a guest never changes your bill.' },
  { q: 'Do I pay extra for AI or automations?', a: 'No. AI and automations are part of every plan, including Free.' },
  { q: 'Can I downgrade or cancel at any time?', a: 'Yes, without talking to sales. Downgrading never deletes your tasks, comments or files, and you can export your lists as CSV at any time.' },
  { q: 'How do I move from another tool?', a: 'Export a CSV from your current tool, upload it in Settings, and map each column to an Orbit field. Most teams are set up in an afternoon.' },
];

export default function Pricing() {
  usePageMeta('Pricing · Orbit', 'Free, Pro $8 and Business $14 per seat per month. Billed exactly per seat, no minimums, unlimited free guests, AI and automations included.');

  return (
    <MarketingLayout>
      <section className="mx-auto max-w-6xl px-4 pt-16 pb-20 sm:px-6 sm:pt-20">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-[13px] font-medium text-accent">Pricing</p>
          <h1 className="mt-2 text-4xl font-semibold tracking-tight text-balance sm:text-5xl">Pay for your team. Nothing else.</h1>
          <p className="mt-4 text-[17px] text-pretty text-ink-2">Billed exactly per seat, with no minimums. Unlimited free guests and clients. AI and automations in every plan.</p>
        </div>

        <div className="mt-12 grid gap-5 md:grid-cols-3">
          {PLANS.map((p) => {
            const featured = p.id === 'pro';
            return (
              <section key={p.id} aria-labelledby={`plan-${p.id}`} className={cn('relative flex flex-col rounded-2xl border bg-panel p-6 shadow-card', featured ? 'border-accent ring-1 ring-accent' : 'border-line')}>
                {featured && <span className="absolute -top-3 left-6 rounded-full bg-accent px-2.5 py-0.5 text-xs font-medium text-white">Most popular</span>}
                <h2 id={`plan-${p.id}`} className="text-[15px] font-semibold">
                  {p.name}
                </h2>
                <p className="mt-1 text-[13px] text-ink-3">{p.blurb}</p>
                <p className="mt-5 flex items-baseline gap-1.5">
                  <span className="text-4xl font-semibold tracking-tight">{money(p.price)}</span>
                  <span className="text-[13px] text-ink-3">{p.price ? 'per seat / month' : 'forever'}</span>
                </p>
                <CtaLink className={cn('mt-5 w-full', !featured && 'border border-line bg-panel text-ink shadow-none hover:bg-hover')}>{p.price ? `Start with ${p.name}` : 'Start free'}</CtaLink>
                <ul className="mt-6 space-y-2.5 text-[14px] text-ink-2">
                  {p.features.map((f) => (
                    <li key={f} className="flex gap-2.5">
                      <Check size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                      {f}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>

        <SeatCalculator />
      </section>

      <section aria-labelledby="compare" className="border-y border-line bg-sidebar">
        <div className="mx-auto max-w-4xl px-4 py-16 sm:px-6">
          <h2 id="compare" className="text-2xl font-semibold tracking-tight">
            How Orbit compares
          </h2>
          <p className="mt-2 text-[14px] text-ink-2">The pricing complaints we hear most about ClickUp, monday.com and Asana, and how Orbit handles each one.</p>
          <div role="region" aria-labelledby="compare" tabIndex={0} className="mt-8 overflow-x-auto rounded-xl border border-line bg-panel outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
            <table className="w-full min-w-[560px] text-left text-[14px]">
              <thead className="bg-subtle text-[13px] text-ink-3">
                <tr>
                  <th scope="col" className="w-1/4 px-4 py-3 font-medium">
                    <span className="sr-only">Feature</span>
                  </th>
                  <th scope="col" className="px-4 py-3 font-semibold text-ink">
                    Orbit
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Common in other tools
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {COMPARE.map((r) => (
                  <tr key={r.label}>
                    <th scope="row" className="px-4 py-3 align-top font-medium">
                      {r.label}
                    </th>
                    <td className="px-4 py-3 align-top text-ink">
                      <Value v={r.orbit} />
                    </td>
                    <td className="px-4 py-3 align-top text-ink-2">
                      <Value v={r.others} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-ink-3">Based on the vendors’ public pricing pages and customer reviews as of November 2026. Plans change often, so check each vendor’s current pricing.</p>
        </div>
      </section>

      <section aria-labelledby="faq" className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
        <h2 id="faq" className="text-2xl font-semibold tracking-tight">
          Questions, answered
        </h2>
        <div className="mt-6 divide-y divide-line border-y border-line">
          {FAQ.map((f) => (
            <details key={f.q} className="group py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded text-[15px] font-medium [&::-webkit-details-marker]:hidden">
                {f.q}
                <span aria-hidden className="text-xl leading-none text-ink-3 transition-transform group-open:rotate-45">
                  +
                </span>
              </summary>
              <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{f.a}</p>
            </details>
          ))}
        </div>
        <p className="mt-6 text-[14px] text-ink-2">
          Something else? Read how we keep your data safe on the <Link to="/security" className="text-accent underline underline-offset-2">security page</Link>.
        </p>
      </section>
    </MarketingLayout>
  );
}
