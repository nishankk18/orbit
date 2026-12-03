/**
 * The Worker's only database access: PostgREST, always as the calling user (their JWT with the
 * publishable key), so RLS and auth.uid() apply exactly as they do in the SPA. The Worker holds no
 * service-role key: anything it can read, the user could have read themselves.
 */
import { ApiFailure, type Env } from './http';
import type { User } from './auth';

/** A PostgREST error: HTTP status, Postgres or PostgREST code, and the message. */
export class RestError extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(status: number, body: unknown) {
    const b = (body && typeof body === 'object' ? body : {}) as { message?: unknown; code?: unknown };
    super(typeof b.message === 'string' ? b.message : `Supabase responded ${status}`);
    this.status = status;
    this.code = typeof b.code === 'string' ? b.code : null;
  }
}

const base = (env: Env) => env.SUPABASE_URL.replace(/\/+$/, '');

async function request<T>(env: Env, user: User, path: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${base(env)}${path}`, {
      method: init.method,
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${user.token}`,
        Accept: 'application/json',
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(8000),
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
  if (!response.ok) throw toFailure(new RestError(response.status, body), path);
  return body as T;
}

/**
 * A session that expired between authenticate() and this call reads as 401 so the SPA refreshes
 * it; anything else is our problem, logged without the query (which can carry an address).
 */
function toFailure(error: RestError, path: string): ApiFailure {
  if (error.status === 401 || error.code?.startsWith('PGRST3') || /\bJWT\b/i.test(error.message)) {
    return new ApiFailure(401, 'unauthorized', 'Your session has expired. Sign in again to continue.');
  }
  console.error(`Supabase ${path.split('?')[0]} failed: ${error.status} ${error.code ?? ''} ${error.message}`);
  return new ApiFailure(502, 'server', 'The database did not answer as expected. Please try again.');
}

/** Rows of `table` the user can see, filtered with PostgREST params (`{ id: 'eq.123' }`). */
export function selectAsUser<T>(env: Env, user: User, table: string, params: Record<string, string>): Promise<T[]> {
  return request<T[]>(env, user, `/rest/v1/${table}?${new URLSearchParams(params)}`, { method: 'GET' });
}

export function rpcAsUser<T>(env: Env, user: User, fn: string, args: Record<string, unknown>): Promise<T> {
  return request<T>(env, user, `/rest/v1/rpc/${fn}`, { method: 'POST', body: args });
}
