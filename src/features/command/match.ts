/**
 * Matching for the palette's local results (places and actions). Every word typed must appear in
 * the text; a match at the start of the text beats one at the start of a word, which beats one
 * in the middle, which beats letters merely appearing in order ("evry" for "Everything").
 */

export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function isSubsequence(text: string, word: string): boolean {
  let i = 0;
  for (const ch of text) {
    if (ch === word[i]) i++;
    if (i === word.length) return true;
  }
  return false;
}

function wordScore(text: string, word: string): number {
  if (text.startsWith(word)) return 3;
  let at = text.indexOf(word);
  let best = 0;
  while (at > 0) {
    best = Math.max(best, /[\s/\-_.(,:]/.test(text[at - 1]!) ? 2 : 1);
    if (best === 2) break;
    at = text.indexOf(word, at + 1);
  }
  if (best) return best;
  // Loose matches only for words long enough to mean something; "go" would match everything.
  return word.length >= 3 && isSubsequence(text, word) ? 0.5 : 0;
}

/** 0 when the text does not match; higher is better. An empty query matches everything. */
export function matchScore(text: string, query: string): number {
  const q = normalize(query);
  if (!q) return 1;
  const t = normalize(text);
  if (!t) return 0;
  let total = 0;
  const words = q.split(' ');
  for (const w of words) {
    const s = wordScore(t, w);
    if (!s) return 0;
    total += s;
  }
  const bonus = t === q ? 4 : t.startsWith(q) ? 2 : 0;
  return total / words.length + bonus;
}

/**
 * How well one item matches: its primary text (a name) counts in full, secondary texts (a path,
 * keywords) for a little less.
 */
export function itemScore(texts: readonly (string | null | undefined)[], query: string): number {
  const [primary, ...rest] = texts;
  let score = primary ? matchScore(primary, query) : 0;
  for (const extra of rest) if (extra) score = Math.max(score, matchScore(extra, query) * 0.7);
  return score;
}

/** The best matches, best first (ties keep their original order); see itemScore for `texts`. */
export function rankMatches<T>(items: readonly T[], query: string, texts: (item: T) => readonly (string | null | undefined)[], limit = Infinity): T[] {
  if (!normalize(query)) return items.slice(0, limit);
  const scored: { item: T; score: number; index: number }[] = [];
  items.forEach((item, index) => {
    const score = itemScore(texts(item), query);
    if (score > 0) scored.push({ item, score, index });
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.slice(0, limit).map((s) => s.item);
}

/**
 * Whether one of the texts holds every typed word as written, rather than only its letters in
 * order. Long paths hold the letters of almost any phrase ("panel task two" in "E2E palette over
 * task panel ax5pw"), so a match that loose is a guess, not a hit.
 */
export function containsWords(texts: readonly (string | null | undefined)[], query: string): boolean {
  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return false;
  return texts.some((text) => {
    const t = text ? normalize(text) : '';
    return !!t && words.every((w) => t.includes(w));
  });
}

/**
 * Whether what was typed names an action rather than a place: the action's name starts with it
 * ("go to inbox", "new sp") and it matches the action better than the best place. Those actions
 * lead the palette, so Enter runs them.
 */
export function namesAction(query: string, label: string, actionScore: number, bestPlaceScore: number): boolean {
  const q = normalize(query);
  return !!q && normalize(label).startsWith(q) && actionScore > bestPlaceScore;
}
