# Operations

How Orbit is deployed, watched, backed up and recovered. Two environments, each a Supabase project
plus a Cloudflare Worker that serves the SPA and `/api/*`:

| | Worker | Supabase | SPA build env file |
|---|---|---|---|
| Staging | `orbit-staging` (`wrangler.jsonc` → `env.staging`) | staging project | `.env.staging.local` |
| Production | `orbit-production` (`wrangler.jsonc` → `env.production`) | production project | `.env.production.local` |

The top-level values in `wrangler.jsonc` and `.env.local` are for local development only. Deploys
always name an environment, and a deploy build refuses to start if `VITE_SUPABASE_URL` is unset or
points at `127.0.0.1`/`localhost` (the `ORBIT_DEPLOY` check in `vite.config.ts`).

## Secrets and configuration

Public values (safe in git and in the browser):

| Name | Where | Notes |
|---|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | `.env.<mode>.local` (build time) | Baked into the SPA and its CSP. |
| `VITE_GOOGLE_AUTH` | `.env.<mode>.local` | `true` once Google is enabled in Supabase. |
| `VITE_RELEASE` | set by the deploy shell, e.g. `VITE_RELEASE=$(git rev-parse --short HEAD)` | Tags client error reports. Defaults to `dev`. |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `APP_ORIGIN`, `EMAIL_FROM`, `AI_MODEL` | `wrangler.jsonc` → `env.<env>.vars` | `APP_ORIGIN` has no trailing slash. |
| `POLAR_SERVER`, `POLAR_PRODUCT_PRO`, `POLAR_PRODUCT_BUSINESS` | `wrangler.jsonc` → `env.<env>.vars` | `POLAR_SERVER` is `sandbox` on staging and `production` on production; anything but `sandbox` uses the live Polar API. Without the product ids, checkout fails. |

Secrets (never in git; set with `npx wrangler secret put NAME --env production`, and again with
`--env staging`):

| Name | Used by | If missing |
|---|---|---|
| `ANTHROPIC_API_KEY` | Orbit AI (`worker/ai.ts`) | AI routes answer 503 "AI is not configured". |
| `SUPABASE_SERVICE_ROLE_KEY` | Account deletion and the Polar webhook (`worker/service.ts`) | Those routes answer 503. |
| `POLAR_ACCESS_TOKEN`, `POLAR_WEBHOOK_SECRET` | Billing | Checkout and plan changes fail. |
| `DIGEST_KEY` | Email digests (`select key from private.digest_key` in that project's database) | Digests are not sent. |

Held outside the app: the Supabase database password and service-role key (password manager), SMTP
credentials, the Google OAuth client secret and the captcha secret (all in the Supabase dashboard),
and the Cloudflare API token if deploys ever run from CI (`CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_ACCOUNT_ID` as GitHub environment secrets). `npx wrangler secret list --env production`
shows which Worker secrets are set (names only).

Rotating a secret: `wrangler secret put` takes effect on the next request, no redeploy needed.
Rotate the Supabase publishable key in the dashboard, then update `wrangler.jsonc` and the
`.env.<mode>.local`, and redeploy (old tabs keep working until they reload).

## Supabase auth settings checklist (per project, in the dashboard)

Authentication › Sign In / Providers › Email:

- [ ] **Confirm email: ON.** Invites trust the signed-in address; without confirmation anyone could
      claim an address they do not own.
- [ ] **Secure password change: ON** (recent sign-in required to change the password).
- [ ] Minimum password length 8 or more; leaked-password protection on (Pro plan).
- [ ] Custom SMTP configured (the built-in sender is heavily rate-limited), with the sender domain's
      SPF, DKIM and DMARC records in place.

Authentication › URL configuration:

- [ ] Site URL is the app origin (`https://app.<domain>`); redirect URLs contain only
      `https://app.<domain>/**` (and the staging origin on staging). No `localhost` entries.

Authentication › Attack protection:

- [ ] **Captcha (Cloudflare Turnstile).** Supabase rejects sign-ins and sign-ups that do not carry a
      captcha token once this is on, and the SPA does not send one yet. Turning it on today locks
      everyone out. Ship the Turnstile widget on the sign-in form first (it also needs
      `https://challenges.cloudflare.com` in the CSP's `script-src` and `frame-src`), then enable it.
- [ ] Rate limits reviewed (Authentication › Rate Limits): sign-ups and OTP per hour.

Database: [ ] Network restrictions or SSL enforcement on; [ ] the `postgres` password is strong and
not shared.

## Deploy runbook

Before the first deploy of an environment: replace the placeholders in `wrangler.jsonc`
(`YOUR-…`, `REPLACE_WITH_…`), write `.env.<mode>.local`, set the secrets above, and run
`npx wrangler email sending enable <domain>` if invites should be emailed.

1. CI is green on the commit (`.github/workflows/ci.yml`: typecheck, lint, unit tests, build,
   pgTAP, end-to-end).
2. **Database first**, because new code may need new columns while old code must keep working:
   `npx supabase link --project-ref <ref>` then `npx supabase db push --dry-run`, read the list, and
   `npx supabase db push`. Migrations are append-only; never edit one that has been pushed.
3. **Staging**: `VITE_RELEASE=$(git rev-parse --short HEAD) npm run deploy:staging`, then
   `npm run smoke -- https://staging.<domain>` and click through the release smoke test below.
4. **Production**: `VITE_RELEASE=$(git rev-parse --short HEAD) npm run deploy`, then
   `npm run smoke -- https://app.<domain>`.
5. Keep the source maps for this release so production stacks can be read:
   `tar czf orbit-maps-$(git rev-parse --short HEAD).tgz dist/assets/*.map` and store it with the
   release. The maps are never uploaded (`public/.assetsignore`). To read a stack, look up the
   bundle file and line:column in the matching `.map` (the `source-map` package's
   `SourceMapConsumer.originalPositionFor` does it in a few lines).
6. Watch the error logs (below) for 15 minutes.

**Rollback**: `npx wrangler deployments list --env production`, then
`npx wrangler rollback <version-id> --env production`. Rollback restores the Worker and its static
assets together. It does not undo migrations: write a new forward migration instead. Open tabs pick
up the rolled-back version through the "new version" prompt.

### Release smoke test (manual, 5 minutes, on staging then production)

- [ ] `npm run smoke -- <url>` passes (app shell, deep link, bundle, no public source maps,
      `/api/health`, report endpoints, security headers, no local address in the CSP).
- [ ] Sign in with a test account; Home and Inbox load.
- [ ] Create a task in a list, change its status, reload: the change stuck.
- [ ] Open the same list in a second window: a change in one appears live in the other.
- [ ] Upload an attachment and open it.
- [ ] Send an invite to an address you control; the email arrives and its link opens the invite.
- [ ] Settings › Billing shows the right plan (production: do not buy anything).
- [ ] The browser console shows no CSP violations.

## Monitoring

- **Uptime**: point an uptime monitor (Cloudflare Health Checks, UptimeRobot, Better Stack…) at
  `GET https://app.<domain>/api/health` every minute. Healthy is HTTP 200 with
  `{"status":"ok","version":"<worker version id>","email":true}`. Alert after 2 consecutive
  failures. Add a second check on `GET https://app.<domain>/` expecting 200 and the text `Orbit`.
- **Client errors**: the SPA reports uncaught errors, unhandled rejections and screens that crashed
  (sampled at 50% of page loads, at most 5 distinct errors per page load, scrubbed of emails,
  tokens, ids and query strings) to `POST /api/errors`. In Cloudflare: Workers & Pages › orbit-production
  › Observability › Logs, filter `event = client_error`; group by `message` and `release` to see
  what a release broke. Each IP may send 20 reports a minute (`ERROR_REPORT_LIMITER`).
- **CSP violations**: filter `event = csp_violation`. A burst right after a deploy usually means the
  CSP in `vite.config.ts` is missing an origin the release needs.
- **Worker errors**: filter for level `error` without an `event` field (unhandled exceptions are
  logged as `Unhandled error: <message>`).
- **Supabase**: dashboard › Reports (API, database, auth), and Advisors › Security and Performance
  after every migration. Set the usage/billing alerts for database size and egress.
- **Dependencies**: Dependabot opens grouped update PRs weekly; CI's `audit` job fails on any high or
  critical advisory in runtime dependencies (`npm audit --omit=dev`; dev tooling is left to
  Dependabot), and CodeQL runs weekly and on every PR.

## Backups and point-in-time recovery

- Supabase Pro takes a daily backup kept 7 days (Team: 14, Enterprise: 30). Enable the
  **Point-in-Time Recovery** add-on on production: it restores to any second in the retention
  window, which daily backups cannot.
- Storage objects (attachments) are not in database backups. Their rows are, so a restore brings
  back references; objects deleted from the bucket are gone. Do not hard-delete buckets.
- Off-site copy (weekly, and before any risky migration):
  `npx supabase db dump --linked -f orbit-schema.sql` and
  `npx supabase db dump --linked --data-only -f orbit-data.sql`, encrypted and stored outside
  Supabase.

### Restore drill (quarterly, about an hour)

1. In the dashboard, restore the latest production backup (or a PITR timestamp) **into a new
   project**, never over production (Database › Backups › Restore to new project).
2. Point a local build at it: a `.env.drill.local` with its URL and publishable key, then
   `npx vite build --mode drill && npx vite preview`.
3. Sign in with a test account and check that recent tasks, comments and attachments are there.
   Record the restore time and the newest data found next to the drill date below.
4. Delete the drill project.

| Date | Restore point | Took | Newest data found | By |
|---|---|---|---|---|
| | | | | |

## Incident checklist

1. **Acknowledge** in the team channel: who is leading, what is broken, since when.
2. **Gauge**: `/api/health` and `npm run smoke -- https://app.<domain>`; the Supabase status page
   and Cloudflare status page; Workers Logs for `client_error` and Worker errors by release.
3. **Stop the bleeding**: if it started with a deploy, roll back the Worker (above). If a migration
   is at fault, ship a forward fix; restore from backup only for data loss, and into a new project
   first to copy back what was lost.
4. **Leaked secret**: rotate it at the source first (Anthropic, Polar, Supabase), then
   `wrangler secret put`. For a leaked service-role key, rotate the JWT secret / API keys in Supabase
   (this signs everyone out).
5. **Abuse** (spam invites, scraping): tighten the Worker rate limits in `wrangler.jsonc` and
   redeploy; block offending IPs in Cloudflare WAF.
6. **Tell customers** when they are affected for more than 15 minutes, or immediately if data was
   exposed (and follow the legal notification duties in the privacy policy).
7. **Write up** within a week: timeline, cause, what detection missed, follow-ups with owners.
