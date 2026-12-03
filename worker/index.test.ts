import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import {
  apiRequest,
  authOk,
  fakeEmail,
  INVITE_TOKEN,
  INVITEE,
  mockFetch,
  reply,
  restParams,
  restTarget,
  testEnv,
  TOKEN,
  USER_EMAIL,
  USER_ID,
  WORKSPACE_ID,
  type Call,
} from './testing/harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

const body = { workspaceId: WORKSPACE_ID, email: INVITEE, token: INVITE_TOKEN };
const inFuture = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();

const preview = (over: Record<string, unknown> = {}) => ({
  workspace_name: 'Acme',
  workspace_color: '#0ea5e9',
  inviter_name: 'Alex Rivera',
  email: INVITEE,
  role: 'member',
  expired: false,
  accepted: false,
  ...over,
});

const inviteRow = (over: Record<string, unknown> = {}) => ({
  id: '33333333-3333-4333-8333-333333333333',
  email: INVITEE,
  role: 'member',
  expires_at: inFuture(14),
  accepted_at: null,
  ...over,
});

/** Supabase with a good session, an admin caller, a pending invite and a matching token. */
function supabase(overrides: Record<string, (call: Call) => Response> = {}) {
  return {
    '/auth/v1/user': authOk,
    '/rest/v1/workspace_members': () => reply([{ role: 'admin', workspace: { name: 'Acme', color: '#6366f1' } }]),
    '/rest/v1/invites': () => reply([inviteRow()]),
    '/rest/v1/rpc/invite_preview': () => reply(preview()),
    ...overrides,
  };
}

const send = (env = testEnv()) => worker.fetch(apiRequest('/api/invites/email', body), env);
/** Without an EMAIL binding the route logs the invite instead; keep that out of the test output. */
const quiet = () => vi.spyOn(console, 'log').mockImplementation(() => {});
const errorOf = async (response: Response) => (await response.json()) as { error: string; code: string };

describe('routing', () => {
  it('serves everything outside /api from the static assets', async () => {
    const calls = mockFetch({});
    const env = testEnv();
    const response = await worker.fetch(new Request('https://app.orbit.test/w/acme/list/123'), env);
    expect(await response.text()).toContain('Orbit');
    expect(env.ASSETS.fetch).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(0);
  });

  it('reports the version and that email is off by default', async () => {
    const response = await worker.fetch(apiRequest('/api/health'), testEnv());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok', version: 'dev', email: false });
  });

  it('reports email as configured only with both the binding and a sender', async () => {
    const version = { id: 'v-123', tag: '', timestamp: '2026-10-08T00:00:00Z' };
    const full = testEnv({ EMAIL: fakeEmail().binding, EMAIL_FROM: 'Orbit <invites@orbit.test>', CF_VERSION_METADATA: version });
    expect(await (await worker.fetch(apiRequest('/api/health'), full)).json()).toEqual({ status: 'ok', version: 'v-123', email: true });
    const noSender = testEnv({ EMAIL: fakeEmail().binding });
    expect(((await (await worker.fetch(apiRequest('/api/health'), noSender)).json()) as { email: boolean }).email).toBe(false);
    const badSender = testEnv({ EMAIL: fakeEmail().binding, EMAIL_FROM: 'not an address' });
    expect(((await (await worker.fetch(apiRequest('/api/health'), badSender)).json()) as { email: boolean }).email).toBe(false);
  });

  it('answers unknown endpoints, preflights and wrong methods with the error shape', async () => {
    const env = testEnv();
    const missing = await worker.fetch(apiRequest('/api/nope'), env);
    expect(missing.status).toBe(404);
    expect(await errorOf(missing)).toMatchObject({ code: 'not_found' });

    const preflight = await worker.fetch(apiRequest('/api/invites/email', undefined, { method: 'OPTIONS' }), env);
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('allow')).toContain('POST');

    const wrong = await worker.fetch(apiRequest('/api/invites/email'), env);
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get('allow')).toContain('POST');
    expect(await errorOf(wrong)).toMatchObject({ code: 'bad_request' });

    const trailing = await worker.fetch(apiRequest('/api/health/'), env);
    expect(trailing.status).toBe(200);

    const head = await worker.fetch(apiRequest('/api/health', undefined, { method: 'HEAD' }), env);
    expect(head.status).toBe(200);
  });
});

describe('POST /api/invites/email: authentication', () => {
  it('rejects a request without a session before touching Supabase', async () => {
    const calls = mockFetch({});
    const response = await worker.fetch(apiRequest('/api/invites/email', body, { token: null }), testEnv());
    expect(response.status).toBe(401);
    expect(await errorOf(response)).toEqual({ error: 'Sign in to continue.', code: 'unauthorized' });
    expect(calls).toHaveLength(0);
  });

  it('rejects a session Supabase does not accept', async () => {
    const calls = mockFetch(supabase());
    const response = await worker.fetch(apiRequest('/api/invites/email', body, { token: 'stale' }), testEnv());
    expect(response.status).toBe(401);
    expect((await errorOf(response)).code).toBe('unauthorized');
    expect(calls.map((c) => c.url)).toEqual(['https://db.example.supabase.co/auth/v1/user']);
  });

  it('answers 503 when Supabase Auth cannot be reached', async () => {
    mockFetch({
      '/auth/v1/user': () => {
        throw new TypeError('network down');
      },
    });
    const response = await send();
    expect(response.status).toBe(503);
    expect((await errorOf(response)).code).toBe('server');
  });

  it('maps a session that expires mid-request to 401', async () => {
    mockFetch(supabase({ '/rest/v1/workspace_members': () => reply({ code: 'PGRST301', message: 'JWT expired' }, 401) }));
    const response = await send();
    expect(response.status).toBe(401);
    expect((await errorOf(response)).code).toBe('unauthorized');
  });
});

describe('POST /api/invites/email: request bodies', () => {
  it('rejects invalid JSON, oversized bodies and malformed fields', async () => {
    mockFetch(supabase());
    const invalid = await worker.fetch(apiRequest('/api/invites/email', '{not json'), testEnv());
    expect(invalid.status).toBe(400);

    const huge = await worker.fetch(apiRequest('/api/invites/email', { ...body, pad: 'x'.repeat(20 * 1024) }), testEnv());
    expect(huge.status).toBe(413);

    for (const bad of [
      { ...body, workspaceId: 'acme' },
      { ...body, email: 'not-an-email' },
      { ...body, email: `${'a'.repeat(250)}@example.com` },
      // One plain mailbox only: no display names, lists, routes or quoted parts.
      { ...body, email: '<evil@example.com>' },
      { ...body, email: 'a,b@example.com' },
      { ...body, email: 'a;b@example.com' },
      { ...body, email: '"a"@example.com' },
      { ...body, email: 'a@[127.0.0.1]' },
      { ...body, email: 'a@example.com\r\nBcc: x@evil.test' },
      { ...body, token: 'short' },
      { ...body, token: `${INVITE_TOKEN}"><script>` },
      [body],
    ]) {
      const response = await worker.fetch(apiRequest('/api/invites/email', bad), testEnv());
      expect(response.status).toBe(400);
      expect((await errorOf(response)).code).toBe('bad_request');
    }
  });

  it('refuses a body that declares more than the cap without reading it', async () => {
    mockFetch(supabase());
    const request = new Request('https://app.orbit.test/api/invites/email', {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}`, 'content-length': String(1024 * 1024) },
      body: JSON.stringify(body),
    });
    const response = await worker.fetch(request, testEnv());
    expect(response.status).toBe(413);
    expect(request.bodyUsed).toBe(false);
  });

  it('stops reading a chunked body at the cap instead of buffering all of it', async () => {
    mockFetch(supabase());
    const chunk = new TextEncoder().encode('x'.repeat(4096));
    let pulled = 0;
    // An endless upload with no Content-Length: only counting while streaming can refuse it.
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(chunk);
      },
    });
    const request = new Request('https://app.orbit.test/api/invites/email', {
      method: 'POST',
      headers: { authorization: `Bearer ${TOKEN}` },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const response = await worker.fetch(request, testEnv());
    expect(response.status).toBe(413);
    expect(pulled).toBeLessThan(10);
  });
});

describe('POST /api/invites/email: verification', () => {
  it('reads everything as the user, with their token and the publishable key', async () => {
    const calls = mockFetch(supabase());
    const email = fakeEmail();
    await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'Orbit <invites@orbit.test>' }));

    const rest = calls.filter((c) => c.url.includes('/rest/v1/'));
    expect(rest.map(restTarget).sort()).toEqual(['invites', 'rpc/invite_preview', 'workspace_members']);
    for (const call of rest) {
      expect(call.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
      expect(call.headers.get('apikey')).toBe('sb_publishable_test');
    }

    const member = restParams(rest.find((c) => restTarget(c) === 'workspace_members')!);
    expect(member.get('workspace_id')).toBe(`eq.${WORKSPACE_ID}`);
    expect(member.get('user_id')).toBe(`eq.${USER_ID}`);

    const invites = restParams(rest.find((c) => restTarget(c) === 'invites')!);
    expect(invites.get('workspace_id')).toBe(`eq.${WORKSPACE_ID}`);
    expect(invites.get('email')).toBe(`eq.${INVITEE}`);
    expect(invites.get('accepted_at')).toBe('is.null');

    expect(rest.find((c) => restTarget(c) === 'rpc/invite_preview')?.body).toEqual({ p_token: INVITE_TOKEN });
  });

  it.each([
    ['a member', [{ role: 'member', workspace: { name: 'Acme', color: null } }]],
    ['a guest', [{ role: 'guest', workspace: { name: 'Acme', color: null } }]],
    ['someone outside the workspace', []],
  ])('refuses %s and never looks up the invite or sends', async (_who, rows) => {
    const calls = mockFetch(supabase({ '/rest/v1/workspace_members': () => reply(rows) }));
    const email = fakeEmail();
    const response = await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'invites@orbit.test' }));
    expect(response.status).toBe(403);
    expect((await errorOf(response)).code).toBe('forbidden');
    expect(calls.some((c) => restTarget(c) === 'invites' || restTarget(c) === 'rpc/invite_preview')).toBe(false);
    expect(email.send).not.toHaveBeenCalled();
  });

  it('lets an owner send', async () => {
    quiet();
    mockFetch(supabase({ '/rest/v1/workspace_members': () => reply([{ role: 'owner', workspace: { name: 'Acme', color: null } }]) }));
    const response = await send();
    expect(response.status).toBe(200);
  });

  it('answers 404 when there is no pending invite for that address', async () => {
    mockFetch(supabase({ '/rest/v1/invites': () => reply([]) }));
    const email = fakeEmail();
    const response = await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'invites@orbit.test' }));
    expect(response.status).toBe(404);
    expect((await errorOf(response)).code).toBe('not_found');
    expect(email.send).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown token', null],
    ['a token for another address', preview({ email: 'someone@else.com' })],
    ['a token for another workspace', preview({ workspace_name: 'Other Co' })],
    ['a token for another workspace with the same name', preview({ workspace_id: '44444444-4444-4444-8444-444444444444' })],
    ['a token with another role', preview({ role: 'admin' })],
  ])('refuses %s', async (_what, answer) => {
    mockFetch(supabase({ '/rest/v1/rpc/invite_preview': () => reply(answer) }));
    const email = fakeEmail();
    const response = await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'invites@orbit.test' }));
    expect(response.status).toBe(404);
    expect((await errorOf(response)).code).toBe('not_found');
    expect(email.send).not.toHaveBeenCalled();
  });

  it('accepts a token whose preview carries the matching workspace id', async () => {
    quiet();
    mockFetch(supabase({ '/rest/v1/rpc/invite_preview': () => reply(preview({ workspace_id: WORKSPACE_ID, workspace_name: 'Renamed' })) }));
    expect((await send()).status).toBe(200);
  });

  it('refuses accepted and expired invites', async () => {
    mockFetch(supabase({ '/rest/v1/rpc/invite_preview': () => reply(preview({ accepted: true })) }));
    const accepted = await send();
    expect(accepted.status).toBe(409);
    expect((await errorOf(accepted)).code).toBe('conflict');

    mockFetch(supabase({ '/rest/v1/rpc/invite_preview': () => reply(preview({ expired: true })) }));
    expect((await send()).status).toBe(410);

    mockFetch(supabase({ '/rest/v1/invites': () => reply([inviteRow({ expires_at: inFuture(-1) })]) }));
    const expired = await send();
    expect(expired.status).toBe(410);
    expect((await errorOf(expired)).code).toBe('expired');
  });

  it('turns a database failure into a generic error without leaking the query', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockFetch(supabase({ '/rest/v1/invites': () => reply({ code: 'XX000', message: 'boom' }, 500) }));
    const response = await send();
    expect(response.status).toBe(502);
    expect((await errorOf(response)).code).toBe('server');
    expect(log.mock.calls.flat().join(' ')).not.toContain(INVITEE);
  });
});

describe('POST /api/invites/email: sending', () => {
  it('sends the invite through the Email Sending binding', async () => {
    mockFetch(supabase());
    const email = fakeEmail(async () => ({ messageId: 'msg-42' }));
    const response = await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'Orbit <invites@orbit.test>' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: true, messageId: 'msg-42' });

    expect(email.send).toHaveBeenCalledTimes(1);
    const message = email.send.mock.calls[0][0] as EmailMessageBuilder;
    expect(message.to).toBe(INVITEE);
    expect(message.from).toEqual({ email: 'invites@orbit.test', name: 'Orbit' });
    expect(message.replyTo).toBe(USER_EMAIL);
    expect(message.subject).toBe('Alex Rivera invited you to Acme on Orbit');
    const link = `https://app.orbit.test/invite/${INVITE_TOKEN}`;
    expect(message.html).toContain(`href="${link}"`);
    expect(message.html).toContain('#0ea5e9');
    expect(message.text).toContain(link);
    expect(message.text).toContain('a member');
    expect(message.text).toContain('expires in 14 days');
  });

  it('falls back to the caller when the invite has no inviter name', async () => {
    mockFetch(supabase({ '/rest/v1/rpc/invite_preview': () => reply(preview({ inviter_name: null })) }));
    const email = fakeEmail();
    await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'invites@orbit.test' }));
    expect((email.send.mock.calls[0][0] as EmailMessageBuilder).subject).toBe('alex invited you to Acme on Orbit');
  });

  it('escapes names in the HTML and keeps them on one line in the subject', async () => {
    mockFetch(
      supabase({
        '/rest/v1/workspace_members': () => reply([{ role: 'admin', workspace: { name: '<img src=x onerror=alert(1)>', color: null } }]),
        '/rest/v1/rpc/invite_preview': () =>
          reply(preview({ workspace_name: '<img src=x onerror=alert(1)>', inviter_name: 'Eve "the admin" & co\r\nBcc: x@evil.test' })),
      }),
    );
    const email = fakeEmail();
    await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'invites@orbit.test' }));
    const message = email.send.mock.calls[0][0] as EmailMessageBuilder;
    expect(message.html).not.toContain('<img');
    expect(message.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(message.html).toContain('Eve &quot;the admin&quot; &amp; co Bcc: x@evil.test');
    expect(message.subject).not.toMatch(/[\r\n]/);
  });

  it('logs and reports not_configured without the binding', async () => {
    mockFetch(supabase());
    const log = quiet();
    const response = await send(testEnv({ EMAIL_FROM: 'Orbit <invites@orbit.test>' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: false, reason: 'not_configured' });
    expect(log).toHaveBeenCalledTimes(1);
    // A production log never carries the link (it is as good as a password) or the address.
    expect(JSON.stringify(log.mock.calls[0])).not.toContain(INVITE_TOKEN);
    expect(JSON.stringify(log.mock.calls[0])).not.toContain(INVITEE);
  });

  it('logs the link when running locally, so invites can be tested without email', async () => {
    mockFetch(supabase());
    const log = quiet();
    const email = fakeEmail();
    const response = await send(testEnv({ EMAIL: email.binding, APP_ORIGIN: 'http://127.0.0.1:5173' }));
    expect(await response.json()).toEqual({ sent: false, reason: 'not_configured' });
    expect(email.send).not.toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls[0])).toContain(`http://127.0.0.1:5173/invite/${INVITE_TOKEN}`);
    expect(JSON.stringify(log.mock.calls[0])).toContain(INVITEE);
  });

  it('matches addresses without regard to case and mails the one the invite stores', async () => {
    mockFetch(
      supabase({
        '/rest/v1/invites': () => reply([inviteRow({ email: 'Sam@Example.com' })]),
        '/rest/v1/rpc/invite_preview': () => reply(preview({ email: 'SAM@EXAMPLE.COM' })),
      }),
    );
    const email = fakeEmail();
    const response = await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'invites@orbit.test' }));
    expect(response.status).toBe(200);
    expect((email.send.mock.calls[0][0] as EmailMessageBuilder).to).toBe('Sam@Example.com');
  });

  it.each([
    ['E_RECIPIENT_SUPPRESSED', 422, 'undeliverable', null],
    ['E_RECIPIENT_NOT_ALLOWED', 422, 'undeliverable', null],
    ['E_VALIDATION_ERROR', 422, 'undeliverable', null],
    ['E_RATE_LIMIT_EXCEEDED', 429, 'rate_limited', '60'],
    // The daily quota resets on Cloudflare's schedule; promising a minute would be a lie.
    ['E_DAILY_LIMIT_EXCEEDED', 429, 'rate_limited', null],
    ['E_INTERNAL_SERVER_ERROR', 502, 'email_failed', null],
  ])('maps a binding error %s to %i/%s', async (code, status, apiCode, retryAfter) => {
    mockFetch(supabase());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const email = fakeEmail(async () => {
      throw Object.assign(new Error('nope'), { code });
    });
    const response = await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'invites@orbit.test' }));
    expect(response.status).toBe(status);
    expect((await errorOf(response)).code).toBe(apiCode);
    expect(response.headers.get('retry-after')).toBe(retryAfter);
  });

  it('logs a delivery failure without the addresses the provider quoted', async () => {
    mockFetch(supabase());
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const email = fakeEmail(async () => {
      throw Object.assign(new Error(`SMTP 550 from invites@orbit.test to <${INVITEE}>: mailbox unavailable`), { code: 'E_DELIVERY_FAILED' });
    });
    const response = await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'invites@orbit.test' }));
    expect(response.status).toBe(502);
    const logged = log.mock.calls.flat().join(' ');
    expect(logged).toContain('E_DELIVERY_FAILED');
    expect(logged).toContain('mailbox unavailable');
    expect(logged).not.toContain(INVITEE);
  });

  it('treats a sender domain that is not onboarded as not configured', async () => {
    mockFetch(supabase());
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const email = fakeEmail(async () => {
      throw Object.assign(new Error('sender not verified'), { code: 'E_SENDER_NOT_VERIFIED' });
    });
    const response = await send(testEnv({ EMAIL: email.binding, EMAIL_FROM: 'invites@orbit.test' }));
    expect(await response.json()).toEqual({ sent: false, reason: 'not_configured' });
    expect(log).toHaveBeenCalled();
  });

  it('rate limits per user before looking anything up', async () => {
    const calls = mockFetch(supabase());
    const limit = vi.fn(async () => ({ success: false }));
    const response = await send(testEnv({ INVITE_EMAIL_LIMITER: { limit } }));
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
    expect((await errorOf(response)).code).toBe('rate_limited');
    expect(limit).toHaveBeenCalledWith({ key: `invite-email:${USER_ID}` });
    expect(calls.some((c) => c.url.includes('/rest/v1/'))).toBe(false);
  });

  it('keeps sending when the rate limiter itself fails', async () => {
    quiet();
    mockFetch(supabase());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const limit = vi.fn(async (): Promise<RateLimitOutcome> => {
      throw new Error('limiter down');
    });
    const response = await send(testEnv({ INVITE_EMAIL_LIMITER: { limit } }));
    expect(response.status).toBe(200);
  });
});
