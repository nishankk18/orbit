import { describe, expect, it } from 'vitest';

import { containsWords, itemScore, matchScore, namesAction, normalize, rankMatches } from './match';

describe('matchScore', () => {
  it('matches everything on an empty query', () => {
    expect(matchScore('Anything', '  ')).toBeGreaterThan(0);
  });

  it('ranks prefix over word start over substring over loose', () => {
    const prefix = matchScore('Launch plan', 'lau');
    const wordStart = matchScore('Q4 launch plan', 'lau');
    const inside = matchScore('Relaunch', 'lau');
    const loose = matchScore('Everything', 'evry');
    expect(prefix).toBeGreaterThan(wordStart);
    expect(wordStart).toBeGreaterThan(inside);
    expect(inside).toBeGreaterThan(loose);
    expect(loose).toBeGreaterThan(0);
  });

  it('needs every word and ignores case and accents', () => {
    expect(matchScore('Go to Settings', 'go set')).toBeGreaterThan(0);
    expect(matchScore('Go to Settings', 'go inbox')).toBe(0);
    expect(matchScore('Café roadmap', 'CAFE')).toBeGreaterThan(0);
  });

  it('does not loosely match short words', () => {
    expect(matchScore('Engineering', 'eg')).toBe(0);
  });

  it('rewards an exact match', () => {
    expect(matchScore('Design', 'design')).toBeGreaterThan(matchScore('Design system', 'design'));
  });
});

describe('normalize', () => {
  it('collapses whitespace', () => {
    expect(normalize('  Hello   World ')).toBe('hello world');
  });
});

describe('rankMatches', () => {
  const items = [
    { name: 'Roadmap', path: 'Engineering / Roadmap' },
    { name: 'Launch plan', path: 'Marketing / Q4 / Launch plan' },
    { name: 'Marketing', path: 'Marketing' },
  ];

  it('orders by score and keeps input order for ties', () => {
    // A list inside Marketing beats a name that merely contains "ma".
    expect(rankMatches(items, 'ma', (i) => [i.name, i.path]).map((i) => i.name)).toEqual(['Marketing', 'Launch plan', 'Roadmap']);
    const twins = [{ name: 'Plan B' }, { name: 'Plan A' }];
    expect(rankMatches(twins, 'plan', (i) => [i.name]).map((i) => i.name)).toEqual(['Plan B', 'Plan A']);
  });

  it('matches on secondary text for a little less', () => {
    expect(rankMatches(items, 'marketing launch', (i) => [i.name, i.path]).map((i) => i.name)).toEqual(['Launch plan']);
  });

  it('limits and passes everything through on an empty query', () => {
    expect(rankMatches(items, '', (i) => [i.name], 2)).toHaveLength(2);
    expect(rankMatches(items, 'zzz', (i) => [i.name])).toEqual([]);
  });
});

describe('containsWords', () => {
  it('needs every word as written in one of the texts', () => {
    expect(containsWords(['Launch plan', 'Marketing / Q4 / Launch plan'], 'q4 launch')).toBe(true);
    expect(containsWords(['Café roadmap'], 'CAFE road')).toBe(true);
    // Words split across two texts, or only their letters in order, do not count.
    expect(containsWords(['Launch plan', 'Marketing'], 'marketing plan')).toBe(false);
    expect(containsWords(['E2E palette over task panel ax5pw'], 'panel task two')).toBe(false);
    expect(containsWords(['Everything'], 'evry')).toBe(false);
    expect(containsWords(['Anything'], '  ')).toBe(false);
  });
});

describe('namesAction', () => {
  const lead = (query: string, label: string, place?: string) => namesAction(query, label, itemScore([label], query), place ? itemScore([place], query) : 0);

  it('leads with an action whose name was typed, over places that merely contain the words', () => {
    expect(lead('go to inbox', 'Go to Inbox', 'Sprint: go to Home, Inbox, Everything')).toBe(true);
    expect(lead('new sp', 'New space', 'Newsletter specs')).toBe(true);
    expect(lead('Create task', 'Create task')).toBe(true);
  });

  it('leaves places and tasks first otherwise', () => {
    // A word from the middle of the name, a place that matches as well, or nothing typed.
    expect(lead('inbox', 'Go to Inbox')).toBe(false);
    expect(lead('go', 'Go to Home', 'Google Ads')).toBe(false);
    expect(lead('marketing', 'Go to Home', 'Marketing')).toBe(false);
    expect(lead('  ', 'Go to Home')).toBe(false);
  });
});
