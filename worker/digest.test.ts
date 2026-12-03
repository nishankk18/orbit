import { afterEach, describe, expect, it, vi } from 'vitest';
import { composeDigestEmail, runDigest, type DigestItem } from './digest';
import worker from './index';
import { fakeEmail, mockFetch, reply, restTarget, testEnv, USER_ID, WORKSPACE_ID } from './testing/harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const TOKEN = `${USER_ID}.${WORKSPACE_ID}.${'ab'.repeat(32)}`;

const item = (over: Partial<DigestItem> = {}): DigestItem => ({
  email: 'sam@example.com',
  name: 'Sam Lee',
  timezone: 'America/New_York',
  today: '2026-11-17',
  workspace: { name: 'Acme', slug: 'acme', color: '#0ea5e9' },
  unsubscribe: TOKEN,
  mentions: { items: [{ ref: 'ORB-7', title: 'Launch plan', kind: 'mention', actor: 'Alex', excerpt: 'Can you <b>check</b> this?' }], total: 1 },
  due_today: { items: [{ ref: 'ORB-8', title: 'Ship it', due_at: '2026-11-17T20:00:00+00:00', due_all_day: false }], total: 1 },
  overdue: { items: [{ ref: 'ORB-3', title: 'Old thing', due_at: '2026-11-12T00:00:00+00:00', due_all_day: true }], total: 4 },
  assigned: { items: [], total: 0 },
  ...over,
});

const env = (over = {}) => testEnv({ DIGEST_KEY: 'k'.repeat(64), EMAIL_FROM: 'Orbit <digest@orbit.test>', ...over });

describe('composeDigestEmail', () => {
  it('summarises the day in the subject and lists each section with links', () => {
    const m = composeDigestEmail(item(), 'https://app.orbit.test/');
    expect(m.subject).toBe('Acme today: 4 overdue, 1 due today, 1 mention');
    expect(m.html).toContain('href="https://app.orbit.test/w/acme/t/ORB-8"');
    expect(m.html).toContain('3:00 PM');
    expect(m.html).toContain('was due Nov 12');
    expect(m.html).toContain('and 3 more');
    expect(m.html).not.toContain('Newly assigned');
    expect(m.text).toContain(`Unsubscribe: https://app.orbit.test/api/digest/unsubscribe?token=${TOKEN}`);
  });

  it('escapes what people wrote', () => {
    const m = composeDigestEmail(item({ workspace: { name: '<script>', slug: 'acme', color: 'red;x' } }), 'https://app.orbit.test');
    expect(m.html).not.toContain('<b>check</b>');
    expect(m.html).toContain('&lt;b&gt;check&lt;/b&gt;');
    expect(m.html).not.toContain('<script>');
    expect(m.html).not.toContain('red;x');
  });
});

describe('runDigest', () => {
  it('sends one email per person, with an unsubscribe header, until the database has no more', async () => {
    const email = fakeEmail();
    let calls = 0;
    const fetched = mockFetch({
      'rpc/digest_batch': () => reply(++calls === 1 ? { items: [item(), item({ email: 'jo@example.com' })], more: true } : { items: [], more: false }),
    });
    const result = await runDigest(env({ EMAIL: email.binding }));
    expect(result).toEqual({ sent: 2, failed: 0 });
    expect(fetched).toHaveLength(2);
    expect(restTarget(fetched[0]!)).toBe('rpc/digest_batch');
    expect(fetched[0]!.body).toMatchObject({ p_key: 'k'.repeat(64) });
    // Anon: the publishable key, no user token.
    expect(fetched[0]!.headers.get('authorization')).toBeNull();
    expect(email.send).toHaveBeenCalledTimes(2);
    const sent = email.send.mock.calls[0]![0] as { to: string; headers: Record<string, string> };
    expect(sent.to).toBe('sam@example.com');
    expect(sent.headers['List-Unsubscribe']).toBe(`<https://app.orbit.test/api/digest/unsubscribe?token=${TOKEN}>`);
    expect(sent.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  });

  it('asks the database for nobody when email or the key is missing (asking marks people done)', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetched = mockFetch({});
    expect(await runDigest(env({ EMAIL: undefined }))).toMatchObject({ skipped: 'not_configured' });
    expect(await runDigest(env({ EMAIL: fakeEmail().binding, DIGEST_KEY: undefined }))).toMatchObject({ skipped: 'not_configured' });
    expect(fetched).toHaveLength(0);
  });

  it('stops when the sender cannot send at all, and logs no addresses', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const email = fakeEmail(async () => {
      throw Object.assign(new Error('sam@example.com: domain not verified'), { code: 'E_SENDER_NOT_VERIFIED' });
    });
    mockFetch({ 'rpc/digest_batch': () => reply({ items: [item(), item()], more: false }) });
    expect(await runDigest(env({ EMAIL: email.binding }))).toEqual({ sent: 0, failed: 1 });
    expect(JSON.stringify(error.mock.calls)).not.toContain('@');
  });

  it('runs from the Cron Trigger', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const email = fakeEmail();
    mockFetch({ 'rpc/digest_batch': () => reply({ items: [item()], more: false }) });
    const waits: Promise<unknown>[] = [];
    await worker.scheduled!({} as ScheduledController, env({ EMAIL: email.binding }), { waitUntil: (p: Promise<unknown>) => waits.push(p) } as unknown as ExecutionContext);
    await Promise.all(waits);
    expect(email.send).toHaveBeenCalledTimes(1);
  });
});

describe('/api/digest/unsubscribe', () => {
  const visit = (token: string, method = 'GET') => worker.fetch(new Request(`https://app.orbit.test/api/digest/unsubscribe?token=${encodeURIComponent(token)}`, { method }), env());

  it('a visit (GET) only asks to confirm, so link scanners change nothing', async () => {
    const fetched = mockFetch({});
    const res = await visit(TOKEN);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<form method="post">');
    expect(html).toContain('Unsubscribe from the daily digest?');
    expect(fetched).toHaveLength(0);
  });

  it('turns the digest off on POST (the confirm button or one-click) with a signed token, no sign-in needed', async () => {
    const fetched = mockFetch({ 'rpc/digest_unsubscribe': () => reply(true) });
    const res = await visit(TOKEN, 'POST');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await res.text()).toContain('You’re unsubscribed');
    expect(fetched[0]!.body).toEqual({ p_token: TOKEN });
  });

  it('refuses a token the database does not recognise', async () => {
    mockFetch({ 'rpc/digest_unsubscribe': () => reply(false) });
    expect((await visit(TOKEN, 'POST')).status).toBe(400);
  });

  it('never asks the database about a malformed token', async () => {
    const fetched = mockFetch({});
    expect((await visit('nope')).status).toBe(400);
    expect((await visit('nope', 'POST')).status).toBe(400);
    expect(fetched).toHaveLength(0);
  });

  it('ignores link checkers probing with HEAD', async () => {
    const fetched = mockFetch({});
    expect((await visit(TOKEN, 'HEAD')).status).toBe(200);
    expect(fetched).toHaveLength(0);
  });

  it('says so when the database is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockFetch({ 'rpc/digest_unsubscribe': () => reply({ message: 'down' }, 503) });
    expect((await visit(TOKEN, 'POST')).status).toBe(503);
  });
});
