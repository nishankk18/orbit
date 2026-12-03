import { describe, expect, it } from 'vitest';

import { arrowHead, arrowPath, isViolated, roundedPath, routeArrow, STUB, wouldCycle } from './arrows';
import type { Span } from './spans';

describe('routeArrow', () => {
  it('steps out, drops and runs in when there is room', () => {
    expect(routeArrow(100, 18, 200, 90, 36)).toEqual([
      [100, 18],
      [100 + STUB, 18],
      [100 + STUB, 90],
      [200, 90],
    ]);
  });

  it('loops back through the gap between rows when the target starts earlier', () => {
    const down = routeArrow(200, 18, 120, 90, 36);
    expect(down).toEqual([
      [200, 18],
      [210, 18],
      [210, 36],
      [110, 36],
      [110, 90],
      [120, 90],
    ]);
    const up = routeArrow(200, 90, 120, 18, 36);
    expect(up[2]).toEqual([210, 72]);
    // Always enters the target horizontally, from the left.
    expect(up[up.length - 2]![1]).toBe(18);
    expect(up[up.length - 2]![0]).toBeLessThan(120);
  });
});

describe('roundedPath', () => {
  it('rounds every corner', () => {
    expect(roundedPath([[0, 0], [10, 0], [10, 20]], 4)).toBe('M0 0 L6 0 Q10 0 10 4 L10 20');
  });

  it('never rounds more than half a segment, and drops repeated points', () => {
    expect(roundedPath([[0, 0], [2, 0], [2, 0], [2, 20]], 5)).toBe('M0 0 L1 0 Q2 0 2 1 L2 20');
  });

  it('draws a head that points right', () => {
    expect(arrowHead(50, 10, 6)).toBe('M50 10 L44 6.3 L44 13.7 Z');
    const a = arrowPath(0, 18, 100, 54, 36);
    expect(a.line.startsWith('M0 18')).toBe(true);
    expect(a.line.endsWith('L95 54')).toBe(true);
  });
});

describe('isViolated', () => {
  const span = (start: string, end: string, extra: Partial<Span> = {}): Span => ({ start, end, kind: 'range', ...extra });

  it('flags a blocked task that starts on or before the blocker’s last day', () => {
    expect(isViolated(span('2026-10-01', '2026-10-05'), span('2026-10-06', '2026-10-08'))).toBe(false);
    expect(isViolated(span('2026-10-01', '2026-10-05'), span('2026-10-05', '2026-10-08'))).toBe(true);
    expect(isViolated(span('2026-10-01', '2026-10-05'), span('2026-10-02', '2026-10-08'))).toBe(true);
  });

  it('compares timed dates on the same day exactly', () => {
    const blocker = span('2026-10-01', '2026-10-05', { endAt: Date.parse('2026-10-05T14:00:00Z') });
    expect(isViolated(blocker, span('2026-10-05', '2026-10-08', { startAt: Date.parse('2026-10-05T16:00:00Z') }))).toBe(false);
    expect(isViolated(blocker, span('2026-10-05', '2026-10-08', { startAt: Date.parse('2026-10-05T10:00:00Z') }))).toBe(true);
  });
});

describe('wouldCycle', () => {
  const edges = [
    { from_task_id: 'a', to_task_id: 'b' },
    { from_task_id: 'b', to_task_id: 'c' },
  ];

  it('finds loops through any number of steps', () => {
    expect(wouldCycle(edges, 'c', 'a')).toBe(true);
    expect(wouldCycle(edges, 'b', 'a')).toBe(true);
    expect(wouldCycle(edges, 'a', 'a')).toBe(true);
  });

  it('allows anything that keeps the graph acyclic', () => {
    expect(wouldCycle(edges, 'a', 'c')).toBe(false);
    expect(wouldCycle(edges, 'c', 'd')).toBe(false);
  });
});
