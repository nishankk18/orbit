import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import { verifyWebhook } from './billing';
import { apiRequest, authOk, mockFetch, reply, restTarget, testEnv, USER_EMAIL, WORKSPACE_ID } from './testing/harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

const SECRET = 'polar_whs_test_secret';
const SERVICE_KEY = 'sb_secret_test';
const polarEnv = testEnv({
  POLAR_ACCESS_TOKEN: 'polar_oat_test',
  POLAR_PRODUCT_PRO: 'prod-pro',
  POLAR_PRODUCT_BUSINESS: 'prod-biz',
  POLAR_WEBHOOK_SECRET: SECRET,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
});

const member = (role: string) => () => reply([{ role, workspace: { slug: 'acme' } }]);

async function sign(secret: Uint8Array, id: string, ts: number, body: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  return btoa(String.fromCharCode(...mac));
}

async function webhookRequest(event: unknown, opts: { secret?: string; ts?: number } = {}): Promise<Request> {
  const body = JSON.stringify(event);
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const sig = await sign(new TextEncoder().encode(opts.secret ?? SECRET), 'msg_1', ts, body);
  return new Request('https://app.orbit.test/api/billing/webhook', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'webhook-id': 'msg_1', 'webhook-timestamp': String(ts), 'webhook-signature': `v1,bm90IGl0 v1,${sig}` },
    body,
  });
}

const subscriptionEvent = (over: Record<string, unknown> = {}) => ({
  type: 'subscription.active',
  data: {
    id: 'sub_123',
    status: 'active',
    product_id: 'prod-pro',
    customer_id: 'cus_9',
    seats: 4,
    current_period_end: '2026-12-17T00:00:00Z',
    cancel_at_period_end: false,
    modified_at: '2026-11-17T10:00:00Z',
    metadata: { workspace_id: WORKSPACE_ID, plan: 'pro' },
    ...over,
  },
});

describe('POST /api/billing/checkout', () => {
  it('says billing is not configured without a Polar token', async () => {
    mockFetch({ '/auth/v1/user': authOk, '/rest/v1/workspace_members': member('owner') });
    const res = await worker.fetch(apiRequest('/api/billing/checkout', { workspaceId: WORKSPACE_ID, plan: 'pro' }), testEnv());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ configured: false, message: expect.stringMatching(/not set up/) });
  });

  it('refuses members who are not owners or admins', async () => {
    mockFetch({ '/auth/v1/user': authOk, '/rest/v1/workspace_members': member('member') });
    const res = await worker.fetch(apiRequest('/api/billing/checkout', { workspaceId: WORKSPACE_ID, plan: 'pro' }), polarEnv);
    expect(res.status).toBe(403);
  });

  it('rejects an unknown plan', async () => {
    mockFetch({ '/auth/v1/user': authOk });
    const res = await worker.fetch(apiRequest('/api/billing/checkout', { workspaceId: WORKSPACE_ID, plan: 'free' }), polarEnv);
    expect(res.status).toBe(400);
  });

  it('creates a Polar checkout for the workspace', async () => {
    const calls = mockFetch({
      '/auth/v1/user': authOk,
      '/rest/v1/workspace_members': member('admin'),
      '/rest/v1/subscriptions': () => reply([]),
      'api.polar.sh/v1/checkouts/': () => reply({ id: 'chk_1', url: 'https://polar.sh/checkout/chk_1' }, 201),
    });
    const res = await worker.fetch(apiRequest('/api/billing/checkout', { workspaceId: WORKSPACE_ID, plan: 'business' }), polarEnv);
    expect(await res.json()).toEqual({ configured: true, url: 'https://polar.sh/checkout/chk_1' });
    const polar = calls.find((c) => c.url.includes('polar.sh'))!;
    expect(polar.headers.get('authorization')).toBe('Bearer polar_oat_test');
    expect(polar.body).toEqual({
      products: ['prod-biz'],
      success_url: 'https://app.orbit.test/w/acme/settings/billing?checkout=success',
      external_customer_id: WORKSPACE_ID,
      customer_email: USER_EMAIL,
      metadata: { workspace_id: WORKSPACE_ID, plan: 'business' },
    });
  });

  it('uses the sandbox API when asked', async () => {
    const calls = mockFetch({
      '/auth/v1/user': authOk,
      '/rest/v1/workspace_members': member('owner'),
      '/rest/v1/subscriptions': () => reply([{ status: 'canceled' }]),
      'sandbox-api.polar.sh/v1/checkouts/': () => reply({ url: 'https://sandbox.polar.sh/c' }),
    });
    await worker.fetch(apiRequest('/api/billing/checkout', { workspaceId: WORKSPACE_ID, plan: 'pro' }), { ...polarEnv, POLAR_SERVER: 'sandbox' });
    expect(calls.some((c) => c.url.startsWith('https://sandbox-api.polar.sh/'))).toBe(true);
  });
  it('refuses a second checkout while a paid subscription is live', async () => {
    const calls = mockFetch({
      '/auth/v1/user': authOk,
      '/rest/v1/workspace_members': member('owner'),
      '/rest/v1/subscriptions': () => reply([{ status: 'active' }]),
    });
    const res = await worker.fetch(apiRequest('/api/billing/checkout', { workspaceId: WORKSPACE_ID, plan: 'business' }), polarEnv);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: expect.stringMatching(/Manage billing/) });
    expect(calls.some((c) => c.url.includes('polar.sh'))).toBe(false);
  });
});

describe('POST /api/billing/portal', () => {
  it('opens the customer portal for the stored customer', async () => {
    const calls = mockFetch({
      '/auth/v1/user': authOk,
      '/rest/v1/workspace_members': member('owner'),
      '/rest/v1/subscriptions': () => reply([{ polar_customer_id: 'cus_9' }]),
      '/v1/customer-sessions/': () => reply({ customer_portal_url: 'https://polar.sh/portal/x' }),
    });
    const res = await worker.fetch(apiRequest('/api/billing/portal', { workspaceId: WORKSPACE_ID }), polarEnv);
    expect(await res.json()).toEqual({ configured: true, url: 'https://polar.sh/portal/x' });
    expect(calls.find((c) => c.url.includes('customer-sessions'))!.body).toEqual({ customer_id: 'cus_9' });
  });

  it('says so when there is no subscription yet', async () => {
    mockFetch({ '/auth/v1/user': authOk, '/rest/v1/workspace_members': member('owner'), '/rest/v1/subscriptions': () => reply([]) });
    const res = await worker.fetch(apiRequest('/api/billing/portal', { workspaceId: WORKSPACE_ID }), polarEnv);
    expect(res.status).toBe(404);
  });
});

describe('POST /api/billing/webhook', () => {
  it('stores a verified subscription event with the service role', async () => {
    const calls = mockFetch({ '/rest/v1/rpc/billing_apply_subscription': () => reply(true) });
    const res = await worker.fetch(await webhookRequest(subscriptionEvent()), polarEnv);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, stored: true });
    const [call] = calls;
    expect(restTarget(call!)).toBe('rpc/billing_apply_subscription');
    expect(call!.headers.get('apikey')).toBe(SERVICE_KEY);
    // A new-style secret key is not a JWT, so it is not sent as a bearer token.
    expect(call!.headers.get('authorization')).toBeNull();
    expect(call!.body).toEqual({
      p_workspace: WORKSPACE_ID,
      p_plan: 'pro',
      p_status: 'active',
      p_subscription_id: 'sub_123',
      p_customer_id: 'cus_9',
      p_seats: 4,
      p_period_end: '2026-12-17T00:00:00Z',
      p_cancel_at_period_end: false,
      p_modified_at: '2026-11-17T10:00:00Z',
    });
  });

  it('maps the plan from the product, so a plan change in the portal is seen', async () => {
    const calls = mockFetch({ '/rest/v1/rpc/billing_apply_subscription': () => reply(true) });
    await worker.fetch(await webhookRequest(subscriptionEvent({ product_id: 'prod-biz' })), polarEnv);
    expect((calls[0]!.body as { p_plan: string }).p_plan).toBe('business');
  });

  it('rejects a wrong signature', async () => {
    const calls = mockFetch({});
    const res = await worker.fetch(await webhookRequest(subscriptionEvent(), { secret: 'someone-else' }), polarEnv);
    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('rejects an old delivery (replay)', async () => {
    mockFetch({});
    const res = await worker.fetch(await webhookRequest(subscriptionEvent(), { ts: Math.floor(Date.now() / 1000) - 3600 }), polarEnv);
    expect(res.status).toBe(401);
  });

  it('acknowledges other events without storing anything', async () => {
    const calls = mockFetch({});
    const res = await worker.fetch(await webhookRequest({ type: 'order.created', data: { id: 'ord_1' } }), polarEnv);
    expect(await res.json()).toEqual({ received: true, stored: false });
    expect(calls).toHaveLength(0);
  });

  it('answers 503 when no webhook secret is set', async () => {
    mockFetch({});
    const res = await worker.fetch(await webhookRequest(subscriptionEvent()), testEnv());
    expect(res.status).toBe(503);
  });
});

describe('verifyWebhook', () => {
  it('accepts a spec-style whsec_ secret decoded from base64', async () => {
    const raw = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const secret = `whsec_${btoa(String.fromCharCode(...raw))}`;
    const ts = 1_800_000_000;
    const sig = await sign(raw, 'msg_2', ts, '{}');
    const headers = new Headers({ 'webhook-id': 'msg_2', 'webhook-timestamp': String(ts), 'webhook-signature': `v1,${sig}` });
    await expect(verifyWebhook(secret, headers, '{}', ts * 1000)).resolves.toBeUndefined();
    await expect(verifyWebhook(secret, headers, '{"x":1}', ts * 1000)).rejects.toMatchObject({ status: 401 });
  });

  it('needs all three headers', async () => {
    await expect(verifyWebhook(SECRET, new Headers({ 'webhook-id': 'x' }), '{}')).rejects.toMatchObject({ status: 401 });
  });
});
