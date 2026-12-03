/**
 * A board column: header (label, count, add, menu), a virtualised stack of cards and an inline add
 * at the bottom. Collapsed, it shrinks to a narrow strip that still accepts drops.
 */
import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import { useVirtualizer, type Virtualizer } from '@tanstack/react-virtual';
import { FoldHorizontal, MoreHorizontal, Plus, SquareCheck, UnfoldHorizontal } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';

import type { EngineContext } from '../../../engine/context';
import { NONE_KEY, type FieldDef } from '../../../engine/fields';
import type { GroupModel } from '../../../engine/pipeline';
import { cn } from '../../../lib/cn';
import { useSelection } from '../../../stores/selection';
import { Avatar } from '../../../ui/Avatar';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '../../../ui/Menu';
import { Dot } from '../../../ui/misc';
import { useFieldEnv } from '../../fields/env';
import { PriorityFlag, StatusIcon } from '../../fields/pickers';
import { InlineAdd } from '../common';
import { defaultsForGroup } from '../grouping';
import { BoardCard, type TaskDragData } from './BoardCard';
import { resolveStatus } from './boardModel';

export const COLUMN_WIDTH = 272;
const CARD_ESTIMATE = 88;

export type ColumnScroller = Virtualizer<HTMLDivElement, Element>;
export type ActiveDrag = { ids: ReadonlySet<string>; from: string };

function IconButton({ label, className, ...rest }: { label: string } & ComponentProps<'button'>) {
  return <button type="button" aria-label={label} title={label} className={cn('flex size-7 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-active hover:text-ink data-[state=open]:bg-active data-[state=open]:text-ink', className)} {...rest} />;
}

/** The column's identity at strip width: status icon, flag, avatar or colour. */
function GroupGlyph({ field, group, ctx }: { field: FieldDef; group: GroupModel; ctx: EngineContext }) {
  if (field.type === 'status') return <StatusIcon status={ctx.statuses.get(group.key)} />;
  if (field.type === 'priority') return <PriorityFlag priority={Number(group.key) || 0} />;
  if (field.kind === 'people' && group.key !== NONE_KEY) return <Avatar person={ctx.members.get(group.key)} size="sm" tooltip={false} />;
  return group.color ? <Dot color={group.color} /> : null;
}

/**
 * The column's name in its header, in the same styles as group headers elsewhere but built to
 * truncate: a long option or status name ends in an ellipsis instead of being clipped, and its
 * dot or avatar never gets squeezed out.
 */
function ColumnLabel({ field, group, ctx }: { field: FieldDef; group: GroupModel; ctx: EngineContext }) {
  if (field.type === 'status') {
    const s = ctx.statuses.get(group.key);
    return (
      <span
        className="inline-flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-xs font-semibold tracking-wide uppercase"
        style={{ background: s ? `color-mix(in srgb, ${s.color} 18%, transparent)` : 'var(--muted)', color: s ? `color-mix(in srgb, ${s.color} 72%, var(--ink))` : 'var(--ink-3)' }}
      >
        <span className="flex shrink-0">
          <StatusIcon status={s} size={12} />
        </span>
        <span className="truncate">{group.label}</span>
      </span>
    );
  }
  const glyph =
    field.kind === 'people' && group.key !== NONE_KEY ? (
      <Avatar person={ctx.members.get(group.key)} size="md" tooltip={false} />
    ) : field.type === 'priority' ? (
      <PriorityFlag priority={Number(group.key) || 0} />
    ) : group.color ? (
      <Dot color={group.color} className="size-2.5" />
    ) : null;
  return (
    <span className={cn('flex min-w-0 items-center font-semibold', field.kind === 'people' ? 'gap-2' : 'gap-1.5')}>
      {glyph && <span className="flex shrink-0">{glyph}</span>}
      <span className="truncate" style={group.color && field.type === 'group' ? { color: group.color } : undefined}>
        {group.label}
      </span>
    </span>
  );
}

/** Highlights the column while cards from elsewhere hover it; drops here append to the column. */
function useColumnDrop(ref: React.RefObject<HTMLElement | null>, groupKey: string, droppable: boolean, collapsed: boolean): boolean {
  const [over, setOver] = useState(false);
  // Re-attached when the column collapses or expands, because that swaps the element.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return dropTargetForElements({
      element: el,
      canDrop: ({ source }) => droppable && source.data.type === 'task',
      getData: () => ({ type: 'board-column', groupKey }),
      onDragEnter: ({ source }) => setOver((source.data as TaskDragData).groupKey !== groupKey),
      onDragLeave: () => setOver(false),
      onDrop: () => setOver(false),
    });
  }, [ref, groupKey, droppable, collapsed]);
  return over;
}

export type BoardColumnProps = {
  group: GroupModel;
  field: FieldDef;
  ctx: EngineContext;
  fields: FieldDef[];
  showStatus: boolean;
  subtasks: ReadonlyMap<string, number>;
  manual: boolean;
  collapsed: boolean;
  drag: ActiveDrag | null;
  /** Whether a task can be put in this column at all (date buckets like "Later" cannot). */
  droppable: boolean;
  tabStopId: string | null;
  /** The list a task added here goes to, or null when this person cannot add here. */
  addListId: string | null;
  adding: boolean;
  /** Done and closed tasks are filtered out, so this done column is always empty. */
  doneHidden: boolean;
  hintId: string;
  onCollapse: (key: string, collapsed: boolean) => void;
  onAdding: (key: string | null) => void;
  onShowDone: () => void;
  onCardClick: (e: React.MouseEvent, id: string, groupKey: string) => void;
  onCardFocus: (id: string, groupKey: string) => void;
  register: (key: string, scroller: ColumnScroller | null) => void;
};

export const BoardColumn = memo(function BoardColumn(props: BoardColumnProps) {
  const { group, field, ctx, collapsed, drag, droppable, onCollapse } = props;
  const ref = useRef<HTMLElement>(null);
  const stripRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const over = useColumnDrop(ref, group.key, droppable, collapsed);
  const blocked = !!drag && !droppable;
  const count = group.rows.length;

  // Collapsing or expanding swaps out the control that had focus; hand it to its counterpart so
  // keyboard users are not dropped back at the top of the page.
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    (collapsed ? stripRef.current : ref.current?.querySelector<HTMLElement>('[data-column-menu]'))?.focus();
  }, [collapsed]);
  const toggle = (key: string, on: boolean) => {
    refocus.current = true;
    onCollapse(key, on);
  };

  if (collapsed) {
    return (
      <section
        ref={ref}
        aria-label={`${group.label}, ${count} task${count === 1 ? '' : 's'}, collapsed`}
        className={cn('flex h-full w-10 shrink-0 snap-start flex-col rounded-xl transition-opacity', over ? 'bg-accent-soft ring-2 ring-accent/40' : 'bg-subtle dark:bg-sidebar', blocked && 'opacity-50')}
      >
        <button
          ref={stripRef}
          type="button"
          aria-expanded={false}
          aria-label={`Expand ${group.label}`}
          title={`Expand ${group.label}`}
          onClick={() => toggle(group.key, false)}
          className="flex min-h-0 flex-1 flex-col items-center gap-2.5 rounded-xl py-3 text-ink-3 outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-accent"
        >
          <UnfoldHorizontal size={14} aria-hidden />
          <GroupGlyph field={field} group={group} ctx={ctx} />
          <span className="text-xs font-medium tabular-nums">{count}</span>
          <span className="min-h-0 truncate text-[13px] font-semibold text-ink-2 [writing-mode:vertical-rl]">{group.label}</span>
        </button>
      </section>
    );
  }

  return (
    <section
      ref={ref}
      aria-label={`${group.label}, ${count} task${count === 1 ? '' : 's'}`}
      className={cn('flex h-full shrink-0 snap-start flex-col rounded-xl transition-opacity', over ? 'bg-accent-soft ring-2 ring-accent/40' : 'bg-subtle dark:bg-sidebar', blocked && 'opacity-50')}
      style={{ width: COLUMN_WIDTH }}
    >
      <ColumnBody {...props} onCollapse={toggle} />
    </section>
  );
});

function ColumnBody({ group, field, ctx, fields, showStatus, subtasks, manual, drag, droppable, tabStopId, addListId, adding, doneHidden, hintId, onCollapse, onAdding, onShowDone, onCardClick, onCardFocus, register }: BoardColumnProps) {
  const env = useFieldEnv();
  const bodyRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLDivElement>(null);
  const keepFocus = useRef(false);
  const rows = group.rows;
  const count = rows.length;

  // Each task added lands above the input and pushes it down; keep it in view while typing a run.
  useEffect(() => {
    if (adding) addRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [adding, count]);

  // The React Compiler is not in this build, so nothing memoises the virtualiser's functions.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => bodyRef.current,
    estimateSize: () => CARD_ESTIMATE,
    getItemKey: (i) => rows[i]?.task.id ?? i,
    overscan: 6,
    scrollPaddingStart: 8,
    scrollPaddingEnd: 8,
  });

  useEffect(() => {
    register(group.key, virtualizer);
    return () => register(group.key, null);
  }, [register, group.key, virtualizer]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    return autoScrollForElements({ element: el, canScroll: ({ source }) => source.data.type === 'task' });
  }, []);

  const defaults = useMemo(() => {
    const d = defaultsForGroup(field, group.key, env.me, env.tz);
    // A status column may come from another list's workflow; start the task in its own list's match.
    if (d.status_id && addListId) d.status_id = resolveStatus(d.status_id, env.statusesForList(addListId), env.statusById);
    return d;
  }, [field, group.key, env, addListId]);

  const startAdd = () => onAdding(group.key);

  return (
    <>
      <div className="flex h-11 shrink-0 items-center gap-1.5 pr-1.5 pl-3">
        <div className="flex min-w-0 text-[13px]" title={group.label}>
          <ColumnLabel field={field} group={group} ctx={ctx} />
        </div>
        <span aria-hidden className="shrink-0 text-xs font-medium text-ink-3 tabular-nums">
          {count}
        </span>
        <div className="flex-1" />
        {addListId && (
          <IconButton label={`Add task to ${group.label}`} onClick={startAdd}>
            <Plus size={15} />
          </IconButton>
        )}
        <Menu modal={false}>
          <MenuTrigger asChild>
            <IconButton label={`${group.label} column actions`} data-column-menu="">
              <MoreHorizontal size={15} />
            </IconButton>
          </MenuTrigger>
          <MenuContent
            align="end"
            className="w-52"
            onCloseAutoFocus={(e) => {
              // The inline add or the collapsed strip takes focus; do not hand it back to the trigger.
              if (keepFocus.current) e.preventDefault();
              keepFocus.current = false;
            }}
          >
            <MenuItem
              icon={<FoldHorizontal size={14} />}
              onSelect={() => {
                keepFocus.current = true;
                onCollapse(group.key, true);
              }}
            >
              Collapse column
            </MenuItem>
            {addListId && (
              <MenuItem
                icon={<Plus size={14} />}
                onSelect={() => {
                  keepFocus.current = true;
                  startAdd();
                }}
              >
                Add task
              </MenuItem>
            )}
            {count > 0 && (
              <MenuItem
                icon={<SquareCheck size={14} />}
                onSelect={() =>
                  useSelection.getState().set(
                    rows.map((r) => r.task.id),
                    rows[0]!.task.id,
                  )
                }
              >
                Select all in column
              </MenuItem>
            )}
          </MenuContent>
        </Menu>
      </div>

      <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-2 pt-1.5 pb-2">
        {count > 0 ? (
          <div role="list" aria-label={`${group.label} tasks`} className="relative" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((v) => {
              const row = rows[v.index]!;
              const id = row.task.id;
              return (
                <div key={v.key} data-index={v.index} ref={virtualizer.measureElement} className="absolute inset-x-0 top-0 pb-1.5" style={{ transform: `translateY(${v.start}px)` }}>
                  <BoardCard
                    task={row.task}
                    groupKey={group.key}
                    fields={fields}
                    ctx={ctx}
                    showStatus={showStatus}
                    subtasks={subtasks.get(id) ?? 0}
                    matched={row.matched}
                    dimmed={!!drag?.ids.has(id)}
                    tabStop={tabStopId === id}
                    manual={manual}
                    droppable={droppable}
                    position={v.index + 1}
                    setSize={count}
                    hintId={hintId}
                    onCardClick={onCardClick}
                    onCardFocus={onCardFocus}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          !adding && (
            <div className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line-strong px-3 py-5 text-center text-xs text-ink-4">
              {doneHidden ? (
                <>
                  <span>Done tasks are hidden</span>
                  <button type="button" onClick={onShowDone} className="rounded px-1 font-medium text-accent-ink hover:underline">
                    Show them
                  </button>
                </>
              ) : (
                'No tasks'
              )}
            </div>
          )
        )}

        {addListId &&
          (adding ? (
            <div ref={addRef} className="pt-0.5">
              <InlineAdd listId={addListId} defaults={defaults} rankAfterKey={rows[count - 1]?.task.rank ?? null} onDone={() => onAdding(null)} placeholder="Task name, then Enter" className="shadow-card" />
            </div>
          ) : (
            <button type="button" onClick={() => onAdding(group.key)} className="mt-0.5 flex h-8 w-full items-center gap-1.5 rounded-lg px-2 text-[13px] text-ink-3 hover:bg-hover hover:text-ink-2">
              <Plus size={14} aria-hidden /> Add task
            </button>
          ))}
      </div>
    </>
  );
}
