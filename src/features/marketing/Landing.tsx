import { Check, FileUp, Gauge, Handshake, Scale, Sparkles, UserPlus, Users, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { cn } from '../../lib/cn';
import { CtaLink, MarketingLayout, usePageMeta } from './Layout';
import { FREE_MEMBER_LIMIT } from './plans';

/** A real product screenshot with a dark-mode twin (taken from the demo workspace). */
function Shot({ name, alt, eager, className }: { name: string; alt: string; eager?: boolean; className?: string }) {
  const common = { width: 1360, height: 820, alt, loading: eager ? ('eager' as const) : ('lazy' as const), decoding: 'async' as const, className: 'block w-full h-auto' };
  return (
    <div className={cn('overflow-hidden rounded-xl border border-line bg-panel shadow-lift', className)}>
      <div className="flex h-7 items-center gap-1.5 border-b border-line bg-sidebar px-3" aria-hidden>
        <span className="size-2.5 rounded-full bg-line-strong" />
        <span className="size-2.5 rounded-full bg-line-strong" />
        <span className="size-2.5 rounded-full bg-line-strong" />
      </div>
      <img src={`/marketing/${name}.png`} {...common} className={cn(common.className, 'dark:hidden')} />
      <img src={`/marketing/${name}-dark.png`} {...common} className={cn(common.className, 'hidden dark:block')} />
    </div>
  );
}

function Orbits() {
  return (
    <svg aria-hidden className="pointer-events-none absolute top-[-220px] left-1/2 -z-10 w-[1100px] max-w-none -translate-x-1/2 text-accent opacity-[0.14] dark:opacity-25" viewBox="0 0 1100 700" fill="none">
      <ellipse cx="550" cy="350" rx="540" ry="200" stroke="currentColor" strokeWidth="1.5" />
      <ellipse cx="550" cy="350" rx="400" ry="150" stroke="currentColor" strokeWidth="1.5" />
      <ellipse cx="550" cy="350" rx="260" ry="100" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="1010" cy="460" r="7" fill="currentColor" />
      <circle cx="170" cy="275" r="5" fill="currentColor" />
      <circle cx="770" cy="447" r="4" fill="currentColor" />
    </svg>
  );
}

const PILLARS = [
  { icon: Zap, title: 'Fast, everywhere', body: 'Changes appear the instant you make them, even in lists with thousands of tasks. Cmd+K takes you anywhere.' },
  { icon: Gauge, title: 'Simple from day one', body: 'Start from a template and be productive the same afternoon. No week-long setup, no consultant.' },
  { icon: Scale, title: 'Fair pricing', body: 'Pay for exactly the people you add. No seat minimums, no bundles, and AI is never an add-on.' },
  { icon: Handshake, title: 'Guests are free', body: 'Invite clients, freelancers and partners at no cost, and show them only what you choose.' },
];

function Feature({ eyebrow, title, body, points, visual, flip }: { eyebrow: string; title: string; body: string; points: string[]; visual: ReactNode; flip?: boolean }) {
  return (
    <div className="grid items-center gap-8 lg:grid-cols-[2fr_3fr] lg:gap-14">
      <div className={cn(flip && 'lg:order-2')}>
        <p className="text-[13px] font-medium text-accent">{eyebrow}</p>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h2>
        <p className="mt-3 text-[15px] leading-relaxed text-ink-2">{body}</p>
        <ul className="mt-5 space-y-2.5 text-[14px] text-ink-2">
          {points.map((p) => (
            <li key={p} className="flex gap-2.5">
              <Check size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden />
              {p}
            </li>
          ))}
        </ul>
      </div>
      <div className={cn(flip && 'lg:order-1')}>{visual}</div>
    </div>
  );
}

/** A small HTML illustration of the share dialog: guests cost nothing and see only what is shared. */
function GuestsMock() {
  const people = [
    { initials: 'AR', name: 'Alex Rivera', role: 'Owner', color: 'bg-lime-500', seat: 'Paid seat' },
    { initials: 'JP', name: 'Jordan Patel', role: 'Member', color: 'bg-amber-500', seat: 'Paid seat' },
    { initials: 'CM', name: 'Casey Morgan', role: 'Guest · can comment', color: 'bg-sky-500', seat: 'Free' },
    { initials: 'NK', name: 'Northwind (client)', role: 'Guest · can view', color: 'bg-pink-500', seat: 'Free' },
  ];
  return (
    <div className="rounded-xl border border-line bg-panel p-5 shadow-lift" role="img" aria-label="Sharing the Marketing space with two members and two free guests">
      <div className="flex items-center justify-between">
        <div className="text-[14px] font-semibold">Share “Marketing”</div>
        <span className="rounded-md bg-ok-soft px-2 py-0.5 text-xs font-medium text-ok">2 guests · $0</span>
      </div>
      <div className="mt-4 flex h-9 items-center rounded-lg border border-line px-3 text-[13px] text-ink-4">Invite by email…</div>
      <ul className="mt-4 divide-y divide-line">
        {people.map((p) => (
          <li key={p.name} className="flex items-center gap-3 py-2.5">
            <span className={cn('flex size-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white', p.color)}>{p.initials}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">{p.name}</div>
              <div className="truncate text-xs text-ink-3">{p.role}</div>
            </div>
            <span className={cn('shrink-0 text-xs font-medium', p.seat === 'Free' ? 'text-ok' : 'text-ink-3')}>{p.seat}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const STEPS = [
  { icon: FileUp, title: 'Bring your work', body: 'Import a CSV from ClickUp, monday.com, Asana or a spreadsheet and map each column to a field.' },
  { icon: UserPlus, title: 'Invite your team', body: 'You see the exact cost before you send an invite. Guests are always free.' },
  { icon: Sparkles, title: 'Get going', body: 'Pick the views you like. Everyone sees the same tasks, live, with no refresh.' },
];

export default function Landing() {
  usePageMeta('Orbit: fast, simple work management with fair pricing', 'Plan, track and ship work in one fast workspace. Lists, boards, tables, calendars, Gantt and workload. Free guests, no seat minimums, AI included.');

  return (
    <MarketingLayout>
      <section className="relative isolate overflow-hidden">
        <Orbits />
        <div className="mx-auto max-w-6xl px-4 pt-16 pb-12 text-center sm:px-6 sm:pt-24">
          <Link to="/pricing" className="inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-[13px] text-ink-2 shadow-card hover:text-ink">
            <Users size={14} className="text-accent" aria-hidden />
            Guests and clients are always free
          </Link>
          <h1 className="mx-auto mt-6 max-w-3xl text-[40px] leading-[1.05] font-semibold tracking-tight text-balance sm:text-6xl">
            Work management that <span className="text-accent">keeps up</span> with your team.
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-[17px] leading-relaxed text-pretty text-ink-2">
            Orbit is the fast, simple home for your tasks, projects and clients. Fair per-seat pricing, AI included, and you can switch over in minutes.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <CtaLink className="w-full sm:w-auto">Start free</CtaLink>
            <Link to="/pricing" className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-line bg-panel px-4 text-[14px] font-medium hover:bg-hover sm:w-auto">
              See pricing
            </Link>
          </div>
          <p className="mt-3 text-[13px] text-ink-3">Free for up to {FREE_MEMBER_LIMIT} members. No credit card needed.</p>
        </div>
        <div className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <Shot name="list" alt="Orbit list view showing a product launch grouped by status, with assignees, due dates and priorities" eager />
        </div>
      </section>

      <section aria-labelledby="why" className="border-y border-line bg-sidebar">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 id="why" className="sr-only">
            Why teams choose Orbit
          </h2>
          <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {PILLARS.map(({ icon: Icon, title, body }) => (
              <div key={title}>
                <div className="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent">
                  <Icon size={18} aria-hidden />
                </div>
                <h3 className="mt-4 text-[15px] font-semibold">{title}</h3>
                <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl space-y-24 px-4 py-20 sm:px-6 sm:py-28">
        <Feature
          eyebrow="Views"
          title="One set of tasks, every way of looking at it"
          body="Switch between List, Board, Table, Calendar, Gantt and Workload without losing your place. A filter means the same thing in every view."
          points={['Drag cards between columns, or reschedule on the calendar', 'Custom fields, formulas and rollups across lists', 'Save views for the team or keep them private']}
          visual={<Shot name="board" alt="Orbit board view with columns for To do, In progress, In review and Blocked" />}
        />
        <Feature
          flip
          eyebrow="My work"
          title="Your day, sorted before you open your inbox"
          body="Home gathers everything assigned to you across every project: overdue, due today, this week and later. Your inbox shows only what needs you."
          points={['Quick add in plain English: “Send invoice tomorrow 3pm @sam”', 'Keyboard shortcuts and a command palette for everything', 'Undo for every change, and a 30-day trash']}
          visual={<Shot name="home" alt="Orbit home page listing overdue and due-today tasks with a seven-day summary" />}
        />
        <Feature
          eyebrow="Guests and clients"
          title="Bring clients in without paying for their seats"
          body="Share a space, folder or list with anyone outside your team. Choose whether they can view, comment or edit. They never see anything else, and they never cost you a thing."
          points={['Permissions enforced in the database, not just hidden in the app', 'Invite a guest straight from a list’s Share button', 'Unlimited guests on every plan, including Free']}
          visual={<GuestsMock />}
        />
      </section>

      <section aria-labelledby="switch" className="border-t border-line bg-sidebar">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <p className="text-[13px] font-medium text-accent">Switch in minutes</p>
          <h2 id="switch" className="mt-2 max-w-xl text-2xl font-semibold tracking-tight sm:text-3xl">
            Moving from another tool takes an afternoon, not a quarter
          </h2>
          <ol className="mt-10 grid gap-6 md:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, body }, i) => (
              <li key={title} className="rounded-xl border border-line bg-panel p-5 shadow-card">
                <div className="flex items-center gap-3">
                  <span className="flex size-7 items-center justify-center rounded-full bg-accent text-[13px] font-semibold text-white">{i + 1}</span>
                  <Icon size={18} className="text-ink-3" aria-hidden />
                </div>
                <h3 className="mt-4 text-[15px] font-semibold">{title}</h3>
                <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="relative isolate overflow-hidden rounded-2xl bg-accent px-6 py-14 text-center text-white sm:px-12">
          <svg aria-hidden className="absolute inset-0 -z-10 h-full w-full opacity-20" viewBox="0 0 800 300" preserveAspectRatio="none" fill="none">
            <ellipse cx="400" cy="150" rx="420" ry="120" stroke="white" />
            <ellipse cx="400" cy="150" rx="300" ry="80" stroke="white" />
          </svg>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Try Orbit with your team today</h2>
          <p className="mx-auto mt-3 max-w-lg text-[15px] text-white/85">Free for up to {FREE_MEMBER_LIMIT} members, with unlimited guests. Upgrade only when you need to, and pay only for the people you add.</p>
          <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link to="/signin" className="inline-flex h-10 w-full items-center justify-center rounded-lg bg-white px-5 text-[14px] font-medium text-[#3f3fb4] hover:bg-white/90 sm:w-auto">
              Start free
            </Link>
            <Link to="/pricing" className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-white/40 px-5 text-[14px] font-medium text-white hover:bg-white/10 sm:w-auto">
              Compare plans
            </Link>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
