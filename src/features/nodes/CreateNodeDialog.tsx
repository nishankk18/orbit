import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { useViewerTz } from '../../data/engine';
import { queryClient } from '../../data/queryClient';
import { instantiateTemplate, type TemplateKind } from '../../data/templates';
import { useTree, useWs, wsKeys } from '../../data/workspace';
import { errorMessage } from '../../lib/errors';
import { rankAfter } from '../../lib/rank';
import { db } from '../../lib/supabase';
import type { NodeKind } from '../../lib/types';
import { useUi } from '../../stores/ui';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Input, Label } from '../../ui/Input';
import { Segmented, Swatches, Switch } from '../../ui/misc';
import { galleryPayload } from '../templates/gallery';
import { TemplatePicker, type TemplateChoice } from '../templates/TemplatePicker';
import { SPACE_ICONS } from './NodeIcon';
import { cn } from '../../lib/cn';

const NOUN: Record<NodeKind, string> = { space: 'space', folder: 'folder', list: 'list', doc: 'doc' };

/** A rank after the last sibling, skipping ranks that are not valid keys (imported or hand-made rows). */
function rankAtEnd(siblings: readonly { rank: string }[]): string {
  for (let i = siblings.length - 1; i >= 0; i--) {
    try {
      return rankAfter(siblings[i]!.rank);
    } catch {
      /* not a fractional key: try the one before */
    }
  }
  return rankAfter(null);
}

/**
 * Insert a node and return its id. The id is made here rather than read back: a new node is not
 * readable inside its own INSERT (the read policy uses the statement's snapshot), so asking for
 * RETURNING makes the whole insert fail with a row-level security error.
 */
async function insertNode(ws: string, input: { kind: NodeKind; name: string; parent_id: string | null; rank: string; color: string | null; icon: string | null; is_private: boolean }): Promise<string> {
  const id = crypto.randomUUID();
  const { error } = await db.from('nodes').insert({ id, workspace_id: ws, ...input } as never);
  if (error) throw error;
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: wsKeys.table(ws, 'nodes') }),
    input.kind === 'space' ? queryClient.invalidateQueries({ queryKey: wsKeys.table(ws, 'statuses') }) : null,
    input.is_private ? queryClient.invalidateQueries({ queryKey: ['ws', ws, 'grants'] }) : null,
  ]);
  return id;
}

export function CreateNodeDialog({ open, onOpenChange, kind, parentId }: { open: boolean; onOpenChange: (o: boolean) => void; kind: NodeKind; parentId: string | null }) {
  const { workspace, role } = useWs();
  const tree = useTree(workspace.id);
  const navigate = useNavigate();
  const { tz } = useViewerTz();
  const [mode, setMode] = useState<'blank' | 'template'>('blank');
  const [template, setTemplate] = useState<TemplateChoice | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState(kind === 'space' ? '#6366f1' : '');
  const [icon, setIcon] = useState<string | null>(kind === 'space' ? 'orbit' : null);
  const [isPrivate, setPrivate] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (mode === 'template' ? !template : !name.trim()) return;
    setBusy(true);
    try {
      const siblings = parentId ? (tree.children.get(parentId) ?? []) : tree.roots;
      const id = mode === 'template' && template ? await instantiateTemplate(workspace.id, {
        ...(template.type === 'saved' ? { template: template.id } : { payload: galleryPayload(template.id, kind as TemplateKind) }),
        parentId,
        name: name.trim() || template.name,
        isPrivate,
        rank: rankAtEnd(siblings),
        tz,
      }) : await insertNode(workspace.id, {
        kind,
        name: name.trim(),
        parent_id: parentId,
        rank: rankAtEnd(siblings),
        color: color || null,
        icon,
        is_private: isPrivate,
      });
      if (parentId) useUi.getState().toggleNode(parentId, true);
      onOpenChange(false);
      setName('');
      navigate(`/w/${workspace.slug}/n/${id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`New ${NOUN[kind]}`}
      description={kind === 'space' ? 'Spaces group related folders and lists, like a team or department.' : kind === 'folder' ? 'Folders group lists inside a space.' : kind === 'doc' ? 'Docs hold notes, specs and wikis next to your work.' : 'Lists hold tasks.'}
    >
      <form id="create-node" onSubmit={submit} className="space-y-4">
        {role !== 'guest' && kind !== 'doc' && (
          <Segmented
            value={mode}
            onChange={setMode}
            className="flex w-full *:flex-1"
            options={[
              { value: 'blank', label: 'Start blank' },
              { value: 'template', label: 'Use a template' },
            ]}
          />
        )}
        <div>
          <Label>Name</Label>
          <Input
            autoFocus
            required={mode === 'blank'}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={mode === 'template' && template ? template.name : kind === 'space' ? 'Marketing' : kind === 'folder' ? 'Q4 projects' : kind === 'doc' ? 'Team handbook' : 'Launch plan'}
          />
        </div>
        {mode === 'template' ? (
          <TemplatePicker ws={workspace.id} kind={kind as TemplateKind} value={template} onChange={setTemplate} />
        ) : (
          <>
        <div>
          <Label>Color</Label>
          <Swatches value={color} onChange={setColor} />
        </div>
        {kind === 'space' && (
          <div>
            <Label>Icon</Label>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(SPACE_ICONS).map(([key, Icon]) => (
                <button type="button" key={key} onClick={() => setIcon(key)} aria-label={key} className={cn('flex size-8 items-center justify-center rounded-lg border text-ink-2', icon === key ? 'border-accent bg-accent-soft text-accent' : 'border-line hover:bg-hover')}>
                  <Icon size={15} />
                </button>
              ))}
            </div>
          </div>
        )}
          </>
        )}
        <label className="flex items-center justify-between gap-3 rounded-xl border border-line p-3">
          <span>
            <span className="block text-[13px] font-medium">Make private</span>
            <span className="block text-xs text-ink-3">Only you (and admins) can see it until you share it.</span>
          </span>
          <Switch checked={isPrivate} onChange={setPrivate} label="Private" />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={mode === 'template' ? !template : !name.trim()}>
            Create {NOUN[kind]}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
