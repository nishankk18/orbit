/**
 * What the timeline draws: the two header tiers, the background grid (weekends, column lines, row
 * highlights, the Today line) and the bars and milestones themselves.
 */
import { memo } from 'react';

import { cn } from '../../../lib/cn';
import type { Zoom, HeaderTiers } from './geometry';
import { GROUP_H, HEADER_H, ROW_H, TIER_BOTTOM_H, TIER_TOP_H } from './layout';
import type { DragMode } from './spans';

export const BAR_H = 20;
export const DIAMOND = 14;
/** Narrower than this and a bar has no room for resize handles. */
const HANDLES_MIN = 18;
/** Below this the handles slim down so a one-day bar at week zoom still has a middle to move by. */
const HANDLES_WIDE = 32;

export function TimelineHeader({ tiers, zoom, width, stickyLeft, nowX }: { tiers: HeaderTiers; zoom: Zoom; width: number; stickyLeft: number; nowX: number | null }) {
  return (
    <div className="relative shrink-0 overflow-clip border-b border-line bg-canvas select-none" style={{ width, height: HEADER_H }} aria-hidden>
      {tiers.top.map((c) => (
        <div key={c.key} className="absolute top-0 flex items-center border-l border-line/70" style={{ left: c.x, width: c.w, height: TIER_TOP_H }}>
          {/* Sticky, so the month or year stays readable while its cell scrolls past. */}
          <span className="sticky truncate px-2 text-xs font-medium text-ink-2" style={{ left: stickyLeft }}>
            {c.label}
          </span>
        </div>
      ))}
      {tiers.bottom.map((c) =>
        zoom === 'day' ? (
          <div key={c.key} className="absolute flex flex-col items-center justify-center gap-px border-t border-l border-line/50 leading-none" style={{ left: c.x, width: c.w, top: TIER_TOP_H, height: TIER_BOTTOM_H }}>
            <span className={cn('text-[9px] font-medium', c.weekend ? 'text-ink-4' : 'text-ink-3')}>{c.sub}</span>
            <span className={cn('flex h-4 min-w-4 items-center justify-center rounded-full px-0.5 text-[11px] tabular-nums', c.today ? 'bg-accent font-semibold text-white' : c.weekend ? 'text-ink-4' : 'text-ink-2')}>{c.label}</span>
          </div>
        ) : (
          // Clip rather than hide: a hidden overflow would trap the sticky label inside its cell.
          <div key={c.key} className="absolute flex items-center overflow-clip border-t border-l border-line/50" style={{ left: c.x, width: c.w, top: TIER_TOP_H, height: TIER_BOTTOM_H }}>
            {/* Sticky like the tier above, so a wide month or week keeps its name in view. */}
            <span className={cn('sticky truncate px-1.5 text-[11px]', c.today ? 'font-semibold text-accent-ink' : 'text-ink-3')} style={{ left: stickyLeft }}>
              {c.label}
            </span>
          </div>
        ),
      )}
      {nowX !== null && <div className="absolute bottom-0 size-2 -translate-x-1/2 translate-y-1/2 rounded-full bg-accent" style={{ left: nowX }} />}
    </div>
  );
}

export type Band = { top: number; height: number; tone: 'hover' | 'selected' | 'focused' };

export function TimelineGrid({ weekends, lines, bands, nowX }: { weekends: { x: number; w: number }[]; lines: { key: string; x: number }[]; bands: Band[]; nowX: number | null }) {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {weekends.map((b) => (
        <div key={b.x} className="absolute inset-y-0 bg-muted/45" style={{ left: b.x, width: b.w }} />
      ))}
      {lines.map((l) => (
        <div key={l.key} className="absolute inset-y-0 w-px bg-line/60" style={{ left: l.x }} />
      ))}
      {bands.map((b) => (
        <div
          key={`${b.tone}${b.top}`}
          className={cn('absolute inset-x-0', b.tone === 'selected' ? 'bg-accent-soft/80' : b.tone === 'focused' ? 'bg-accent-soft/40' : 'bg-hover/70')}
          style={{ top: b.top, height: b.height }}
        />
      ))}
      {nowX !== null && <div data-gantt-now="" className="absolute inset-y-0 w-px bg-accent/80" style={{ left: nowX }} />}
    </div>
  );
}

/** Grab handlers bars share; one stable object so memoised bars skip re-rendering. */
export type BarApi = {
  begin(e: React.PointerEvent, taskId: string, part: DragMode | 'link'): void;
};

type BarProps = {
  taskId: string;
  title: string;
  top: number;
  /** Left edge and width; a milestone's box is its diamond. */
  x: number;
  w: number;
  milestone: boolean;
  color: string;
  progress: number;
  done: boolean;
  /** Shown only as the parent of a subtask that matched the filters. */
  muted: boolean;
  editable: boolean;
  selected: boolean;
  /** Being dragged (or pressed long enough on touch to drag). */
  lifted: boolean;
  /** Under the pointer while a dependency is being drawn. */
  target: boolean;
  api: BarApi;
};

export const Bar = memo(function Bar({ taskId, title, top, x, w, milestone, color, progress, done, muted, editable, selected, lifted, target, api }: BarProps) {
  const handles = editable && !milestone && w >= HANDLES_MIN;
  const handleW = w >= HANDLES_WIDE ? 'w-2' : 'w-[5px]';
  return (
    <div
      data-gantt-bar=""
      data-gantt-task={taskId}
      className={cn('group/bar absolute flex items-center select-none', (done || muted) && !lifted && 'opacity-55')}
      style={{ top, left: x, height: ROW_H, WebkitTouchCallout: 'none' }}
      onPointerDown={(e) => {
        e.stopPropagation();
        const part = (e.target as HTMLElement).closest<HTMLElement>('[data-part]')?.dataset.part as DragMode | 'link' | undefined;
        api.begin(e, taskId, part ?? 'move');
      }}
    >
      {milestone ? (
        <div className={cn('flex shrink-0 items-center justify-center', editable ? 'cursor-grab' : 'cursor-pointer', lifted && 'cursor-grabbing')} style={{ width: DIAMOND, height: DIAMOND }}>
          <div
            className={cn('size-2.5 rounded-[2px] transition-[box-shadow,transform]', lifted && 'shadow-lift', (selected || target) && 'ring-2 ring-accent ring-offset-1 ring-offset-canvas')}
            style={{ background: color, transform: `rotate(45deg) scale(${lifted ? 1.15 : 1})` }}
          />
        </div>
      ) : (
        <div
          className={cn(
            // The edge is an inset ring, not an inline box-shadow: an inline one would replace the
            // selection ring and the hover and lift shadows, which are box-shadows too.
            'relative shrink-0 overflow-hidden rounded-[5px] inset-ring inset-ring-(--bar-edge) transition-shadow',
            editable ? 'cursor-grab' : 'cursor-pointer',
            lifted ? 'cursor-grabbing shadow-lift' : 'group-hover/bar:shadow-card',
            (selected || target) && 'ring-2 ring-accent ring-offset-1 ring-offset-canvas',
          )}
          style={{ width: w, height: BAR_H, background: `color-mix(in srgb, ${color} 30%, var(--canvas))`, '--bar-edge': `color-mix(in srgb, ${color} 45%, transparent)` } as React.CSSProperties}
        >
          {progress > 0 && <div className="absolute inset-y-0 left-0" style={{ width: `${Math.min(1, progress) * 100}%`, background: color }} />}
          {handles && (
            <>
              <div data-part="start" className={cn('absolute inset-y-0 left-0 flex cursor-ew-resize touch-none items-center justify-center', handleW)}>
                <span className="h-2.5 w-0.5 rounded-full bg-ink/35 opacity-0 transition-opacity group-hover/bar:opacity-100 pointer-coarse:opacity-80" />
              </div>
              <div data-part="end" className={cn('absolute inset-y-0 right-0 flex cursor-ew-resize touch-none items-center justify-center', handleW)}>
                <span className="h-2.5 w-0.5 rounded-full bg-ink/35 opacity-0 transition-opacity group-hover/bar:opacity-100 pointer-coarse:opacity-80" />
              </div>
            </>
          )}
        </div>
      )}
      {editable ? (
        <div data-part="link" title="Drag to a task that waits on this one" className="ml-0.5 flex size-4 shrink-0 cursor-crosshair touch-none items-center justify-center opacity-0 transition-opacity group-hover/bar:opacity-100 pointer-coarse:opacity-80">
          <span className="size-2.5 rounded-full border-2 border-accent bg-panel" />
        </div>
      ) : (
        <div className="w-1.5 shrink-0" />
      )}
      <span className={cn('pointer-events-none max-w-[360px] truncate pl-0.5 text-xs whitespace-nowrap', done ? 'text-ink-3 line-through decoration-ink-4' : 'text-ink-2')}>{title || 'Untitled'}</span>
    </div>
  );
});

/** A section's overall span, drawn faintly behind its header. */
export function GroupSummary({ top, x, w }: { top: number; x: number; w: number }) {
  return (
    <div className="pointer-events-none absolute flex items-end" style={{ top, left: x, height: GROUP_H }} aria-hidden>
      <div className="mb-2.5 h-1.5 rounded-full bg-ink-4/40" style={{ width: Math.max(4, w) }} />
    </div>
  );
}

/**
 * The faint cue on a row without dates: a ghost day under the pointer, or (when the row is hovered
 * from the task list) a note pinned to the left edge of whatever part of the timeline is showing.
 */
export function ScheduleHint({ top, x, w, editable, stickyLeft }: { top: number; x: number | null; w: number; editable: boolean; stickyLeft: number }) {
  const text = editable ? 'Drag across the timeline to set dates' : 'No dates';
  if (x === null) {
    return (
      <div className="pointer-events-none absolute inset-x-0 flex items-center" style={{ top, height: ROW_H }} aria-hidden>
        <span className="sticky pl-3 text-xs whitespace-nowrap text-ink-4" style={{ left: stickyLeft }}>
          {text}
        </span>
      </div>
    );
  }
  return (
    <div className="pointer-events-none absolute flex items-center gap-2" style={{ top, left: x, height: ROW_H }} aria-hidden>
      {editable && <div className="rounded-[5px] border border-dashed border-ink-4/70 bg-hover/60" style={{ width: Math.max(w, 6), height: BAR_H }} />}
      <span className="text-xs whitespace-nowrap text-ink-4">{editable ? 'Drag to set dates' : 'No dates'}</span>
    </div>
  );
}
