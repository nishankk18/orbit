/** The sample project: whether this workspace has one, and adding or removing it. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

import { useViewerTz } from '../../data/engine';
import { addSampleProject, isSample, removeSampleProjects } from '../../data/templates';
import { useTree, useWs } from '../../data/workspace';
import { errorMessage } from '../../lib/errors';
import { useUi } from '../../stores/ui';

export function useSampleProject() {
  const { workspace, me, role } = useWs();
  const tree = useTree(workspace.id);
  const { tz } = useViewerTz();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const samples = tree.roots.filter(isSample);

  async function add() {
    setBusy(true);
    try {
      const id = await addSampleProject(workspace.id, me, tz, tree.roots[tree.roots.length - 1]?.rank ?? null);
      useUi.getState().toggleNode(id, true);
      toast.success('Sample project added');
      navigate(`/w/${workspace.slug}/n/${id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await removeSampleProjects(workspace.id, samples);
    } finally {
      setBusy(false);
    }
  }

  return { has: samples.length > 0, canManage: role !== 'guest', loading: tree.loading, busy, add, remove };
}
