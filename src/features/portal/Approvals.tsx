/**
 * Approvals on a task: editors ask named people (guests who can comment included) to approve it;
 * each answers Approve or Request changes, with an optional note. The requester is notified of
 * every answer, and the activity feed records requests and decisions.
 */
import { BadgeCheck, Check, CircleDashed, MessageSquareWarning, Plus, RotateCcw, X } from 'lucide-react';
import { memo, useId, useState, type ReactElement } from 'react';

import { useNow } from '../../data/engine';
import { decideApproval, removeApproval, requestApproval, useApprovals, type Approval, type ApprovalState } from '../../data/portal';
import { relativeTime } from '../../lib/dates';
import { cn } from '../../lib/cn';
import type { TaskRow } from '../../lib/types';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { Textarea } from '../../ui/Input';
import { Tooltip } from '../../ui/Tooltip';
import { useFieldEnv } from '../fields/env';
import { PeoplePicker } from '../fields/pickers';
import { SectionHeader, sectionClass } from '../task/Subtasks';

const STATE: Record<ApprovalState, { label: string; className: string; icon: typeof Check }> = {
  pending: { label: 'Waiting', className: 'bg-muted text-ink-3', icon: CircleDashed },
  approved: { label: 'Approved', className: 'bg-ok-soft text-ok', icon: Check },
  changes_requested: { label: 'Changes requested', className: 'bg-warn-soft text-warn', icon: MessageSquareWarning },
};

/** "2 of 3 approved", or what is holding it up. */
export function approvalSummary(rows: readonly Pick<Approval, 'state'>[]): string {
  if (!rows.length) return '';
  const approved = rows.filter((r) => r.state === 'approved').length;
  const changes = rows.filter((r) => r.state === 'changes_requested').length;
  if (approved === rows.length) return rows.length === 1 ? 'Approved' : 'Everyone approved';
  if (changes) return changes === 1 ? 'Changes requested' : `${changes} people asked for changes`;
  return `${approved} of ${rows.length} approved`;
}

function Decide({ taskId }: { taskId: string }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<ApprovalState | null>(null);
  const noteId = useId();

  async function decide(state: Exclude<ApprovalState, 'pending'>) {
    setBusy(state);
    try {
      await decideApproval(taskId, state, state === 'changes_requested' ? note : '');
      setAsking(false);
      setNote('');
    } catch {
      // decideApproval already explained the problem.
    } finally {
      setBusy(null);
    }
  }

  if (asking) {
    return (
      <div className="mt-2 space-y-2">
        <label htmlFor={noteId} className="sr-only">
          What needs to change?
        </label>
        <Textarea id={noteId} autoFocus rows={3} maxLength={2000} placeholder="What needs to change? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" loading={busy === 'changes_requested'} onClick={() => void decide('changes_requested')}>
            Send
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <Button size="sm" variant="primary" icon={<Check size={13} />} loading={busy === 'approved'} onClick={() => void decide('approved')}>
        Approve
      </Button>
      <Button size="sm" icon={<MessageSquareWarning size={13} />} onClick={() => setAsking(true)}>
        Request changes
      </Button>
    </div>
  );
}

export const Approvals = memo(function Approvals({ task, canEdit, canComment }: { task: TaskRow; canEdit: boolean; canComment: boolean }) {
  const env = useFieldEnv();
  const query = useApprovals(task.id);
  const rows = query.data ?? [];
  const headingId = useId();
  const [changing, setChanging] = useState(false);
  // Shared by both triggers: the first approver swaps "Request approval" for "Add approver", and
  // the open list must move with it, or the next Escape would close the task sheet instead.
  const [picking, setPicking] = useState(false);
  const now = useNow();

  if (!canEdit && !rows.length) return null;
  const ids = rows.map((r) => r.user_id);

  async function setApprovers(next: string[]) {
    const added = next.filter((id) => !ids.includes(id));
    const removed = ids.filter((id) => !next.includes(id));
    setChanging(true);
    try {
      if (added.length) await requestApproval(task.id, added);
      for (const id of removed) await removeApproval(task.id, id);
    } catch {
      // Already explained by the helper.
    } finally {
      setChanging(false);
    }
  }

  const picker = (children: ReactElement) => (
    <PeoplePicker people={env.people} value={ids} me={env.me} open={picking} onOpenChange={setPicking} onChange={(next) => void setApprovers(next)}>
      {children}
    </PeoplePicker>
  );

  return (
    <section aria-labelledby={headingId} className={sectionClass} data-testid="approvals">
      <SectionHeader
        id={headingId}
        icon={<BadgeCheck size={14} />}
        title="Approvals"
        extra={rows.length ? <span className="text-xs text-ink-3">{approvalSummary(rows)}</span> : null}
        actions={
          canEdit && rows.length
            ? picker(
                <button disabled={changing} className="flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-3 hover:bg-hover hover:text-ink disabled:opacity-50 data-[state=open]:bg-hover">
                  <Plus size={13} /> Add approver
                </button>,
              )
            : null
        }
      />
      {query.isLoading ? (
        <div className="h-9 animate-pulse rounded-md bg-muted" aria-busy="true" aria-label="Loading approvals" />
      ) : query.error ? (
        <div className="flex items-center gap-2 text-xs text-danger">
          Could not load approvals.
          <button className="text-accent-ink hover:underline" onClick={() => void query.refetch()}>
            Retry
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2 px-2 text-[13px] text-ink-4">
          <span>Need a sign-off? Ask a teammate or client to approve this task.</span>
          {picker(
            <Button size="sm" icon={<BadgeCheck size={13} />} loading={changing}>
              Request approval
            </Button>,
          )}
        </div>
      ) : (
        <ul className="space-y-1" aria-label="Approvers">
          {rows.map((r) => {
            const person = env.peopleById.get(r.user_id);
            const name = r.user_id === env.me ? 'You' : (person?.display_name ?? 'Former member');
            const s = STATE[r.state];
            const mine = r.user_id === env.me && canComment;
            return (
              <li key={r.user_id} className={cn('group/appr rounded-lg px-1.5 py-1.5', mine && r.state === 'pending' && 'bg-accent-soft/60')}>
                <div className="flex items-center gap-2">
                  <Avatar person={person} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-[13px]">{name}</span>
                  <span className={cn('flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium', s.className)}>
                    <s.icon size={11} aria-hidden /> {s.label}
                  </span>
                  {r.decided_at && (
                    <time dateTime={r.decided_at} className="hidden shrink-0 text-[11px] text-ink-4 sm:inline">
                      {relativeTime(r.decided_at, now, env.tz)}
                    </time>
                  )}
                  {canEdit && r.state !== 'pending' && (
                    <Tooltip content="Ask again">
                      <button aria-label={`Ask ${name} again`} onClick={() => void requestApproval(task.id, [r.user_id]).catch(() => undefined)} className="flex size-6 shrink-0 items-center justify-center rounded text-ink-4 hover:bg-active hover:text-ink">
                        <RotateCcw size={12} />
                      </button>
                    </Tooltip>
                  )}
                  {canEdit && (
                    <button aria-label={`Remove ${name} from approvers`} onClick={() => void removeApproval(task.id, r.user_id).catch(() => undefined)} className="flex size-6 shrink-0 items-center justify-center rounded text-ink-4 hover:bg-active hover:text-danger focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover/appr:opacity-100">
                      <X size={13} />
                    </button>
                  )}
                </div>
                {r.note && <p className="mt-1 ml-7 text-[13px] break-words whitespace-pre-line text-ink-2">{r.note}</p>}
                {mine && r.state === 'pending' && (
                  <div className="ml-7">
                    <p className="mt-1 text-xs text-ink-3">You were asked to approve this task.</p>
                    <Decide taskId={task.id} />
                  </div>
                )}
                {mine && r.state !== 'pending' && (
                  <div className="ml-7">
                    <button className="mt-1 text-xs text-accent-ink hover:underline" onClick={() => void decideApproval(task.id, r.state === 'approved' ? 'changes_requested' : 'approved').catch(() => undefined)}>
                      {r.state === 'approved' ? 'Request changes instead' : 'Approve instead'}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
});
