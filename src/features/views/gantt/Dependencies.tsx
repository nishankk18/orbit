/**
 * Dependency arrows over the timeline, and the popover an arrow opens. The SVG covers only the
 * rendered window of rows and columns, so a timeline years wide never allocates a giant layer.
 */
import { Trash2 } from 'lucide-react';
import { memo } from 'react';

import { cn } from '../../../lib/cn';
import { Popover, PopoverAnchor, PopoverContent } from '../../../ui/Popover';

export type ArrowModel = {
  id: string;
  line: string;
  head: string;
  violated: boolean;
  /** For screen readers: "Design blocks Build". */
  label: string;
  /** Where the popover opens when the arrow is chosen from the keyboard. */
  anchor: { x: number; y: number };
};

export type Viewport = { left: number; top: number; width: number; height: number };

type Props = {
  arrows: ArrowModel[];
  win: Viewport;
  activeId: string | null;
  onOpen: (id: string, at: { x: number; y: number }) => void;
};

export const DependencyArrows = memo(function DependencyArrows({ arrows, win, activeId, onOpen }: Props) {
  if (!arrows.length || win.width <= 0 || win.height <= 0) return null;
  return (
    <svg className="pointer-events-none absolute" style={{ left: win.left, top: win.top, width: win.width, height: win.height }} aria-label="Dependencies" role="group">
      <g transform={`translate(${-win.left} ${-win.top})`}>
        {arrows.map((a) => {
          const active = a.id === activeId;
          return (
            <g
              key={a.id}
              data-gantt-arrow=""
              role="button"
              tabIndex={0}
              aria-label={`${a.label}${a.violated ? ', starts too early' : ''}`}
              className="group/arrow cursor-pointer outline-none"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                const svg = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
                onOpen(a.id, svg ? { x: e.clientX - svg.left + win.left, y: e.clientY - svg.top + win.top } : a.anchor);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpen(a.id, a.anchor);
                }
              }}
            >
              {/* A wide invisible stroke makes a 1.5px line easy to hit. */}
              <path d={a.line} fill="none" stroke="transparent" strokeWidth={12} style={{ pointerEvents: 'stroke' }} />
              <path
                d={a.line}
                fill="none"
                strokeWidth={active ? 2.25 : 1.5}
                strokeLinecap="round"
                className={cn('transition-[stroke]', a.violated ? 'stroke-danger' : active ? 'stroke-accent' : 'stroke-ink-4 group-hover/arrow:stroke-ink-2 group-focus-visible/arrow:stroke-accent')}
              />
              <path d={a.head} className={cn(a.violated ? 'fill-danger' : active ? 'fill-accent' : 'fill-ink-4 group-hover/arrow:fill-ink-2 group-focus-visible/arrow:fill-accent')} />
            </g>
          );
        })}
      </g>
    </svg>
  );
});

export function DependencyPopover({
  at,
  blocker,
  blocked,
  violated,
  canRemove,
  onRemove,
  onClose,
  onCloseFocus,
  onOpenTask,
}: {
  at: { x: number; y: number };
  blocker: { id: string; title: string };
  blocked: { id: string; title: string };
  violated: boolean;
  canRemove: boolean;
  onRemove: () => void;
  onClose: () => void;
  /** Where focus goes when the popover closes; it has no trigger to return to. */
  onCloseFocus: () => void;
  onOpenTask: (id: string) => void;
}) {
  const name = (t: { id: string; title: string }) => (
    <button type="button" onClick={() => onOpenTask(t.id)} className="max-w-full truncate rounded font-medium text-ink hover:underline">
      {t.title || 'Untitled'}
    </button>
  );
  return (
    <Popover open onOpenChange={(o) => !o && onClose()}>
      <PopoverAnchor asChild>
        <span className="pointer-events-none absolute size-0" style={{ left: at.x, top: at.y }} />
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="center"
        // Its arrow can scroll out of the timeline; the popover goes with it rather than floating.
        hideWhenDetached
        className="w-64 p-1"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onCloseFocus();
        }}
      >
        <div className="px-2 pt-1.5 pb-1 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Dependency</div>
        <div className="flex flex-col items-start gap-0.5 px-2 pb-2 text-[13px] text-ink-2">
          {name(blocker)}
          <span className="text-xs text-ink-3">must finish before</span>
          {name(blocked)}
          <span className="text-xs text-ink-3">can start.</span>
        </div>
        {violated && <div className="mx-1 mb-1.5 rounded-md bg-danger-soft px-2 py-1.5 text-xs text-danger">It is scheduled to start before its blocker is done.</div>}
        {canRemove && (
          <>
            <div className="my-1 h-px bg-line" />
            <button type="button" onClick={onRemove} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-danger outline-none hover:bg-hover focus-visible:bg-hover">
              <Trash2 size={14} /> Remove dependency
            </button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
