/**
 * Comments assigned to me and not yet resolved: action items that live in a thread rather than on a
 * task. Resolving one removes it at once (with Undo).
 */
import { Check, MessageSquareText, UserRound } from 'lucide-react';
import { useState } from 'react';

import { relativeTime } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { Avatar } from '../../ui/Avatar';
import { Button } from '../../ui/Button';
import { useFieldEnv } from '../fields/env';
import { formatTaskRef } from '../task/open';
import { resolveAssigned, useAssignedComments } from './data';

const SHOWN = 4;

export function AssignedComments({ ws, me, now, onOpen }: { ws: string; me: string; now: Date; onOpen: (taskId: string) => void }) {
  const env = useFieldEnv();
  const query = useAssignedComments(ws, me);
  const [all, setAll] = useState(false);
  const comments = query.data ?? [];
  const shown = all ? comments : comments.slice(0, SHOWN);

  return (
    <section aria-labelledby="home-comments-title" className="rounded-xl border border-line bg-panel shadow-card">
      <div className="flex items-center gap-2 px-4 pt-3.5 pb-2">
        <MessageSquareText size={14} aria-hidden className="text-ink-3" />
        <h2 id="home-comments-title" className="text-[13px] font-semibold">
          Assigned comments
        </h2>
        {comments.length > 0 && <span className="text-xs text-ink-4 tabular-nums">{comments.length}</span>}
      </div>

      {query.isPending ? (
        <div aria-busy="true" aria-label="Loading comments" className="space-y-3 px-4 pt-1 pb-4">
          {[0, 1].map((i) => (
            <div key={i} className="space-y-1.5">
              <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
              <div className="h-3 w-full animate-pulse rounded bg-muted" />
            </div>
          ))}
        </div>
      ) : query.isError ? (
        <div className="px-4 pb-4 text-[13px] text-ink-3">
          {errorMessage(query.error)}{' '}
          <button className="text-accent-ink hover:underline" onClick={() => void query.refetch()}>
            Try again
          </button>
        </div>
      ) : comments.length === 0 ? (
        <p className="px-4 pb-4 text-[13px] text-ink-4">No comments waiting on you.</p>
      ) : (
        <>
          <ul className="divide-y divide-line border-t border-line">
            {shown.map((c) => {
              const author = c.created_by ? env.peopleById.get(c.created_by) : undefined;
              const ref = c.task ? formatTaskRef(env.prefix, c.task.number) : '';
              return (
                <li key={c.id} className="px-4 py-3">
                  <div className="flex items-center gap-2 text-xs">
                    {author ? (
                      <Avatar person={author} size="sm" tooltip={false} />
                    ) : (
                      <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-ink-3">
                        <UserRound size={12} />
                      </span>
                    )}
                    <span className="min-w-0 truncate font-medium text-ink-2">{author?.display_name ?? 'Someone'}</span>
                    <time dateTime={c.created_at} className="shrink-0 text-ink-4">
                      {relativeTime(c.created_at, now)}
                    </time>
                  </div>
                  <p className="mt-1.5 line-clamp-3 text-[13px] leading-5 break-words whitespace-pre-line text-ink">{c.body_text}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <button onClick={() => onOpen(c.task_id)} className="min-w-0 truncate rounded text-left text-xs text-ink-3 hover:text-ink hover:underline">
                      <span className="tabular-nums">{ref}</span> {c.task?.title || 'Untitled'}
                    </button>
                    <span className="flex-1" />
                    <Button size="xs" icon={<Check size={12} />} aria-label={`Resolve comment from ${author?.display_name ?? 'someone'}`} onClick={() => void resolveAssigned(ws, me, c)}>
                      Resolve
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {comments.length > SHOWN && (
            <button onClick={() => setAll((v) => !v)} className="w-full rounded-b-xl border-t border-line py-2 text-xs text-ink-3 transition-colors hover:bg-hover hover:text-ink">
              {all ? 'Show fewer' : `Show all ${comments.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
