/**
 * A task on its own page (/w/:slug/t/ORB-123). The reference is resolved to an id once and cached,
 * then the page renders the same TaskDetail as the side panel, laid out wide.
 */
import { useQuery } from '@tanstack/react-query';
import { FileX2 } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { queryClient } from '../../data/queryClient';
import { findTaskByNumber } from '../../data/tasks';
import { useWs } from '../../data/workspace';
import type { TaskRow } from '../../lib/types';
import { Button } from '../../ui/Button';
import { EmptyState, Spinner } from '../../ui/misc';
import { parseTaskRef } from './open';
import { TaskDetail } from './TaskDetail';

/** A task the views already hold, found by number, so opening it in full does not wait. */
function cachedByNumber(workspaceId: string, number: number): string | null {
  for (const [, rows] of queryClient.getQueriesData<TaskRow[]>({ queryKey: ['tasks'] })) {
    const hit = rows?.find((t) => t.number === number && t.workspace_id === workspaceId);
    if (hit) return hit.id;
  }
  return null;
}

export default function TaskPage() {
  const { taskRef } = useParams();
  const { workspace } = useWs();
  const parsed = parseTaskRef(taskRef);
  const number = parsed && 'number' in parsed ? parsed.number : null;

  const resolved = useQuery({
    queryKey: ['taskRef', workspace.id, number],
    enabled: number !== null,
    queryFn: async () => cachedByNumber(workspace.id, number!) ?? (await findTaskByNumber(workspace.id, number!)),
    initialData: () => (number !== null ? (cachedByNumber(workspace.id, number) ?? undefined) : undefined),
    staleTime: 60_000,
  });

  const taskId = parsed && 'id' in parsed ? parsed.id : (resolved.data ?? null);

  if (!parsed || (number !== null && resolved.isSuccess && !resolved.data)) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<FileX2 size={20} />}
          title="This task was deleted or you no longer have access"
          action={
            <div className="flex items-center gap-2">
              {/* The lookup cannot tell a missing task from a dropped connection, so offer another go. */}
              {number !== null && (
                <Button loading={resolved.isFetching} onClick={() => void resolved.refetch()}>
                  Try again
                </Button>
              )}
              <Link to={`/w/${workspace.slug}/home`} className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-[13px] font-medium text-white hover:bg-accent-hover">
                Go home
              </Link>
            </div>
          }
        >
          {parsed ? `No task ${taskRef} is shared with you in ${workspace.name}.` : `“${taskRef}” is not a task link.`}
        </EmptyState>
      </div>
    );
  }

  if (!taskId) {
    return (
      <div className="flex flex-1 items-center justify-center" aria-busy="true">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TaskDetail key={taskId} taskId={taskId} mode="page" />
    </div>
  );
}
