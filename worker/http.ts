/**
 * Shared plumbing: the Worker's environment, the one error type every route throws, and JSON
 * responses. Routes throw ApiFailure; index.ts turns it into the `{ error, code }` body the SPA
 * reads (the same shape errorMessage() already understands from Supabase).
 */

export type Env = {
  ASSETS: { fetch(request: Request): Promise<Response> };
  SUPABASE_URL: string;
  /** Public by design: verifies user tokens and calls PostgREST as the user, so RLS applies. */
  SUPABASE_PUBLISHABLE_KEY: string;
  /** Where invite links point: the SPA's origin, without a trailing slash. */
  APP_ORIGIN: string;
  /** `Orbit <invites@yourdomain.com>`; its domain must be onboarded to Email Sending. */
  EMAIL_FROM?: string;
  /** The Email Sending binding. Absent (or EMAIL_FROM unset) means invites are link-only. */
  EMAIL?: SendEmail;
  /** Optional: caps invite emails per user so a stolen session cannot be used to spam. */
  INVITE_EMAIL_LIMITER?: RateLimit;
  /** Optional: caps client error and CSP reports per IP (worker/errors.ts). */
  ERROR_REPORT_LIMITER?: RateLimit;
  /** Secret: proves the hourly digest run to the database (`select key from private.digest_key`). Unset means no digests. */
  DIGEST_KEY?: string;
  /** Optional: which deployed version answered, reported by /api/health. */
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  /** Secret. Only for deleting auth users and storing Polar subscriptions (worker/service.ts). */
  SUPABASE_SERVICE_ROLE_KEY?: string;
  /** Secret: a Polar organization access token. Unset means billing answers "not configured". */
  POLAR_ACCESS_TOKEN?: string;
  /** Secret: the Polar webhook endpoint's signing secret. */
  POLAR_WEBHOOK_SECRET?: string;
  /** 'sandbox' uses sandbox-api.polar.sh; anything else the production API. */
  POLAR_SERVER?: string;
  /** Polar product ids for the per-seat monthly plans. */
  POLAR_PRODUCT_PRO?: string;
  POLAR_PRODUCT_BUSINESS?: string;
  /** Secret (`wrangler secret put ANTHROPIC_API_KEY`). Unset means Orbit AI answers 503 not_configured. */
  ANTHROPIC_API_KEY?: string;
  /** The Claude model Orbit AI uses; defaults to claude-sonnet-5-5. */
  AI_MODEL?: string;
};

export type ErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'expired'
  | 'rate_limited'
  | 'undeliverable'
  | 'email_failed'
  | 'not_configured'
  | 'server';

export type ApiError = { error: string; code: ErrorCode };

/** An error whose message is safe to show the user. Never put tokens or addresses in it. */
export class ApiFailure extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  /** Seconds until a retry can work, sent as Retry-After. Left out when nobody knows. */
  readonly retryAfter: number | null;
  constructor(status: number, code: ErrorCode, message: string, retryAfter: number | null = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof ApiFailure) {
    const headers: Record<string, string> = error.retryAfter === null ? {} : { 'retry-after': String(error.retryAfter) };
    return json({ error: error.message, code: error.code } satisfies ApiError, error.status, headers);
  }
  // Only the message: a stack or a request body could carry an invite token into the logs.
  console.error('Unhandled error:', error instanceof Error ? error.message : String(error));
  return json({ error: 'Something went wrong on our side. Please try again.', code: 'server' } satisfies ApiError, 500);
}

/** Every route takes a few short fields; anything bigger is a mistake or an attack. */
export const MAX_BODY_BYTES = 16 * 1024;

const tooLarge = () => new ApiFailure(413, 'bad_request', 'That request is too large.');

/**
 * The body as text, refusing anything over the cap. The declared length is checked first, but it
 * is only a claim (a chunked upload has none), so the bytes are also counted as they stream in and
 * reading stops at the cap instead of buffering whatever the client chose to send.
 */
export async function readText(request: Request, limit = MAX_BODY_BYTES): Promise<string> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > limit) throw tooLarge();
  if (!request.body) return '';

  const reader = request.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function readJson(request: Request, limit = MAX_BODY_BYTES): Promise<unknown> {
  const text = await readText(request, limit);
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiFailure(400, 'bad_request', 'The request body must be JSON.');
  }
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The same shape create_invite accepts, so anything it stored passes here too. */
export const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
