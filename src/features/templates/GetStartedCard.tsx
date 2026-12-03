/**
 * The dismissible "Get started" card on Home: five first steps, ticked from the workspace's own
 * data where it can tell (a teammate invited) and from a per-person flag otherwise, plus adding or
 * removing the sample project.
 */
import { Check, Sparkles, Trash2, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { useInvites, useMembers, useTree, useWs } from '../../data/workspace';
import { cn } from '../../lib/cn';
import { useUi } from '../../stores/ui';
import { Button, IconButton } from '../../ui/Button';
import { bindingText, shortcutById } from '../command/keys';
import { dismissGetStarted, useProgress } from './onboarding';
import { useSampleProject } from './useSampleProject';

type Item = { id: string; label: string; hint: string; done: boolean; action: string; run: () => void };

export function GetStartedCard() {
  const { workspace, me, role } = useWs();
  const ws = workspace.id;
  const navigate = useNavigate();
  const progress = useProgress();
  const admin = role === 'owner' || role === 'admin';
  const members = useMembers(ws).data;
  const invites = useInvites(admin ? ws : undefined).data;
  const tree = useTree(ws);
  const sample = useSampleProject();

  if (progress.dismissed || role === 'guest') return null;

  const firstList = [...tree.byId.values()].find((n) => n.kind === 'list');
  const base = `/w/${workspace.slug}`;
  const items: Item[] = [
    {
      id: 'quickAdd',
      label: 'Add a task with quick add',
      hint: `Press ${bindingText(shortcutById('quickAdd').keys[0]!)} anywhere, then type “Call Sam tomorrow !high”.`,
      done: !!progress.quickAdd,
      action: 'Add a task',
      run: () => useUi.getState().openQuickAdd(null, { assignee_ids: [me] }),
    },
    ...(admin
      ? [
          {
            id: 'invite',
            label: 'Invite a teammate',
            hint: 'Work goes better with the people you work with.',
            done: (members?.length ?? 0) > 1 || (invites?.length ?? 0) > 0,
            action: 'Invite',
            run: () => navigate(`${base}/settings/members`),
          },
        ]
      : []),
    {
      id: 'palette',
      label: `Search anything with ${bindingText(shortcutById('palette').keys[0]!)}`,
      hint: 'Jump to any task or place, or run a command.',
      done: !!progress.palette,
      action: 'Try it',
      run: () => useUi.getState().setPalette(true),
    },
    {
      id: 'board',
      label: 'Switch a list to Board view',
      hint: 'Drag cards between columns to change their status.',
      done: !!progress.board,
      action: 'Open a board',
      run: () => firstList && navigate(`${base}/n/${firstList.id}/default:${firstList.id}:board`),
    },
    {
      id: 'inbox',
      label: 'Check your notifications',
      hint: 'Mentions, assignments and updates to tasks you follow land in your Inbox.',
      done: !!progress.inbox,
      action: 'Open Inbox',
      run: () => navigate(`${base}/inbox`),
    },
  ];
  const done = items.filter((i) => i.done).length;

  return (
    <section aria-labelledby="get-started-title" className="rounded-xl border border-line bg-panel p-4 shadow-card">
      <div className="mb-1 flex items-center gap-2">
        <Sparkles size={15} aria-hidden className="shrink-0 text-accent" />
        <h2 id="get-started-title" className="flex-1 text-[13px] font-semibold">
          {done === items.length ? 'You’re all set' : 'Get started'}
        </h2>
        <IconButton label="Dismiss Get started" size="xs" onClick={dismissGetStarted}>
          <X size={14} />
        </IconButton>
      </div>
      <div className="mb-3 flex items-center gap-2 text-[11px] text-ink-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Get started progress" aria-valuemin={0} aria-valuemax={items.length} aria-valuenow={done}>
          <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${(done / items.length) * 100}%` }} />
        </div>
        <span className="tabular-nums">
          {done} of {items.length}
        </span>
      </div>
      <ul className="space-y-0.5">
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-2.5 rounded-lg px-1.5 py-1.5" data-step={item.id} data-done={item.done || undefined}>
            <span className={cn('mt-px flex size-4 shrink-0 items-center justify-center rounded-full border', item.done ? 'border-ok bg-ok text-white' : 'border-line-strong')} aria-hidden>
              {item.done && <Check size={11} strokeWidth={3} />}
            </span>
            <div className="min-w-0 flex-1">
              <div className={cn('text-[13px]', item.done ? 'text-ink-3 line-through' : 'font-medium text-ink')}>
                {item.label}
                <span className="sr-only">{item.done ? ' (done)' : ''}</span>
              </div>
              {!item.done && <p className="text-xs text-ink-3">{item.hint}</p>}
            </div>
            {!item.done && (
              <Button size="xs" variant="subtle" className="shrink-0" onClick={item.run} disabled={item.id === 'board' && !firstList}>
                {item.action}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {sample.canManage && !sample.loading && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs text-ink-3">
          <span className="min-w-0 flex-1">{sample.has ? 'Done exploring the sample project?' : 'Want something to play with first?'}</span>
          {sample.has ? (
            <Button size="xs" variant="ghost" icon={<Trash2 size={12} />} loading={sample.busy} onClick={() => void sample.remove()}>
              Remove sample project
            </Button>
          ) : (
            <Button size="xs" variant="subtle" loading={sample.busy} onClick={() => void sample.add()}>
              Add a sample project
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
