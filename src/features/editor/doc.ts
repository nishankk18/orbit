/**
 * Pure helpers for Tiptap documents (RichDoc): emptiness, equality that survives Postgres jsonb
 * reordering keys, safe link targets and the @mention people search. No React, no editor, no
 * network (plain text and mention ids live in data/taskParts, re-exported by RichEditor).
 */
import type { RichDoc } from '../../lib/types';

/** Nodes that carry meaning without any text in them. */
const CONTENTFUL = new Set(['mention', 'horizontalRule', 'image', 'taskItem']);

/** A document with nothing a reader would see: null, or only empty paragraphs. */
export function isDocEmpty(doc: RichDoc | null | undefined): boolean {
  if (!doc) return true;
  const visit = (n: RichDoc): boolean => {
    if (n.type === 'text') return !(n.text ?? '').trim();
    if (CONTENTFUL.has(n.type)) return false;
    return (n.content ?? []).every(visit);
  };
  return visit(doc);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * Whether two documents are the same content. jsonb hands keys back in its own order and an empty
 * description may be null or a doc with one empty paragraph, so neither identity nor a plain
 * JSON.stringify comparison is enough.
 */
export function sameDoc(a: RichDoc | null | undefined, b: RichDoc | null | undefined): boolean {
  const emptyA = isDocEmpty(a);
  const emptyB = isDocEmpty(b);
  if (emptyA || emptyB) return emptyA && emptyB;
  return canonical(a) === canonical(b);
}

/** A paragraph holding a mention, for "reply to Sam" style prefills. */
export function mentionDoc(person: { id: string; display_name: string }): RichDoc {
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { id: person.id, label: person.display_name } }, { type: 'text', text: ' ' }] }],
  };
}

/**
 * The href to render for a stored link, or null when it is not safe to follow. Stored documents
 * come from other people, so anything that could run script (javascript:, data:) is dropped and
 * bare domains get https.
 */
export function safeHref(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const href = raw.trim();
  if (!href) return null;
  if (/^(https?:|mailto:|tel:)/i.test(href)) return href;
  // Browsers read "//host" and "/\host" as links to another site, not paths on this one.
  if (/^[/#?]/.test(href) && !/^[/\\]{2}/.test(href)) return href;
  if (/^[a-z][a-z\d+.-]*:/i.test(href)) return null;
  if (/^[\w-]+(\.[\w-]+)+([/?#:].*)?$/.test(href)) return `https://${href}`;
  return null;
}

export type MentionCandidate = { id: string; display_name: string; email?: string | null };

/**
 * People matching what was typed after "@": names starting with the query first (any word of the
 * name counts), then names or emails containing it. Ties keep the incoming order.
 */
export function matchPeople<T extends MentionCandidate>(people: readonly T[], query: string, limit = 8): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return people.slice(0, limit);
  const scored: { p: T; score: number; i: number }[] = [];
  people.forEach((p, i) => {
    const name = p.display_name.toLowerCase();
    const email = (p.email ?? '').toLowerCase();
    let score = -1;
    if (name.startsWith(q)) score = 0;
    else if (name.split(/\s+/).some((w) => w.startsWith(q))) score = 1;
    else if (email.startsWith(q)) score = 2;
    else if (name.includes(q) || email.split('@')[0]!.includes(q)) score = 3;
    if (score >= 0) scored.push({ p, score, i });
  });
  return scored
    .sort((a, b) => a.score - b.score || a.i - b.i)
    .slice(0, limit)
    .map((s) => s.p);
}
