/**
 * "Save as template" from a space, folder or list menu. The server serialises what the person can
 * see (statuses, groups, fields, shared views, tasks with subtasks and checklists, dates relative
 * to today); assignees stay behind unless asked for, so the template suits any team.
 */
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { useViewerTz } from '../../data/engine';
import { saveTemplate } from '../../data/templates';
import { useWs } from '../../data/workspace';
import { errorMessage } from '../../lib/errors';
import type { OrbitNode } from '../../lib/types';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Input, Label, Textarea } from '../../ui/Input';
import { Switch } from '../../ui/misc';

export function SaveTemplateDialog({ node, onOpenChange }: { node: OrbitNode; onOpenChange: (o: boolean) => void }) {
  const { workspace } = useWs();
  const { tz } = useViewerTz();
  const [name, setName] = useState(node.name.slice(0, 80));
  const [description, setDescription] = useState('');
  const [keepAssignees, setKeepAssignees] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await saveTemplate(workspace.id, { nodeId: node.id, name: name.trim(), description: description.trim(), keepAssignees, tz });
      onOpenChange(false);
      toast.success(`Saved “${name.trim()}” as a template`, { description: 'Use it from New list, folder or space. Manage it in Settings → Templates.' });
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange} title="Save as template" description={`Reuse this ${node.kind}’s setup and tasks. Dates move to the day the template is used.`}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <Label>Template name</Label>
          <Input aria-label="Template name" autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <Label>Description (optional)</Label>
          <Textarea aria-label="Description" rows={2} maxLength={500} value={description} placeholder="What is it for?" onChange={(e) => setDescription(e.target.value)} />
        </div>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-line p-3">
          <span>
            <span className="block text-[13px] font-medium">Keep assignees</span>
            <span className="block text-xs text-ink-3">Off: tasks start unassigned, so anyone can use the template.</span>
          </span>
          <Switch checked={keepAssignees} onChange={setKeepAssignees} label="Keep assignees" />
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>
            Save template
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
