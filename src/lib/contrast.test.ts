import { describe, expect, it } from 'vitest';

import { inkOn } from './contrast';

describe('inkOn', () => {
  it('picks dark ink on light colours and white on dark ones', () => {
    expect(inkOn('#84cc16')).toBe('#1b1b20'); // lime
    expect(inkOn('#f59e0b')).toBe('#1b1b20'); // amber
    expect(inkOn('#5b5bd6')).toBe('#ffffff'); // accent
    expect(inkOn('#111')).toBe('#ffffff');
  });
  it('falls back to white for values it cannot read', () => {
    expect(inkOn(null)).toBe('#ffffff');
    expect(inkOn('var(--accent)')).toBe('#ffffff');
  });
});
