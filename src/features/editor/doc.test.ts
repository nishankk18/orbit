import { describe, expect, it } from 'vitest';

import type { RichDoc } from '../../lib/types';
import { isDocEmpty, matchPeople, mentionDoc, safeHref, sameDoc } from './doc';

const p = (text: string): RichDoc => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const doc = (...content: RichDoc[]): RichDoc => ({ type: 'doc', content });

describe('isDocEmpty', () => {
  it('treats null, an empty doc and blank paragraphs as empty', () => {
    expect(isDocEmpty(null)).toBe(true);
    expect(isDocEmpty(doc({ type: 'paragraph' }))).toBe(true);
    expect(isDocEmpty(doc({ type: 'paragraph' }, p('   ')))).toBe(true);
  });
  it('sees text, mentions, rules and checklist items', () => {
    expect(isDocEmpty(doc(p('hi')))).toBe(false);
    expect(isDocEmpty(doc({ type: 'paragraph', content: [{ type: 'mention', attrs: { id: 'u', label: 'Sam' } }] }))).toBe(false);
    expect(isDocEmpty(doc({ type: 'horizontalRule' }))).toBe(false);
    expect(isDocEmpty(doc({ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] }] }))).toBe(false);
  });
});

describe('sameDoc', () => {
  it('ignores key order (jsonb reorders keys)', () => {
    const a = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x', marks: [{ type: 'bold' }] }] }] };
    const b = { content: [{ content: [{ marks: [{ type: 'bold' }], text: 'x', type: 'text' }], type: 'paragraph' }], type: 'doc' };
    expect(sameDoc(a, b)).toBe(true);
  });
  it('treats every empty form as the same', () => {
    expect(sameDoc(null, doc({ type: 'paragraph' }))).toBe(true);
    expect(sameDoc(undefined, null)).toBe(true);
  });
  it('notices real differences', () => {
    expect(sameDoc(doc(p('a')), doc(p('b')))).toBe(false);
    expect(sameDoc(null, doc(p('b')))).toBe(false);
    expect(sameDoc(doc(p('a')), doc(p('a'), { type: 'paragraph' }))).toBe(false);
  });
});

describe('safeHref', () => {
  it('keeps web, mail and phone links and relative paths', () => {
    expect(safeHref('https://orbit.app/x')).toBe('https://orbit.app/x');
    expect(safeHref('mailto:a@b.co')).toBe('mailto:a@b.co');
    expect(safeHref('tel:+15551234')).toBe('tel:+15551234');
    expect(safeHref('/acme/list/1')).toBe('/acme/list/1');
    expect(safeHref('#section')).toBe('#section');
  });
  it('adds https to bare domains', () => {
    expect(safeHref('example.com')).toBe('https://example.com');
    expect(safeHref(' docs.example.com/a?b=1 ')).toBe('https://docs.example.com/a?b=1');
  });
  it('refuses anything that could run script', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('JavaScript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,<script>')).toBeNull();
    expect(safeHref('//evil.example')).toBeNull();
    expect(safeHref('/\\evil.example')).toBeNull();
    expect(safeHref('not a link')).toBeNull();
    expect(safeHref(42)).toBeNull();
  });
});

describe('matchPeople', () => {
  const people = [
    { id: '1', display_name: 'Alex Kim', email: 'alex@orbit.test' },
    { id: '2', display_name: 'Sam Lee', email: 'sam@orbit.test' },
    { id: '3', display_name: 'Samira Alexander', email: 'sa@orbit.test' },
    { id: '4', display_name: 'Jordan Diaz', email: 'jd@orbit.test' },
  ];
  it('returns everyone (up to the limit) for an empty query', () => {
    expect(matchPeople(people, '').map((x) => x.id)).toEqual(['1', '2', '3', '4']);
    expect(matchPeople(people, '', 2)).toHaveLength(2);
  });
  it('ranks name prefixes, then word prefixes, then emails, then substrings', () => {
    expect(matchPeople(people, 'sam').map((x) => x.id)).toEqual(['2', '3']);
    expect(matchPeople(people, 'alex').map((x) => x.id)).toEqual(['1', '3']);
    expect(matchPeople(people, 'jd').map((x) => x.id)).toEqual(['4']);
    expect(matchPeople(people, 'IAZ').map((x) => x.id)).toEqual(['4']);
    expect(matchPeople(people, 'zzz')).toEqual([]);
  });
});

describe('mentionDoc', () => {
  it('builds a paragraph with the mention and a trailing space', () => {
    expect(mentionDoc({ id: 'u1', display_name: 'Sam Lee' })).toEqual(
      doc({ type: 'paragraph', content: [{ type: 'mention', attrs: { id: 'u1', label: 'Sam Lee' } }, { type: 'text', text: ' ' }] }),
    );
  });
});
