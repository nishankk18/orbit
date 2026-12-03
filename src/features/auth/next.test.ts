import { describe, expect, it } from 'vitest';

import { safeNext } from './next';

const origin = 'http://127.0.0.1:5173';

describe('safeNext', () => {
  it('keeps paths on this site, with their query and hash', () => {
    expect(safeNext('/w/acme/home', origin)).toBe('/w/acme/home');
    expect(safeNext('/invite/abc?x=1#top', origin)).toBe('/invite/abc?x=1#top');
  });

  it('falls back to the root for anything missing or off-site', () => {
    for (const raw of [null, undefined, '', 'w/acme', 'https://evil.com', '//evil.com', 'javascript:alert(1)', '/\\evil.com', '/\t/evil.com', '\\\\evil.com', '/\\/evil.com']) {
      expect(safeNext(raw, origin), String(raw)).toBe('/');
    }
  });

  it('treats an encoded backslash as part of the path', () => {
    expect(safeNext('/%5Cevil.com', origin)).toBe('/%5Cevil.com');
  });
});
