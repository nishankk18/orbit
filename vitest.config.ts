import { defineConfig } from 'vitest/config';

/**
 * Node by default: the view engine, formulas, date parsing and recurrence are pure and fast to
 * test there. A file that needs a DOM opts in with `// @vitest-environment jsdom` at the top.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'worker/**/*.test.ts', 'scripts/**/*.test.ts'],
    restoreMocks: true,
  },
});
