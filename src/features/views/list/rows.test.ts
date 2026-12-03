import { describe, expect, it } from 'vitest';

import { lastRankOf, lineageOf, rangeSelection } from './rows';

describe('rangeSelection', () => {
  it('covers the rows between the anchor and the click, either way round', () => {
    const rows = ['a', 'b', 'c', 'd'];
    expect(rangeSelection(rows, 'b', 3)).toEqual(['b', 'c', 'd']);
    expect(rangeSelection(rows, 'd', 0)).toEqual(['a', 'b', 'c', 'd']);
    expect(rangeSelection(rows, 'c', 2)).toEqual(['c']);
  });

  it('measures from the nearest copy of an anchor shown in two groups', () => {
    // Grouped by assignee: "x" is under both Alex and Sam.
    const rows = ['x', 'a', 'b', 'c', 'x', 'd'];
    expect(rangeSelection(rows, 'x', 5)).toEqual(['x', 'd']);
    expect(rangeSelection(rows, 'x', 1)).toEqual(['x', 'a']);
    // A task met twice in the range is selected once.
    expect(rangeSelection(['x', 'a', 'x'], 'a', 2)).toEqual(['a', 'x']);
  });

  it('gives up when the anchor is off screen or there is none', () => {
    expect(rangeSelection(['a', 'b'], 'hidden', 1)).toBeNull();
    expect(rangeSelection(['a', 'b'], null, 1)).toBeNull();
    expect(rangeSelection(['a', 'b'], 'a', -1)).toBeNull();
  });
});

describe('lastRankOf', () => {
  const row = (rank: string) => ({ task: { rank } }) as never;
  it('is the highest rank in the group, not the last row shown', () => {
    expect(lastRankOf({ rows: [row('a5'), row('a1')] })).toBe('a5');
    expect(lastRankOf({ rows: [] })).toBeNull();
  });
});

describe('lineageOf', () => {
  const parentOf = new Map<string, string | null>([
    ['top', null],
    ['mid', 'top'],
    ['bottom', 'mid'],
  ]);
  it('walks up to the top', () => {
    expect([...lineageOf(parentOf, 'bottom')]).toEqual(['bottom', 'mid', 'top']);
    expect([...lineageOf(parentOf, null)]).toEqual([]);
  });
  it('stops on a loop rather than spinning', () => {
    const loop = new Map<string, string | null>([
      ['a', 'b'],
      ['b', 'a'],
    ]);
    expect([...lineageOf(loop, 'a')]).toEqual(['a', 'b']);
  });
});
