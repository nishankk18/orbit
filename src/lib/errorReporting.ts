/**
 * Client error reporting without a third-party service: uncaught errors, unhandled promise
 * rejections and render errors caught by ErrorBoundary are posted to /api/errors (worker/errors.ts),
 * which logs them to Cloudflare Workers Logs. Reports carry the message, stack, route path and
 * release only, scrubbed of emails, tokens and ids (src/lib/scrub.ts). A share of page loads is
 * sampled, and each page load sends a handful of distinct reports at most, so an error in a render
 * loop cannot flood the endpoint (which also rate-limits per IP).
 */
import { scrubPath, scrubText } from './scrub';

export type ErrorKind = 'error' | 'unhandledrejection' | 'render';

export type ErrorReport = { kind: ErrorKind; message: string; stack: string; path: string; release: string };

const SAMPLE_RATE = import.meta.env.DEV ? 1 : 0.5;
const MAX_REPORTS = 5;
/** Noise the app cannot act on: browser quirks, extensions, opaque cross-origin script errors. */
const IGNORED = /ResizeObserver loop|^Script error\.?$|chrome-extension:|moz-extension:|safari-extension:/i;

const release: string = import.meta.env.VITE_RELEASE || 'dev';
const sampled = Math.random() < SAMPLE_RATE;
const seen = new Set<string>();

export function buildReport(kind: ErrorKind, error: unknown, extraStack = ''): ErrorReport | null {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : typeof error === 'string' ? error : 'Non-error value thrown';
  const stack = (error instanceof Error && error.stack ? error.stack : '') + extraStack;
  if (IGNORED.test(message) || IGNORED.test(stack)) return null;
  return {
    kind,
    message: scrubText(message, 500),
    stack: scrubText(stack, 4000),
    path: scrubPath(window.location.pathname),
    release,
  };
}

export function reportError(kind: ErrorKind, error: unknown, extraStack = ''): void {
  if (!sampled || seen.size >= MAX_REPORTS) return;
  const report = buildReport(kind, error, extraStack);
  if (!report) return;
  const key = `${report.message}\n${report.stack.split('\n')[1] ?? ''}`;
  if (seen.has(key)) return;
  seen.add(key);
  // keepalive lets a report sent while the page unloads still leave; a failure here is not news.
  fetch('/api/errors', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(report), keepalive: true }).catch(() => {});
}

export function installErrorReporting(): void {
  window.addEventListener('error', (event) => reportError('error', event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) => reportError('unhandledrejection', event.reason));
}
