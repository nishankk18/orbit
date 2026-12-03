/**
 * Billing through Polar (merchant of record). Three routes:
 *
 *   POST /api/billing/checkout { workspaceId, plan }  owner/admin: a Polar checkout URL for Pro or
 *        Business, or { configured: false } when POLAR_ACCESS_TOKEN or the product id is not set.
 *   POST /api/billing/portal { workspaceId }          owner/admin: a Polar customer portal URL to
 *        change seats, payment details or cancel.
 *   POST /api/billing/webhook                         Polar's subscription.* events, verified with the
 *        Standard Webhooks signature, stored with the service role via billing_apply_subscription.
 *
 * The workspace is the Polar customer (external_customer_id = workspace id) and rides along in the
 * checkout metadata, which Polar copies onto the subscription.
 */
import { authenticate, type User } from './auth';
import { ApiFailure, readJson, readText, UUID, type Env } from './http';
import { rpcAsService } from './service';
import { selectAsUser } from './supabase';

export type PaidPlan = 'pro' | 'business';
export type BillingLinkResult = { configured: true; url: string } | { configured: false; message: string };

const NOT_CONFIGURED: BillingLinkResult = {
  configured: false,
  message: 'Billing is not set up on this server yet, so plans cannot be changed here. Everything keeps working on your current plan.',
};

/** Polar statuses that keep a plan (the same set as private.workspace_plan). */
const PAID_STATUSES = new Set(['active', 'trialing', 'past_due']);

const bad = (message: string) => new ApiFailure(400, 'bad_request', message);
const polarBase = (env: Env) => (env.POLAR_SERVER === 'sandbox' ? 'https://sandbox-api.polar.sh' : 'https://api.polar.sh');

function productFor(env: Env, plan: PaidPlan): string | undefined {
  return plan === 'pro' ? env.POLAR_PRODUCT_PRO : env.POLAR_PRODUCT_BUSINESS;
}

function planForProduct(env: Env, productId: unknown): PaidPlan | null {
  if (typeof productId !== 'string' || !productId) return null;
  if (productId === env.POLAR_PRODUCT_PRO) return 'pro';
  if (productId === env.POLAR_PRODUCT_BUSINESS) return 'business';
  return null;
}

function parseWorkspace(body: unknown): string {
  const ws = body && typeof body === 'object' ? (body as { workspaceId?: unknown }).workspaceId : undefined;
  if (typeof ws !== 'string' || !UUID.test(ws)) throw bad('workspaceId must be a workspace id.');
  return ws;
}

type Membership = { role: string; workspace: { slug: string } | null };

async function requireBillingAdmin(env: Env, user: User, workspaceId: string): Promise<{ slug: string }> {
  const [member] = await selectAsUser<Membership>(env, user, 'workspace_members', {
    select: 'role,workspace:workspaces(slug)',
    workspace_id: `eq.${workspaceId}`,
    user_id: `eq.${user.id}`,
    limit: '1',
  });
  if (!member?.workspace || (member.role !== 'owner' && member.role !== 'admin')) {
    throw new ApiFailure(403, 'forbidden', 'Only workspace owners and admins can manage billing.');
  }
  return member.workspace;
}

async function polar<T>(env: Env, path: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${polarBase(env)}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.POLAR_ACCESS_TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new ApiFailure(503, 'server', 'We could not reach our billing provider. Please try again in a moment.');
  }
  const data = (await response.json().catch(() => null)) as T | null;
  if (!response.ok || !data) {
    const detail = data && typeof data === 'object' ? JSON.stringify((data as { detail?: unknown }).detail ?? data).slice(0, 300) : '';
    console.error(`Polar ${path} failed: ${response.status} ${detail}`);
    throw new ApiFailure(502, 'server', 'Our billing provider did not answer as expected. Please try again.');
  }
  return data;
}

export async function billingCheckout(request: Request, env: Env): Promise<BillingLinkResult> {
  const user = await authenticate(request, env);
  const body = await readJson(request);
  const workspaceId = parseWorkspace(body);
  const plan = (body as { plan?: unknown }).plan;
  if (plan !== 'pro' && plan !== 'business') throw bad('plan must be "pro" or "business".');
  const ws = await requireBillingAdmin(env, user, workspaceId);

  const product = productFor(env, plan);
  if (!env.POLAR_ACCESS_TOKEN || !product) return NOT_CONFIGURED;
  // A second checkout would start a second subscription and bill twice (a stale tab, another admin).
  const [sub] = await selectAsUser<{ status: string }>(env, user, 'subscriptions', {
    select: 'status',
    workspace_id: `eq.${workspaceId}`,
    limit: '1',
  });
  if (sub && PAID_STATUSES.has(sub.status)) {
    throw new ApiFailure(409, 'conflict', 'This workspace already has a paid plan. Use Manage billing to switch plans or resume it.');
  }

  const checkout = await polar<{ url?: unknown }>(env, '/v1/checkouts/', {
    products: [product],
    success_url: `${env.APP_ORIGIN}/w/${ws.slug}/settings/billing?checkout=success`,
    external_customer_id: workspaceId,
    ...(user.email ? { customer_email: user.email } : {}),
    metadata: { workspace_id: workspaceId, plan },
  });
  if (typeof checkout.url !== 'string') throw new ApiFailure(502, 'server', 'Our billing provider did not answer as expected. Please try again.');
  return { configured: true, url: checkout.url };
}

export async function billingPortal(request: Request, env: Env): Promise<BillingLinkResult> {
  const user = await authenticate(request, env);
  const workspaceId = parseWorkspace(await readJson(request));
  await requireBillingAdmin(env, user, workspaceId);
  if (!env.POLAR_ACCESS_TOKEN) return NOT_CONFIGURED;

  // Admins can read their subscription row (RLS), so this stays as the user.
  const [sub] = await selectAsUser<{ polar_customer_id: string | null }>(env, user, 'subscriptions', {
    select: 'polar_customer_id',
    workspace_id: `eq.${workspaceId}`,
    limit: '1',
  });
  if (!sub?.polar_customer_id) throw new ApiFailure(404, 'not_found', 'This workspace has no subscription to manage yet.');
  const session = await polar<{ customer_portal_url?: unknown }>(env, '/v1/customer-sessions/', { customer_id: sub.polar_customer_id });
  if (typeof session.customer_portal_url !== 'string') throw new ApiFailure(502, 'server', 'Our billing provider did not answer as expected. Please try again.');
  return { configured: true, url: session.customer_portal_url };
}

// ---------------------------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------------------------

/** How far a delivery's timestamp may be from now (Standard Webhooks' recommended tolerance). */
const TOLERANCE_S = 5 * 60;

const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * Standard Webhooks: HMAC-SHA256 over `${id}.${timestamp}.${body}`, base64, in a space-separated
 * `v1,<sig>` list. Polar's SDK uses its secret's UTF-8 bytes as the key, while the spec's
 * `whsec_<base64>` secrets are decoded; a whsec_ secret is tried both ways.
 */
export async function verifyWebhook(secret: string, headers: Headers, payload: string, nowMs = Date.now()): Promise<void> {
  const fail = () => new ApiFailure(401, 'unauthorized', 'Invalid webhook signature.');
  const id = headers.get('webhook-id');
  const timestamp = headers.get('webhook-timestamp');
  const signatures = headers.get('webhook-signature');
  if (!id || !timestamp || !signatures) throw fail();
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(nowMs / 1000 - ts) > TOLERANCE_S) throw fail();

  const keys: Uint8Array[] = [new TextEncoder().encode(secret)];
  if (secret.startsWith('whsec_')) {
    try {
      keys.unshift(fromBase64(secret.slice(6)));
    } catch {
      // Not base64 after all: the UTF-8 key is the only candidate.
    }
  }
  const signed = new TextEncoder().encode(`${id}.${timestamp}.${payload}`);
  const candidates = signatures
    .split(' ')
    .map((part) => part.split(','))
    .filter(([version, sig]) => version === 'v1' && !!sig)
    .flatMap(([, sig]) => {
      try {
        return [fromBase64(sig!)];
      } catch {
        return [];
      }
    });
  for (const raw of keys) {
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    for (const sig of candidates) {
      // subtle.verify compares in constant time.
      if (await crypto.subtle.verify('HMAC', key, sig, signed)) return;
    }
  }
  throw fail();
}

type PolarSubscription = {
  id?: unknown;
  status?: unknown;
  product_id?: unknown;
  product?: { id?: unknown } | null;
  customer_id?: unknown;
  customer?: { id?: unknown; external_id?: unknown } | null;
  metadata?: Record<string, unknown> | null;
  seats?: unknown;
  current_period_end?: unknown;
  cancel_at_period_end?: unknown;
  modified_at?: unknown;
  created_at?: unknown;
};

export type WebhookResult = { received: true; stored: boolean };

/** Polar payloads carry the product and customer objects, so they are bigger than our API bodies. */
const WEBHOOK_MAX_BYTES = 512 * 1024;

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

export async function billingWebhook(request: Request, env: Env): Promise<WebhookResult> {
  if (!env.POLAR_WEBHOOK_SECRET) throw new ApiFailure(503, 'server', 'Billing webhooks are not configured.');
  const payload = await readText(request, WEBHOOK_MAX_BYTES);
  await verifyWebhook(env.POLAR_WEBHOOK_SECRET, request.headers, payload);

  let event: { type?: unknown; data?: PolarSubscription };
  try {
    event = JSON.parse(payload) as typeof event;
  } catch {
    throw bad('The webhook body must be JSON.');
  }
  // Orders, checkouts, customers...: acknowledged so Polar does not retry them.
  if (typeof event.type !== 'string' || !event.type.startsWith('subscription.') || !event.data) return { received: true, stored: false };

  const d = event.data;
  // Prefer the customer's external id: only our own checkout call sets it (metadata is a fallback).
  const workspaceId = str(d.customer?.external_id) ?? str(d.metadata?.workspace_id);
  const plan = planForProduct(env, d.product_id ?? d.product?.id) ?? (d.metadata?.plan === 'pro' || d.metadata?.plan === 'business' ? (d.metadata.plan as PaidPlan) : null);
  const subscriptionId = str(d.id);
  const status = str(d.status);
  if (!workspaceId || !UUID.test(workspaceId) || !plan || !subscriptionId || !status) {
    console.warn(`Polar ${event.type} ignored: no workspace, plan, id or status on subscription ${subscriptionId ?? '?'}`);
    return { received: true, stored: false };
  }

  const stored = await rpcAsService<boolean>(env, 'billing_apply_subscription', {
    p_workspace: workspaceId,
    p_plan: plan,
    p_status: status,
    p_subscription_id: subscriptionId,
    p_customer_id: str(d.customer_id) ?? str(d.customer?.id),
    p_seats: typeof d.seats === 'number' && Number.isInteger(d.seats) ? d.seats : null,
    p_period_end: str(d.current_period_end),
    p_cancel_at_period_end: d.cancel_at_period_end === true,
    p_modified_at: str(d.modified_at) ?? str(d.created_at),
  });
  return { received: true, stored: stored === true };
}
