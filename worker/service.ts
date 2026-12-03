/**
 * The service-role half of the Worker: the two things a user's own session cannot do, deleting
 * their auth user and storing a Polar subscription. Everything else still goes through
 * supabase.ts as the user. Accepts a new-style secret key (sb_secret_..., sent as apikey only) or
 * a legacy service_role JWT (also sent as the bearer token).
 */
import type { User } from './auth';
import { ApiFailure, type Env } from './http';

const base = (env: Env) => env.SUPABASE_URL.replace(/\/+$/, '');

function serviceKey(env: Env): string {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new ApiFailure(503, 'server', 'This server is not set up to do that yet. Contact support.');
  return env.SUPABASE_SERVICE_ROLE_KEY;
}

function serviceHeaders(key: string): Record<string, string> {
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
}

type Reply = { status: number; body: unknown };

async function call(url: string, init: { method: string; headers: Record<string, string>; body?: unknown }): Promise<Reply> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method,
      headers: { Accept: 'application/json', ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new ApiFailure(503, 'server', 'We could not reach the database. Please try again in a moment.');
  }
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

const pgError = (body: unknown) => (body && typeof body === 'object' ? (body as { code?: unknown; message?: unknown }) : {});

/**
 * An RPC as the user whose own SQL raises readable messages (P0001 / 22023 / 42501): those reach
 * the user as they are, like errorMessage() shows them in the SPA. Anything else is logged.
 */
export async function rpcAsUserReadable<T>(env: Env, user: User, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await call(`${base(env)}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${user.token}` },
    body: args,
  });
  if (r.status < 300) return r.body as T;
  const e = pgError(r.body);
  const message = typeof e.message === 'string' ? e.message : '';
  if (r.status === 401 || /\bJWT\b/i.test(message)) throw new ApiFailure(401, 'unauthorized', 'Your session has expired. Sign in again to continue.');
  if (e.code === 'P0001' || e.code === '22023') throw new ApiFailure(409, 'conflict', message);
  if (e.code === '42501') throw new ApiFailure(403, 'forbidden', message || 'You do not have permission to do that.');
  console.error(`Supabase rpc/${fn} failed: ${r.status} ${String(e.code ?? '')} ${message}`);
  throw new ApiFailure(502, 'server', 'The database did not answer as expected. Please try again.');
}

export async function rpcAsService<T>(env: Env, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await call(`${base(env)}/rest/v1/rpc/${fn}`, { method: 'POST', headers: serviceHeaders(serviceKey(env)), body: args });
  if (r.status < 300) return r.body as T;
  const e = pgError(r.body);
  console.error(`Supabase rpc/${fn} (service) failed: ${r.status} ${String(e.code ?? '')} ${String(e.message ?? '')}`);
  throw new ApiFailure(502, 'server', 'The database did not answer as expected. Please try again.');
}

/** Deleting an auth user cascades to their profile, memberships, grants and notifications. */
export async function deleteAuthUser(env: Env, id: string): Promise<void> {
  const r = await call(`${base(env)}/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE', headers: serviceHeaders(serviceKey(env)) });
  // Already gone counts as done: a retry after a timeout must not fail.
  if (r.status < 300 || r.status === 404) return;
  const e = r.body && typeof r.body === 'object' ? (r.body as { msg?: unknown; message?: unknown }) : {};
  console.error(`Auth admin delete failed: ${r.status} ${String(e.msg ?? e.message ?? '')}`);
  throw new ApiFailure(502, 'server', 'We could not finish deleting your account. Please try again.');
}
