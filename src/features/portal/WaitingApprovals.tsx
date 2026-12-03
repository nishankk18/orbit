/** Home: tasks someone asked me to approve that I have not answered yet. */
import { BadgeCheck, Check } from 'lucide-react';
import { useState } from 'react';

import { decideApproval, useWaitingApprovals } from '../../data/portal';
import { relativeTime } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { useFieldEnv } from '../fields/env';
import { formatTaskRef } from '../task/open';

const SHOWN = 4;

export function WaitingApprovals({ ws, me, now, onOpen }: { ws: string; me: string; now: Date; onOpen: (taskId: string) => void }) {
  const env = useFieldEnv();
  const query = useWaitingApprovals(ws, me);
  const [all, setAll] = useState(false);
  const rows = query.data ?? [];
  // Nothing to ask of most people: the card appears only when there is something waiting.
  if (query.isPending || (query.isSuccess && rows.length === 0)) return null;
  const shown = all ? rows : rows.slice(0, SHOWN);

  return (
    <section aria-labelledby="home-approvals-title" className="rounded-xl border border-line bg-panel shadow-card" data-testid="waiting-approvals">
      <div className="flex items-center gap-2 px-4 pt-3.5 pb-2">
        <BadgeCheck size={14} aria-hidden className="text-ink-3" />
        <h2 id="home-approvals-title" className="text-[13px] font-semibold">
          Waiting for your approval
        </h2>
        {rows.length > 0 && <span className="text-xs text-ink-4 tabular-nums">{rows.length}</span>}
      </div>
      {query.isError ? (
        <div className="px-4 pb-4 text-[13px] text-ink-3">
          {errorMessage(query.error)}{' '}
          <button className="text-accent-ink hover:underline" onClick={() => void query.refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-line border-t border-line">
            {shown.map((a) => {
              const by = a.requested_by ? env.peopleById.get(a.requested_by) : undefined;
              const title = a.task?.title || 'Untitled';
              return (
                <li key={a.task_id} className="px-4 py-3">
                  <button onClick={() => onOpen(a.task_id)} className="block w-full min-w-0 truncate rounded text-left text-[13px] font-medium hover:underline">
                    <span className="font-mono text-[11px] font-normal text-ink-4">{a.task ? formatTaskRef(env.prefix, a.task.number) : ''}</span> {title}
                  </button>
                  <div className="mt-1.5 flex items-center gap-2 text-xs text-ink-3">
                    <Avatar person={by} size="sm" tooltip={false} />
                    <span className="min-w-0 truncate">
                      {by?.display_name ?? 'Someone'} · {relativeTime(a.requested_at, now, env.tz)}
                    </span>
                    <span className="flex-1" />
                    <Button size="xs" icon={<Check size={12} />} aria-label={`Approve ${title}`} onClick={() => void decideApproval(a.task_id, 'approved').catch(() => undefined)}>
                      Approve
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {rows.length > SHOWN && (
            <button onClick={() => setAll((v) => !v)} className="w-full rounded-b-xl border-t border-line py-2 text-xs text-ink-3 transition-colors hover:bg-hover hover:text-ink">
              {all ? 'Show fewer' : `Show all ${rows.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
