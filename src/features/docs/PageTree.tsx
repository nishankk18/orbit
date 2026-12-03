/** The pages of a doc as a nested list: open, add subpages, rename, reorder, nest and delete. */
import { ArrowDown, ArrowUp, ChevronRight, CornerDownRight, CornerLeftUp, FilePlus, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { deletePage, movePage, savePage, type DocPageMeta } from '../../data/docs';
import { cn } from '../../lib/cn';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '../../ui/Menu';
import { moveTarget, type MoveOp, type PageTree } from './tree';

type Props = {
  ws: string;
  nodeId: string;
  tree: PageTree<DocPageMeta>;
  selectedId: string | null;
  canEdit: boolean;
  onSelect: (id: string) => void;
  onAdd: (parent: string | null) => Promise<string | null>;
};

export const pageTitle = (title: string) => title.trim() || 'Untitled';

function Row({ page, depth, props, collapsed, setCollapsed }: { page: DocPageMeta; depth: number; props: Props; collapsed: Set<string>; setCollapsed: (fn: (s: Set<string>) => Set<string>) => void }) {
  const { ws, nodeId, tree, selectedId, canEdit, onSelect, onAdd } = props;
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(page.title);
  const [menuOpen, setMenuOpen] = useState(false);
  const kids = tree.children.get(page.id) ?? [];
  const open = !collapsed.has(page.id);
  const active = page.id === selectedId;

  const commit = async () => {
    setRenaming(false);
    const next = name.trim();
    if (next === page.title) return;
    const result = await savePage(ws, page.id, { title: next });
    if (result === 'conflict') toast.error('Someone else just changed this page. Try renaming it again.');
  };
  const move = (op: MoveOp) => {
    const target = moveTarget(tree, page.id, op);
    if (target) void movePage(ws, nodeId, page.id, target);
    if (op === 'indent' && target) setCollapsed((s) => new Set([...s].filter((id) => id !== target.parent_page_id)));
  };
  const canMove = (op: MoveOp) => !!moveTarget(tree, page.id, op);

  return (
    <li>
      <div
        className={cn('group flex h-[30px] items-center gap-1 rounded-md pr-1 text-[13px] pointer-coarse:h-9', active ? 'bg-active font-medium text-ink' : 'text-ink-2 hover:bg-hover hover:text-ink')}
        style={{ paddingLeft: 4 + depth * 14 }}
        onContextMenu={(e) => {
          if (!canEdit) return;
          e.preventDefault();
          setMenuOpen(true);
        }}
      >
        <button
          aria-label={open ? 'Collapse' : 'Expand'}
          aria-expanded={kids.length ? open : undefined}
          className={cn('flex size-4 shrink-0 items-center justify-center rounded text-ink-4 hover:text-ink', !kids.length && 'invisible')}
          onClick={() => setCollapsed((s) => (open ? new Set([...s, page.id]) : new Set([...s].filter((id) => id !== page.id))))}
        >
          <ChevronRight size={12} className={cn('transition-transform', open && 'rotate-90')} />
        </button>
        {renaming ? (
          <input
            autoFocus
            aria-label="Page title"
            maxLength={200}
            className="h-6 min-w-0 flex-1 rounded border border-accent bg-panel px-1 text-[13px] outline-none"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void commit()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commit();
              if (e.key === 'Escape') {
                setName(page.title);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <button
            className={cn('min-w-0 flex-1 truncate py-1 text-left outline-none focus-visible:underline', !page.title.trim() && 'text-ink-4')}
            aria-current={active ? 'page' : undefined}
            onClick={() => onSelect(page.id)}
            onDoubleClick={() => {
              if (!canEdit) return;
              setName(page.title);
              setRenaming(true);
            }}
          >
            {pageTitle(page.title)}
          </button>
        )}
        {canEdit && !renaming && (
          <div className={cn('flex items-center', menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100')}>
            <Menu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
              <MenuTrigger asChild>
                <button aria-label={`Actions for ${pageTitle(page.title)}`} className="flex size-5 items-center justify-center rounded text-ink-3 hover:bg-active hover:text-ink pointer-coarse:size-8">
                  <MoreHorizontal size={14} />
                </button>
              </MenuTrigger>
              <MenuContent align="start" className="w-56">
                <MenuItem
                  icon={<Pencil size={14} />}
                  onSelect={() => {
                    setName(page.title);
                    setRenaming(true);
                  }}
                >
                  Rename
                </MenuItem>
                <MenuItem icon={<FilePlus size={14} />} onSelect={() => void onAdd(page.id)}>
                  Add subpage
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon={<ArrowUp size={14} />} disabled={!canMove('up')} onSelect={() => move('up')}>
                  Move up
                </MenuItem>
                <MenuItem icon={<ArrowDown size={14} />} disabled={!canMove('down')} onSelect={() => move('down')}>
                  Move down
                </MenuItem>
                <MenuItem icon={<CornerDownRight size={14} />} disabled={!canMove('indent')} onSelect={() => move('indent')}>
                  Nest under the page above
                </MenuItem>
                <MenuItem icon={<CornerLeftUp size={14} />} disabled={!canMove('outdent')} onSelect={() => move('outdent')}>
                  Move out of {pageTitle(tree.byId.get(page.parent_page_id ?? '')?.title ?? 'parent')}
                </MenuItem>
                <MenuSeparator />
                <MenuItem
                  danger
                  icon={<Trash2 size={14} />}
                  onSelect={() => {
                    // Leave the page before it goes, so the editor does not save into a deleted page.
                    if (page.id === selectedId) {
                      const next = tree.order.find((p) => p.id !== page.id && !isUnder(tree, p.id, page.id));
                      if (next) onSelect(next.id);
                    }
                    void deletePage(ws, nodeId, page.id, `“${pageTitle(page.title)}” deleted${kids.length ? ' with its subpages' : ''}`);
                  }}
                >
                  Delete
                </MenuItem>
              </MenuContent>
            </Menu>
            <button aria-label={`Add a page inside ${pageTitle(page.title)}`} className="flex size-5 items-center justify-center rounded text-ink-3 hover:bg-active hover:text-ink pointer-coarse:size-8" onClick={() => void onAdd(page.id)}>
              <Plus size={14} />
            </button>
          </div>
        )}
      </div>
      {open && kids.length > 0 && (
        <ul>
          {kids.map((k) => (
            <Row key={k.id} page={k} depth={depth + 1} props={props} collapsed={collapsed} setCollapsed={setCollapsed} />
          ))}
        </ul>
      )}
    </li>
  );
}

function isUnder(tree: PageTree<DocPageMeta>, id: string, ancestor: string): boolean {
  for (let p = tree.byId.get(id); p?.parent_page_id; p = tree.byId.get(p.parent_page_id)) {
    if (p.parent_page_id === ancestor) return true;
  }
  return false;
}

export function PageTreeView(props: Props) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const roots = props.tree.children.get(null) ?? [];
  return (
    <nav aria-label="Pages in this doc" className="flex flex-col gap-1">
      <ul className="space-y-px">
        {roots.map((p) => (
          <Row key={p.id} page={p} depth={0} props={props} collapsed={collapsed} setCollapsed={setCollapsed} />
        ))}
      </ul>
      {props.canEdit && (
        <button className="flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] text-ink-3 hover:bg-hover hover:text-ink" onClick={() => void props.onAdd(null)}>
          <Plus size={14} /> Add page
        </button>
      )}
    </nav>
  );
}
