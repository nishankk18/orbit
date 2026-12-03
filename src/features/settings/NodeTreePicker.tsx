/**
 * Pick spaces, folders and lists from the workspace tree, with search. In multi mode (sharing with
 * a guest) picking a node covers everything inside it, the way access grants inherit, so its
 * descendants show as included rather than as separate choices.
 */
import { Command } from 'cmdk';
import { Check } from 'lucide-react';
import { useMemo, useState } from 'react';

import { useTree, useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import type { OrbitNode } from '../../lib/types';
import { NodeIcon } from '../nodes/NodeIcon';

export function NodeTreePicker({
  selected,
  onChange,
  multiple,
  selectable,
  autoFocus,
  className,
}: {
  selected: readonly string[];
  onChange: (ids: string[]) => void;
  multiple?: boolean;
  /** Which nodes can be picked; the rest still show, for context. */
  selectable?: (node: OrbitNode) => boolean;
  autoFocus?: boolean;
  className?: string;
}) {
  const { workspace } = useWs();
  // useTree returns a fresh object each render; its maps are what stay stable.
  const { byId, children, roots, loading } = useTree(workspace.id);
  const [search, setSearch] = useState('');
  const picked = useMemo(() => new Set(selected), [selected]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    let shown: Set<string> | null = null;
    if (q) {
      shown = new Set();
      for (const n of byId.values()) {
        if (!n.name.toLowerCase().includes(q)) continue;
        shown.add(n.id);
        n.ancestor_ids.forEach((a) => shown!.add(a));
      }
    }
    const out: { node: OrbitNode; depth: number }[] = [];
    const walk = (nodes: OrbitNode[], depth: number) => {
      for (const n of nodes) {
        if (shown && !shown.has(n.id)) continue;
        out.push({ node: n, depth });
        walk(children.get(n.id) ?? [], depth + 1);
      }
    };
    walk(roots, 0);
    return out;
  }, [byId, children, roots, search]);

  const coveredBy = (n: OrbitNode) => (multiple ? n.ancestor_ids.find((a) => picked.has(a)) : undefined);

  function toggle(n: OrbitNode) {
    if (!multiple) return onChange([n.id]);
    if (picked.has(n.id)) return onChange(selected.filter((id) => id !== n.id));
    // Picking a parent makes picks inside it redundant.
    onChange([...selected.filter((id) => !byId.get(id)?.ancestor_ids.includes(n.id)), n.id]);
  }

  return (
    <Command shouldFilter={false} loop className={cn('overflow-hidden rounded-lg border border-line bg-panel', className)}>
      <Command.Input
        autoFocus={autoFocus}
        value={search}
        onValueChange={setSearch}
        aria-label="Search spaces, folders and lists"
        placeholder="Search spaces, folders and lists…"
        className="h-9 w-full border-b border-line bg-transparent px-3 text-[13px] outline-none placeholder:text-ink-4"
      />
      <Command.List className="max-h-64 overflow-y-auto p-1" aria-multiselectable={multiple || undefined}>
        {!rows.length && <div className="px-2 py-3 text-xs text-ink-3">{loading ? 'Loading…' : search ? 'Nothing matches' : 'No spaces yet'}</div>}
        {rows.map(({ node, depth }) => {
          const covered = coveredBy(node);
          const isPicked = picked.has(node.id) || !!covered;
          const allowed = !covered && (selectable?.(node) ?? true);
          return (
            <Command.Item
              key={node.id}
              value={node.id}
              disabled={!allowed}
              onSelect={() => toggle(node)}
              aria-checked={isPicked}
              className="flex h-8 cursor-default items-center gap-2 rounded-md pr-2 text-[13px] outline-none data-[disabled=true]:opacity-60 data-[selected=true]:bg-hover"
              style={{ paddingLeft: 8 + depth * 16 }}
            >
              <span
                aria-hidden
                className={cn(
                  'flex size-4 shrink-0 items-center justify-center border',
                  multiple ? 'rounded' : 'rounded-full',
                  covered ? 'border-accent/50 bg-accent/50 text-white' : isPicked ? 'border-accent bg-accent text-white' : 'border-line-strong bg-panel',
                )}
              >
                {isPicked && <Check size={11} strokeWidth={3} />}
              </span>
              <NodeIcon node={node} size="sm" />
              <span className="min-w-0 flex-1 truncate">{node.name}</span>
              {/* cmdk keeps aria-selected for the highlighted row, so say the picked state in words. */}
              {isPicked && !covered && <span className="sr-only">, selected</span>}
              {covered && <span className="shrink-0 text-[11px] text-ink-4">included</span>}
              {!covered && !allowed && <span className="shrink-0 text-[11px] text-ink-4">no access</span>}
            </Command.Item>
          );
        })}
      </Command.List>
    </Command>
  );
}
