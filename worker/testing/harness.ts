/**
 * Test plumbing: an Env with fake bindings and a global fetch stub that records every outgoing call
 * (Supabase Auth and PostgREST) and answers from a route table, so no test touches the network.
 */
import { vi } from 'vitest';
import type { Env } from '../http';

export const SUPABASE_URL = 'https://db.example.supabase.co';
export const TOKEN = 'user-access-token';
export const USER_ID = '11111111-1111-4111-8111-111111111111';
export const USER_EMAIL = 'alex@orbit.test';
export const WORKSPACE_ID = '22222222-2222-4222-8222-222222222222';
export const INVITE_TOKEN = 'a3f1c9e07b2d4c6e8f0a1b2c3d4e5f60718293a4b5c6d7e8';
export const INVITEE = 'sam@example.com';

export type SentEmail = Parameters<SendEmail['send']>[0];

/** An Email Sending binding that records what it was asked to send. */
export function fakeEmail(impl: (message: SentEmail) => Promise<EmailSendResult> = async () => ({ messageId: 'msg-1' })) {
  const send = vi.fn(impl);
  return { binding: { send } as unknown as SendEmail, send };
}

export function testEnv(overrides: Partial<Env> = {}): Env {
  return {
    ASSETS: { fetch: vi.fn(async () => new Response('<!doctype html><title>Orbit</title>', { headers: { 'content-type': 'text/html' } })) },
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
    APP_ORIGIN: 'https://app.orbit.test',
    ...overrides,
  };
}

export type Call = { url: string; method: string; headers: Headers; body: unknown };
type Route = (call: Call) => Response | Promise<Response>;

export const reply = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A Supabase session check that accepts TOKEN and nothing else. */
export const authOk: Route = (call) =>
  call.headers.get('authorization') === `Bearer ${TOKEN}` ? reply({ id: USER_ID, email: USER_EMAIL }) : reply({ msg: 'invalid JWT' }, 401);

/**
 * Stubs global fetch. Routes are matched by substring of the URL, first match wins; an unmatched
 * call fails the test loudly instead of silently returning something.
 */
export function mockFetch(routes: Record<string, Route>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const raw = typeof init?.body === 'string' ? init.body : undefined;
      let body: unknown = raw;
      try {
        body = raw ? JSON.parse(raw) : undefined;
      } catch {
        // Not JSON; keep the text.
      }
      const call: Call = { url, method: init?.method ?? 'GET', headers: new Headers(init?.headers), body };
      calls.push(call);
      const key = Object.keys(routes).find((k) => url.includes(k));
      if (!key) throw new Error(`Unexpected fetch: ${call.method} ${url}`);
      return routes[key](call);
    }),
  );
  return calls;
}

export function apiRequest(path: string, body?: unknown, init: { method?: string; token?: string | null } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (init.token !== null) headers.authorization = `Bearer ${init.token ?? TOKEN}`;
  return new Request(`https://app.orbit.test${path}`, {
    method: init.method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

/** The PostgREST table or RPC a call went to: `workspace_members`, `rpc/invite_preview`, ... */
export const restTarget = (call: Call) => /\/rest\/v1\/([\w/]+)/.exec(call.url)?.[1] ?? null;

export const restParams = (call: Call) => new URL(call.url).searchParams;
