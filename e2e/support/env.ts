/**
 * Local stack settings for the end-to-end tests. Keys come from `supabase status` (the local
 * stack's well-known development keys), so nothing secret is committed.
 */
import { execSync } from 'node:child_process';

let cached: Record<string, string> | null = null;

export function localSupabase(): { url: string; serviceKey: string; anonKey: string } {
  if (!cached) {
    const out = execSync('npx supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    cached = Object.fromEntries(
      out
        .split('\n')
        .map((line) => /^([A-Z_]+)="?(.*?)"?$/.exec(line.trim()))
        .filter((m): m is RegExpExecArray => !!m)
        .map((m) => [m[1]!, m[2]!]),
    );
  }
  return { url: cached.API_URL ?? 'http://127.0.0.1:54321', serviceKey: cached.SERVICE_ROLE_KEY ?? '', anonKey: cached.ANON_KEY ?? '' };
}

export const PASSWORD = 'orbit-demo-pass';

export const USERS = {
  alex: { email: 'alex@orbit.test', id: '11111111-1111-4111-8111-111111111111', name: 'Alex Rivera' },
  sam: { email: 'sam@orbit.test', id: '22222222-2222-4222-8222-222222222222', name: 'Sam Lee' },
  jordan: { email: 'jordan@orbit.test', id: '33333333-3333-4333-8333-333333333333', name: 'Jordan Patel' },
  casey: { email: 'casey@orbit.test', id: '44444444-4444-4444-8444-444444444444', name: 'Casey Morgan' },
} as const;

export type UserKey = keyof typeof USERS;

export const authFile = (user: UserKey) => `e2e/.auth/${user}.json`;
