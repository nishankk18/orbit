// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { scrubPath, scrubText } from './scrub';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('scrub', () => {
  it('removes emails, bearer tokens, JWTs, long ids and query strings', () => {
    const text =
      'Failed for jordan@orbit.test with Bearer abc.def-ghi at https://x.supabase.co/rest/v1/tasks?apikey=sb_secret_1 ' +
      'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig token a3f1c9e07b2d4c6e8f0a1b2c3d4e5f60718293a4b5c6d7e8';
    const out = scrubText(text, 1000);
    expect(out).not.toMatch(/jordan|abc\.def|apikey|eyJ|a3f1c9e0/);
    expect(out).toContain('https://x.supabase.co/rest/v1/tasks');
    expect(out).toContain('[email]');
  });

  it('keeps ordinary words and stack locations, and truncates', () => {
    expect(scrubText('at renderWithHooksAndSomeVeryLongName (https://a.test/assets/index-Bx1.js:1:2)', 1000)).toBe(
      'at renderWithHooksAndSomeVeryLongName (https://a.test/assets/index-Bx1.js:1:2)',
    );
    expect(scrubText('x'.repeat(20), 5)).toBe('xxxxx…');
    expect(scrubText(undefined, 5)).toBe('');
  });

  it('reduces a path to its route shape', () => {
    expect(scrubPath('/w/acme/n/2f0e6c1a-1b2c-4d5e-8f90-0123456789ab/board?task=ABC-12#x')).toBe('/w/acme/n/:id/board');
    expect(scrubPath('/invite/a3f1c9e07b2d4c6e8f0a1b2c3d4e5f60718293a4b5c6d7e8')).toBe('/invite/:id');
    expect(scrubPath('/w/acme/t/12345')).toBe('/w/acme/t/:id');
    expect(scrubPath('/u/sam@example.com')).toBe('/u/:id');
  });

  // Regression: rules that could start mid-token took quadratic time (seconds on a 64 KB message).
  it('scrubs 64 KB of hostile input in linear time', () => {
    const n = 64 * 1024;
    const hostile = ['a', 'a@', 'eyJ-', 'eyJa.b-', 'bearer ', 'http://', 'https://a?', '1-', 'a@b.', 'a.'].map((unit) =>
      unit.repeat(Math.ceil(n / unit.length)).slice(0, n),
    );
    for (const text of hostile) {
      const start = performance.now();
      scrubText(text, 500);
      expect(performance.now() - start, JSON.stringify(text.slice(0, 12))).toBeLessThan(50);
    }
  });
});

describe('reportError', () => {
  async function load() {
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const mod = await import('./errorReporting');
    return { ...mod, fetch };
  }

  const sent = (fetch: ReturnType<typeof vi.fn>, i = 0) => JSON.parse((fetch.mock.calls[i] as [string, RequestInit])[1].body as string);

  it('posts a sanitized report with the route path and release', async () => {
    window.history.pushState({}, '', '/invite/a3f1c9e07b2d4c6e8f0a1b2c3d4e5f60718293a4b5c6d7e8?email=sam@example.com');
    const { reportError, fetch } = await load();
    reportError('render', new TypeError('No access for sam@example.com'), '\n    at Board');
    expect(fetch).toHaveBeenCalledWith('/api/errors', expect.objectContaining({ method: 'POST', keepalive: true }));
    const body = sent(fetch);
    expect(body).toMatchObject({ kind: 'render', message: 'TypeError: No access for [email]', path: '/invite/:id', release: 'dev' });
    expect(body.stack).toContain('at Board');
    expect(JSON.stringify(body)).not.toContain('sam@');
  });

  it('sends each distinct error once and at most five per page load', async () => {
    const { reportError, fetch } = await load();
    // The same throw site twice, as when a broken render retries.
    for (let i = 0; i < 2; i++) reportError('error', new Error('same'));
    expect(fetch).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) reportError('error', new Error(`e${i}`));
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('ignores browser noise', async () => {
    const { reportError, fetch } = await load();
    reportError('error', 'ResizeObserver loop completed with undelivered notifications.');
    reportError('error', 'Script error.');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('catches uncaught errors and unhandled rejections once installed', async () => {
    const { installErrorReporting, fetch } = await load();
    installErrorReporting();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('uncaught'), message: 'uncaught' }));
    const rejection = new Event('unhandledrejection') as Event & { reason: unknown };
    rejection.reason = new Error('rejected');
    window.dispatchEvent(rejection);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sent(fetch, 0)).toMatchObject({ kind: 'error', message: 'Error: uncaught' });
    expect(sent(fetch, 1)).toMatchObject({ kind: 'unhandledrejection', message: 'Error: rejected' });
  });
});
