import { extendTailwindMerge } from 'tailwind-merge';

/** Orbit's own shadow and animation names, so later utilities override earlier ones correctly. */
const merge = extendTailwindMerge({
  extend: {
    classGroups: {
      shadow: [{ shadow: ['pop', 'card', 'lift'] }],
      animate: [{ animate: ['in', 'pop', 'slide'] }],
    },
  },
});

/**
 * Join class names, skipping falsy ones. Conflicting Tailwind utilities are merged so a caller's
 * className (h-7, text-danger, max-w-2xl) wins over a primitive's default (h-8, text-ink, max-w-lg).
 */
export function cn(...parts: (string | false | null | undefined)[]): string {
  return merge(parts.filter(Boolean).join(' '));
}
