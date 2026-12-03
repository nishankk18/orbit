/** My running timer, shown in the sidebar on every page: open its task, or stop it. */
import { Square } from 'lucide-react';

import { stopTimer, useNow, useRunningTimer } from '../../data/time';
import { useWs } from '../../data/workspace';
import { useUi } from '../../stores/ui';
import { IconButton } from '../../ui/Button';
import { useOpenTask } from '../task/open';
import { formatClock } from './model';

export function useMyTimer() {
  const { workspace, me } = useWs();
  return useRunningTimer(workspace.id, me).data ?? null;
}

export function TimerPill() {
  const running = useMyTimer();
  const now = useNow(!!running);
  const openTask = useOpenTask();
  const setMobileNav = useUi((s) => s.setMobileNav);
  if (!running) return null;
  const title = running.task?.title || 'Untitled task';
  const clock = formatClock(now - new Date(running.started_at).getTime());
  return (
    <div role="group" aria-label="Running timer" className="mx-2 mb-2 flex h-8 items-center gap-1.5 rounded-lg border border-danger/30 bg-danger/10 pr-1 pl-2.5 text-[13px] pointer-coarse:h-10">
      <span className="size-2 shrink-0 animate-pulse rounded-full bg-danger" aria-hidden />
      <button
        className="min-w-0 flex-1 truncate text-left text-ink hover:underline"
        title={`Open “${title}”`}
        onClick={() => {
          setMobileNav(false);
          openTask(running.task_id);
        }}
      >
        {title}
      </button>
      <span className="shrink-0 font-medium text-danger tabular-nums">{clock}</span>
      <IconButton size="xs" label="Stop timer" className="text-danger hover:bg-danger/15 hover:text-danger" onClick={() => void stopTimer(running.task_id)}>
        <Square size={10} fill="currentColor" />
      </IconButton>
    </div>
  );
}
