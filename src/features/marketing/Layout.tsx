/**
 * Shell for the public pages (landing, pricing, legal, security, changelog). Loaded only for
 * those routes, so none of it ships in the app bundle.
 */
import { ArrowRight } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';

import { useAuth } from '../../data/session';
import { cn } from '../../lib/cn';

const DEFAULT_TITLE = 'Orbit';
const YEAR = new Date().getFullYear();

/** Per-page title, description and canonical URL (the canonical origin comes from index.html). */
export function usePageMeta(title: string, description: string) {
  const { pathname } = useLocation();
  useEffect(() => {
    const desc = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const prev = { title: document.title, desc: desc?.content, canonical: canonical?.href };
    document.title = title;
    if (desc) desc.content = description;
    if (canonical) canonical.href = new URL(pathname, canonical.href).href;
    return () => {
      document.title = prev.title || DEFAULT_TITLE;
      if (desc && prev.desc !== undefined) desc.content = prev.desc;
      if (canonical && prev.canonical) canonical.href = prev.canonical;
    };
  }, [title, description, pathname]);
}

export function CtaLink({ children, className, to = '/signin' }: { children: ReactNode; className?: string; to?: string }) {
  return (
    <Link
      to={to}
      className={cn(
        'inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-accent px-4 text-[14px] font-medium text-white shadow-[0_1px_0_rgba(255,255,255,.12)_inset] transition-colors hover:bg-accent-hover',
        className,
      )}
    >
      {children}
      <ArrowRight size={16} aria-hidden />
    </Link>
  );
}

const NAV = [
  { to: '/pricing', label: 'Pricing' },
  { to: '/security', label: 'Security' },
  { to: '/changelog', label: 'Changelog' },
];

function Header() {
  const signedIn = useAuth((s) => !!s.session);
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-canvas/85 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4 sm:px-6">
        <Link to="/" className="mr-2 flex items-center gap-2 rounded-lg" aria-label="Orbit home">
          <img src="/favicon.svg" alt="" className="size-7 rounded-lg" />
          <span className="text-[16px] font-semibold tracking-tight">Orbit</span>
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1">
          {NAV.map((n, i) => (
            <NavLink
              key={n.to}
              to={n.to}
              className={({ isActive }) =>
                cn('rounded-md px-2.5 py-1.5 text-[14px] text-ink-2 transition-colors hover:text-ink', isActive && 'text-ink font-medium', i > 0 && 'hidden sm:block')
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {signedIn ? (
            <Link to="/" className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-[13px] font-medium text-white hover:bg-accent-hover">
              Open Orbit
            </Link>
          ) : (
            <>
              <Link to="/signin" className="rounded-md px-2.5 py-1.5 text-[14px] text-ink-2 hover:text-ink">
                Sign in
              </Link>
              <Link to="/signin" className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-[13px] font-medium whitespace-nowrap text-white hover:bg-accent-hover">
                Start free
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

const FOOTER = [
  { heading: 'Product', links: [{ to: '/', label: 'Overview' }, { to: '/pricing', label: 'Pricing' }, { to: '/changelog', label: 'Changelog' }, { to: '/signin', label: 'Sign in' }] },
  { heading: 'Trust', links: [{ to: '/security', label: 'Security' }, { to: '/privacy', label: 'Privacy policy' }, { to: '/terms', label: 'Terms of service' }] },
];

function Footer() {
  return (
    <footer className="border-t border-line bg-sidebar">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-[1fr_auto_auto] sm:gap-16 sm:px-6">
        <div>
          <div className="flex items-center gap-2">
            <img src="/favicon.svg" alt="" className="size-6 rounded-md" />
            <span className="font-semibold tracking-tight">Orbit</span>
          </div>
          <p className="mt-2 max-w-xs text-[13px] text-ink-3">Fast, simple work management with fair pricing. Guests are always free.</p>
        </div>
        {FOOTER.map((col) => (
          <div key={col.heading}>
            <h2 className="text-xs font-semibold tracking-wide text-ink-3 uppercase">{col.heading}</h2>
            <ul className="mt-3 space-y-2 text-[13px]">
              {col.links.map((l) => (
                <li key={l.to + l.label}>
                  <Link to={l.to} className="text-ink-2 hover:text-ink">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="mx-auto max-w-6xl px-4 pb-8 text-xs text-ink-4 sm:px-6">© {YEAR} [Company legal name]. All rights reserved.</div>
    </footer>
  );
}

export function MarketingLayout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  // Client-side navigation keeps the old scroll position; public pages should open at the top.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <div className="flex min-h-full flex-col bg-canvas text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-30 focus:rounded-md focus:bg-panel focus:px-3 focus:py-2 focus:shadow-pop">
        Skip to content
      </a>
      <Header />
      <main id="main" className="flex-1">
        {children}
      </main>
      <Footer />
    </div>
  );
}

/** A long-form text page (legal, security, changelog). */
export function DocPage({ eyebrow, title, intro, notice, children }: { eyebrow: string; title: string; intro?: ReactNode; notice?: ReactNode; children: ReactNode }) {
  return (
    <MarketingLayout>
      <article className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
        <p className="text-[13px] font-medium text-accent">{eyebrow}</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        {intro && <div className="mt-3 text-[15px] text-ink-2">{intro}</div>}
        {notice && <div className="mt-6 rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-[13px] text-ink-2">{notice}</div>}
        <div className="mt-10 space-y-4 text-[15px] leading-relaxed text-ink-2 [&_a]:text-accent [&_a]:underline [&_a]:underline-offset-2 [&_h2]:mt-10 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-ink [&_h3]:mt-6 [&_h3]:font-semibold [&_h3]:text-ink [&_li]:mt-1.5 [&_strong]:text-ink [&_ul]:list-disc [&_ul]:pl-5">
          {children}
        </div>
      </article>
    </MarketingLayout>
  );
}
