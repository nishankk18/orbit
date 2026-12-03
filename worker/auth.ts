/**
 * Who is calling. The SPA sends the user's Supabase access token; Supabase Auth itself verifies it
 * (GET /auth/v1/user), so the Worker needs no JWT secret and a revoked session stops working at
 * once. Nothing is cached between requests.
 */
import { ApiFailure, type Env } from './http';

export type User = { id: string; email: string | null; token: string };

const unauthorized = (message = 'Your session has expired. Sign in again to continue.') => new ApiFailure(401, 'unauthorized', message);
const unavailable = () => new ApiFailure(503, 'server', 'We could not verify your session. Please try again in a moment.');

export async function authenticate(request: Request, env: Env): Promise<User> {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) throw unauthorized('Sign in to continue.');

  let response: Response;
  try {
    response = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/user`, {
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw unavailable();
  }
  if (response.status === 400 || response.status === 401 || response.status === 403) throw unauthorized();
  if (!response.ok) throw unavailable();

  const body = (await response.json().catch(() => null)) as { id?: unknown; email?: unknown } | null;
  if (!body || typeof body.id !== 'string') throw unauthorized();
  return { id: body.id, email: typeof body.email === 'string' && body.email ? body.email : null, token };
}
