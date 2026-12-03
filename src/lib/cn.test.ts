import { describe, expect, it } from 'vitest';

import { cn } from './cn';

describe('cn', () => {
  it('lets later utilities win', () => {
    expect(cn('h-8 px-3', 'h-7')).toBe('px-3 h-7');
    expect(cn('text-ink hover:bg-hover', 'text-danger')).toBe('hover:bg-hover text-danger');
    expect(cn('max-w-lg w-full', 'max-w-2xl')).toBe('w-full max-w-2xl');
    expect(cn('shadow-card', 'shadow-pop')).toBe('shadow-pop');
  });

  it('keeps font size and colour apart', () => {
    expect(cn('text-[13px] text-ink-2', 'text-accent-ink')).toBe('text-[13px] text-accent-ink');
  });

  it('skips falsy parts', () => {
    expect(cn('a', false, null, undefined, 'b')).toBe('a b');
  });
});
