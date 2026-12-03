/**
 * Strips what could identify a person or open a door from text bound for logs: email addresses,
 * bearer tokens, JWTs, long opaque ids (invite tokens, share links) and URL query strings. Pure,
 * so the SPA (before sending an error report) and the Worker (before logging one) run the same
 * rules; the Worker never trusts the client to have done it.
 */

const RULES: [RegExp, string][] = [
  // The query is optional so a URL without one still matches and is skipped whole (linear time).
  [/(https?:\/\/[^\s?#'"()<>]+)(?:[?#][^\s'"()<>]*)?/gi, '$1'],
  // Each pattern only starts at the beginning of a token: without the lookbehinds a long run of
  // non-matching text costs quadratic time (seconds for a 32 KB message).
  [/(?<![^\s@'"()<>:,;])[^\s@'"()<>:,;]+@[^\s@'"()<>:,;]+\.[a-z]{2,}/gi, '[email]'],
  [/\bbearer\s+[\w.~+/-]+=*/gi, 'Bearer [token]'],
  [/(?<![\w-])eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[token]'],
  [/(?<![\w-])(?=[\w-]*\d)[\w-]{24,}(?![\w-])/g, '[id]'],
];

export function scrubText(text: unknown, max: number): string {
  let out = typeof text === 'string' ? text : '';
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

/** A route path without its query, hash, ids or tokens: `/invite/abc…` becomes `/invite/:id`. */
export function scrubPath(path: unknown): string {
  const raw = typeof path === 'string' ? path : '';
  const pathname = raw.split(/[?#]/)[0] ?? '';
  const clean = pathname
    .split('/')
    .map((segment) => (segment.includes('@') || /^[\w-]{20,}$/.test(segment) || /^\d{4,}$/.test(segment) ? ':id' : segment))
    .join('/');
  return clean.slice(0, 200);
}
