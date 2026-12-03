/**
 * Manual ordering. Every orderable row has a base-62 fractional key (`rank`), stored with
 * COLLATE "C" so Postgres sorts it exactly like JavaScript compares strings. Ties (two people
 * dropping into the same gap at once) are broken by id everywhere we sort.
 */
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';

const JITTER = '123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/**
 * A key strictly between a and b (either may be null for "start"/"end"). A random final digit makes
 * two clients that insert into the same gap at the same moment very unlikely to collide.
 */
export function rankBetween(a?: string | null, b?: string | null): string {
  let lo = a ?? null;
  let hi = b ?? null;
  if (lo && hi && lo > hi) [lo, hi] = [hi, lo];
  if (lo && hi && lo === hi) {
    // Duplicate neighbours (an earlier concurrent write). Land just after them.
    return lo + JITTER[Math.floor(Math.random() * JITTER.length)];
  }
  const key = keyBetween(lo, hi);
  const jittered = key + JITTER[Math.floor(Math.random() * JITTER.length)];
  return hi === null || jittered < hi ? jittered : key;
}

function isValidKey(key: string): boolean {
  try {
    generateKeyBetween(key, null);
    return true;
  } catch {
    return false;
  }
}

/**
 * generateKeyBetween, tolerating malformed neighbours (an old import or hand-edited data): one bad
 * key must not make every later insert into that list fail. Order is always preserved.
 */
function keyBetween(lo: string | null, hi: string | null): string {
  // The library can throw on a malformed key, or return one out of order without complaint, so
  // every candidate is checked against both neighbours.
  const fits = (k: string) => (!lo || k > lo) && (!hi || k < hi);
  const attempt = (a: string | null, b: string | null): string | null => {
    try {
      const k = generateKeyBetween(a, b);
      return fits(k) ? k : null;
    } catch {
      return null;
    }
  };
  const direct = attempt(lo, hi);
  if (direct) return direct;
  const valid = attempt(lo && isValidKey(lo) ? lo : null, hi && isValidKey(hi) ? hi : null);
  if (valid) return valid;
  // Last resort: a key that sorts in the right place even if it is not canonical.
  const base = lo ?? '';
  for (const c of JITTER) if (fits(base + c)) return base + c;
  return base + 'V';
}

export function ranksBetween(a: string | null | undefined, b: string | null | undefined, n: number): string[] {
  if (n <= 0) return [];
  return generateNKeysBetween(a ?? null, b ?? null, n);
}

export function rankAfter(last?: string | null): string {
  return rankBetween(last ?? null, null);
}

export function rankBefore(first?: string | null): string {
  return rankBetween(null, first ?? null);
}

export function compareRank(a: { rank: string; id: string }, b: { rank: string; id: string }): number {
  if (a.rank < b.rank) return -1;
  if (a.rank > b.rank) return 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The rank for an item dropped at `index` into an ordered list that does not contain it.
 * `items` must already be sorted by rank.
 */
export function rankForIndex(items: readonly { rank: string }[], index: number): string {
  const before = index > 0 ? items[index - 1]?.rank : null;
  const after = index < items.length ? items[index]?.rank : null;
  return rankBetween(before ?? null, after ?? null);
}
