/**
 * Where to go after signing in. Only paths on this site: a crafted ?next= must never bounce
 * someone to another origin, and must not crash the router either.
 */
export function safeNext(raw: string | null | undefined, origin: string = window.location.origin): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return '/';
  try {
    // Browsers read "/\evil.com" and "/<tab>/evil.com" as "//evil.com": resolve the way they do.
    const url = new URL(raw, origin);
    if (url.origin !== origin) return '/';
    return url.pathname + url.search + url.hash;
  } catch {
    return '/';
  }
}
