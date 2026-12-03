# Production readiness (prod-hardening)

No product features. Everything needed to ship, watch and recover Orbit.

## What it does

- **CI** (`.github/workflows/ci.yml`): job `checks` runs typecheck, lint, unit tests and a production build. Job `e2e` starts Supabase with `supabase/setup-cli`, runs `supabase db reset`, `npm run test:db` and the Playwright `desktop` project, and uploads the report when it fails. Job `audit` runs `npm audit --omit=dev --audit-level=high` and blocks: runtime dependencies must have no high or critical advisory (dev tooling is left to Dependabot). `.github/workflows/codeql.yml` runs CodeQL (security-extended) on pushes, PRs and once a week. `.github/dependabot.yml` sends weekly npm and Actions updates, with minor and patch bumps grouped into one PR.
- **Client error reporting with no third-party service**:
  - `src/lib/errorReporting.ts` catches `window` errors, unhandled rejections and `ErrorBoundary.componentDidCatch`. It posts `{ kind, message, stack, path, release }` to `POST /api/errors` with `fetch(..., { keepalive: true })`.
  - Half of page loads are sampled (all of them in dev). Each page load sends at most 5 reports, and the same message from the same place is sent once. Browser and extension noise is ignored.
  - `src/lib/scrub.ts` removes emails, bearer tokens, JWTs, long ids/tokens and URL query strings, and turns paths into their route shape (`/invite/:id`). `VITE_RELEASE` tags each report.
  - `worker/errors.ts` runs the same scrubbing again on the server, caps bodies at 8 KB and logs `console.error({ event: 'client_error', … })`. Workers Logs indexes it. A per-IP rate-limit binding (`ERROR_REPORT_LIMITER`, 20/min) applies, and a limiter outage lets reports through.
- **CSP reporting and HSTS**:
  - The generated `_headers` now sends `Strict-Transport-Security: max-age=63072000; includeSubDomains` and `Reporting-Endpoints: csp="/api/csp-report"`.
  - The CSP gains `report-uri /api/csp-report; report-to csp`.
  - `POST /api/csp-report` accepts both the `report-uri` and Reporting API formats, caps bodies at 32 KB and keeps at most 20 reports per batch. It logs `event: 'csp_violation'` with the document path only and blocked URLs without their query strings.
- **Source maps**: `build.sourcemap: 'hidden'` writes maps but leaves no `sourceMappingURL` in the bundles. `public/.assetsignore` (copied to `dist/`) keeps `*.map` off Cloudflare. I checked this against `wrangler dev`: `/assets/x.js.map` falls back to the app shell.
- **Environments**:
  - `wrangler.jsonc` has `env.staging` and `env.production`, each with its own vars, email, rate limits (separate namespaces) and version metadata. Wrangler does not inherit these blocks, which the config comment says. The values are placeholders to fill in.
  - `npm run deploy` deploys with `--env production`, and the new `npm run deploy:staging` deploys with `--env staging`. Both set `ORBIT_DEPLOY=1`, so the build stops if `VITE_SUPABASE_URL` is unset or local.
  - `npm run smoke -- <url>` runs the post-deploy smoke script.
- **Stray file**: `.env.local.tmp` was byte-identical to `.env.example`, so I removed it.
- **`docs/OPERATIONS.md`** covers the environments, secrets, the auth settings checklist, the deploy and rollback runbook, a manual release smoke test, monitoring (health check URL, log queries), backups and PITR, a restore drill with a log table, and an incident checklist.
- **`scripts/smoke.mjs <base URL>`** checks the app shell, a deep-link fallback, that the main bundle loads without a map link, that `.map` is not public, `/api/health`, that both report endpoints are wired (an empty body gets 400, so nothing is logged), and the security headers, including that no local address appears in the CSP. It exits 1 on any failure.

## Files

Created
- `.github/workflows/ci.yml`, `.github/workflows/codeql.yml`, `.github/dependabot.yml`
- `src/lib/scrub.ts`, `src/lib/errorReporting.ts`, `src/lib/errorReporting.test.ts`
- `worker/errors.ts`, `worker/errors.test.ts`
- `scripts/smoke.mjs`, `scripts/headers.test.ts`
- `public/.assetsignore`
- `e2e/prod-hardening.spec.ts`
- `docs/OPERATIONS.md`, `docs/changes/prod-hardening.md`

Edited (small, surgical)
- `src/main.tsx`: `installErrorReporting()`.
- `src/ui/ErrorBoundary.tsx`: `componentDidCatch` also calls `reportError('render', …)`.
- `worker/index.ts`: routes `/api/errors` and `/api/csp-report`.
- `worker/http.ts`: `ERROR_REPORT_LIMITER?: RateLimit` on `Env`.
- `wrangler.jsonc`: the `ERROR_REPORT_LIMITER` binding, plus the `env.staging` and `env.production` blocks.
- `vite.config.ts`: `securityHeaders` is exported; adds HSTS, `Reporting-Endpoints`, CSP `report-uri`/`report-to` and the `ORBIT_DEPLOY` guard; `sourcemap: 'hidden'`.
- `vitest.config.ts`: includes `scripts/**/*.test.ts`.
- `package.json`: the `deploy`, `deploy:staging` and `smoke` scripts.
- `README.md`: the Deploy step 2 now links to OPERATIONS.md.

Deleted
- `.env.local.tmp`

Migrations: none, because this work adds no tables. There are no pgTAP tests for the same reason.

## Tests

- `npx vitest run src/lib/errorReporting.test.ts worker/ scripts/`: 9 files and 127 tests passed. My tests cover:
  - scrub rules and route-shape paths
  - the client reporter: payload, dedupe, the 5-report cap, ignored noise, and the installed listeners
  - the Worker: logging, scrubbing, 400/405/413, a per-IP 429 with `Retry-After`, limiter outage, and both CSP formats
  - a real `vite build` using Orbit's build options and header plugin, which checks `_headers` (HSTS, CSP reporting, the smoke script's own header checks), that maps are hidden and listed in `.assetsignore`, and that the deploy guard rejects a local URL
- `PW_NO_WEBSERVER=1 npx playwright test e2e/prod-hardening.spec.ts --project=desktop`: 1 passed. A real uncaught error and a real rejection reach a mocked `/api/errors`, scrubbed, with path `/invite/:id`, and are sent once.
- Manual check: I built to a scratch dir, served it with `wrangler dev` and ran `scripts/smoke.mjs` against it. Every check passed except "CSP names a local address", which is expected for a local build. A posted error appeared in the log, scrubbed.
- Typecheck and lint are clean for my files. The repo-wide typecheck currently fails on other engineers' in-progress files (`src/data/docs.ts`, `templates.ts`, `Settings.tsx`, …).

## Known limits

- **CI has not run on GitHub.** I checked the YAML parses but there is no remote. Action versions: `checkout@v5`, `setup-node@v5`, `codeql-action@v4`, `upload-artifact@v4`, `supabase/setup-cli@v1`.
- **The `e2e` job runs the whole desktop suite.** It is only as green as the specs it contains.
- **`npm audit` covers runtime dependencies only.** Dev-tool advisories (wrangler, vite plugins) do not fail CI.
- **The env values in `wrangler.jsonc` are placeholders.** Deploys will fail at runtime until they are filled in. `npm run smoke` catches a local Supabase in the CSP but not a placeholder Worker var.
- **Captcha is not wired in the SPA.** OPERATIONS.md warns that turning Supabase captcha on today locks users out. Turnstile on the sign-in form is a follow-up.
- **Source maps are not uploaded anywhere.** The runbook says to archive `dist/assets/*.map` for each release, and reading a stack is a manual step.
- **Reports from one page load are partly correlated.** Sampling is decided once per page load, so all of that load's errors are sent or none are.
- **HSTS has no `preload`.** That is a deliberate choice for a domain owner to make.

## Review (December)

Found and fixed:
- **A second quadratic-time scrub rule.** The JWT rule (`\beyJ...`) could start at every `eyJ` after a hyphen, so 64 KB of `eyJ-eyJ-...` took about 550 ms per call (the client scrubs every report; the Worker scrubs up to 8 KB/32 KB bodies). It now only starts at the beginning of a token (`(?<![\w-])`), like the email and id rules. Regression test in `src/lib/errorReporting.test.ts`: ten hostile 64 KB inputs (one per rule's worst case, including the earlier email case) must each scrub in under 50 ms; it fails at 540 ms on the old rule.
- **`wrangler.jsonc` env blocks had no `POLAR_SERVER`.** Vars are not inherited, so staging would have billed against the live Polar API. Staging now sets `sandbox` and production `production`, with a note to add the product ids.
- **`docs/OPERATIONS.md` inaccuracies.** The audit job was described as non-blocking; the service-role key was said to serve digests (it serves account deletion and the Polar webhook; digests use `DIGEST_KEY`); `POLAR_SERVER`/`POLAR_PRODUCT_*` were listed as secrets (they are env vars).
- **`scripts/smoke.mjs`** now also fails when the CSP says `report-to csp` but `Reporting-Endpoints` does not define `csp` (also checked by `scripts/headers.test.ts` against a real build).

Checked, no change needed: CI already has Playwright `retries: process.env.CI ? 1 : 0` and uploads `playwright-report` + `test-results` on failure; the audit job stays blocking (`npm audit --omit=dev --audit-level=high`: 0 vulnerabilities today); CodeQL workflow is fine; `/api/errors` and `/api/csp-report` spend the per-IP `ERROR_REPORT_LIMITER` budget before reading the body and fail open on a limiter outage; `_headers` has HSTS (2 years, includeSubDomains), `report-uri` + `report-to csp` and `Reporting-Endpoints`; `wrangler deploy --dry-run --env staging` resolves all bindings.

Tests:
- `npx vitest run src/lib/errorReporting.test.ts worker/ scripts/`: 9 files, 131 tests passed.
- `PW_NO_WEBSERVER=1 npx playwright test e2e/prod-hardening.spec.ts --project=desktop`: 1 passed.
- `npm run typecheck` and `npm run lint`: clean.
- Not run: the workflows on GitHub (no remote run available here).
