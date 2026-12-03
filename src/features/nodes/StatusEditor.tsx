import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { createStatus, deleteStatus, setOwnStatuses, updateStatus } from '../../data/structure';
import { statusesFor, useStatuses, useTree, useWs } from '../../data/workspace';
import { rankBetween } from '../../lib/rank';
import type { OrbitNode, Status, StatusCategory } from '../../lib/types';
import { Dialog } from '../../ui/Dialog';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/Popover';
import { Swatches, Switch } from '../../ui/misc';

const CATEGORIES: { id: StatusCategory; label: string; hint: string }[] = [
  { id: 'todo', label: 'Not started', hint: 'Work that has not begun.' },
  { id: 'active', label: 'Active', hint: 'Work in progress.' },
  { id: 'done', label: 'Done', hint: 'Finished. Hidden from views unless “Show closed” is on.' },
  { id: 'closed', label: 'Closed', hint: 'Cancelled or archived outcomes.' },
];

function StatusRow({ ws, status, canDelete }: { ws: string; status: Status; canDelete: boolean }) {
  const [name, setName] = useState(status.name);
  const [editing, setEditing] = useState(false);
  // A rename from elsewhere (another tab, a teammate) shows up unless this one is being typed in.
  const shown = editing ? name : status.name;
  const commit = () => {
    setEditing(false);
    const next = name.trim();
    if (next && next !== status.name) void updateStatus(ws, status.id, { name: next });
    else setName(status.name);
  };
  return (
    <div className="group flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-hover">
      <Popover>
        <PopoverTrigger asChild>
          <button aria-label="Color" className="size-4 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: status.color }} />
        </PopoverTrigger>
        <PopoverContent className="p-3">
          <Swatches value={status.color} onChange={(c) => void updateStatus(ws, status.id, { color: c })} />
        </PopoverContent>
      </Popover>
      <input
        aria-label="Status name"
        className="h-7 min-w-0 flex-1 rounded-md bg-transparent px-1.5 text-[13px] outline-none focus:bg-panel focus:ring-1 focus:ring-line-strong"
        value={shown}
        maxLength={40}
        onFocus={() => {
          setName(status.name);
          setEditing(true);
        }}
        onChange={(e) => setName(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <select
        aria-label="Category"
        className="h-7 rounded-md border border-transparent bg-transparent px-1 text-xs text-ink-3 hover:border-line"
        value={status.category}
        onChange={(e) => void updateStatus(ws, status.id, { category: e.target.value as StatusCategory })}
      >
        {CATEGORIES.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </select>
      <button aria-label="Delete status" disabled={!canDelete} className="rounded-md p-1 text-ink-4 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:text-danger focus-visible:opacity-100 disabled:opacity-0 pointer-coarse:opacity-100" onClick={() => void deleteStatus(ws, status.id)}>
        <Trash2 size={13} />
      </button>
    </div>
  );
}

export function StatusEditor({ node, open, onOpenChange }: { node: OrbitNode; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { workspace } = useWs();
  const tree = useTree(workspace.id);
  const statuses = useStatuses(workspace.id).data ?? [];
  const own = node.kind === 'space' || !!node.settings?.own_statuses;
  const list = statusesFor(node.id, tree, statuses);
  const scopeNode = list[0] ? tree.byId.get(list[0].scope_id) : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Statuses for “${node.name}”`} description="Statuses are the steps work moves through. Every status belongs to a category." className="max-w-md">
      {node.kind !== 'space' && (
        <label className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-line p-3">
          <span>
            <span className="block text-[13px] font-medium">Custom statuses</span>
            <span className="block text-xs text-ink-3">{own ? 'This ' + node.kind + ' has its own workflow.' : `Using the statuses from “${scopeNode?.name ?? 'the space'}”.`}</span>
          </span>
          <Switch checked={own} label="Custom statuses" onChange={(v) => void setOwnStatuses(workspace.id, node.id, v)} />
        </label>
      )}
      <div className="space-y-4">
        {CATEGORIES.map((cat) => {
          const items = list.filter((s) => s.category === cat.id);
          return (
            <div key={cat.id}>
              <div className="mb-1 flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold tracking-wide text-ink-2 uppercase">{cat.label}</div>
                </div>
                {own && (
                  <button
                    className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-ink-3 hover:bg-hover hover:text-ink"
                    onClick={() => {
                      const last = items[items.length - 1] ?? list.filter((s) => (['todo', 'active', 'done', 'closed'] as const).indexOf(s.category) <= (['todo', 'active', 'done', 'closed'] as const).indexOf(cat.id)).pop();
                      const next = list[list.indexOf(last!) + 1];
                      void createStatus(workspace.id, node.id, { name: 'New status', color: '#94a3b8', category: cat.id, rank: rankBetween(last?.rank ?? null, next?.rank ?? null) });
                    }}
                  >
                    <Plus size={12} /> Add
                  </button>
                )}
              </div>
              {items.length === 0 && <p className="px-1 text-xs text-ink-4">{cat.hint}</p>}
              {own ? items.map((s) => <StatusRow key={s.id} ws={workspace.id} status={s} canDelete={list.length > 1} />) : items.map((s) => (
                <div key={s.id} className="flex items-center gap-2 px-1 py-1 text-[13px]">
                  <span className="size-3 rounded-full" style={{ background: s.color }} /> {s.name}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}
