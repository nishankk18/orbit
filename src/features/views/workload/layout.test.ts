import { describe, expect, it } from 'vitest';

import { gridLayout, minDayWidth } from './layout';

const week = [false, false, false, false, false, true, true];
const twoWeeks = [...week, ...week];
const month = [...twoWeeks, ...twoWeeks];

describe('gridLayout', () => {
  it('shares the room between days, weekends at half width', () => {
    const l = gridLayout(1400, twoWeeks);
    expect(l.narrow).toBe(false);
    // 1400 - 232 - 104 - 1 = 1063 over 10 weekdays + 4 half weekends = 12 units.
    expect(l.widths[0]).toBe(88);
    expect(l.widths[5]).toBe(44);
    expect(l.total).toBe(232 + 10 * 88 + 4 * 44 + 104);
    expect(l.total).toBeLessThanOrEqual(1400);
    expect(l.compact).toBe(false);
  });

  it('keeps offsets in step with widths', () => {
    const l = gridLayout(1200, week);
    expect(l.offsets[0]).toBe(0);
    for (let i = 1; i < week.length; i++) expect(l.offsets[i]).toBe(l.offsets[i - 1]! + l.widths[i - 1]!);
  });

  it('never shrinks days below their minimum; the grid scrolls instead', () => {
    const l = gridLayout(375, twoWeeks);
    expect(l.narrow).toBe(true);
    expect(l.person).toBe(148);
    expect(l.widths[0]).toBe(minDayWidth(14, true));
    expect(l.widths[5]).toBe(30);
    expect(l.total).toBeGreaterThan(375);
    expect(l.compact).toBe(true);
  });

  it('caps very wide days', () => {
    const l = gridLayout(4000, week);
    expect(l.widths[0]).toBe(220);
  });

  it('goes compact for a month on a laptop', () => {
    const l = gridLayout(1280, month);
    expect(l.compact).toBe(true);
    expect(l.widths[0]).toBeGreaterThanOrEqual(48);
  });

  it('copes with an unmeasured container', () => {
    const l = gridLayout(0, week);
    expect(l.narrow).toBe(false);
    expect(l.widths[0]).toBe(96);
  });
});
