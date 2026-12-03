/**
 * Orbit AI dialogs, mounted once in the shell and opened from anywhere through useAiDialogs:
 *  - "Status report" for a list, folder or space (node menu): an AI write-up of the last 7 days.
 *  - "Break into subtasks" (task menu) and "Plan with AI" (empty list): proposed tasks with
 *    checkboxes, created through createTasks, with one Undo for the lot.
 */
import { Copy, RotateCw, Sparkles } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { create } from 'zustand';

import { createTasks, trashTasks, type NewTask } from '../../data/mutations';
import { useTasks } from '../../data/tasks';
import { useTree, useWs } from '../../data/workspace';
import { addDays, allDayISO, todayKey } from '../../lib/dates';
import { ranksBetween, compareRank } from '../../lib/rank';
import { useUndo } from '../../stores/undo';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Label, Textarea } from '../../ui/Input';
import { useFieldEnv } from '../fields/env';
import { breakdownTask, planGoal, statusReport, type BreakdownItem } from './api';
import { AiAnswer, AiLoading, copyAnswer } from './TaskSummary';
import { useAiRequest } from './useAiRequest';

type AiDialog = { type: 'report'; nodeId: string } | { type: 'breakdown'; taskId: string; listId: string; title: string } | { type: 'plan'; listId: string } | null;

export const useAiDialogs = create<{ open: AiDialog; show(d: AiDialog): void }>((set) => ({
  open: null,
  show: (d) => set({ open: d }),
}));

export function AiDialogsHost() {
  const { open, show } = useAiDialogs();
  const close = (o: boolean) => !o && show(null);
  if (!open) return null;
  if (open.type === 'report') return <ReportDialog key={open.nodeId} nodeId={open.nodeId} onOpenChange={close} />;
  return <BreakdownDialog key={open.type === 'plan' ? `plan-${open.listId}` : open.taskId} dialog={open} onOpenChange={close} />;
}

function ErrorLine({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-subtle px-3 py-2.5 text-[13px] text-ink-2">
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry && (
        <Button size="xs" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

function ReportDialog({ nodeId, onOpenChange }: { nodeId: string; onOpenChange: (o: boolean) => void }) {
  const { workspace } = useWs();
  const node = useTree(workspace.id).byId.get(nodeId);
  const run = useCallback(() => statusReport(nodeId), [nodeId]);
  const { state, start } = useAiRequest(run, { auto: true });

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={`Status report${node ? `: ${node.name}` : ''}`}
      description="The last 7 days, written by AI from the tasks and activity you can see."
      footer={
        <>
          <Button icon={<RotateCw size={13} />} disabled={state.status === 'loading'} onClick={start}>
            Regenerate
          </Button>
          <Button variant="primary" icon={<Copy size={13} />} disabled={state.status !== 'done'} onClick={() => state.status === 'done' && void copyAnswer(state.data.text)}>
            Copy
          </Button>
        </>
      }
    >
      {state.status === 'done' ? (
        <AiAnswer text={state.data.text} />
      ) : state.status === 'error' ? (
        <ErrorLine message={state.error.message} onRetry={state.error.code === 'not_configured' ? undefined : start} />
      ) : (
        <AiLoading label="Writing the status report" />
      )}
    </Dialog>
  );
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function BreakdownDialog({ dialog, onOpenChange }: { dialog: Exclude<AiDialog, null | { type: 'report' }>; onOpenChange: (o: boolean) => void }) {
  const env = useFieldEnv();
  const isPlan = dialog.type === 'plan';
  const [goal, setGoal] = useState('');
  // Everything proposed starts ticked; this holds what the person unticked.
  const [unticked, setUnticked] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState(false);
  const listIds = useMemo(() => [dialog.listId], [dialog.listId]);
  const listTasks = useTasks(listIds).tasks;

  const run = useCallback(() => (dialog.type === 'plan' ? planGoal(goal.trim(), dialog.listId) : breakdownTask(dialog.taskId)), [dialog, goal]);
  // A task already says what to break down, so its proposal starts at once.
  const { state, start: ask } = useAiRequest(run, { auto: !isPlan });
  const items: BreakdownItem[] = state.status === 'done' ? state.data.items : [];
  const start = useCallback(() => {
    setUnticked(new Set());
    ask();
  }, [ask]);

  async function create() {
    const chosen = items.filter((_, i) => !unticked.has(i));
    if (!chosen.length) return;
    const parentId = dialog.type === 'breakdown' ? dialog.taskId : null;
    const siblings = listTasks.filter((t) => t.parent_id === parentId).sort(compareRank);
    const ranks = ranksBetween(siblings[siblings.length - 1]?.rank ?? null, null, chosen.length);
    const today = todayKey(env.tz);
    const inputs: NewTask[] = chosen.map((item, i) => ({
      list_id: dialog.listId,
      parent_id: parentId,
      title: item.title,
      rank: ranks[i],
      ...(item.due_in_days !== undefined ? { due_at: allDayISO(addDays(today, item.due_in_days)), due_all_day: true } : {}),
      ...(item.notes ? { description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: item.notes }] }] }, description_text: item.notes } : {}),
    }));
    setSaving(true);
    const saved = await createTasks(inputs, { me: env.me, workspaceId: env.wsId });
    setSaving(false);
    if (!saved) return; // createTasks already said what went wrong
    const ids = saved.map((t) => t.id);
    useUndo.getState().push(`Added ${plural(ids.length, parentId ? 'subtask' : 'task')}`, () => trashTasks(ids, `Removed ${plural(ids.length, parentId ? 'subtask' : 'task')}`));
    onOpenChange(false);
  }

  const noun = isPlan ? 'task' : 'subtask';
  const count = items.length - unticked.size;
  const asking = isPlan && state.status !== 'done';

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={isPlan ? 'Plan with AI' : 'Break into subtasks'}
      description={isPlan ? 'Describe what you want to get done and Orbit AI will suggest tasks for this list.' : `Suggested subtasks for “${dialog.type === 'breakdown' ? dialog.title : ''}”. Untick any you do not want.`}
      footer={
        asking ? (
          <Button variant="primary" icon={<Sparkles size={13} />} loading={state.status === 'loading'} disabled={!goal.trim()} onClick={start}>
            Suggest tasks
          </Button>
        ) : (
          <>
            {state.status !== 'loading' && (
              <Button icon={<RotateCw size={13} />} disabled={isPlan && !goal.trim()} onClick={start}>
                Suggest again
              </Button>
            )}
            <Button variant="primary" loading={saving} disabled={state.status !== 'done' || !count} onClick={() => void create()}>
              {count ? `Add ${plural(count, noun)}` : `Add ${noun}s`}
            </Button>
          </>
        )
      }
    >
      {/* The goal stays editable next to the suggestions, so "Suggest again" can use a sharper one. */}
      {isPlan && (
        <form
          className="mb-3 space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (goal.trim() && state.status !== 'loading') start();
          }}
        >
          <Label>Goal</Label>
          <Textarea
            autoFocus
            rows={3}
            maxLength={2000}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
            }}
            placeholder="For example: launch the new pricing page by the end of the month"
            aria-label="Goal"
          />
        </form>
      )}
      {state.status === 'loading' && <AiLoading label="Suggesting tasks" />}
      {state.status === 'error' && <ErrorLine message={state.error.message} onRetry={state.error.code === 'not_configured' || isPlan ? undefined : start} />}
      {state.status === 'done' && (
        <ul className="space-y-0.5" aria-label={`Suggested ${noun}s`}>
          {items.map((item, i) => (
            <li key={i}>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-hover">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-accent"
                  checked={!unticked.has(i)}
                  onChange={(e) =>
                    setUnticked((prev) => {
                      const next = new Set(prev);
                      if (e.target.checked) next.delete(i);
                      else next.add(i);
                      return next;
                    })
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-ink">{item.title}</span>
                  {(item.notes || item.due_in_days !== undefined) && (
                    <span className="block text-xs text-ink-3">
                      {item.due_in_days !== undefined && <span>{item.due_in_days === 0 ? 'Due today' : `Due in ${plural(item.due_in_days, 'day')}`}</span>}
                      {item.notes && item.due_in_days !== undefined && ' · '}
                      {item.notes}
                    </span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
