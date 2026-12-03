import { describe, expect, it } from 'vitest';

import { parseQuickAdd, type QuickAddContext, type QuickAddToken } from '../../lib/nlp';
import { descriptionDoc, ignoreKey, segmentInput, stillTyped, tokenChips } from './highlight';

// Thursday 8 October 2026, 11am in New York.
const now = new Date('2026-10-08T15:00:00Z');
const ctx: QuickAddContext = {
  now,
  tz: 'America/New_York',
  me: 'u-alex',
  members: [
    { id: 'u-alex', name: 'Alex Rivera', email: 'alex@orbit.test' },
    { id: 'u-sam', name: 'Sam Lee', email: 'sam@orbit.test' },
  ],
  tags: [{ id: 't-billing', name: 'billing' }],
};

const token = (start: number, end: number, text: string): QuickAddToken => ({ start, end, text, kind: 'tag', label: text.slice(1) });

describe('segmentInput', () => {
  it('covers every character exactly once', () => {
    const input = 'Send invoice tomorrow 3pm !high @sam #billing ~30m';
    const parsed = parseQuickAdd(input, ctx);
    const segments = segmentInput(input, parsed.tokens);
    expect(segments.map((s) => s.text).join('')).toBe(input);
    expect(segments.filter((s) => s.token).map((s) => s.text)).toEqual(['tomorrow 3pm', '!high', '@sam', '#billing', '~30m']);
    for (const s of segments) expect(input.slice(s.start, s.start + s.text.length)).toBe(s.text);
  });

  it('returns plain text when nothing is recognised, and nothing for an empty input', () => {
    expect(segmentInput('Just a title', [])).toEqual([{ start: 0, text: 'Just a title' }]);
    expect(segmentInput('', [])).toEqual([]);
  });

  it('skips overlapping, empty and out-of-range tokens instead of breaking the text', () => {
    const input = 'a #one #two';
    const segments = segmentInput(input, [token(2, 6, '#one'), token(4, 8, 'ne #'), token(8, 8, ''), token(8, 40, '#two…')]);
    expect(segments.map((s) => s.text).join('')).toBe(input);
    expect(segments.filter((s) => s.token)).toHaveLength(1);
  });

  it('accepts tokens in any order', () => {
    const input = '#a #b';
    const segments = segmentInput(input, [token(3, 5, '#b'), token(0, 2, '#a')]);
    expect(segments.map((s) => [s.text, !!s.token])).toEqual([
      ['#a', true],
      [' ', false],
      ['#b', true],
    ]);
  });
});

describe('tokenChips', () => {
  it('describes each token for its chip', () => {
    const parsed = parseQuickAdd('Send invoice tomorrow 3pm !high @sam #billing #q4 ~90m', ctx);
    const chips = tokenChips(parsed, { tz: ctx.tz, now });
    expect(chips.map((c) => [c.kind, c.label])).toEqual([
      ['date', 'Tomorrow, 3pm'],
      ['priority', 'High'],
      ['assignee', 'Sam Lee'],
      ['tag', 'billing'],
      ['tag', 'q4'],
      ['estimate', '1h 30m'],
    ]);
    expect(chips.find((c) => c.label === 'q4')?.isNew).toBe(true);
    expect(chips.find((c) => c.label === 'billing')?.isNew).toBe(false);
    expect(chips.find((c) => c.kind === 'priority')?.priority).toBe(2);
    expect(new Set(chips.map((c) => c.id)).size).toBe(chips.length);
  });

  it('shows a range as one chip and a start date as its own', () => {
    const range = tokenChips(parseQuickAdd('Offsite from monday to friday next week', ctx), { tz: ctx.tz, now });
    expect(range).toHaveLength(1);
    expect(range[0]!.label).toBe('Mon – Oct 16');
    const start = tokenChips(parseQuickAdd('Migration starting monday', ctx), { tz: ctx.tz, now });
    expect(start.map((c) => [c.kind, c.label])).toEqual([['start', 'Starts Mon']]);
  });

  it('says when a repeating task with no date first falls due', () => {
    const chips = tokenChips(parseQuickAdd('Pay rent every month on the 1st', ctx), { tz: ctx.tz, now });
    expect(chips).toHaveLength(1);
    expect(chips[0]).toMatchObject({ kind: 'recurrence', label: 'Every month on the 1st', detail: 'from Nov 1' });
    const dated = tokenChips(parseQuickAdd('Standup every weekday starting monday', ctx), { tz: ctx.tz, now });
    expect(dated.find((c) => c.kind === 'recurrence')?.detail).toBeUndefined();
  });

  it('gives each chip the key that makes parseQuickAdd leave it as text', () => {
    const input = 'Read chapter Tomorrow';
    const [chip] = tokenChips(parseQuickAdd(input, ctx), { tz: ctx.tz, now });
    expect(chip!.key).toBe('tomorrow');
    const again = parseQuickAdd(input, ctx, new Set([chip!.key]));
    expect(again.tokens).toEqual([]);
    expect(again.title).toBe(input);
  });
});

describe('ignore keys', () => {
  it('normalise like the parser and track whether the text is still typed', () => {
    expect(ignoreKey('  @Sam ')).toBe('@sam');
    expect(stillTyped('Lunch with @SAM', '@sam')).toBe(true);
    expect(stillTyped('Lunch with', '@sam')).toBe(false);
    expect(stillTyped('anything', '')).toBe(false);
  });
});

describe('descriptionDoc', () => {
  it('turns lines into paragraphs and keeps a plain-text copy', () => {
    const doc = descriptionDoc('\n\nFirst line\n\nSecond line\n\n\n\nThird  \n');
    expect(doc?.description).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'First line' }] },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Second line' }] },
        { type: 'paragraph' },
        { type: 'paragraph' },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Third' }] },
      ],
    });
    expect(doc?.description_text).toBe('First line\n\nSecond line\n\nThird');
  });

  it('is null for blank text', () => {
    expect(descriptionDoc('  \n \n')).toBeNull();
  });
});
