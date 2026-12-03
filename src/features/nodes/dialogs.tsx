/**
 * Space/folder/list dialogs live once at the shell level and are opened from anywhere (sidebar
 * menus, the command palette, empty states) through this store.
 */
import { create } from 'zustand';

import { trashNodes } from '../../data/structure';
import { useTree, useWs } from '../../data/workspace';
import type { NodeKind } from '../../lib/types';
import { ConfirmDialog } from '../../ui/Dialog';
import { FormsDialog } from '../forms/FormsDialog';
import { CreateNodeDialog } from './CreateNodeDialog';
import { ShareDialog } from './ShareDialog';
import { StatusEditor } from './StatusEditor';
import { SaveTemplateDialog } from '../templates/SaveTemplateDialog';

type DialogState =
  | { type: 'create'; kind: NodeKind; parentId: string | null }
  | { type: 'share'; nodeId: string }
  | { type: 'statuses'; nodeId: string }
  | { type: 'forms'; nodeId: string }
  | { type: 'delete'; nodeId: string }
  | { type: 'saveTemplate'; nodeId: string }
  | null;

export const useNodeDialogs = create<{ open: DialogState; show(d: DialogState): void }>((set) => ({
  open: null,
  show: (d) => set({ open: d }),
}));

export function NodeDialogsHost() {
  const { open, show } = useNodeDialogs();
  const { workspace } = useWs();
  const tree = useTree(workspace.id);
  const close = (o: boolean) => !o && show(null);
  if (!open) return null;
  if (open.type === 'create') return <CreateNodeDialog key={`${open.kind}-${open.parentId}`} open onOpenChange={close} kind={open.kind} parentId={open.parentId} />;
  const node = tree.byId.get(open.nodeId);
  if (!node) return null;
  if (open.type === 'share') return <ShareDialog open onOpenChange={close} node={node} />;
  if (open.type === 'statuses') return <StatusEditor open onOpenChange={close} node={node} />;
  if (open.type === 'saveTemplate') return <SaveTemplateDialog onOpenChange={close} node={node} />;
  if (open.type === 'forms') return <FormsDialog open onOpenChange={close} node={node} />;
  const count = [...tree.byId.values()].filter((n) => n.ancestor_ids.includes(node.id)).length;
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      danger
      title={`Delete “${node.name}”?`}
      description={
        node.kind === 'doc'
          ? 'The doc and all its pages will move to Trash. You can restore it for 30 days.'
          : count
          ? `The ${node.kind} and the ${count} item${count === 1 ? '' : 's'} inside it, with all their tasks, will move to Trash. You can restore them for 30 days.`
          : `The ${node.kind} and all its tasks will move to Trash. You can restore it for 30 days.`
      }
      confirmLabel="Move to Trash"
      onConfirm={() => void trashNodes(workspace.id, [node.id], `“${node.name}” moved to Trash`)}
    />
  );
}
