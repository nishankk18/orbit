# Marketing site, legal pages and SEO

## What users get

- **Landing page at `/` for signed-out visitors.** Hero ("Work management that keeps up with your team"), four pillars (fast, simple, fair pricing, free guests), three feature sections with real product screenshots (light and dark variants), a "switch in minutes" section and a closing CTA. Every CTA goes to `/signin`. Signed-in people still go straight to their workspace (`RootRedirect` only renders the landing page when there is no session).
- **`/pricing`**: Free / Pro $8 / Business $14 per seat per month, a seat calculator that shows exact per-seat totals (no minimums or bundles), a comparison table of common pricing complaints about ClickUp, monday.com and Asana (general wording, no competitor prices), and an FAQ.
- **`/terms` and `/privacy`**: SaaS templates with `[placeholders]` and a visible "Template pending legal review" banner.
- **`/security`**: row-level security, roles and guests, TLS, at-rest encryption by the provider, provider backups plus the 30-day trash, CSP, responsible disclosure with a `[security@your-domain]` placeholder.
- **`/changelog`**: static list in `Changelog.tsx`.
- Sign-in's "terms of service and privacy policy" footer now links to the real pages.
- Shared header and footer. Signed-in visitors see "Open Orbit" in place of the sign-in buttons. Includes a skip link, light and dark modes, and works at 375px with no horizontal scroll.
- SEO: per-page `<title>`, description and canonical (`usePageMeta`), Open Graph and Twitter meta in `index.html`, `public/robots.txt` (disallows `/w/`, `/onboarding`, `/invite/`, `/api/`) and `public/sitemap.xml`, and a 1200x630 `public/marketing/og.png`.

## Bundle

Every marketing page is a `React.lazy` chunk. `Landing` is lazily imported from `guards.tsx`, so signed-in users never download it. The screenshots live in `public/` and are not in the PWA precache, which only covers js/css/html plus the listed icons.

## Files

Created:
- `src/features/marketing/Layout.tsx` (header, footer, `MarketingLayout`, `DocPage`, `CtaLink`, `usePageMeta`)
- `src/features/marketing/Landing.tsx`, `Pricing.tsx`, `Terms.tsx`, `Privacy.tsx`, `Security.tsx`, `Changelog.tsx`
- `src/features/marketing/plans.ts` (plan data, `monthlyTotal`) and `plans.test.ts`
- `public/marketing/{list,board,home}{,-dark}.png`, `public/marketing/og.png` (captured with Playwright from the demo workspace as alex@orbit.test)
- `public/robots.txt`, `public/sitemap.xml`
- `e2e/marketing.spec.ts`

Edited (small edits):
- `src/App.tsx`: 5 lazy imports and 5 routes
- `src/features/auth/guards.tsx`: a signed-out visitor at `/` sees the lazy `Landing` instead of a redirect to `/signin`
- `src/features/auth/SignIn.tsx`: footer links
- `index.html`: canonical, OG and Twitter meta
- `e2e/auth.spec.ts`: the onboarding test now starts at `/signin`, because `/` no longer redirects there when signed out

## Migrations

None, because the site has no data. So there are no pgTAP tests.

## Tests

- `npx vitest run src/features/marketing`: 2 passed (per-seat billing, no minimum, no fractional or negative seats).
- `PW_NO_WEBSERVER=1 npx playwright test e2e/marketing.spec.ts --project=desktop`: 10 passed. Covers landing to pricing to sign-in, canonical updates, plan prices and the calculator, the comparison table and FAQ, every public page without login, the legal-review banner, sign-in linking to privacy, robots and sitemap served, a signed-in `/` still reaching `/w/<slug>/home` with "Open Orbit" leading back, and no overflow at 375px.
- Lint and typecheck are clean for all touched files. Errors remaining in the tree come from other in-progress work, such as `src/data/docs.ts` and `features/time/Timesheet`.

## Known limits and decisions for the business

- **Domain placeholder:** replace `https://orbit.example` in `index.html`, `robots.txt` and `sitemap.xml`. The canonical link is updated per route from that origin.
- **Plan limits are placeholders until a business decision is made:** Free allows up to 5 members, and the per-plan feature lists are in `plans.ts`. Business lists SSO and audit log as "coming soon". The FAQ promises prorated mid-month seats and self-serve downgrade. These must match whatever the billing work ships.
- **Changelog dates are illustrative.** Replace them with real release dates.
- The comparison table is general and should be checked against current vendor pricing before launch. It names no competitor prices.
- Legal text must be completed and reviewed by a lawyer.
- This is an SPA, so crawlers that do not run JavaScript only see the meta in `index.html`. Prerendering is a later step if SEO matters.
- Screenshots reflect the seed data as of today, so Home shows overdue items. Retake them before launch with fresher demo dates.

## Review

Reviewed every touched file and drove `/`, `/pricing`, `/terms` and `/changelog` in Chromium at 375px in light and dark, both signed out and signed in. No console errors, no sideways scroll, and the skip link is the first thing you reach with Tab. Prices and the Free plan's 5-member limit match `public.plans` in `20261117101000_account_billing.sql` ($0/5, $8, $14).

Found and fixed:
- **The pricing page sold free features as Pro and Business extras.** Billing gates only the member count (`private.member_limit`), so Free workspaces already get private spaces, custom fields, formulas and rollups, and admin roles. Pro listed the first three as upgrades, and Business listed "Admin roles and member management". Pro also promised "Unlimited activity history", which nothing limits. `plans.ts` now lists product features under Free and drops the false upgrade claims. Pro keeps unlimited members and priority support. Business keeps invoice billing, a named contact, and SSO and audit log as "coming soon". Those are still business promises nobody has built yet.
- **The seat calculator could disagree with its own totals.** Typing `99999` showed $80,000/mo, which is the price for 10,000 seats. Typing `0`, a negative number or nothing showed "0 members are 0 seats". The calculator now uses 1 to 10,000 seats, because a workspace always has its owner, and the field snaps to the value it priced when you leave it.
- **The landing page hard-coded "5 members" twice.** It now uses `FREE_MEMBER_LIMIT`.
- **The comparison table scrolls sideways at phone width, but keyboard users couldn't scroll it.** It is now a focusable, labelled region.
- **`robots.txt` let crawlers into public share and form links (`/s/`, `/f/`) and `/reset-password`.** It now blocks them.
- **Tests:** the e2e spec now covers clamping the calculator, a Free plan feature, and robots blocking `/s/` and `/f/`.

Checked and left as is:
- Security page claims match the code: hashed invite tokens, private Realtime channels, the CSP from `vite.config.ts`, and Google sign-in when it is enabled.
- CSV import and export are in Settings.
- The FAQ says you can downgrade or cancel without sales. That matches the Polar portal in Billing.

Not changed, for the business or a follow-up:
- A signed-in visitor who clicks "Start with Pro" goes to `/signin`, which bounces them to their workspace home, not to Settings > Billing.
- `e2e/auth.spec.ts` › "the next parameter never leaves the site" fails on `/%5Cevil.com`. `safeNext` keeps it on this site, at a 404 path. The test expects the workspace home instead. Nothing leaks to another site, and the marketing change didn't cause it (`next.ts` is unchanged since October). The marketing engineer's edit to the onboarding test passes.

Results:
- `npx vitest run src/features/marketing`: 2 passed.
- `PW_NO_WEBSERVER=1 npx playwright test e2e/marketing.spec.ts --project=desktop`: 10 passed.
- `e2e/auth.spec.ts`: everything passes except the existing next-parameter case above.
- Typecheck and lint are clean for the marketing files. The one remaining type error is in `src/features/nodes/CreateNodeDialog.tsx`, which is another engineer's work in progress.
