import type { KeyboardEvent } from 'react';

const OWN_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ']);

/**
 * Keeps a floating layer's navigation keys to itself. Portals still bubble React events to the
 * component that rendered them, so without this an arrow or Enter in a picker opened from a list
 * row also moves the row focus or opens the task behind it. Escape is left alone (Radix closes
 * layers from a document listener) and so are modifier shortcuts like ⌘K.
 */
export function containKeys(e: KeyboardEvent) {
  if (OWN_KEYS.has(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) e.stopPropagation();
}

/** Wraps a caller's onKeyDown so it still runs before the keys are contained. */
export function withContainedKeys<E extends KeyboardEvent>(own?: (e: E) => void) {
  return (e: E) => {
    own?.(e);
    containKeys(e);
  };
}
