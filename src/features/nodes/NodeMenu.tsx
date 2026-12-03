import { CircleDot, ClipboardList, Copy, FilePlus, FolderPlus, LayoutTemplate, Link2, ListPlus, Palette, Pencil, Share2, Sparkles, Star, Trash2, Zap } from 'lucide-react';
import type { ReactNode } from 'react';
import { toast } from 'sonner';

import { toggleFavorite, updateNode } from '../../data/structure';
import { useFavorites, useWs } from '../../data/workspace';
import { rankAfter } from '../../lib/rank';
import type { OrbitNode } from '../../lib/types';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuSwatches, MenuTrigger, SubMenu } from '../../ui/Menu';
import { SWATCHES } from '../../ui/misc';
import { useAiDialogs } from '../ai/AiDialogs';
import { useAutomationsDialog } from '../automations/AutomationsDialog';
import { MuteMenuItem } from '../notifications/MuteMenuItem';
import { useNodeDialogs } from './dialogs';

export function NodeMenu({ node, children, open, onOpenChange, onRename }: { node: OrbitNode; children: ReactNode; open?: boolean; onOpenChange?: (o: boolean) => void; onRename?: () => void }) {
  const { workspace, role } = useWs();
  const show = useNodeDialogs((s) => s.show);
  const favorites = useFavorites(workspace.id).data ?? [];
  const fav = favorites.find((f) => f.target_type === 'node' && f.target_id === node.id);
  const guest = role === 'guest';
  const url = `${window.location.origin}/w/${workspace.slug}/n/${node.id}`;

  return (
    <Menu open={open} onOpenChange={onOpenChange} modal={false}>
      <MenuTrigger asChild>{children}</MenuTrigger>
      <MenuContent align="start" className="w-56">
        {node.kind !== 'list' && node.kind !== 'doc' && !guest && (
          <>
            <MenuItem icon={<ListPlus size={14} />} onSelect={() => show({ type: 'create', kind: 'list', parentId: node.id })}>
              New list
            </MenuItem>
            <MenuItem icon={<FolderPlus size={14} />} onSelect={() => show({ type: 'create', kind: 'folder', parentId: node.id })}>
              New folder
            </MenuItem>
            <MenuItem icon={<FilePlus size={14} />} onSelect={() => show({ type: 'create', kind: 'doc', parentId: node.id })}>
              New doc
            </MenuItem>
            <MenuSeparator />
          </>
        )}
        {!guest && onRename && (
          <MenuItem icon={<Pencil size={14} />} onSelect={onRename}>
            Rename
          </MenuItem>
        )}
        {!guest && (
          <SubMenu label="Color" icon={<Palette size={14} />}>
            <MenuSwatches colors={SWATCHES} value={node.color} onSelect={(c) => void updateNode(workspace.id, node.id, { color: c })} />
          </SubMenu>
        )}
        {!guest && node.kind !== 'doc' && (
          <MenuItem icon={<CircleDot size={14} />} onSelect={() => show({ type: 'statuses', nodeId: node.id })}>
            Statuses…
          </MenuItem>
        )}
        {/* Every member can read templates, so private items cannot become one (save_template refuses). */}
        {!guest && (node.kind === 'space' || node.kind === 'folder' || node.kind === 'list') && !node.is_private && !node.private_path.length && (
          <MenuItem icon={<LayoutTemplate size={14} />} onSelect={() => show({ type: 'saveTemplate', nodeId: node.id })}>
            Save as template…
          </MenuItem>
        )}
        {!guest && node.kind !== 'doc' && (
          <MenuItem icon={<Zap size={14} />} onSelect={() => useAutomationsDialog.getState().show(node.id)}>
            Automations…
          </MenuItem>
        )}
        {!guest && node.kind === 'list' && (
          <MenuItem icon={<ClipboardList size={14} />} onSelect={() => show({ type: 'forms', nodeId: node.id })}>
            Forms…
          </MenuItem>
        )}
        {(node.kind === 'list' || node.kind === 'folder' || node.kind === 'space') && (
          <MenuItem icon={<Sparkles size={14} />} onSelect={() => useAiDialogs.getState().show({ type: 'report', nodeId: node.id })}>
            Status report…
          </MenuItem>
        )}
        <MenuItem icon={<Share2 size={14} />} onSelect={() => show({ type: 'share', nodeId: node.id })}>
          Sharing & permissions…
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={<Star size={14} className={fav ? 'fill-current text-warn' : ''} />} onSelect={() => void toggleFavorite(workspace.id, { type: 'node', id: node.id }, fav?.id ?? null, rankAfter(favorites[favorites.length - 1]?.rank))}>
          {fav ? 'Remove from favorites' : 'Add to favorites'}
        </MenuItem>
        <MuteMenuItem workspaceId={workspace.id} target={{ type: 'node', id: node.id }} ancestorIds={node.ancestor_ids} />
        <MenuItem
          icon={<Link2 size={14} />}
          onSelect={() => {
            void navigator.clipboard.writeText(url);
            toast.success('Link copied');
          }}
        >
          Copy link
        </MenuItem>
        <MenuItem
          icon={<Copy size={14} />}
          onSelect={() => {
            void navigator.clipboard.writeText(node.id);
            toast.success('ID copied');
          }}
        >
          Copy ID
        </MenuItem>
        {!guest && (
          <>
            <MenuSeparator />
            <MenuItem danger icon={<Trash2 size={14} />} onSelect={() => show({ type: 'delete', nodeId: node.id })}>
              Delete
            </MenuItem>
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
