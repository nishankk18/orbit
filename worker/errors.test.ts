import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './index';
import { testEnv } from './testing/harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

const post = (path: string, body: unknown, ip = '203.0.113.7') =>
  new Request(`https://app.orbit.test${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const report = {
  kind: 'render',
  message: 'TypeError: Cannot read properties of undefined (reading "name") for sam@example.com',
  stack: 'TypeError: x\n    at Board (https://app.orbit.test/assets/board-abc.js?token=secret:1:200)',
  path: '/invite/a3f1c9e07b2d4c6e8f0a1b2c3d4e5f60718293a4b5c6d7e8?next=/w/acme',
  release: 'abc1234',
};

describe('POST /api/errors', () => {
  it('logs a scrubbed, structured report and answers 204', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await worker.fetch(post('/api/errors', report), testEnv());
    expect(response.status).toBe(204);
    expect(log).toHaveBeenCalledTimes(1);
    const entry = log.mock.calls[0]![0] as Record<string, string>;
    expect(entry).toMatchObject({ event: 'client_error', kind: 'render', path: '/invite/:id', release: 'abc1234', worker_version: 'dev' });
    expect(entry.message).toContain('[email]');
    expect(JSON.stringify(entry)).not.toMatch(/sam@example\.com|secret|a3f1c9e0/);
    expect(entry.stack).toContain('https://app.orbit.test/assets/board-abc.js');
  });

  it('rejects a report without a message, and anything that is not POST', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await worker.fetch(post('/api/errors', {}), testEnv())).status).toBe(400);
    expect((await worker.fetch(post('/api/errors', 'not json'), testEnv())).status).toBe(400);
    expect((await worker.fetch(new Request('https://app.orbit.test/api/errors'), testEnv())).status).toBe(405);
    expect(log).not.toHaveBeenCalled();
  });

  it('refuses oversized bodies', async () => {
    const response = await worker.fetch(post('/api/errors', { message: 'x', stack: 'y'.repeat(10_000) }), testEnv());
    expect(response.status).toBe(413);
  });

  it('rate-limits per IP, and keeps working if the limiter is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const limit = vi.fn(async ({ key }: { key: string }) => ({ success: key !== 'errors:198.51.100.9' }));
    const env = testEnv({ ERROR_REPORT_LIMITER: { limit } });
    const blocked = await worker.fetch(post('/api/errors', report, '198.51.100.9'), env);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('60');
    expect((await worker.fetch(post('/api/errors', report), env)).status).toBe(204);
    expect(limit).toHaveBeenCalledWith({ key: 'errors:203.0.113.7' });

    const broken = testEnv({ ERROR_REPORT_LIMITER: { limit: vi.fn(async () => Promise.reject(new Error('down'))) } });
    expect((await worker.fetch(post('/api/errors', report), broken)).status).toBe(204);
  });

  it('defaults an unknown kind and a missing release', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await worker.fetch(post('/api/errors', { message: 'Boom', kind: '<script>' }), testEnv());
    expect(log.mock.calls[0]![0]).toMatchObject({ kind: 'error', release: 'unknown', stack: '', path: '' });
  });
});

describe('POST /api/csp-report', () => {
  it('logs a report-uri violation without the document query', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const body = {
      'csp-report': {
        'document-uri': 'https://app.orbit.test/invite/a3f1c9e07b2d4c6e8f0a1b2c3d4e5f60718293a4b5c6d7e8?x=1',
        'violated-directive': 'script-src-elem',
        'effective-directive': 'script-src-elem',
        'blocked-uri': 'https://evil.example/x.js?session=abc',
        disposition: 'enforce',
      },
    };
    const response = await worker.fetch(post('/api/csp-report', body), testEnv());
    expect(response.status).toBe(204);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'csp_violation', directive: 'script-src-elem', blocked: 'https://evil.example/x.js', path: '/invite/:id', disposition: 'enforce' }),
    );
  });

  it('logs each violation in a Reporting API batch and skips other report types', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const body = [
      { type: 'csp-violation', body: { documentURL: 'https://app.orbit.test/w/acme/home', effectiveDirective: 'img-src', blockedURL: 'https://cdn.example/a.png', lineNumber: 3, disposition: 'report' } },
      { type: 'deprecation', body: { id: 'x' } },
      { type: 'csp-violation', body: { documentURL: 'https://app.orbit.test/', effectiveDirective: 'connect-src', blockedURL: 'wss://other.example' } },
    ];
    expect((await worker.fetch(post('/api/csp-report', body), testEnv())).status).toBe(204);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls[0]![0]).toMatchObject({ directive: 'img-src', path: '/w/acme/home', line: 3, disposition: 'report' });
  });

  it('rejects bodies that are not CSP reports', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await worker.fetch(post('/api/csp-report', {}), testEnv())).status).toBe(400);
    expect((await worker.fetch(post('/api/csp-report', [{ type: 'deprecation', body: {} }]), testEnv())).status).toBe(400);
    expect(warn).not.toHaveBeenCalled();
  });
});
