/**
 * Dependency arrows: the elbowed route from the end of a blocking bar to the start of the bar it
 * blocks, drawn as an SVG path with rounded corners, plus the rules for when a dependency is
 * violated and when a new one would close a loop.
 */
import type { Span } from './spans';

export type Point = readonly [number, number];

/** How far an arrow runs straight out of a bar before it turns. */
export const STUB = 10;
export const CORNER = 5;
export const HEAD = 6;

/**
 * Finish-to-start routing. With room between the bars the arrow steps out, drops to the target
 * row and runs in. When the target starts left of that, it drops to the gap between the rows,
 * runs back past the target's start and comes in from the left, so it always enters horizontally.
 */
export function routeArrow(x1: number, y1: number, x2: number, y2: number, rowH: number): Point[] {
  if (x2 - x1 >= STUB * 2) {
    const xv = x1 + STUB;
    return [
      [x1, y1],
      [xv, y1],
      [xv, y2],
      [x2, y2],
    ];
  }
  const ym = y1 + (y2 >= y1 ? 1 : -1) * (rowH / 2);
  return [
    [x1, y1],
    [x1 + STUB, y1],
    [x1 + STUB, ym],
    [x2 - STUB, ym],
    [x2 - STUB, y2],
    [x2, y2],
  ];
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** A polyline as a path whose corners are rounded (never by more than half a segment). */
export function roundedPath(points: readonly Point[], radius = CORNER): string {
  const pts = points.filter((p, i) => i === 0 || p[0] !== points[i - 1]![0] || p[1] !== points[i - 1]![1]);
  if (!pts.length) return '';
  let d = `M${r1(pts[0]![0])} ${r1(pts[0]![1])}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1]!;
    const [cx, cy] = pts[i]!;
    const [nx, ny] = pts[i + 1]!;
    const lin = Math.hypot(cx - px, cy - py);
    const lout = Math.hypot(nx - cx, ny - cy);
    const r = Math.min(radius, lin / 2, lout / 2);
    const ax = cx - ((cx - px) / lin) * r;
    const ay = cy - ((cy - py) / lin) * r;
    const bx = cx + ((nx - cx) / lout) * r;
    const by = cy + ((ny - cy) / lout) * r;
    d += ` L${r1(ax)} ${r1(ay)} Q${r1(cx)} ${r1(cy)} ${r1(bx)} ${r1(by)}`;
  }
  const last = pts[pts.length - 1]!;
  if (pts.length > 1) d += ` L${r1(last[0])} ${r1(last[1])}`;
  return d;
}

/** A filled arrowhead whose tip is at (x, y), pointing right. */
export function arrowHead(x: number, y: number, size = HEAD): string {
  const back = r1(x - size);
  const half = r1(size * 0.62);
  return `M${r1(x)} ${r1(y)} L${back} ${r1(y - half)} L${back} ${r1(y + half)} Z`;
}

/** The whole arrow: the routed line stops where the head begins so the tip stays sharp. */
export function arrowPath(x1: number, y1: number, x2: number, y2: number, rowH: number): { line: string; head: string } {
  return { line: roundedPath(routeArrow(x1, y1, x2 - HEAD + 1, y2, rowH)), head: arrowHead(x2, y2) };
}

/**
 * A blocked task should start after its blocker ends. Two timed dates compare as instants;
 * otherwise by day, where an all-day blocker fills its whole last day.
 */
export function isViolated(blocker: Span, blocked: Span): boolean {
  if (blocker.endAt !== undefined && blocked.startAt !== undefined && blocker.end === blocked.start) return blocked.startAt < blocker.endAt;
  return blocked.start <= blocker.end;
}

export type Edge = { from_task_id: string; to_task_id: string };

/** Would `from` → `to` close a loop, i.e. does `to` already (transitively) block `from`? */
export function wouldCycle(edges: readonly Edge[], from: string, to: string): boolean {
  if (from === to) return true;
  const out = new Map<string, string[]>();
  for (const e of edges) {
    const list = out.get(e.from_task_id);
    if (list) list.push(e.to_task_id);
    else out.set(e.from_task_id, [e.to_task_id]);
  }
  const seen = new Set<string>([to]);
  const queue = [to];
  while (queue.length) {
    const id = queue.pop()!;
    for (const next of out.get(id) ?? []) {
      if (next === from) return true;
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}
