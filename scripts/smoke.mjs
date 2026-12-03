#!/usr/bin/env node
/**
 * Post-deploy smoke test: `node scripts/smoke.mjs https://app.example.com` (or `npm run smoke -- <url>`).
 * Checks the app shell, a deep link, a bundle, that source maps are not public, the API health
 * check, the error-report endpoints and the security headers. Exits 1 on any failure.
 * Read-only: it sends nothing that gets logged or stored.
 */
import { pathToFileURL } from 'node:url';

const YEAR = 365 * 24 * 3600;

/** Problems with a page's security headers, as plain sentences; empty when all is well. */
export function checkHeaders(headers) {
  const problems = [];
  const csp = headers.get('content-security-policy') ?? '';
  if (!csp) problems.push('Content-Security-Policy is missing.');
  else {
    if (!csp.includes("frame-ancestors 'none'")) problems.push("CSP does not forbid framing (frame-ancestors 'none').");
    if (!csp.includes("script-src 'self'")) problems.push("CSP does not restrict scripts to 'self'.");
    if (!csp.includes('report-uri /api/csp-report')) problems.push('CSP does not report violations to /api/csp-report.');
    if (csp.includes('report-to csp') && !/\bcsp="\/api\/csp-report"/.test(headers.get('reporting-endpoints') ?? '')) {
      problems.push('CSP report-to names "csp" but Reporting-Endpoints does not define it.');
    }
    if (/127\.0\.0\.1|localhost/.test(csp)) problems.push('CSP names a local address: the build was made with local Supabase settings.');
  }
  const maxAge = Number(/max-age=(\d+)/.exec(headers.get('strict-transport-security') ?? '')?.[1] ?? 0);
  if (maxAge < YEAR) problems.push('Strict-Transport-Security is missing or shorter than a year.');
  if (headers.get('x-content-type-options') !== 'nosniff') problems.push('X-Content-Type-Options is not nosniff.');
  if (headers.get('x-frame-options') !== 'DENY') problems.push('X-Frame-Options is not DENY.');
  if (!headers.get('referrer-policy')) problems.push('Referrer-Policy is missing.');
  return problems;
}

async function main(baseArg) {
  if (!baseArg) {
    console.error('Usage: node scripts/smoke.mjs <base URL>, for example https://app.example.com');
    process.exit(2);
  }
  const base = baseArg.replace(/\/+$/, '');
  let failed = 0;
  const check = async (name, run) => {
    try {
      const problems = (await run()) ?? [];
      if (problems.length) {
        failed++;
        console.log(`FAIL ${name}\n${problems.map((p) => `     - ${p}`).join('\n')}`);
      } else console.log(`ok   ${name}`);
    } catch (error) {
      failed++;
      console.log(`FAIL ${name}\n     - ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const get = (path, init) => fetch(`${base}${path}`, { redirect: 'manual', signal: AbortSignal.timeout(15_000), ...init });

  let html = '';
  await check('GET / serves the app with security headers', async () => {
    const res = await get('/');
    html = await res.text();
    const problems = checkHeaders(res.headers);
    if (res.status !== 200) problems.unshift(`Status ${res.status}, expected 200.`);
    if (!html.includes('<div id="root">')) problems.unshift('The response is not the Orbit app shell.');
    return problems;
  });

  await check('A deep link falls back to the app shell', async () => {
    const res = await get('/w/smoke-test/home');
    return res.status === 200 && (await res.text()).includes('<div id="root">') ? [] : [`Status ${res.status}, or not the app shell.`];
  });

  const bundle = /src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
  await check('The main bundle loads and its source map is not public', async () => {
    if (!bundle) return ['No /assets/*.js script found in the app shell.'];
    const problems = [];
    const js = await get(bundle);
    if (js.status !== 200 || !/javascript/.test(js.headers.get('content-type') ?? '')) problems.push(`${bundle} answered ${js.status} ${js.headers.get('content-type')}.`);
    if ((await js.text()).includes('sourceMappingURL')) problems.push('The bundle links to its source map.');
    // Unknown paths fall back to the app shell, so "not served" means "not a source map".
    const map = await get(`${bundle}.map`);
    if ((await map.text()).trimStart().startsWith('{"version"')) problems.push(`${bundle}.map is publicly downloadable.`);
    return problems;
  });

  await check('GET /api/health answers ok', async () => {
    const res = await get('/api/health');
    const body = await res.json().catch(() => null);
    if (res.status !== 200 || body?.status !== 'ok') return [`Status ${res.status}, body ${JSON.stringify(body)}.`];
    console.log(`     version ${body.version}, invite email ${body.email ? 'on' : 'off'}`);
    return [];
  });

  await check('The error and CSP report endpoints are wired', async () => {
    const problems = [];
    // An empty object is rejected before anything is logged, so this leaves no trace.
    for (const path of ['/api/errors', '/api/csp-report']) {
      const res = await get(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      if (res.status !== 400 && res.status !== 429) problems.push(`POST ${path} answered ${res.status}, expected 400.`);
    }
    return problems;
  });

  console.log(failed ? `\n${failed} check(s) failed against ${base}` : `\nAll checks passed against ${base}`);
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv[2]);
