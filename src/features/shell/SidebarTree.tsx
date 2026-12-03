import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import { draggable, dropTargetForElements, monitorForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { attachInstruction, extractInstruction, type Instruction } from '@atlaskit/pragmatic-drag-and-drop-hitbox/list-item';
import { ChevronRight, Lock, MoreHorizontal, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { updateTasks } from '../../data/mutations';
import { queryClient } from '../../data/queryClient';
import { taskKeys } from '../../data/tasks';
import { updateNode } from '../../data/structure';
import type { Tree } from '../../data/workspace';
import { useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { rankBetween } from '../../lib/rank';
import type { OrbitNode, TaskRow } from '../../lib/types';
import { useUi } from '../../stores/ui';
import { NodeIcon } from '../nodes/NodeIcon';
import { NodeMenu } from '../nodes/NodeMenu';
import { useNodeDialogs } from '../nodes/dialogs';

type DragData = { type: 'node'; id: string; kind: OrbitNode['kind'] };

function canNest(child: OrbitNode['kind'], parent: OrbitNode['kind'] | null): boolean {
  if (child === 'space') return parent === null;
  if (parent === null || parent === 'list' || parent === 'doc') return false;
  return true;
}

function isInside(tree: Tree, id: string, maybeAncestor: string): boolean {
  return tree.byId.get(id)?.ancestor_ids.includes(maybeAncestor) ?? false;
}

export function useTreeDropHandler(tree: Tree) {
  const { workspace } = useWs();
  useEffect(
    () =>
      monitorForElements({
        canMonitor: ({ source }) => source.data.type === 'node' || source.data.type === 'task',
        onDrop({ source, location }) {
          const target = location.current.dropTargets[0];
          if (!target) return;
          const targetId = target.data.id as string;
          const targetNode = tree.byId.get(targetId);
          if (!targetNode) return;
          if (source.data.type === 'task') {
            if (targetNode.kind !== 'list') return;
            const ids = (source.data.ids as string[] | undefined) ?? [source.data.id as string];
            // Land after the target list's last task (when it is loaded) rather than among them.
            const existing = queryClient.getQueryData<TaskRow[]>(taskKeys.list(targetNode.id)) ?? [];
            const maxRank = existing.reduce<string | null>((m, t) => (m === null || t.rank > m ? t.rank : m), null);
            const last = rankBetween(maxRank, null);
            void updateTasks(ids, { list_id: targetNode.id, rank: last }, { undo: ids.length === 1 ? `Moved to ${targetNode.name}` : `Moved ${ids.length} tasks to ${targetNode.name}` });
            return;
          }
          const instruction = extractInstruction(target.data);
          if (!instruction || instruction.blocked) return;
          const dragged = tree.byId.get(source.data.id as string);
          if (!dragged || dragged.id === targetNode.id) return;
          let parentId: string | null;
          let rank: string;
          if (instruction.operation === 'combine') {
            parentId = targetNode.id;
            const kids = (tree.children.get(targetNode.id) ?? []).filter((k) => k.id !== dragged.id);
            rank = rankBetween(kids[kids.length - 1]?.rank ?? null, null);
          } else {
            parentId = targetNode.parent_id && tree.byId.has(targetNode.parent_id) ? targetNode.parent_id : null;
            const siblings = (parentId ? (tree.children.get(parentId) ?? []) : tree.roots).filter((s) => s.id !== dragged.id);
            const i = siblings.findIndex((s) => s.id === targetNode.id);
            rank =
              instruction.operation === 'reorder-before'
                ? rankBetween(siblings[i - 1]?.rank ?? null, targetNode.rank)
                : rankBetween(targetNode.rank, siblings[i + 1]?.rank ?? null);
          }
          const parentKind = parentId ? (tree.byId.get(parentId)?.kind ?? null) : null;
          if (!canNest(dragged.kind, parentKind)) return;
          if (parentId && (parentId === dragged.id || isInside(tree, parentId, dragged.id))) return;
          void updateNode(workspace.id, dragged.id, parentId === dragged.parent_id ? { rank } : { parent_id: parentId, rank });
          if (parentId) useUi.getState().toggleNode(parentId, true);
        },
      }),
    [tree, workspace.id],
  );
}

function TreeRow({ node, depth, tree }: { node: OrbitNode; depth: number; tree: Tree }) {
  const { workspace, role } = useWs();
  const { nodeId } = useParams();
  const ref = useRef<HTMLDivElement>(null);
  const [instruction, setInstruction] = useState<Instruction | null>(null);
  const [taskOver, setTaskOver] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [name, setName] = useState(node.name);
  const stored = useUi((s) => s.expandedNodes[node.id]);
  const toggle = useUi((s) => s.toggleNode);
  const setMobileNav = useUi((s) => s.setMobileNav);
  const show = useNodeDialogs((s) => s.show);
  const children = tree.children.get(node.id) ?? [];
  const expanded = stored ?? node.kind !== 'folder';
  const active = nodeId === node.id;
  const guest = role === 'guest';
  // Lists and docs hold no other items.
  const leaf = node.kind === 'list' || node.kind === 'doc';

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return combine(
      draggable({
        element: el,
        canDrag: () => !guest && !renaming,
        getInitialData: (): DragData => ({ type: 'node', id: node.id, kind: node.kind }),
        onDragStart: () => setDragging(true),
        onDrop: () => setDragging(false),
      }),
      dropTargetForElements({
        element: el,
        canDrop: ({ source }) => {
          if (source.data.type === 'task') return node.kind === 'list';
          if (source.data.type !== 'node' || source.data.id === node.id) return false;
          return !isInside(tree, node.id, source.data.id as string);
        },
        getData: ({ input, element, source }) => {
          const kind = source.data.kind as OrbitNode['kind'] | undefined;
          const parentKind = node.parent_id ? (tree.byId.get(node.parent_id)?.kind ?? null) : null;
          const sibling = kind ? canNest(kind, parentKind) : false;
          const into = kind ? canNest(kind, node.kind) : false;
          return attachInstruction(
            { type: 'node', id: node.id },
            {
              input,
              element,
              axis: 'vertical',
              operations: source.data.type === 'task' ? { combine: 'available' } : { 'reorder-before': sibling ? 'available' : 'not-available', 'reorder-after': sibling ? 'available' : 'not-available', combine: into ? 'available' : 'not-available' },
            },
          );
        },
        onDrag: ({ self, source }) => {
          if (source.data.type === 'task') setTaskOver(true);
          else setInstruction(extractInstruction(self.data));
        },
        onDragLeave: () => {
          setInstruction(null);
          setTaskOver(false);
        },
        onDrop: () => {
          setInstruction(null);
          setTaskOver(false);
        },
      }),
    );
  }, [node.id, node.kind, node.parent_id, tree, guest, renaming]);

  // Start from the current name: it may have changed (here or elsewhere) since the row mounted.
  const startRename = () => {
    setName(node.name);
    setRenaming(true);
  };

  const commitRename = () => {
    setRenaming(false);
    if (name.trim() && name.trim() !== node.name) void updateNode(workspace.id, node.id, { name: name.trim() });
    else setName(node.name);
  };

  return (
    <div>
      <div
        ref={ref}
        data-node={node.id}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuOpen(true);
        }}
        className={cn(
          'group relative flex h-[30px] items-center gap-1.5 rounded-md pr-1 text-[13px] select-none pointer-coarse:h-9 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-accent/70',
          active ? 'bg-active font-medium text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink',
          dragging && 'opacity-40',
          (instruction?.operation === 'combine' || taskOver) && 'bg-accent-soft ring-1 ring-accent',
        )}
        style={{ paddingLeft: 6 + depth * 14 }}
      >
        {instruction && instruction.operation !== 'combine' && (
          <div className={cn('pointer-events-none absolute right-1 left-2 h-0.5 rounded bg-accent', instruction.operation === 'reorder-before' ? '-top-px' : '-bottom-px')} />
        )}
        <button
          aria-label={expanded ? 'Collapse' : 'Expand'}
          className={cn('flex size-4 shrink-0 items-center justify-center rounded text-ink-4 hover:text-ink', leaf && 'invisible')}
          onClick={() => toggle(node.id, !expanded)}
        >
          <ChevronRight size={12} className={cn('transition-transform', expanded && 'rotate-90')} />
        </button>
        <NodeIcon node={node} open={expanded} size="sm" />
        {renaming ? (
          <input
            autoFocus
            className="h-6 min-w-0 flex-1 rounded border border-accent bg-panel px-1 text-[13px] outline-none"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename();
              if (e.key === 'Escape') {
                setName(node.name);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <Link to={`/w/${workspace.slug}/n/${node.id}`} className="min-w-0 flex-1 truncate py-1 outline-none" draggable={false} onClick={() => setMobileNav(false)} onDoubleClick={() => !guest && startRename()}>
            {node.name}
          </Link>
        )}
        {node.is_private && <Lock size={11} className="shrink-0 text-ink-4" />}
        {/* Hover reveals the actions; keyboard focus and touch screens (no hover) always see them. */}
        <div className={cn('flex items-center', menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100')}>
          <NodeMenu node={node} open={menuOpen} onOpenChange={setMenuOpen} onRename={startRename}>
            <button aria-label="More actions" className="flex size-5 items-center justify-center rounded text-ink-3 hover:bg-active hover:text-ink pointer-coarse:size-8">
              <MoreHorizontal size={14} />
            </button>
          </NodeMenu>
          {!leaf && !guest && (
            <button aria-label="New list" className="flex size-5 items-center justify-center rounded text-ink-3 hover:bg-active hover:text-ink pointer-coarse:size-8" onClick={() => show({ type: 'create', kind: 'list', parentId: node.id })}>
              <Plus size={14} />
            </button>
          )}
        </div>
      </div>
      {expanded && children.length > 0 && (
        <div>
          {children.map((c) => (
            <TreeRow key={c.id} node={c} depth={depth + 1} tree={tree} />
          ))}
        </div>
      )}
      {expanded && children.length === 0 && !leaf && (
        <button
          className="flex h-7 w-full items-center gap-1.5 rounded-md text-xs text-ink-4 hover:bg-hover hover:text-ink-2"
          style={{ paddingLeft: 28 + (depth + 1) * 14 }}
          onClick={() => !guest && show({ type: 'create', kind: 'list', parentId: node.id })}
        >
          {guest ? 'Empty' : <><Plus size={12} /> New list</>}
        </button>
      )}
    </div>
  );
}

export function SidebarTree({ tree }: { tree: Tree }) {
  useTreeDropHandler(tree);
  return (
    <div className="space-y-px">
      {tree.roots.map((n) => (
        <TreeRow key={n.id} node={n} depth={0} tree={tree} />
      ))}
    </div>
  );
}
