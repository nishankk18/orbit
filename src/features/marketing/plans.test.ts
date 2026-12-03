import { describe, expect, it } from 'vitest';

import { monthlyTotal, PLANS } from './plans';

const pro = PLANS.find((p) => p.id === 'pro')!;
const business = PLANS.find((p) => p.id === 'business')!;

describe('monthlyTotal', () => {
  it('bills exactly one seat per member, with no minimum or bundle', () => {
    expect(monthlyTotal(pro, 1)).toBe(8);
    expect(monthlyTotal(pro, 4)).toBe(32);
    expect(monthlyTotal(business, 4)).toBe(56);
  });

  it('never goes negative or charges for part of a seat', () => {
    expect(monthlyTotal(pro, 0)).toBe(0);
    expect(monthlyTotal(pro, -3)).toBe(0);
    expect(monthlyTotal(pro, 2.7)).toBe(16);
  });
});
