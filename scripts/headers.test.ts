/**
 * Builds a one-file app with Orbit's real build options and header plugin, then reads what a
 * deploy would upload: the generated _headers, the bundles (no source map links) and the maps
 * (written, but listed in .assetsignore so the CDN never serves them).
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build, type UserConfig, type UserConfigFnObject } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import config, { securityHeaders } from '../vite.config';
import { checkHeaders } from './smoke.mjs';

const dir = mkdtempSync(join(tmpdir(), 'orbit-headers-'));
const out = join(dir, 'dist');

function buildApp(): Promise<unknown> {
  const real = (config as UserConfigFnObject)({ mode: 'production', command: 'build', isSsrBuild: false, isPreview: false }) as UserConfig;
  return build({
    configFile: false,
    root: dir,
    mode: 'production',
    logLevel: 'silent',
    publicDir: resolve('public'),
    plugins: [securityHeaders('production')],
    build: { ...real.build, outDir: out, emptyOutDir: true },
  });
}

beforeAll(async () => {
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>t</title><script type="module" src="./main.js"></script>');
  writeFileSync(join(dir, 'main.js'), 'document.title = String(Date.now());');
  delete process.env.ORBIT_DEPLOY;
  await buildApp();
}, 60_000);

afterAll(() => {
  delete process.env.ORBIT_DEPLOY;
  rmSync(dir, { recursive: true, force: true });
});

describe('built dist/_headers', () => {
  it('sends HSTS and every security header on every path', () => {
    const headers = readFileSync(join(out, '_headers'), 'utf8');
    expect(headers.startsWith('/*\n')).toBe(true);
    expect(headers).toContain('Strict-Transport-Security: max-age=63072000; includeSubDomains');
    expect(headers).toContain('X-Content-Type-Options: nosniff');
    expect(headers).toContain('X-Frame-Options: DENY');
    expect(headers).toContain('Referrer-Policy: strict-origin-when-cross-origin');
  });

  it('reports CSP violations to the Worker in both formats', () => {
    const headers = readFileSync(join(out, '_headers'), 'utf8');
    const csp = /Content-Security-Policy: (.*)/.exec(headers)?.[1] ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain('report-uri /api/csp-report');
    expect(csp).toContain('report-to csp');
    expect(headers).toContain('Reporting-Endpoints: csp="/api/csp-report"');
  });

  it('passes the same header checks the post-deploy smoke script runs', () => {
    const lines = readFileSync(join(out, '_headers'), 'utf8').split('\n').slice(1).filter(Boolean);
    const headers = new Headers(lines.map((l) => l.trim().split(/:\s(.*)/s).slice(0, 2) as [string, string]));
    // A local build names the local Supabase, which the smoke script rightly rejects for a deploy.
    expect(checkHeaders(headers).filter((p: string) => !p.includes('local'))).toEqual([]);
  });
});

describe('source maps', () => {
  it('are written but not linked from the bundles', () => {
    const files = readdirSync(join(out, 'assets'));
    const js = files.filter((f) => f.endsWith('.js'));
    expect(js.length).toBeGreaterThan(0);
    expect(files.some((f) => f.endsWith('.js.map'))).toBe(true);
    for (const f of js) expect(readFileSync(join(out, 'assets', f), 'utf8')).not.toContain('sourceMappingURL');
  });

  it('are kept off the CDN by .assetsignore', () => {
    expect(readFileSync(join(out, '.assetsignore'), 'utf8')).toMatch(/^\*\.map$/m);
  });
});

describe('deploy builds', () => {
  it('refuse to bake in a local Supabase URL', async () => {
    process.env.ORBIT_DEPLOY = '1';
    const local = !process.env.VITE_SUPABASE_URL || /127\.0\.0\.1|localhost/.test(process.env.VITE_SUPABASE_URL);
    // Only meaningful where the env names a local database (dev machines and CI do).
    if (local) await expect(buildApp()).rejects.toThrow(/VITE_SUPABASE_URL/);
    delete process.env.ORBIT_DEPLOY;
  }, 60_000);
});
