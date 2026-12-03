/**
 * Intake for what browsers report about themselves: client errors (POST /api/errors, sent by
 * src/lib/errorReporting.ts) and Content Security Policy violations (POST /api/csp-report, named
 * by the CSP in the generated _headers). Both are logged as structured objects, which Workers Logs
 * (wrangler.jsonc "observability") indexes so they can be filtered by `event`, `release` or `path`.
 *
 * Both endpoints are open to anyone, so nothing is trusted: bodies are capped, every field is
 * scrubbed again here (emails, tokens, ids, query strings) and each IP gets a small budget.
 */
import { scrubPath, scrubText } from '../src/lib/scrub';
import { ApiFailure, readJson, type Env } from './http';

const MAX_REPORT_BYTES = 8 * 1024;
/** A page that breaks a lot of policy at once sends a batch; anything bigger is not a browser. */
const MAX_CSP_BYTES = 32 * 1024;
const KINDS = new Set(['error', 'unhandledrejection', 'render']);

const accepted = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

async function spendBudget(env: Env, request: Request, scope: string): Promise<void> {
  if (!env.ERROR_REPORT_LIMITER) return;
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  let allowed = true;
  try {
    allowed = (await env.ERROR_REPORT_LIMITER.limit({ key: `${scope}:${ip}` })).success;
  } catch (error) {
    // Reports are best effort; a limiter outage should not turn them into errors of their own.
    console.error('Error report rate limiter failed:', error instanceof Error ? error.message : String(error));
  }
  if (!allowed) throw new ApiFailure(429, 'rate_limited', 'Too many reports. Try again in a minute.', 60);
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export async function reportClientError(request: Request, env: Env): Promise<Response> {
  await spendBudget(env, request, 'errors');
  const body = await readJson(request, MAX_REPORT_BYTES);
  if (!isObject(body) || typeof body.message !== 'string' || !body.message.trim()) {
    throw new ApiFailure(400, 'bad_request', 'An error report needs a message.');
  }
  console.error({
    event: 'client_error',
    kind: typeof body.kind === 'string' && KINDS.has(body.kind) ? body.kind : 'error',
    message: scrubText(body.message, 500),
    stack: scrubText(body.stack, 4000),
    path: scrubPath(body.path),
    release: scrubText(body.release, 64) || 'unknown',
    worker_version: env.CF_VERSION_METADATA?.id ?? 'dev',
  });
  return accepted();
}

/** The document's path only: a full URL could carry an invite token in its path or query. */
function documentPath(url: unknown): string {
  try {
    return scrubPath(new URL(String(url)).pathname);
  } catch {
    return '';
  }
}

/**
 * Two wire formats: `report-uri` sends `{ "csp-report": { "violated-directive", ... } }` and the
 * Reporting API (`report-to`) sends `[{ type: "csp-violation", body: { effectiveDirective, ... } }]`.
 */
export async function reportCspViolation(request: Request, env: Env): Promise<Response> {
  await spendBudget(env, request, 'csp');
  const body = await readJson(request, MAX_CSP_BYTES);
  const reports: Record<string, unknown>[] = [];
  if (isObject(body) && isObject(body['csp-report'])) {
    const r = body['csp-report'];
    reports.push({
      directive: r['effective-directive'] ?? r['violated-directive'],
      blocked: r['blocked-uri'],
      document: r['document-uri'],
      source: r['source-file'],
      line: r['line-number'],
      disposition: r.disposition,
    });
  } else if (Array.isArray(body)) {
    for (const item of body.slice(0, 20)) {
      if (!isObject(item) || item.type !== 'csp-violation' || !isObject(item.body)) continue;
      const r = item.body;
      reports.push({
        directive: r.effectiveDirective,
        blocked: r.blockedURL,
        document: r.documentURL,
        source: r.sourceFile,
        line: r.lineNumber,
        disposition: r.disposition,
      });
    }
  }
  if (!reports.length) throw new ApiFailure(400, 'bad_request', 'That is not a CSP violation report.');
  for (const r of reports) {
    console.warn({
      event: 'csp_violation',
      directive: scrubText(r.directive, 100),
      blocked: scrubText(r.blocked, 300),
      path: documentPath(r.document),
      source: scrubText(r.source, 300),
      line: typeof r.line === 'number' ? r.line : null,
      disposition: r.disposition === 'report' ? 'report' : 'enforce',
    });
  }
  return accepted();
}
