/**
 * Orbit's edge. /api/* is handled here; everything else is the static SPA build, served by the
 * assets binding with its SPA fallback for client routes (wrangler.jsonc runs this Worker first
 * only for /api/*, so asset requests never reach it in production).
 *
 * Routes authenticate with the caller's Supabase session and talk to the database as that user,
 * so RLS decides what they can see exactly as it does in the SPA.
 */
import { breakdown, summarize } from './ai';
import { deleteAccount } from './account';
import { authenticate } from './auth';
import { reportClientError, reportCspViolation } from './errors';
import { billingCheckout, billingPortal, billingWebhook } from './billing';
import { digestUnsubscribe, runDigest } from './digest';
import { ApiFailure, errorResponse, json, readJson, type Env } from './http';
import { emailConfigured, emailInvite, parseInviteEmail } from './invites';

export type { Env } from './http';

type Handler = (request: Request, env: Env) => Promise<Response>;

const routes: Record<string, { method: 'GET' | 'POST' | 'GET, POST'; handle: Handler }> = {
  '/api/health': {
    method: 'GET',
    handle: async (_request, env) =>
      json({ status: 'ok', version: env.CF_VERSION_METADATA?.id || 'dev', email: emailConfigured(env) }),
  },
  '/api/invites/email': {
    method: 'POST',
    handle: async (request, env) => {
      const user = await authenticate(request, env);
      const req = parseInviteEmail(await readJson(request));
      return json(await emailInvite(env, user, req));
    },
  },
  '/api/errors': { method: 'POST', handle: reportClientError },
  '/api/csp-report': { method: 'POST', handle: reportCspViolation },
  '/api/ai/summarize': { method: 'POST', handle: async (request, env) => json(await summarize(request, env)) },
  '/api/ai/breakdown': { method: 'POST', handle: async (request, env) => json(await breakdown(request, env)) },
  '/api/account/delete': { method: 'POST', handle: async (request, env) => json(await deleteAccount(request, env)) },
  '/api/billing/checkout': { method: 'POST', handle: async (request, env) => json(await billingCheckout(request, env)) },
  '/api/billing/portal': { method: 'POST', handle: async (request, env) => json(await billingPortal(request, env)) },
  '/api/billing/webhook': { method: 'POST', handle: async (request, env) => json(await billingWebhook(request, env)) },
  // GET shows a confirm button (link scanners only GET); POST unsubscribes, also as RFC 8058 one-click.
  '/api/digest/unsubscribe': { method: 'GET, POST', handle: digestUnsubscribe },
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    const route = routes[url.pathname.replace(/\/+$/, '')];
    if (!route) return errorResponse(new ApiFailure(404, 'not_found', 'Not found.'));
    // Same origin, so no CORS; a stray preflight still gets a harmless answer.
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { Allow: `${route.method}, OPTIONS` } });
    const methods = route.method.split(', ');
    if (!methods.includes(request.method) && !(methods.includes('GET') && request.method === 'HEAD')) {
      const response = errorResponse(new ApiFailure(405, 'bad_request', `Use ${route.method} for this endpoint.`));
      response.headers.set('Allow', `${route.method}, OPTIONS`);
      return response;
    }
    try {
      return await route.handle(request, env);
    } catch (error) {
      return errorResponse(error);
    }
  },

  /** The hourly Cron Trigger (wrangler.jsonc): the daily digest for whoever it is 8am for now. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runDigest(env).then(
      () => undefined,
      (error: unknown) => console.error('Digest run failed:', error instanceof Error ? error.message : String(error)),
    ));
  },
} satisfies ExportedHandler<Env>;
