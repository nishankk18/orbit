import { Command } from 'cmdk';
import { Check } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { pathOf, useTree, useWs } from '../../data/workspace';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { NodeIcon } from '../nodes/NodeIcon';

/** Pick a list anywhere in the workspace (for moving tasks, quick add, relationship scopes). */
export function ListChooser({ value, onSelect }: { value?: string | null; onSelect: (listId: string) => void }) {
  const { workspace } = useWs();
  const tree = useTree(workspace.id);
  const lists = [...tree.byId.values()].filter((n) => n.kind === 'list').map((n) => ({ node: n, path: pathOf(tree, n.id) }));
  lists.sort((a, b) => a.path.map((p) => p.rank).join('/').localeCompare(b.path.map((p) => p.rank).join('/')));
  return (
    <Command loop className="w-72">
      <Command.Input autoFocus placeholder="Search lists…" className="h-9 w-full border-b border-line bg-transparent px-3 text-[13px] outline-none placeholder:text-ink-4 pointer-coarse:text-base" />
      <Command.List className="max-h-80 overflow-y-auto p-1">
        <Command.Empty className="px-2 py-3 text-xs text-ink-3">No list matches</Command.Empty>
        {lists.map(({ node, path }) => (
          <Command.Item
            key={node.id}
            value={path.map((p) => p.name).join(' / ')}
            onSelect={() => onSelect(node.id)}
            className="flex h-9 cursor-default items-center gap-2 rounded-md px-2 text-[13px] outline-none data-[selected=true]:bg-hover"
          >
            <NodeIcon node={node} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{node.name}</span>
              <span className="block truncate text-[11px] text-ink-4">{path.slice(0, -1).map((p) => p.name).join(' / ')}</span>
            </span>
            {node.id === value && <Check size={14} className="text-accent" />}
          </Command.Item>
        ))}
      </Command.List>
    </Command>
  );
}

export function LocationPicker({ value, onChange, children }: { value?: string | null; onChange: (listId: string) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="p-0" onClick={(e) => e.stopPropagation()}>
        <ListChooser
          value={value}
          onSelect={(id) => {
            onChange(id);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
