/**
 * "Summarize" in the task panel, above the activity: a short AI read-out of where the task stands,
 * drawn from its fields, subtasks, comments and recent activity. Nothing is saved; the card lasts
 * until it is dismissed or another task opens.
 */
import { Copy, RotateCw, Sparkles, X } from 'lucide-react';
import { useCallback } from 'react';
import { toast } from 'sonner';

import { Button, IconButton } from '../../ui/Button';
import { summarizeTask } from './api';
import { copyText, useAiRequest } from './useAiRequest';

export function AiAnswer({ text }: { text: string }) {
  return <div className="text-[13px] leading-relaxed whitespace-pre-wrap text-ink-2">{text}</div>;
}

export function AiLoading({ label }: { label: string }) {
  return (
    <div className="space-y-2" role="status" aria-label={label}>
      <div className="h-3.5 w-11/12 animate-pulse rounded bg-muted" />
      <div className="h-3.5 w-4/5 animate-pulse rounded bg-muted" />
      <div className="h-3.5 w-3/5 animate-pulse rounded bg-muted" />
    </div>
  );
}

export async function copyAnswer(text: string) {
  if (await copyText(text)) toast.success('Copied to clipboard');
  else toast.error('Could not copy. Your browser blocked clipboard access.');
}

export function TaskSummary({ taskId }: { taskId: string }) {
  const run = useCallback(() => summarizeTask(taskId), [taskId]);
  const { state, start, reset } = useAiRequest(run);

  if (state.status === 'idle') {
    return (
      <div className="mb-3 flex justify-end">
        <Button size="sm" variant="ghost" icon={<Sparkles size={13} className="text-accent" />} onClick={start}>
          Summarize
        </Button>
      </div>
    );
  }

  return (
    <section aria-label="AI summary" data-testid="ai-summary" className="mb-4 rounded-xl border border-line bg-subtle/60 p-3">
      <div className="mb-2 flex items-center gap-1">
        <Sparkles size={13} className="text-accent" aria-hidden />
        <h3 className="flex-1 text-xs font-semibold text-ink-2">AI summary</h3>
        {state.status === 'done' && (
          <>
            <IconButton size="xs" label="Copy summary" onClick={() => void copyAnswer(state.data.text)}>
              <Copy size={13} />
            </IconButton>
            <IconButton size="xs" label="Summarize again" onClick={start}>
              <RotateCw size={13} />
            </IconButton>
          </>
        )}
        <IconButton size="xs" label="Dismiss summary" onClick={reset}>
          <X size={13} />
        </IconButton>
      </div>
      {state.status === 'loading' && <AiLoading label="Summarizing" />}
      {state.status === 'done' && <AiAnswer text={state.data.text} />}
      {state.status === 'error' && (
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-3">
          <span className="min-w-0 flex-1">{state.error.message}</span>
          {state.error.code !== 'not_configured' && (
            <Button size="xs" onClick={start}>
              Try again
            </Button>
          )}
        </div>
      )}
      {state.status === 'done' && <p className="mt-2 text-[11px] text-ink-4">Written by AI from this task. Check important details.</p>}
    </section>
  );
}
