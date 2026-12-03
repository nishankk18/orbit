import type { KeyboardEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { containKeys, withContainedKeys } from './layer';

function key(k: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) {
  const stopPropagation = vi.fn();
  const event = { key: k, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods, stopPropagation } as unknown as KeyboardEvent;
  return { event, stopPropagation };
}

describe('containKeys', () => {
  it('keeps navigation keys inside the layer', () => {
    for (const k of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ']) {
      const { event, stopPropagation } = key(k);
      containKeys(event);
      expect(stopPropagation, k).toHaveBeenCalledOnce();
    }
    // Shift+arrows still move within the layer (range selection in a text box, say).
    const shifted = key('ArrowDown', { shiftKey: true });
    containKeys(shifted.event);
    expect(shifted.stopPropagation).toHaveBeenCalledOnce();
  });

  it('lets Escape, typing and modifier shortcuts through', () => {
    for (const [k, mods] of [
      ['Escape', {}],
      ['a', {}],
      ['?', {}],
      ['Tab', {}],
      ['k', { metaKey: true }],
      ['Enter', { metaKey: true }],
      ['ArrowDown', { altKey: true }],
      ['z', { ctrlKey: true }],
    ] as const) {
      const { event, stopPropagation } = key(k, mods);
      containKeys(event);
      expect(stopPropagation, `${k} ${JSON.stringify(mods)}`).not.toHaveBeenCalled();
    }
  });

  it('runs the caller’s own handler first', () => {
    const calls: string[] = [];
    const { event, stopPropagation } = key('Enter');
    stopPropagation.mockImplementation(() => calls.push('contained'));
    withContainedKeys(() => calls.push('own'))(event);
    expect(calls).toEqual(['own', 'contained']);
  });
});
