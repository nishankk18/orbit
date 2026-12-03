import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import { apiRequest, authOk, mockFetch, reply, restTarget, testEnv, TOKEN, USER_EMAIL, USER_ID } from './testing/harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

const LEGACY_KEY = 'eyJhbGciOiJIUzI1NiJ9.service.role';
const env = testEnv({ SUPABASE_SERVICE_ROLE_KEY: LEGACY_KEY });

describe('POST /api/account/delete', () => {
  it('needs the email typed back', async () => {
    const calls = mockFetch({ '/auth/v1/user': authOk });
    const res = await worker.fetch(apiRequest('/api/account/delete', { email: 'someone@else.com' }), env);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'Type your email address exactly to confirm.' });
    expect(calls.map((c) => c.url).filter((u) => u.includes('/rest/'))).toHaveLength(0);
  });

  it('passes on why the database refused (sole owner)', async () => {
    const message = 'You are the only owner of "Acme", which has other people in it. Transfer ownership or delete that workspace first.';
    const calls = mockFetch({
      '/auth/v1/user': authOk,
      '/rest/v1/rpc/prepare_account_deletion': () => reply({ code: 'P0001', message }, 400),
    });
    const res = await worker.fetch(apiRequest('/api/account/delete', { email: ` ${USER_EMAIL.toUpperCase()} ` }), env);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: message, code: 'conflict' });
    expect(calls.some((c) => c.url.includes('/admin/users/'))).toBe(false);
  });

  it('prepares as the user, then deletes the auth user with the service role', async () => {
    const calls = mockFetch({
      '/auth/v1/user': authOk,
      '/rest/v1/rpc/prepare_account_deletion': () => reply({ workspaces_deleted: 1 }),
      [`/auth/v1/admin/users/${USER_ID}`]: () => reply({}),
    });
    const res = await worker.fetch(apiRequest('/api/account/delete', { email: USER_EMAIL }), env);
    expect(await res.json()).toEqual({ deleted: true, workspacesDeleted: 1 });
    const rpc = calls.find((c) => restTarget(c) === 'rpc/prepare_account_deletion')!;
    expect(rpc.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    const del = calls.find((c) => c.url.includes('/admin/users/'))!;
    expect(del.method).toBe('DELETE');
    expect(del.headers.get('apikey')).toBe(LEGACY_KEY);
    expect(del.headers.get('authorization')).toBe(`Bearer ${LEGACY_KEY}`);
    expect(calls.indexOf(rpc)).toBeLessThan(calls.indexOf(del));
  });

  it('changes nothing when the server has no service key', async () => {
    const calls = mockFetch({ '/auth/v1/user': authOk });
    const res = await worker.fetch(apiRequest('/api/account/delete', { email: USER_EMAIL }), testEnv());
    expect(res.status).toBe(503);
    expect(calls.some((c) => c.url.includes('/rest/'))).toBe(false);
  });

  it('needs a session', async () => {
    mockFetch({});
    const res = await worker.fetch(apiRequest('/api/account/delete', { email: USER_EMAIL }, { token: null }), env);
    expect(res.status).toBe(401);
  });
});
