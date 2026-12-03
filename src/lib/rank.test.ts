import { describe, expect, it } from 'vitest';

import { compareRank, rankBetween, rankForIndex } from './rank';

describe('rank', () => {
  it('always lands strictly between its neighbours', () => {
    for (let i = 0; i < 200; i++) {
      const k = rankBetween('a1', 'a2');
      expect(k > 'a1' && k < 'a2').toBe(true);
    }
    expect(rankBetween(null, 'a0') < 'a0').toBe(true);
    expect(rankBetween('a0', null) > 'a0').toBe(true);
  });

  it('copes with neighbours that collided', () => {
    expect(rankBetween('a1', 'a1') > 'a1').toBe(true);
  });

  it('keeps dense insertions ordered', () => {
    const items = [{ rank: 'a0' }, { rank: 'a1' }];
    for (let i = 0; i < 50; i++) items.splice(1, 0, { rank: rankForIndex(items, 1) });
    const ranks = items.map((x) => x.rank);
    expect([...ranks].sort()).toEqual(ranks);
    expect(new Set(ranks).size).toBe(ranks.length);
  });

  it('breaks ties by id', () => {
    expect(compareRank({ rank: 'a1', id: 'b' }, { rank: 'a1', id: 'a' })).toBe(1);
  });

  it('keeps working next to malformed keys', () => {
    for (const [a, b] of [['a:', null], ['a;', 'a<'], [null, 'a:'], ['a1', 'a:'], ['zz!', null]] as const) {
      const k = rankBetween(a, b);
      if (a) expect(k > a).toBe(true);
      if (b) expect(k < b).toBe(true);
    }
  });
});
